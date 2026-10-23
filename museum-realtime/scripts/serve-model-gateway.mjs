#!/usr/bin/env node
/**
 * 启动 Model Gateway 本机 HTTP 桥。
 *
 *   npm run gateway:serve                      # 127.0.0.1:8099，无令牌（仅本机可连）
 *   DEEPSEEK_API_KEY=sk-xxx npm run gateway:serve
 *   MODEL_GATEWAY_TOKEN=xxx npm run gateway:serve -- --host 0.0.0.0 --port 8099
 *
 * 只打印「哪个实例配了密钥」，**不打印密钥本身**。
 */

import process from 'node:process';

import { loadRegistry } from '../src/gateway/registry.js';
import { createModelGateway } from '../src/gateway/model-gateway.js';
import { startGatewayServer } from '../src/gateway/server.js';

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const host = arg('host', process.env.MODEL_GATEWAY_HOST || '127.0.0.1');
const port = Number(arg('port', process.env.MODEL_GATEWAY_PORT || 8099));
const token = process.env.MODEL_GATEWAY_TOKEN || '';
const guideInstance = process.env.GUIDE_LLM_INSTANCE || 'deepseek-chat';

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  console.error(`端口非法：${port}`);
  process.exit(2);
}

const registry = loadRegistry();
const gateway = createModelGateway({
  registry,
  onEvent: (type, payload) => {
    if (type === 'call') return; // 成功调用由 server 的 logger 汇总，避免重复
    console.error(JSON.stringify({ at: new Date().toISOString(), event: type, ...payload }));
  },
});

const provider = registry.providers[guideInstance];
if (!provider) {
  console.error(`注册表里没有实例 ${guideInstance} —— 请检查 config/model-providers.json。`);
  process.exit(2);
}
const keyReady = !provider.api_key_env || Boolean(process.env[provider.api_key_env]);

console.error(
  [
    'Model Gateway bridge',
    `  监听      http://${host}:${port}`,
    `  鉴权      ${token ? 'Bearer token（已启用）' : '无（仅允许回环绑定）'}`,
    `  默认实例  ${registry.default ?? '(未设，必须显式传 instance)'}`,
    `  导览实例  ${guideInstance} → ${provider.model} [${provider.dialect}]`,
    `  密钥      ${keyReady ? `${provider.api_key_env} 已配置` : `${provider.api_key_env} 未配置（调用会返回 credential_missing）`}`,
    `  配置指纹  ${gateway.fingerprint()}`,
  ].join('\n'),
);

const { url } = await startGatewayServer({
  gateway,
  host,
  port,
  token,
  logger: (event, payload) => {
    if (event === 'generate') {
      console.error(
        JSON.stringify({ at: new Date().toISOString(), event, ...payload }),
      );
    }
  },
});

console.error(`\n就绪：POST ${url}/v1/generate   GET ${url}/v1/instances   GET ${url}/healthz\n`);

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    console.error(`\n收到 ${signal}，关闭桥。`);
    process.exit(0);
  });
}
