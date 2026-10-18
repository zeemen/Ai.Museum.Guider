/**
 * Model Gateway 测试（10 总表 §7 #21 / 08 §二十九·§三十）。
 *
 * 覆盖四条验收：
 *   1. 声明式切换：换 provider 只改配置，业务侧接口不变；
 *   2. 反静默回退：未声明的 failover 绝不切、缺凭据绝不换家；
 *   3. 方言正确性：openai / dashscope 的请求体与响应归一化逐字段对；
 *   4. 横向评测可产出可比指标（成功率 / P50 / P95 / 漂移）且不误报。
 *
 * 全部用例离线：注入 fetchImpl，不打真实网络。
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DIALECTS, CAPABILITIES, ModelGatewayError, validateRegistry, loadRegistry, resolveInstance, assertCapability,
} from '../src/gateway/registry.js';
import { createModelGateway } from '../src/gateway/model-gateway.js';
import { evaluateProviders, renderEvalMarkdown, percentile, textSimilarity } from '../src/gateway/eval.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG = path.join(ROOT, 'config', 'model-providers.json');
const baseConfig = () => JSON.parse(readFileSync(CONFIG, 'utf8'));
const clone = (o) => structuredClone(o);

const ENV = { DEEPSEEK_API_KEY: 'sk-deepseek', DASHSCOPE_API_KEY: 'sk-dashscope', ARK_API_KEY: 'sk-ark' };

const expectCode = (fn, code) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof ModelGatewayError, `应抛 ModelGatewayError，实际 ${err?.name}: ${err?.message}`);
    assert.equal(err.code, code, `错误码应为 ${code}，实际 ${err.code}（${err.message}）`);
    return err;
  }
  assert.fail(`应抛 ${code}，但未抛`);
};

const expectCodeAsync = async (fn, code) => {
  try {
    await fn();
  } catch (err) {
    assert.ok(err instanceof ModelGatewayError, `应抛 ModelGatewayError，实际 ${err?.name}: ${err?.message}`);
    assert.equal(err.code, code, `错误码应为 ${code}，实际 ${err.code}（${err.message}）`);
    return err;
  }
  assert.fail(`应抛 ${code}，但未抛`);
};

/* ------------------------------------------------------------------ 注册表 */

test('封闭集：方言与能力集合固定', () => {
  assert.deepEqual([...DIALECTS], ['openai', 'dashscope', 'mock']);
  assert.deepEqual([...CAPABILITIES], ['generate', 'stream', 'embed', 'rerank', 'vision']);
});

test('默认注册表可加载，7 个实例，default 为 null（不隐式挑）', () => {
  const reg = loadRegistry();
  assert.equal(Object.keys(reg.providers).length, 7);
  assert.equal(reg.default, null);
  assert.ok(Object.isFrozen(reg.providers));
  assert.ok(Object.isFrozen(reg.providers['deepseek-chat'].capabilities) === false, 'capabilities 为原数组（只读约定由使用方保证）');
});

test('default 指向不存在的实例 → default_not_found', () => {
  const cfg = baseConfig();
  cfg.default = 'gpt-5';
  expectCode(() => validateRegistry(cfg), 'default_not_found');
});

test('远端 provider 缺 base_url → base_url_missing', () => {
  const cfg = baseConfig();
  delete cfg.providers['deepseek-chat'].base_url;
  expectCode(() => validateRegistry(cfg), 'base_url_missing');
});

test('远端 provider 缺 api_key_env → credential_source_missing（禁止明文密钥）', () => {
  const cfg = baseConfig();
  delete cfg.providers['deepseek-chat'].api_key_env;
  expectCode(() => validateRegistry(cfg), 'credential_source_missing');
});

test('本地回环 provider 可免密钥', () => {
  const reg = validateRegistry(baseConfig());
  assert.equal(reg.providers['local-vllm'].api_key_env, undefined);
  const inst = resolveInstance(reg, 'local-vllm', { env: {} });
  assert.equal(inst.apiKey, null);
});

test('capabilities 重复 → capability_duplicated', () => {
  const cfg = baseConfig();
  cfg.providers['mock-fast'].capabilities = ['generate', 'generate'];
  expectCode(() => validateRegistry(cfg), 'capability_duplicated');
});

test('声明 stream 但无 generate → capability_inconsistent', () => {
  const cfg = baseConfig();
  cfg.providers['mock-fast'].capabilities = ['stream'];
  expectCode(() => validateRegistry(cfg), 'capability_inconsistent');
});

test('未知方言 → registry_invalid（schema enum 拦截）', () => {
  const cfg = baseConfig();
  cfg.providers['deepseek-chat'].dialect = 'anthropic';
  expectCode(() => validateRegistry(cfg), 'registry_invalid');
});

test('failover：目标不存在 / 自指 / 成环 三种都拦下', () => {
  const a = baseConfig(); a.failover = { 'deepseek-chat': ['nope'] };
  expectCode(() => validateRegistry(a), 'failover_target_not_found');

  const b = baseConfig(); b.failover = { 'deepseek-chat': ['deepseek-chat'] };
  expectCode(() => validateRegistry(b), 'failover_self_reference');

  const c = baseConfig(); c.failover = { 'deepseek-chat': ['qwen-plus'], 'qwen-plus': ['deepseek-chat'] };
  expectCode(() => validateRegistry(c), 'failover_cycle');
});

/* ------------------------------------------------------------- 实例解析 */

test('default=null 且未指定实例 → instance_unspecified（绝不隐式挑一个）', () => {
  const reg = loadRegistry();
  expectCode(() => resolveInstance(reg, undefined, { env: ENV }), 'instance_unspecified');
});

test('provider 不存在 → provider_not_found', () => {
  const reg = loadRegistry();
  expectCode(() => resolveInstance(reg, 'gpt-4o', { env: ENV }), 'provider_not_found');
});

test('缺密钥 → credential_missing，且不换其他 provider', () => {
  const reg = loadRegistry();
  expectCode(() => resolveInstance(reg, 'deepseek-chat', { env: {} }), 'credential_missing');
});

test('model_env 覆盖：豆包接入点从环境变量取，未设置则 model_unresolved', () => {
  const reg = loadRegistry();
  expectCode(() => resolveInstance(reg, 'doubao-pro', { env: ENV }), 'model_unresolved');
  const inst = resolveInstance(reg, 'doubao-pro', { env: { ...ENV, DOUBAO_ENDPOINT_ID: 'ep-20261018' } });
  assert.equal(inst.model, 'ep-20261018');
});

test('能力门禁：未声明 embed 的实例调 embed → capability_unsupported', () => {
  const reg = loadRegistry();
  const inst = resolveInstance(reg, 'deepseek-chat', { env: ENV });
  expectCode(() => assertCapability(inst, 'embed'), 'capability_unsupported');
});

/* --------------------------------------------------------------- 方言报文 */

function fakeFetch(routes) {
  const calls = [];
  const impl = async (url, init) => {
    calls.push({ url, init, body: init?.body ? JSON.parse(init.body) : null });
    const handler = Object.entries(routes).find(([k]) => url.includes(k))?.[1];
    if (!handler) throw new Error(`未配置路由：${url}`);
    const out = typeof handler === 'function' ? handler({ url, init }) : handler;
    return makeResponse(out);
  };
  impl.calls = calls;
  return impl;
}

function makeResponse({ status = 200, json = null, text = null, sse = null }) {
  const bodyText = sse ?? (text ?? JSON.stringify(json));
  return {
    ok: status >= 200 && status < 300,
    status,
    body: null,
    text: async () => bodyText,
    json: async () => (json ?? JSON.parse(bodyText)),
  };
}

test('openai 方言：请求体与响应归一化', async () => {
  const fetchImpl = fakeFetch({
    'api.deepseek.com': {
      json: { choices: [{ message: { content: '这是回答' }, finish_reason: 'stop' }], usage: { prompt_tokens: 12, completion_tokens: 5, total_tokens: 17 } },
    },
  });
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  const out = await gw.generate({ instance: 'deepseek-chat', prompt: '你好', temperature: 0.3, max_tokens: 100 });

  assert.equal(out.text, '这是回答');
  assert.equal(out.finishReason, 'stop');
  assert.deepEqual(out.usage, { input_tokens: 12, output_tokens: 5, total_tokens: 17 });
  assert.equal(out.trace.instance, 'deepseek-chat');

  const call = fetchImpl.calls[0];
  assert.match(call.url, /\/v1\/chat\/completions$/);
  assert.equal(call.body.model, 'deepseek-chat');
  assert.deepEqual(call.body.messages, [{ role: 'user', content: '你好' }]);
  assert.equal(call.body.temperature, 0.3);
  assert.equal(call.init.headers.authorization, 'Bearer sk-deepseek');
});

test('openai 方言：system 与 messages 二选一，都缺则 request_invalid', async () => {
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl: fakeFetch({}) });
  await expectCodeAsync(() => gw.generate({ instance: 'deepseek-chat' }), 'request_invalid');
});

test('dashscope 方言：请求体走 input.messages，响应取 output.choices', async () => {
  const fetchImpl = fakeFetch({
    'dashscope.aliyuncs.com': {
      json: {
        output: { choices: [{ message: { content: '千问回答' }, finish_reason: 'stop' }] },
        usage: { input_tokens: 20, output_tokens: 8 },
        request_id: 'req-1',
      },
    },
  });
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  const out = await gw.generate({ instance: 'qwen-plus', prompt: '说点什么' });

  assert.equal(out.text, '千问回答');
  assert.equal(out.requestId, 'req-1');
  assert.deepEqual(out.usage, { input_tokens: 20, output_tokens: 8, total_tokens: 28 });

  const call = fetchImpl.calls[0];
  assert.match(call.url, /\/services\/aigc\/text-generation\/generation$/);
  assert.deepEqual(call.body.input.messages, [{ role: 'user', content: '说点什么' }]);
  assert.equal(call.body.parameters.result_format, 'message');
  assert.equal(call.init.headers['X-DashScope-SSE'], undefined);
});

test('dashscope embed：input.texts 与 output.embeddings 按 text_index 排序', async () => {
  const fetchImpl = fakeFetch({
    'dashscope.aliyuncs.com': {
      json: {
        output: { embeddings: [{ text_index: 1, embedding: [0.3, 0.4] }, { text_index: 0, embedding: [0.1, 0.2] }] },
        usage: { tokens: 6 },
      },
    },
  });
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  const out = await gw.embed({ instance: 'qwen-embedding', input: ['甲', '乙'] });
  assert.deepEqual(out.vectors, [[0.1, 0.2], [0.3, 0.4]]);
  assert.equal(out.dim, 2);
  assert.deepEqual(fetchImpl.calls[0].body.input.texts, ['甲', '乙']);
});

/* ----------------------------------------------------------- 错误与转移 */

test('401 → provider_unauthorized，不重试、不跨 provider', async () => {
  let hits = 0;
  const fetchImpl = async (url) => {
    hits += 1;
    return makeResponse({ status: 401, json: { error: { message: 'invalid key' } } });
  };
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  const err = await expectCodeAsync(() => gw.generate({ instance: 'deepseek-chat', prompt: 'x' }), 'provider_unauthorized');
  assert.equal(hits, 1, '401 不应重试，也不应切到 qwen-plus');
  assert.equal(err.details.status, 401);
});

test('500 → 按 max_retries 重试后按声明 failover 切到 qwen-plus，并发 failover 事件', async () => {
  const events = [];
  const fetchImpl = fakeFetch({
    'api.deepseek.com': { status: 500, json: { error: { message: 'boom' } } },
    'dashscope.aliyuncs.com': { json: { output: { choices: [{ message: { content: '兜底回答' } }] }, usage: { input_tokens: 1, output_tokens: 1 } } },
  });
  const gw = createModelGateway({
    registry: loadRegistry(), env: ENV, fetchImpl, onEvent: (t, p) => events.push([t, p]),
  });
  const out = await gw.generate({ instance: 'deepseek-chat', prompt: 'x' });

  assert.equal(out.text, '兜底回答');
  assert.equal(out.trace.instance, 'qwen-plus', '应切到声明过的 failover 目标');
  assert.equal(fetchImpl.calls.filter((c) => c.url.includes('deepseek')).length, 2, 'deepseek 应为 1 次调用 + 1 次重试');
  const fo = events.find(([t]) => t === 'failover');
  assert.ok(fo, '必须发出 failover 事件');
  assert.equal(fo[1].to, 'qwen-plus');
});

test('未声明 failover 的实例失败后绝不换家（反静默回退）', async () => {
  const cfg = baseConfig();
  cfg.failover = {};
  const fetchImpl = fakeFetch({ 'api.deepseek.com': { status: 503, json: { error: { message: 'down' } } } });
  const gw = createModelGateway({ registry: validateRegistry(cfg), env: ENV, fetchImpl });
  await expectCodeAsync(() => gw.generate({ instance: 'deepseek-chat', prompt: 'x' }), 'provider_http_error');
  assert.equal(fetchImpl.calls.every((c) => c.url.includes('deepseek')), true, '不应请求其他 provider');
});

test('超时 → transport_timeout（hint: 中文错误信息含 ms 预算）', async () => {
  const cfg = baseConfig();
  cfg.providers['deepseek-chat'].timeout_ms = 100;
  cfg.providers['deepseek-chat'].max_retries = 0;
  cfg.failover = {};
  const fetchImpl = (_url, init) => new Promise((_res, rej) => {
    init.signal.addEventListener('abort', () => {
      const e = new Error('aborted'); e.name = 'AbortError'; rej(e);
    });
  });
  const gw = createModelGateway({ registry: validateRegistry(cfg), env: ENV, fetchImpl });
  const err = await expectCodeAsync(() => gw.generate({ instance: 'deepseek-chat', prompt: 'x' }), 'transport_timeout');
  assert.match(err.message, /100ms/);
});

test('非 JSON 响应 → response_not_json', async () => {
  const fetchImpl = fakeFetch({ 'api.deepseek.com': { text: '<html>502 Bad Gateway</html>' } });
  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  await expectCodeAsync(() => gw.generate({ instance: 'deepseek-chat', prompt: 'x' }), 'response_not_json');
});

/* ----------------------------------------------------------------- 流式 */

test('stream：SSE 跨 chunk 边界仍完整拼接，末尾给 done 事件', async () => {
  const sse = [
    'data: {"choices":[{"delta":{"content":"你"}}]}',
    'data: {"choices":[{"delta":{"content":"好"}}]}',
    'data: {"choices":[{"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2,"total_tokens":5}}',
    'data: [DONE]',
    '',
  ].join('\n\n');
  // 故意在事件中间切断，验证缓冲
  const parts = [sse.slice(0, 17), sse.slice(17, 61), sse.slice(61)];
  let i = 0;
  const fetchImpl = async () => ({
    ok: true, status: 200,
    body: (async function* () { for (const p of parts) yield new TextEncoder().encode(p); })(),
    text: async () => sse,
    json: async () => ({}),
  });

  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl });
  const events = [];
  for await (const evt of gw.stream({ instance: 'deepseek-chat', prompt: '你好' })) events.push(evt);

  const deltas = events.filter((e) => e.type === 'delta').map((e) => e.delta).join('');
  assert.equal(deltas, '你好');
  const done = events.find((e) => e.type === 'done');
  assert.equal(done.text, '你好');
  assert.equal(done.finishReason, 'stop');
  assert.deepEqual(done.usage, { input_tokens: 3, output_tokens: 2, total_tokens: 5 });
  assert.ok(i === 0);
});

test('stream 请求体带 stream:true（openai）/ X-DashScope-SSE（dashscope）', async () => {
  const mk = () => fakeFetch({ 'api.deepseek.com': { sse: 'data: [DONE]\n\n' }, 'dashscope.aliyuncs.com': { sse: 'data: [DONE]\n\n' } });

  const f1 = mk();
  const gw1 = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl: f1 });
  for await (const _ of gw1.stream({ instance: 'deepseek-chat', prompt: 'x' })) { /* drain */ }
  assert.equal(f1.calls[0].body.stream, true);

  const f2 = mk();
  const gw2 = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl: f2 });
  for await (const _ of gw2.stream({ instance: 'qwen-plus', prompt: 'x' })) { /* drain */ }
  assert.equal(f2.calls[0].init.headers['X-DashScope-SSE'], 'enable');
  assert.equal(f2.calls[0].body.parameters.incremental_output, true);
});

/* ----------------------------------------------------------------- mock */

test('mock 方言离线可用：generate / stream / embed / rerank / vision', async () => {
  const gw = createModelGateway({ registry: loadRegistry(), env: {}, fetchImpl: async () => { throw new Error('不应出网'); } });

  const g = await gw.generate({ instance: 'mock-fast', prompt: '青铜器' });
  assert.match(g.text, /^\[mock:mock-1\] 青铜器/);

  let streamed = '';
  for await (const e of gw.stream({ instance: 'mock-fast', prompt: '青铜器' })) {
    if (e.type === 'delta') streamed += e.delta;
  }
  assert.match(streamed, /青铜器/);

  const emb = await gw.embed({ instance: 'mock-fast', input: ['甲'] });
  assert.equal(emb.vectors.length, 1);

  const rr = await gw.rerank({ instance: 'mock-fast', query: 'q', documents: ['a', 'b', 'c'] });
  assert.equal(rr.results[0].index, 0);
  assert.ok(rr.results[0].score >= rr.results[1].score);

  const v = await gw.vision({ instance: 'mock-fast', prompt: '看图', images: ['http://x/1.png'] });
  assert.match(v.text, /vision 1 image/);
});

/* --------------------------------------------------------------- 横评 */

test('percentile：单值 / 插值', () => {
  assert.equal(percentile([], 0.5), null);
  assert.equal(percentile([42], 0.95), 42);
  assert.equal(percentile([0, 10], 0.5), 5);
  assert.equal(percentile([1, 2, 3, 4], 0.5), 2.5);
});

test('textSimilarity：一致为 1，完全不交为 0', () => {
  assert.equal(textSimilarity('青铜器', '青铜器'), 1);
  assert.equal(textSimilarity('青铜器', 'abcdef'), 0);
  const s = textSimilarity('这件青铜器是商代的', '这件青铜器是周代的');
  assert.ok(s >= 0.6 && s < 1, `换朝代应高度相似但不等于 1，实际 ${s}`);
});

test('evaluateProviders：产出成功率 / 分位时延 / 漂移，且失败计入错误分布', async () => {
  const gw = createModelGateway({ registry: loadRegistry(), env: {}, fetchImpl: async () => { throw new Error('不应出网'); } });
  const result = await evaluateProviders({
    gateway: gw,
    instances: ['mock-fast'],
    cases: [{ id: 'c1', prompt: '你好' }, { id: 'c2', prompt: '这件器物什么年代' }],
  });

  assert.equal(result.summary.length, 1);
  const s = result.summary[0];
  assert.equal(s.runs, 2);
  assert.equal(s.successRate, 1);
  assert.ok(s.p50Ms >= 0);
  assert.deepEqual(s.errors, {});
  assert.equal(result.configFingerprint.length, 16);

  const md = renderEvalMarkdown(result);
  assert.match(md, /横向评测/);
  assert.match(md, /mock-fast/);
});

test('evaluateProviders：失败不抛，落错误码分布', async () => {
  const cfg = baseConfig();
  cfg.providers['deepseek-chat'].max_retries = 0;
  cfg.failover = {};
  const gw = createModelGateway({
    registry: validateRegistry(cfg), env: ENV,
    fetchImpl: async () => makeResponse({ status: 401, json: { error: { message: 'no' } } }),
  });
  const result = await evaluateProviders({ gateway: gw, instances: ['deepseek-chat'], cases: [{ id: 'c1', prompt: 'x' }] });
  assert.equal(result.summary[0].successRate, 0);
  assert.equal(result.summary[0].errors.provider_unauthorized, 1);
});

/* ------------------------------------------------------------ 配置即切换 */

test('换 provider 只改配置：同一段业务代码在 openai / dashscope 下都能跑', async () => {
  const routes = {
    'api.deepseek.com': { json: { choices: [{ message: { content: 'A' } }], usage: { prompt_tokens: 1, completion_tokens: 1 } } },
    'dashscope.aliyuncs.com': { json: { output: { choices: [{ message: { content: 'B' } }] }, usage: { input_tokens: 1, output_tokens: 1 } } },
  };
  const businessCall = async (gw, instance) => gw.generate({ instance, prompt: '同一句话' }).then((r) => r.text);

  const gw = createModelGateway({ registry: loadRegistry(), env: ENV, fetchImpl: fakeFetch(routes) });
  assert.equal(await businessCall(gw, 'deepseek-chat'), 'A');
  assert.equal(await businessCall(gw, 'qwen-plus'), 'B');
});

test('fingerprint 只随配置变化，不随密钥变化', () => {
  const reg = loadRegistry();
  const a = createModelGateway({ registry: reg, env: ENV, fetchImpl: fetch }).fingerprint();
  const b = createModelGateway({ registry: reg, env: {}, fetchImpl: fetch }).fingerprint();
  assert.equal(a, b);

  const cfg = baseConfig();
  cfg.providers['deepseek-chat'].model = 'deepseek-chat-v2';
  const c = createModelGateway({ registry: validateRegistry(cfg), env: ENV, fetchImpl: fetch }).fingerprint();
  assert.notEqual(a, c);
});
