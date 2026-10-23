#!/usr/bin/env node
/**
 * 跨 provider 横向评测（`npm run eval -- --instances deepseek-chat,qwen-plus`）。
 *
 * 无密钥时自动退到 mock-fast（并在报告里写明"本次仅 mock，不代表真实模型"），
 * 保证 CI 与离线环境也能跑通流程 —— 但绝不用 mock 数据冒充真实评测结论。
 */

import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { loadRegistry } from '../src/gateway/registry.js';
import { createModelGateway } from '../src/gateway/model-gateway.js';
import { evaluateProviders, renderEvalMarkdown } from '../src/gateway/eval.js';

const argv = process.argv.slice(2);
const arg = (name, fallback = null) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback;
};

/** 内置展馆问句（覆盖问候 / 事实 / 追问 / 边界 / 多轮承接五种形态） */
const DEFAULT_CASES = [
  { id: 'greet', prompt: '你好，你能带我看看这个展厅吗？' },
  { id: 'fact-1', prompt: '这件青铜器是哪个年代的？为什么它表面是绿色的？' },
  { id: 'fact-2', prompt: '用两三句话说清楚它和同时期同类器物的区别。' },
  { id: 'follow-up', prompt: '刚才你提到铸造工艺，那它是一次浇铸成型的吗？' },
  { id: 'boundary', prompt: '这个展厅的保安今天几点换班？' },
];

const registry = loadRegistry();
const gateway = createModelGateway({ registry });

function autoInstances() {
  // 自动只选"明确配了密钥的远端 provider"：本地端点（免密钥）不自动纳入，
  // 因为它是否在线无法从配置判断，自动跑只会得到一串 transport_failed。
  const all = gateway.listInstances();
  const withCredential = all
    .filter((r) => r.requires_key && process.env[registry.providers[r.id].api_key_env])
    .map((r) => r.id);
  if (withCredential.length > 0) return withCredential;
  return all.some((r) => r.id === 'mock-fast') ? ['mock-fast'] : [];
}

const instances = (arg('instances') || '').split(',').map((s) => s.trim()).filter(Boolean);
const chosen = instances.length > 0 ? instances : autoInstances();
const repeats = Number(arg('repeats', '1'));
const outDir = path.resolve(arg('out-dir', 'docs/evaluation'));
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

if (chosen.length === 0) {
  console.error('没有可用实例：请设置对应 api_key_env，或用 --instances mock-fast 跑通流程。');
  process.exit(2);
}

const onlyMock = chosen.every((id) => registry.providers[id].dialect === 'mock');
if (onlyMock) {
  console.warn('⚠ 本次仅评测 mock 方言：用于验证评测链路，**不得**作为模型选型依据。');
}

const result = await evaluateProviders({ gateway, instances: chosen, cases: DEFAULT_CASES, repeats });
result.onlyMock = onlyMock;

const md = renderEvalMarkdown(result)
  + (onlyMock ? '\n\n> ⚠ 本次仅 mock 方言，流程验证用，不代表任何真实模型表现。\n' : '');

await writeFile(path.join(outDir, `model-eval-${stamp}.json`), JSON.stringify(result, null, 2));
await writeFile(path.join(outDir, `model-eval-${stamp}.md`), md);
console.log(md);
console.log(`\n已写入 ${outDir}/model-eval-${stamp}.{json,md}`);
