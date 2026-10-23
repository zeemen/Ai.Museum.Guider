/**
 * Model Gateway 本机 HTTP 桥（`28` §4 的 B 区接入点）。
 *
 * 全部用例走 `mock-fast` 实例：不出网、不带密钥、结果确定。
 * 覆盖：协议形状 / 令牌鉴权 / 错误码不被折叠 / 体限 / 方法不许。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { loadRegistry, ModelGatewayError } from '../src/gateway/registry.js';
import { createModelGateway } from '../src/gateway/model-gateway.js';
import { createGatewayServer, startGatewayServer } from '../src/gateway/server.js';

const registry = loadRegistry();

function fakeGateway({ text = '讲解稿' } = {}) {
  return {
    registry,
    fingerprint: () => 'deadbeefdeadbeef',
    listInstances: () => [{ id: 'deepseek-chat', dialect: 'openai', model: 'deepseek-chat', requires_key: true }],
    generate: async (req) => {
      if (req.instance === 'missing') {
        throw new ModelGatewayError('provider_not_found', '实例不存在', { id: 'missing' });
      }
      if (req.instance === 'unauthorized') {
        throw new ModelGatewayError('provider_unauthorized', 'provider 返回 401', { id: 'unauthorized', status: 401 });
      }
      if (req.instance === 'timeout') {
        throw new ModelGatewayError('transport_timeout', 'provider 超时', { id: 'timeout', timeoutMs: 1 });
      }
      return { text, usage: { prompt_tokens: 10, completion_tokens: 5 }, trace: { instance: req.instance, latencyMs: 3 } };
    },
  };
}

async function withServer(opts, fn) {
  const { server, url } = await startGatewayServer({ gateway: fakeGateway(), port: 0, ...opts });
  try {
    await fn(url);
  } finally {
    await new Promise((done) => server.close(done));
  }
}

test('POST /v1/generate 返回 text/usage/trace', async () => {
  await withServer({}, async (url) => {
    const res = await fetch(`${url}/v1/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instance: 'deepseek-chat', system: 's', prompt: 'p', temperature: 0.2 }),
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.text, '讲解稿');
    assert.equal(body.usage.prompt_tokens, 10);
    assert.equal(body.trace.instance, 'deepseek-chat');
    assert.equal(typeof body.servedInMs, 'number');
  });
});

test('GET /v1/instances 不泄露密钥，只报 requires_key', async () => {
  await withServer({}, async (url) => {
    const body = await (await fetch(`${url}/v1/instances`)).json();
    assert.equal(body.instances[0].id, 'deepseek-chat');
    assert.equal(body.instances[0].requires_key, true);
    assert.equal(JSON.stringify(body).includes('sk-'), false);
    assert.equal(body.fingerprint, 'deadbeefdeadbeef');
  });
});

test('GET /healthz 只报存活与指纹', async () => {
  await withServer({}, async (url) => {
    const body = await (await fetch(`${url}/healthz`)).json();
    assert.deepEqual(Object.keys(body).sort(), ['default', 'fingerprint', 'status']);
  });
});

test('配了令牌就必须带 Bearer', async () => {
  await withServer({ token: 'secret-token' }, async (url) => {
    const denied = await fetch(`${url}/v1/instances`);
    assert.equal(denied.status, 401);
    assert.equal((await denied.json()).error.code, 'bridge_unauthorized');

    const wrong = await fetch(`${url}/v1/instances`, { headers: { authorization: 'Bearer nope' } });
    assert.equal(wrong.status, 401);

    const ok = await fetch(`${url}/v1/instances`, { headers: { authorization: 'Bearer secret-token' } });
    assert.equal(ok.status, 200);
  });
});

test('错误码原样透传：不是一律 500', async () => {
  await withServer({}, async (url) => {
    const gen = (instance) => fetch(`${url}/v1/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instance, prompt: 'x' }),
    });

    const notFound = await gen('missing');
    assert.equal(notFound.status, 400);
    assert.equal((await notFound.json()).error.code, 'provider_not_found');

    const unauthorized = await gen('unauthorized');
    assert.equal(unauthorized.status, 502);
    assert.equal((await unauthorized.json()).error.code, 'provider_unauthorized');

    const timeout = await gen('timeout');
    assert.equal(timeout.status, 504);
    assert.equal((await timeout.json()).error.code, 'transport_timeout');
  });
});

test('请求体非法 / 过大 / 方法不对都要明确拒绝', async () => {
  await withServer({}, async (url) => {
    const bad = await fetch(`${url}/v1/generate`, { method: 'POST', body: '{not json' });
    assert.equal(bad.status, 400);
    assert.equal((await bad.json()).error.code, 'request_invalid');

    const array = await fetch(`${url}/v1/generate`, { method: 'POST', body: '[]' });
    assert.equal(array.status, 400);

    const method = await fetch(`${url}/v1/generate`);
    assert.equal(method.status, 405);

    const unknown = await fetch(`${url}/v1/nope`);
    assert.equal(unknown.status, 404);
  });
});

test('超过体限返回 413', async () => {
  const server = createGatewayServer({ gateway: fakeGateway(), maxBodyBytes: 64 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/generate`, {
      method: 'POST',
      body: JSON.stringify({ instance: 'deepseek-chat', prompt: 'x'.repeat(200) }),
    }).catch((err) => ({ status: 0, err }));
    // 请求体超限时连接可能被直接断开，两种结果都算拒绝；关键是不能放行
    assert.ok(res.status === 413 || res.status === 0, `预期拒绝，实际 ${res.status}`);
  } finally {
    await new Promise((done) => server.close(done));
  }
});

test('绑非回环地址且无令牌时拒绝启动', async () => {
  await assert.rejects(
    startGatewayServer({ gateway: fakeGateway(), host: '0.0.0.0', port: 0, token: '' }),
    /MODEL_GATEWAY_TOKEN/,
  );
});

test('真实网关注入 mock-fast 也能跑通（协议层对齐）', async () => {
  const gateway = createModelGateway({ registry });
  const { server, url } = await startGatewayServer({ gateway, port: 0 });
  try {
    const res = await fetch(`${url}/v1/generate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ instance: 'mock-fast', prompt: '你好' }),
    });
    const body = await res.json();
    assert.equal(res.status, 200);
    assert.match(body.text, /\[mock:mock-1\]/);
    assert.equal(body.trace.instance, 'mock-fast');
  } finally {
    await new Promise((done) => server.close(done));
  }
});
