/**
 * 部署档位解析与适配器装配（契约：contracts/deployment-profile.schema.json）。
 *
 * 上位依据：17.算力架构与设备适配方案 §4.1（引擎映射）/ §8.3.3（运行时改造）。
 *
 * 三条不可让步的行为（§8.3.3 / §8.3.4 #3）：
 *  1. **缺档位 / 字段非法 → 显式抛错**，绝不返回默认档 —— 静默回退会掩盖部署错误，是最危险的一类 bug；
 *  2. **引擎与档位必须落在 §4.1 映射表内** —— 野生引擎组合一律拒收，防止档位口径在实现里漂移；
 *  3. **experience_delta 必须完整覆盖 16 个体验轴** —— 从机制上杜绝「悄悄降画质」「悄悄关掉灯光联动」。
 *
 * 换档位只改配置（config/deployment-profiles/*.json），不改编排层与业务代码。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validate } from '../contract/validate.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DIR = path.resolve(HERE, '../../config/deployment-profiles');
const SCHEMA_PATH = path.resolve(HERE, '../../contracts/deployment-profile.schema.json');

/** 档位封闭集（§1.2 四档）—— 不允许出现第五档 */
export const PROFILE_IDS = Object.freeze(['DP-A', 'DP-B', 'DP-C', 'DP-D']);

/** 体验轴封闭集：18 号 V1–V5 + A1–A4，19 号 E1–E7，共 16 轴 */
export const EXPERIENCE_AXES = Object.freeze([
  'V1', 'V2', 'V3', 'V4', 'V5',
  'A1', 'A2', 'A3', 'A4',
  'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7',
]);

/** 口型引擎封闭集（§4.1 映射表 + 纯 CPU 降级） */
export const LIP_SYNC_ENGINES = Object.freeze([
  'soulx-flashhead-lite',
  'musetalk-15-mlx',
  'cloud-saas',
  'viseme-fallback',
]);

/** §4.1 映射表：档位 → 允许的口型引擎。DP-C 允许纯 CPU 降级档。 */
export const ALLOWED_LIP_SYNC = Object.freeze({
  'DP-A': Object.freeze(['soulx-flashhead-lite']),
  'DP-B': Object.freeze(['musetalk-15-mlx']),
  'DP-C': Object.freeze(['soulx-flashhead-lite', 'viseme-fallback']),
  'DP-D': Object.freeze(['cloud-saas']),
});

/** 基准档（experience_delta 的参照档，§8.3.2） */
export const BASELINE_PROFILE_ID = 'DP-A';

/** 装配清单：真实适配器 → 无引擎环境下的 Mock 对照（切换点位置固定） */
const CHAIN_BY_KEY = Object.freeze({
  'DP-A': Object.freeze({
    asr: ['funasr-local', 'mock-asr'],
    tts: ['cosyvoice2-local', 'mock-tts'],
    llm: ['cloud-llm', 'mock-agent'],
    lip_sync: ['soulx-flashhead-lite', 'mock-avatar'],
    presenter: ['local-fullscreen', 'mock-avatar'],
    facility: ['facility-gateway-local', 'mock-facility'],
  }),
  'DP-B': Object.freeze({
    asr: ['whisper-mlx', 'mock-asr'],
    tts: ['cloud-tts', 'mock-tts'],
    llm: ['cloud-llm', 'mock-agent'],
    lip_sync: ['musetalk-15-mlx', 'mock-avatar'],
    presenter: ['local-fullscreen', 'mock-avatar'],
    facility: ['facility-gateway-local', 'mock-facility'],
  }),
  'DP-C': Object.freeze({
    asr: ['funasr-edge', 'mock-asr'],
    tts: ['cosyvoice2-edge', 'mock-tts'],
    llm: ['cloud-llm', 'mock-agent'],
    lip_sync: ['soulx-flashhead-lite', 'mock-avatar'],
    presenter: ['browser-video', 'mock-avatar'],
    facility: ['facility-gateway-edge', 'mock-facility'],
  }),
  'DP-C:viseme-fallback': Object.freeze({
    asr: ['funasr-edge-cpu', 'mock-asr'],
    tts: ['cloud-tts', 'mock-tts'],
    llm: ['cloud-llm', 'mock-agent'],
    lip_sync: ['viseme-fallback', 'mock-avatar'],
    presenter: ['browser-video', 'mock-avatar'],
    facility: ['facility-gateway-edge', 'mock-facility'],
  }),
  'DP-D': Object.freeze({
    asr: ['cloud-asr', 'mock-asr'],
    tts: ['cloud-tts', 'mock-tts'],
    llm: ['cloud-llm', 'mock-agent'],
    lip_sync: ['cloud-saas', 'mock-avatar'],
    presenter: ['browser-video', 'mock-avatar'],
    facility: ['none', 'mock-facility'],
  }),
});

/** 部署档位相关错误。code 是稳定标识，供上层判断与日志聚合。 */
export class DeploymentProfileError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'DeploymentProfileError';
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
 * 校验一份档位配置（Schema + 跨字段规则）。
 * @param {object} raw
 * @param {{instanceId?:string}} [opts]
 * @returns {object} 原样返回（未做拷贝）
 */
export function validateProfile(raw, { instanceId = '(inline)' } = {}) {
  const errors = validate(raw, loadSchema(), `$${instanceId === '(inline)' ? '' : `[${instanceId}]`}`, []);
  if (errors.length > 0) {
    throw new DeploymentProfileError('profile_invalid', `档位 ${instanceId} 不符合 deployment-profile 契约：\n  - ${errors.join('\n  - ')}`, {
      instanceId, errors,
    });
  }

  // ① 体验轴：必须恰好覆盖 16 轴，且不重复（Schema 只能约束条数，不能约束唯一性）
  const seen = new Set();
  const dup = [];
  for (const item of raw.experience_delta) {
    if (seen.has(item.axis)) dup.push(item.axis);
    seen.add(item.axis);
  }
  const missing = EXPERIENCE_AXES.filter((a) => !seen.has(a));
  if (dup.length > 0 || missing.length > 0) {
    throw new DeploymentProfileError('experience_delta_incomplete',
      `档位 ${instanceId} 的 experience_delta 未完整覆盖 16 轴` +
      `（重复 ${dup.join(',') || '无'}；缺失 ${missing.join(',') || '无'}）—— ` +
      '完整性是「不得悄悄降级」的机制保障（17 §8.3.2 硬约束 2）。',
      { instanceId, duplicates: dup, missing });
  }

  // ② 非 full 必须写清差在哪（不能只标记不解释）
  const silent = raw.experience_delta.filter((i) => i.expected !== 'full' && !i.note);
  if (silent.length > 0) {
    throw new DeploymentProfileError('experience_delta_undocumented',
      `档位 ${instanceId} 的 ${silent.map((i) => i.axis).join(',')} 标为非 full 但未写 note —— ` +
      '降级必须明示（17 §10.2 红线 2）。', { instanceId, axes: silent.map((i) => i.axis) });
  }

  // ③ 基准档：只能是 DP-A，且必须全 full（基准档若有差异，delta 就失去参照意义）
  if (raw.delta_base !== BASELINE_PROFILE_ID) {
    throw new DeploymentProfileError('delta_base_unsupported',
      `档位 ${instanceId} 的 delta_base=${raw.delta_base}，本项目只支持以 ${BASELINE_PROFILE_ID} 为基准档。`,
      { instanceId, delta_base: raw.delta_base });
  }
  if (raw.profile_id === BASELINE_PROFILE_ID) {
    const nonFull = raw.experience_delta.filter((i) => i.expected !== 'full').map((i) => i.axis);
    if (nonFull.length > 0) {
      throw new DeploymentProfileError('baseline_must_be_full',
        `档位 ${instanceId} 是基准档 ${BASELINE_PROFILE_ID}，但 ${nonFull.join(',')} 不是 full。`,
        { instanceId, axes: nonFull });
    }
  }

  // ④ §4.1 映射表：档位与引擎必须成对出现（防野生引擎组合）
  const allowed = ALLOWED_LIP_SYNC[raw.profile_id] || [];
  if (!allowed.includes(raw.lip_sync_engine)) {
    throw new DeploymentProfileError('lip_sync_engine_not_allowed',
      `档位 ${raw.profile_id} 不允许使用口型引擎 ${raw.lip_sync_engine}（§4.1 允许：${allowed.join(' / ')}）。` +
      '若确需新增引擎，须先改契约与 §4.1 映射表，不得在配置里绕过。',
      { instanceId, profile_id: raw.profile_id, lip_sync_engine: raw.lip_sync_engine, allowed });
  }

  // ⑤ 无本机服务端时，显存与 OS 要求必须清空（否则契约自相矛盾）
  const edge = raw.edge_requirements;
  if (!edge.present && (edge.vram_gb_min !== 0 || edge.os.length !== 0)) {
    throw new DeploymentProfileError('edge_requirements_contradictory',
      `档位 ${instanceId} 声明 edge_requirements.present=false，但 vram_gb_min=${edge.vram_gb_min}、os=[${edge.os}] 非空。`,
      { instanceId });
  }

  // ⑥ 同机部署时，终端与服务端 OS 必须有交集
  if (edge.present && edge.same_machine) {
    const shared = raw.terminal_requirements.os.filter((o) => edge.os.includes(o));
    if (shared.length === 0) {
      throw new DeploymentProfileError('os_mismatch',
        `档位 ${instanceId} 声明同机部署，但终端 os=[${raw.terminal_requirements.os}] 与服务端 os=[${edge.os}] 无交集。`,
        { instanceId });
    }
  }

  // ⑦ 无网络跳 ⇔ 链路质量 not-applicable（两者不一致说明时延预算被写错）
  const net = raw.network;
  const noHop = net.network_hop_ms_budget === 0;
  if (noHop !== (net.lan_quality === 'not-applicable')) {
    throw new DeploymentProfileError('network_budget_inconsistent',
      `档位 ${instanceId} 的 lan_quality=${net.lan_quality} 与 network_hop_ms_budget=${net.network_hop_ms_budget} 不自洽：` +
      'not-applicable 必配 0，有网络跳则必须给出非 0 预算。', { instanceId });
  }

  return raw;
}

/** 列出配置目录中的全部档位实例（instance_id = 文件名去扩展名） */
export function listProfiles({ dir = DEFAULT_DIR } = {}) {
  if (!fs.existsSync(dir)) {
    throw new DeploymentProfileError('profile_dir_missing', `档位配置目录不存在：${dir}`, { dir });
  }
  return fs.readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => {
      const instanceId = f.replace(/\.json$/, '');
      const raw = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return validateProfile(raw, { instanceId });
    });
}

/**
 * 按实例名解析档位。**不存在则抛错，绝不回退到默认档。**
 * @param {string} instanceId 例如 'DP-A' / 'DP-C-cpu'
 */
export function loadProfile(instanceId, { dir = DEFAULT_DIR } = {}) {
  if (instanceId === undefined || instanceId === null || instanceId === '') {
    throw new DeploymentProfileError('profile_not_found',
      '未指定部署档位。本项目严禁静默回退到默认档：请显式传入 DP-A / DP-B / DP-C / DP-D（或配置实例名，如 DP-C-cpu）。',
      { instanceId: instanceId ?? null });
  }
  const safe = String(instanceId);
  if (!/^[A-Za-z0-9_-]+$/.test(safe)) {
    throw new DeploymentProfileError('profile_not_found', `档位实例名非法：${safe}`, { instanceId: safe });
  }
  const file = path.join(dir, `${safe}.json`);
  if (!fs.existsSync(file)) {
    const known = fs.existsSync(dir)
      ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, ''))
      : [];
    throw new DeploymentProfileError('profile_not_found',
      `未找到部署档位 ${safe}（已配置：${known.join(', ') || '无'}）。`, { instanceId: safe, known });
  }
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  return validateProfile(raw, { instanceId: safe });
}

/**
 * 装配该档位的适配器清单（真实引擎 → Mock 对照）。
 * 只返回描述符，不实例化引擎 —— Mock 先行（W1）与真实引擎（D0 之后）共用同一位置。
 */
export function assembleAdapters(profile, { instanceId = profile?.profile_id } = {}) {
  if (!profile || typeof profile !== 'object') {
    throw new DeploymentProfileError('profile_not_found', '装配需要一份已校验的档位配置，收到空值。', { instanceId });
  }
  const key = profile.lip_sync_engine === 'viseme-fallback' ? `${profile.profile_id}:viseme-fallback` : profile.profile_id;
  const chain = CHAIN_BY_KEY[key];
  if (!chain) {
    throw new DeploymentProfileError('assembly_unsupported',
      `档位组合 ${key} 没有装配清单 —— 新增档位/引擎时必须同步补 CHAIN_BY_KEY 与 §4.1 映射表。`,
      { instanceId, key });
  }
  const r = profile.terminal_requirements;
  const e = profile.edge_requirements;
  return Object.freeze({
    instance_id: instanceId,
    profile_id: profile.profile_id,
    display_name: profile.display_name,
    chain: Object.freeze(Object.fromEntries(
      Object.entries(chain).map(([slot, [real, mock]]) => [slot, Object.freeze({ real, mock })]))),
    concurrency_max: profile.concurrency_max,
    network_hop_ms_budget: profile.network.network_hop_ms_budget,
    terminal: Object.freeze({ os: [...r.os], ram_gb_min: r.ram_gb_min, browser: r.browser, requires_local_gpu: r.requires_local_gpu }),
    edge: Object.freeze({ present: e.present, same_machine: e.same_machine, vram_gb_min: e.vram_gb_min, os: [...e.os] }),
    experience_delta: Object.freeze({
      full: profile.experience_delta.filter((i) => i.expected === 'full').map((i) => i.axis),
      degraded: profile.experience_delta.filter((i) => i.expected === 'degraded').map((i) => i.axis),
      absent: profile.experience_delta.filter((i) => i.expected === 'absent').map((i) => i.axis),
    }),
  });
}

/** 一步到位：解析 + 装配。任一步失败都抛 DeploymentProfileError。 */
export function resolveDeployment(instanceId, { dir = DEFAULT_DIR } = {}) {
  const profile = loadProfile(instanceId, { dir });
  return assembleAdapters(profile, { instanceId });
}
