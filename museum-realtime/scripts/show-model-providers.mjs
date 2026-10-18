#!/usr/bin/env node
/**
 * 列出声明式 provider 注册表（`npm run providers`）。
 *
 * 只读：不发起任何网络请求，不打印密钥，只报告"环境变量是否存在"。
 * 退出码：0 正常；2 注册表校验失败。
 */

import { loadRegistry, ModelGatewayError } from '../src/gateway/registry.js';
import { createModelGateway } from '../src/gateway/model-gateway.js';

const asJson = process.argv.includes('--json');

let registry;
try {
  registry = loadRegistry();
} catch (err) {
  if (err instanceof ModelGatewayError) {
    console.error(`✗ ${err.code}: ${err.message}`);
    process.exit(2);
  }
  throw err;
}

const gateway = createModelGateway({ registry });
const rows = gateway.listInstances();

if (asJson) {
  console.log(JSON.stringify({ fingerprint: gateway.fingerprint(), default: registry.default, instances: rows }, null, 2));
  process.exit(0);
}

/** 中日韩字符按 2 列宽计算，保证等宽终端下对齐 */
const width = (s) => [...String(s)].reduce((n, ch) => n + (/[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/.test(ch) ? 2 : 1), 0);
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - width(s)));
const env = process.env;

console.log(`provider 注册表 v${registry.version}  指纹 ${gateway.fingerprint()}`);
console.log(`默认实例：${registry.default ?? '(未设，必须显式指定)'}`);
console.log('');
console.log(`${pad('实例', 20)}${pad('方言', 12)}${pad('能力', 36)}${pad('密钥', 22)}故障转移`);
console.log('-'.repeat(104));
for (const r of rows) {
  const p = registry.providers[r.id];
  const keyState = r.requires_key
    ? (env[p.api_key_env] ? `✓ ${p.api_key_env}` : `✗ ${p.api_key_env}`)
    : '免密钥';
  const def = r.is_default ? ' ★' : '';
  console.log(`${pad(r.id + def, 20)}${pad(r.dialect, 12)}${pad(r.capabilities.join(','), 36)}${pad(keyState, 22)}${r.failover.join(' → ') || '—'}`);
}
console.log('');
console.log('说明：密钥只从环境变量读取，配置文件内不得出现明文；缺密钥时调用会显式报 credential_missing，不会静默换 provider。');
