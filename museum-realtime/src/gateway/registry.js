/**
 * 声明式 provider 注册表（配置级 schema，不属 A 区冻结契约集）。
 *
 * 上位依据：08 §二十九 Model Gateway / §三十 Model Adapter（首版至少
 * OpenAI-compatible、Qwen-compatible、Local OpenAI-compatible）。
 *
 * 三条不可让步的行为（与 deployment-profile 同一条纪律）：
 *  1. **没有隐式默认**：`default: null` 时必须显式指定实例，绝不"随便挑一个"跑起来；
 *  2. **故障转移必须预先声明**：未写进 `failover` 的实例绝不自动切换，切换时强制发事件；
 *  3. **凭据缺失 / 方言未知 / 能力不支持 → 显式抛错**，不允许降级成"看起来成功了"。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '../contract/validate.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = path.resolve(HERE, '../../config/model-providers.json');
const SCHEMA_PATH = path.resolve(HERE, '../../config/model-providers.schema.json');

/** 方言封闭集（08 §三十） */
export const DIALECTS = Object.freeze(['openai', 'dashscope', 'mock']);

/** 能力封闭集（08 §二十九） */
export const CAPABILITIES = Object.freeze(['generate', 'stream', 'embed', 'rerank', 'vision']);

/** 回环地址视为本地部署，不强制要密钥 */
const LOOPBACK = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?/;

export class ModelGatewayError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ModelGatewayError';
    this.code = code;
    this.details = details;
  }
}

let _schemaCache = null;
function loadSchema() {
  if (!_schemaCache) _schemaCache = JSON.parse(fs.readFileSync(SCHEMA_PATH, 'utf8'));
  return _schemaCache;
}

/**
 * 校验并冻结一份注册表。
 * @param {object} raw
 * @returns {Readonly<object>}
 */
export function validateRegistry(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ModelGatewayError('registry_invalid', '注册表必须是对象。', { got: typeof raw });
  }

  const errors = validate(raw, loadSchema(), '$', []);
  if (errors.length > 0) {
    throw new ModelGatewayError('registry_invalid',
      `provider 注册表不符合 schema：\n  - ${errors.join('\n  - ')}`, { errors });
  }

  const ids = Object.keys(raw.providers);

  // ① 默认实例必须存在（null = 显式指定，是合法状态）
  if (raw.default !== null && raw.default !== undefined && !ids.includes(raw.default)) {
    throw new ModelGatewayError('default_not_found',
      `default=${raw.default} 不在 providers 内（现有：${ids.join(' / ')}）。`, { default: raw.default });
  }

  for (const [id, p] of Object.entries(raw.providers)) {
    // ② 非 mock 必须有 base_url
    if (p.dialect !== 'mock' && !p.base_url) {
      throw new ModelGatewayError('base_url_missing',
        `provider ${id} 的 dialect=${p.dialect}，必须提供 base_url。`, { id });
    }
    // ③ 远端 provider 必须有密钥来源（本地回环除外）——避免"能跑但每次都 401"
    if (p.dialect !== 'mock' && !LOOPBACK.test(p.base_url || '') && !p.api_key_env) {
      throw new ModelGatewayError('credential_source_missing',
        `provider ${id} 指向远端 ${p.base_url}，但未声明 api_key_env —— ` +
        '密钥只从环境变量读，配置文件内不得出现明文。', { id });
    }
    // ④ 能力声明不得重复
    const dup = p.capabilities.filter((c, i) => p.capabilities.indexOf(c) !== i);
    if (dup.length > 0) {
      throw new ModelGatewayError('capability_duplicated',
        `provider ${id} 的 capabilities 重复：${dup.join(',')}。`, { id, duplicated: dup });
    }
    // ⑤ stream 能力在 dashscope/openai 下都要求 stream 与 generate 成对（本实现不支持"只流式不生成"）
    if (p.capabilities.includes('stream') && !p.capabilities.includes('generate')) {
      throw new ModelGatewayError('capability_inconsistent',
        `provider ${id} 声明了 stream 但没有 generate —— 两者必须成对声明。`, { id });
    }
  }

  // ⑥ failover：目标必须存在、不得自指、不得成环
  const failover = raw.failover || {};
  for (const [src, targets] of Object.entries(failover)) {
    if (!ids.includes(src)) {
      throw new ModelGatewayError('failover_source_not_found',
        `failover 的源实例 ${src} 不存在。`, { src });
    }
    for (const t of targets) {
      if (!ids.includes(t)) {
        throw new ModelGatewayError('failover_target_not_found',
          `failover ${src} → ${t}：目标不存在。`, { src, target: t });
      }
      if (t === src) {
        throw new ModelGatewayError('failover_self_reference',
          `failover ${src} 指向自己。`, { src });
      }
    }
  }
  detectCycles(failover);

  return Object.freeze({
    version: raw.version,
    default: raw.default ?? null,
    failover: Object.freeze(Object.fromEntries(
      Object.entries(failover).map(([k, v]) => [k, Object.freeze([...v])]),
    )),
    providers: Object.freeze(Object.fromEntries(
      Object.entries(raw.providers).map(([id, p]) => [id, Object.freeze({ id, ...p })]),
    )),
  });
}

function detectCycles(failover) {
  const visiting = new Set();
  const done = new Set();
  const walk = (id, trail) => {
    if (done.has(id)) return;
    if (visiting.has(id)) {
      throw new ModelGatewayError('failover_cycle',
        `failover 成环：${[...trail, id].join(' → ')}。`, { trail: [...trail, id] });
    }
    visiting.add(id);
    for (const t of failover[id] || []) walk(t, [...trail, id]);
    visiting.delete(id);
    done.add(id);
  };
  for (const id of Object.keys(failover)) walk(id, []);
}

/**
 * 读取注册表文件。
 * @param {{filePath?:string, fsImpl?:object}} [opts]
 */
export function loadRegistry({ filePath = DEFAULT_PATH } = {}) {
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch (err) {
    throw new ModelGatewayError('registry_unreadable',
      `无法读取 provider 注册表 ${filePath}：${err.message}`, { filePath });
  }
  return validateRegistry(raw);
}

/**
 * 解析某实例的运行态（模型名、密钥、超时）。
 * 密钥在**调用时**解析，便于轮换与测试注入。
 */
export function resolveInstance(registry, instanceId, { env = process.env } = {}) {
  const id = instanceId ?? registry.default;
  if (!id) {
    throw new ModelGatewayError('instance_unspecified',
      '注册表 default=null，必须显式指定 instance —— 本项目不允许隐式挑选 provider。');
  }
  const p = registry.providers[id];
  if (!p) {
    throw new ModelGatewayError('provider_not_found',
      `provider ${id} 不存在（现有：${Object.keys(registry.providers).join(' / ')}）。`, { id });
  }

  const model = p.model_env ? env[p.model_env] : p.model;
  if (!model) {
    throw new ModelGatewayError('model_unresolved',
      `provider ${id} 的模型名依赖环境变量 ${p.model_env}，但未设置。`, { id, model_env: p.model_env });
  }

  let apiKey = null;
  if (p.api_key_env) {
    apiKey = env[p.api_key_env] || null;
    if (!apiKey) {
      throw new ModelGatewayError('credential_missing',
        `provider ${id} 需要环境变量 ${p.api_key_env}，当前为空 —— ` +
        '不静默降级到其他 provider，请先配置密钥或在注册表里显式改 default。', { id, api_key_env: p.api_key_env });
    }
  }

  return {
    id,
    dialect: p.dialect,
    baseUrl: p.base_url ?? null,
    model,
    apiKey,
    capabilities: p.capabilities,
    timeoutMs: p.timeout_ms ?? 20000,
    maxRetries: p.max_retries ?? 0,
    tags: p.tags ?? {},
    failoverTargets: registry.failover[id] ?? [],
  };
}

/** 断言某实例具备某能力，否则显式报错（能力门禁） */
export function assertCapability(instance, cap) {
  if (!instance.capabilities.includes(cap)) {
    throw new ModelGatewayError('capability_unsupported',
      `provider ${instance.id} 不具备 ${cap} 能力（已声明：${instance.capabilities.join(',')}）。`,
      { id: instance.id, capability: cap, declared: instance.capabilities });
  }
}
