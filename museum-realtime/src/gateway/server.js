/**
 * Model Gateway 本机 HTTP 桥（供 B 区 Python 调用）。
 *
 * 背景：`28` §4 定「LLM 接入复用 A 区 Model Gateway，B 区通过 HTTP 调它，
 * 不在 B 区另建供应商抽象」。A 区网关原本只有进程内 API，没有对外端口，
 * 故补这一层桥 —— **它只做协议转换，不复制任何 provider 逻辑**：
 * 注册表、方言、重试、failover、密钥读取全部仍由 model-gateway 负责。
 *
 * 安全与行为约定：
 *  1. 默认只绑 127.0.0.1；绑非回环地址时**必须**配 token，否则拒绝启动；
 *  2. token 只从环境变量进，日志与响应里都不出现密钥；
 *  3. 错误码原样透传（`provider_unauthorized` 等），不折叠成「服务器错误」——
 *     否则「密钥没配」会被误判成「网关崩了」，排查方向直接跑偏；
 *  4. 请求体上限 256KB；不记录 prompt 内容（含观众提问，属个人信息）。
 */

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';

import { ModelGatewayError } from './registry.js';

const DEFAULT_MAX_BODY = 256 * 1024;
const KNOWN_PATHS = new Set(['/healthz', '/v1/instances', '/v1/generate']);

/** 上游错误 → HTTP 状态。4xx 表示「调用方请求有问题」，502/504 表示「上游/链路有问题」。 */
function statusForCode(code) {
  switch (code) {
    case 'request_invalid':
    case 'instance_unspecified':
    case 'provider_not_found':
    case 'default_not_found':
    case 'capability_unsupported':
    case 'model_unresolved':
    case 'dialect_unsupported':
      return 400;
    case 'transport_timeout':
      return 504;
    default:
      return 502;
  }
}

function sendJson(res, status, body) {
  const payload = Buffer.from(JSON.stringify(body), 'utf8');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': payload.length });
  res.end(payload);
}

function sendError(res, status, code, message, details) {
  sendJson(res, status, { error: { code, message, ...(details ? { details } : {}) } });
}

function readBody(req, maxBodyBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        reject(new ModelGatewayError('request_too_large', `请求体超过 ${maxBodyBytes} 字节上限。`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (err) => reject(new ModelGatewayError('request_invalid', `读取请求体失败：${err.message}`)));
  });
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a), 'utf8');
  const y = Buffer.from(String(b), 'utf8');
  if (x.length !== y.length) return false;
  return timingSafeEqual(x, y);
}

function bearer(header) {
  if (typeof header !== 'string') return '';
  const m = /^Bearer\s+(.+)$/i.exec(header.trim());
  return m ? m[1] : '';
}

const isLoopback = (host) => ['127.0.0.1', '::1', 'localhost'].includes(host);

/**
 * @param {object} opts
 * @param {object} opts.gateway  createModelGateway() 的返回值
 * @param {string} [opts.token]  本机桥的访问令牌；非回环绑定必填
 * @param {number} [opts.maxBodyBytes]
 * @param {Function} [opts.logger]  (event, payload) => void，只收元信息
 */
export function createGatewayServer({ gateway, token = '', maxBodyBytes = DEFAULT_MAX_BODY, logger = () => {} } = {}) {
  if (!gateway || typeof gateway.generate !== 'function') throw new TypeError('createGatewayServer 需要 gateway。');

  return createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const route = `${req.method} ${url.pathname}`;

    if (token && !safeEqual(bearer(req.headers.authorization), token)) {
      sendError(res, 401, 'bridge_unauthorized', '缺少或错误的本机桥令牌。');
      return;
    }

    try {
      if (route === 'GET /healthz') {
        sendJson(res, 200, { status: 'ok', fingerprint: gateway.fingerprint(), default: gateway.registry.default });
        return;
      }
      if (route === 'GET /v1/instances') {
        sendJson(res, 200, {
          default: gateway.registry.default,
          fingerprint: gateway.fingerprint(),
          instances: gateway.listInstances(),
        });
        return;
      }
      if (route === 'POST /v1/generate') {
        const raw = await readBody(req, maxBodyBytes);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          sendError(res, 400, 'request_invalid', '请求体不是合法 JSON。');
          return;
        }
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          sendError(res, 400, 'request_invalid', '请求体必须是 JSON 对象。');
          return;
        }
        const started = Date.now();
        const result = await gateway.generate(body);
        logger('generate', {
          instance: result.trace?.instance,
          latencyMs: result.trace?.latencyMs,
          promptTokens: result.trace?.usage?.prompt_tokens,
          completionTokens: result.trace?.usage?.completion_tokens,
        });
        sendJson(res, 200, {
          text: result.text,
          usage: result.usage ?? null,
          trace: result.trace ?? null,
          servedInMs: Date.now() - started,
        });
        return;
      }
      if (KNOWN_PATHS.has(url.pathname)) {
        sendError(res, 405, 'method_not_allowed', `${req.method} 不适用于 ${url.pathname}。`);
        return;
      }
      sendError(res, 404, 'not_found', `未知路径 ${url.pathname}。`);
    } catch (err) {
      const code = err?.code || 'bridge_failed';
      const status = code === 'request_too_large' ? 413 : statusForCode(code);
      logger('error', { code, instance: err?.details?.id });
      sendError(res, status, code, err?.message || '调用失败。', err?.details);
    }
  });
}

/**
 * 启动本机桥。非回环地址缺 token 时**拒绝启动**（fail-closed），不做「先跑起来再说」。
 */
export async function startGatewayServer({ gateway, host = '127.0.0.1', port = 8099, token = '', logger } = {}) {
  if (!isLoopback(host) && !token) {
    throw new Error(`绑定非回环地址 ${host} 时必须设置 MODEL_GATEWAY_TOKEN。`);
  }
  const server = createGatewayServer({ gateway, token, logger });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, resolve);
  });
  const address = server.address();
  return { server, host, port: typeof address === 'object' ? address.port : port, url: `http://${host}:${address.port}` };
}
