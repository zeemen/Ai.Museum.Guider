/**
 * Model Gateway：统一 generate / stream / embed / rerank / vision（08 §二十九）。
 *
 * 业务代码**只准**调这里，禁止出现 `openai.chat()` / `qwen.xxx()` / `deepseek.xxx()`。
 *
 * 行为约定：
 *  1. 失败分两类 —— **可重试**（网络错误 / 超时 / 429 / 5xx）与**不可重试**（4xx 参数或鉴权）；
 *  2. 重试只对同一 provider；**跨 provider 的切换必须写在注册表 failover 里**，且每次切换都发事件；
 *  3. 任何失败都抛 ModelGatewayError，绝不返回空字符串冒充成功。
 */

import { createHash } from 'node:crypto';
import {
  ModelGatewayError, DIALECTS, resolveInstance, assertCapability, loadRegistry,
} from './registry.js';
import { DIALECT_IMPL } from './dialects.js';

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504]);

/** 把 HTTP / 网络异常统一成稳定错误码 */
function mapTransportError(err, instance, timeoutMs) {
  if (err instanceof ModelGatewayError) return err;
  if (err?.name === 'AbortError' || err?.code === 'ABORT_ERR') {
    return new ModelGatewayError('transport_timeout',
      `provider ${instance.id} 超时（>${timeoutMs}ms）。`, { id: instance.id, timeoutMs });
  }
  return new ModelGatewayError('transport_failed',
    `provider ${instance.id} 请求失败：${err?.message || err}`, { id: instance.id });
}

async function readJson(res, instance) {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new ModelGatewayError('response_not_json',
      `provider ${instance.id} 返回非 JSON（HTTP ${res.status}）：${text.slice(0, 200)}`,
      { id: instance.id, status: res.status });
  }
}

function httpError(res, json, instance) {
  const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
  const code = (res.status === 401 || res.status === 403) ? 'provider_unauthorized' : 'provider_http_error';
  return new ModelGatewayError(code,
    `provider ${instance.id} 返回 ${res.status}：${msg}`,
    { id: instance.id, status: res.status, retryable: RETRYABLE_STATUS.has(res.status) });
}

/**
 * @param {object} opts
 * @param {object} [opts.registry] 已校验的注册表
 * @param {string} [opts.registryPath]
 * @param {object} [opts.env]
 * @param {Function} [opts.fetchImpl] 注入式 fetch（测试用）
 * @param {Function} [opts.onEvent] 事件回调（failover / retry / call）
 * @param {Function} [opts.now] 时间源
 */
export function createModelGateway({
  registry, registryPath, env = process.env, fetchImpl = globalThis.fetch, onEvent = () => {}, now = Date.now,
} = {}) {
  const reg = registry ?? loadRegistry(registryPath ? { filePath: registryPath } : undefined);
  if (typeof fetchImpl !== 'function') {
    throw new ModelGatewayError('fetch_unavailable', '当前运行环境没有可用的 fetch，请注入 fetchImpl。');
  }

  const emit = (type, payload) => { try { onEvent(type, payload); } catch { /* 事件回调不得影响主流程 */ } };

  async function withTimeout(fn, timeoutMs, instance) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fn(controller.signal);
    } finally {
      clearTimeout(timer);
    }
  }

  /** 单 provider 调用（含同 provider 重试） */
  async function callOnce(instanceId, method, req, { stream = false } = {}) {
    const instance = resolveInstance(reg, instanceId, { env });
    assertCapability(instance, stream ? 'stream' : method);
    const dialect = DIALECT_IMPL[instance.dialect];
    if (!dialect) {
      throw new ModelGatewayError('dialect_unsupported',
        `provider ${instance.id} 的 dialect=${instance.dialect} 不在支持集 ${DIALECTS.join(' / ')} 内。`,
        { id: instance.id, dialect: instance.dialect });
    }
    const builder = stream
      ? dialect.buildStream
      : dialect[`build${method[0].toUpperCase()}${method.slice(1)}`];
    if (typeof builder !== 'function') {
      throw new ModelGatewayError('capability_unsupported',
        `方言 ${instance.dialect} 未实现 ${method}。`, { dialect: instance.dialect, method });
    }

    let attempt = 0;
    let lastErr = null;
    while (attempt <= instance.maxRetries) {
      const started = now();
      try {
        const built = builder(instance, req);
        const res = await withTimeout(
          (signal) => (built.url.startsWith('mock://')
            ? Promise.resolve(mockResponse(built))
            : fetchImpl(built.url, { ...built.init, signal })),
          instance.timeoutMs, instance,
        );
        if (!res.ok) {
          const json = await readJson(res, instance).catch(() => null);
          throw httpError(res, json, instance);
        }
        emit('call', {
          instance: instance.id, method: stream ? 'stream' : method, attempt, latencyMs: now() - started,
        });
        return { instance, dialect, res, built, started };
      } catch (err) {
        const mapped = mapTransportError(err, instance, instance.timeoutMs);
        lastErr = mapped;
        const retryable = mapped.code === 'transport_timeout'
          || mapped.code === 'transport_failed'
          || (mapped.code === 'provider_http_error' && mapped.details?.retryable === true);
        if (!retryable || attempt === instance.maxRetries) throw mapped;
        attempt += 1;
        emit('retry', { instance: instance.id, attempt, code: mapped.code });
      }
    }
    throw lastErr;
  }

  /**
   * 按 failover 链依次尝试。**只有声明过 failover 才会切**。
   */
  async function callWithFailover(instanceId, method, req, opts = {}) {
    const first = resolveInstance(reg, instanceId, { env });
    const chain = [first.id, ...first.failoverTargets];
    const tried = [];
    let lastErr = null;
    for (let i = 0; i < chain.length; i += 1) {
      const id = chain[i];
      try {
        const r = await callOnce(id, method, req, opts);
        if (tried.length > 0) {
          emit('failover', { from: tried[tried.length - 1].instance, to: id, method, tried: [...tried] });
        }
        return { ...r, tried };
      } catch (err) {
        tried.push({ instance: id, code: err.code, message: err.message });
        lastErr = err;
        // 不可重试类错误（鉴权 / 参数 / 响应非法）不跨 provider 兜底 —— 换一家只会掩盖问题
        if (!isFailoverEligible(err)) break;
      }
    }
    const enriched = lastErr ?? new ModelGatewayError('call_failed', '调用失败但未记录错误。');
    enriched.details = { ...(enriched.details || {}), tried };
    throw enriched;
  }

  function isFailoverEligible(err) {
    // 仅链路/额度类错误允许切下一家；鉴权与参数错误必须就地暴露
    return err.code === 'transport_timeout'
      || err.code === 'transport_failed'
      || (err.code === 'provider_http_error' && (err.details?.status === 429 || err.details?.status >= 500));
  }

  function trace(instance, started, usage, extra = {}) {
    const latencyMs = now() - started;
    return {
      instance: instance.id, model: instance.model, dialect: instance.dialect,
      latencyMs, usage, ...extra,
    };
  }

  return {
    registry: reg,

    async generate(req) {
      const { instance, dialect, res, started } = await callWithFailover(req.instance, 'generate', req);
      const json = await readJson(res, instance);
      const parsed = dialect.parseGenerate(json);
      return { ...parsed, trace: trace(instance, started, parsed.usage) };
    },

    async *stream(req) {
      const { instance, dialect, res, started } = await callWithFailover(req.instance, 'stream', req);
      let full = '';
      let usage = null;
      let finishReason = null;

      for await (const evt of iterateSse(res)) {
        if (evt === '[DONE]') break;
        const json = safeParse(evt);
        if (!json) continue;
        const parsed = dialect.parseStreamEvent(json);
        if (parsed.delta) {
          full += parsed.delta;
          yield { type: 'delta', delta: parsed.delta, text: full };
        }
        if (parsed.usage) usage = parsed.usage;
        if (parsed.done) finishReason = parsed.finishReason;
      }

      yield { type: 'done', text: full, usage, finishReason, trace: trace(instance, started, usage) };
    },

    async embed(req) {
      const { instance, dialect, res, built, started } = await callWithFailover(req.instance, 'embed', req);
      if (built?.url?.startsWith('mock://')) {
        const body = await readJson(res, instance);
        const parsed = dialect.parseEmbed(body);
        return { ...parsed, trace: trace(instance, started, parsed.usage) };
      }
      const json = await readJson(res, instance);
      const parsed = dialect.parseEmbed(json);
      return { ...parsed, trace: trace(instance, started, parsed.usage) };
    },

    async rerank(req) {
      const { instance, dialect, res, built, started } = await callWithFailover(req.instance, 'rerank', req);
      const json = built?.url?.startsWith('mock://') ? null : await readJson(res, instance);
      const parsed = dialect.parseRerank(json, built?.mockRerank);
      return { ...parsed, trace: trace(instance, started, parsed.usage) };
    },

    async vision(req) {
      const { instance, dialect, res, started } = await callWithFailover(req.instance, 'vision', req);
      const json = await readJson(res, instance);
      const parsed = dialect.parseGenerate(json);
      return { ...parsed, trace: trace(instance, started, parsed.usage) };
    },

    /** 列出可用实例（不含密钥） */
    listInstances() {
      return Object.values(reg.providers).map((p) => ({
        id: p.id, dialect: p.dialect, model: p.model, capabilities: [...p.capabilities],
        requires_key: Boolean(p.api_key_env), tags: { ...(p.tags || {}) },
        failover: [...(reg.failover[p.id] || [])],
        is_default: reg.default === p.id,
      }));
    },

    /** 配置指纹：便于评测报告里标注"这轮比的是哪份配置" */
    fingerprint() {
      const h = createHash('sha256');
      h.update(JSON.stringify({
        default: reg.default, failover: reg.failover,
        providers: Object.fromEntries(Object.entries(reg.providers).map(([k, v]) => [k, {
          dialect: v.dialect, model: v.model, capabilities: v.capabilities,
        }])),
      }));
      return h.digest('hex').slice(0, 16);
    },
  };
}

function safeParse(s) {
  try { return JSON.parse(s); } catch { return null; }
}

/** mock 方言的假响应：流式给 SSE 文本，非流式给 JSON */
function mockResponse(built) {
  if (Array.isArray(built.mockChunks)) {
    const sse = built.mockChunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
    return {
      ok: true, status: 200, body: sse,
      text: async () => sse,
      json: async () => { throw new Error('mock stream 无 JSON 体'); },
    };
  }
  const body = built.mockBody ?? null;
  return {
    ok: true, status: 200, body: null,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

/** SSE 解析：跨 chunk 边界安全；兼容 `data:` 与 `data: ` */
async function* iterateSse(res) {
  const raw = res.body;
  if (!raw) {
    const text = await res.text();
    for (const block of splitBlocks(text)) {
      for (const payload of dataPayloads(block)) yield payload;
    }
    return;
  }
  const decoder = new TextDecoder();
  let buf = '';
  // 支持 Web ReadableStream / async iterable / 字符串
  const chunks = typeof raw === 'string'
    ? [raw]
    : (typeof raw[Symbol.asyncIterator] === 'function' ? raw : (async function* () {
      const reader = raw.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) return;
          yield value;
        }
      } finally {
        reader.releaseLock?.();
      }
    })());

  for await (const chunk of chunks) {
    buf += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
    let idx = buf.search(/\r?\n\r?\n/);
    while (idx !== -1) {
      const block = buf.slice(0, idx);
      buf = buf.slice(idx + (buf.slice(idx).startsWith('\r\n\r\n') ? 4 : 2));
      for (const payload of dataPayloads(block)) yield payload;
      idx = buf.search(/\r?\n\r?\n/);
    }
  }
  if (buf.trim()) {
    for (const payload of dataPayloads(buf)) yield payload;
  }
}

function splitBlocks(text) {
  return text.split(/\r?\n\r?\n/).filter((b) => b.trim());
}

function dataPayloads(block) {
  const out = [];
  for (const line of block.split(/\r?\n/)) {
    if (!line.startsWith('data:')) continue;
    const v = line.slice(5).trim();
    if (v) out.push(v);
  }
  return out;
}
