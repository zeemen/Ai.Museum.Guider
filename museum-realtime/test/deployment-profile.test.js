/**
 * 部署档位契约与解析器测试。
 *
 * 对应 17.算力架构与设备适配方案 §8.3.4 四条验收：
 *   1. Schema 正 / 反例（4 档合法例 + 「第五档」「野生引擎」「缺 experience_delta」）
 *   2. 全档位可装配（装配结果与 §4.1 映射表逐条一致）
 *   3. 反静默回退（非法 / 缺失档位必须抛错）
 *   4. 契约测试扩展且现有用例不回归（由 npm test 全量体现）
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isValid } from '../src/contract/validate.js';
import {
  PROFILE_IDS, EXPERIENCE_AXES, LIP_SYNC_ENGINES, ALLOWED_LIP_SYNC, BASELINE_PROFILE_ID,
  DeploymentProfileError, validateProfile, listProfiles, loadProfile, assembleAdapters, resolveDeployment,
} from '../src/runtime/deployment-profile.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SCHEMA_PATH = path.join(ROOT, 'contracts', 'deployment-profile.schema.json');
const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8'));
const PROFILES_DIR = path.join(ROOT, 'config', 'deployment-profiles');

const loadFixture = (id) => JSON.parse(readFileSync(path.join(PROFILES_DIR, `${id}.json`), 'utf8'));
const clone = (o) => structuredClone(o);
const expectCode = (fn, code) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof DeploymentProfileError, `应抛 DeploymentProfileError，实际 ${err?.name}: ${err?.message}`);
    assert.equal(err.code, code, `错误码应为 ${code}，实际 ${err.code}（${err.message}）`);
    return err;
  }
  assert.fail(`应抛错误 ${code}，但未抛`);
};

// ── 0. 契约文件自身 ────────────────────────────────────────────
test('deployment-profile 契约是合法 JSON Schema 且登记了 $id / title', () => {
  assert.match(schema.$id, /deployment-profile\.schema\.json$/);
  assert.equal(schema.title, 'Deployment Profile');
  assert.equal(schema.additionalProperties, false);
  // 三条硬约束必须在 Schema 层就写死
  assert.deepEqual(schema.properties.profile_id.enum, [...PROFILE_IDS]);
  assert.deepEqual(schema.properties.lip_sync_engine.enum, [...LIP_SYNC_ENGINES]);
  assert.ok(schema.required.includes('experience_delta'), 'experience_delta 必须是必填');
  assert.equal(schema.properties.experience_delta.minItems, EXPERIENCE_AXES.length);
  assert.equal(schema.properties.experience_delta.maxItems, EXPERIENCE_AXES.length);
  assert.deepEqual(schema.properties.experience_delta.items.properties.axis.enum, [...EXPERIENCE_AXES]);
});

test('体验轴集合与 18/19 号文档口径一致（5 视觉 + 4 听觉 + 7 子系统 = 16）', () => {
  assert.equal(EXPERIENCE_AXES.length, 16);
  assert.deepEqual([...EXPERIENCE_AXES], [
    'V1', 'V2', 'V3', 'V4', 'V5', 'A1', 'A2', 'A3', 'A4',
    'E1', 'E2', 'E3', 'E4', 'E5', 'E6', 'E7',
  ]);
});

// ── 1. 正例：仓库内每份配置都能通过校验 ─────────────────────────
test('仓库内全部档位配置均为合法例（4 档 + DP-C 纯 CPU 变体）', () => {
  const profiles = listProfiles();
  const ids = profiles.map((p) => p.profile_id);
  for (const id of PROFILE_IDS) assert.ok(ids.includes(id), `缺少档位 ${id}`);
  const instances = profiles.map((p) => `${p.profile_id}:${p.lip_sync_engine}`);
  assert.ok(instances.includes('DP-C:viseme-fallback'), '应存在 DP-C 的纯 CPU 降级实例');

  for (const p of profiles) {
    assert.ok(PROFILE_IDS.includes(p.profile_id));
    assert.ok(p.experience_delta.length === 16);
    assert.equal(p.delta_base, BASELINE_PROFILE_ID);
    // Schema 独立复核一遍（不经解析器的跨字段规则）
    assert.deepEqual(isValid(p, schema).errors, [], `${p.profile_id} 未通过 Schema`);
  }
});

test('基准档 DP-A 的 16 轴全为 full', () => {
  const a = loadProfile('DP-A');
  assert.equal(a.profile_id, BASELINE_PROFILE_ID);
  assert.deepEqual(a.experience_delta.filter((i) => i.expected !== 'full'), []);
});

test('DP-B 明确声明 V2（嘴形）降级并给出实测依据', () => {
  const b = loadProfile('DP-B');
  const v2 = b.experience_delta.find((i) => i.axis === 'V2');
  assert.equal(v2.expected, 'degraded');
  assert.match(v2.note, /256|牙齿|唇形|D0-B/);
});

// ── 2. 反例 ──────────────────────────────────────────────────
test('反例：第五档被拒（profile_id 封闭枚举）', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.profile_id = 'DP-E';
  expectCode(() => validateProfile(bad), 'profile_invalid');
});

test('反例：野生引擎被拒（lip_sync_engine 封闭枚举）', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.lip_sync_engine = 'gpt-sovits-talking-head';
  expectCode(() => validateProfile(bad), 'profile_invalid');
});

test('反例：引擎与档位不匹配被拒（DP-B 配 SoulX）', () => {
  const bad = clone(loadFixture('DP-B'));
  bad.lip_sync_engine = 'soulx-flashhead-lite';
  const err = expectCode(() => validateProfile(bad), 'lip_sync_engine_not_allowed');
  assert.deepEqual(err.details.allowed, [...ALLOWED_LIP_SYNC['DP-B']]);
});

test('反例：缺 experience_delta 被拒', () => {
  const bad = clone(loadFixture('DP-A'));
  delete bad.experience_delta;
  expectCode(() => validateProfile(bad), 'profile_invalid');
});

test('反例：experience_delta 少一个轴被拒', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.experience_delta = bad.experience_delta.filter((i) => i.axis !== 'E3');
  expectCode(() => validateProfile(bad), 'profile_invalid');
});

test('反例：experience_delta 轴重复被拒', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.experience_delta[15] = { axis: 'V1', expected: 'full' };
  const err = expectCode(() => validateProfile(bad), 'experience_delta_incomplete');
  assert.deepEqual(err.details.duplicates, ['V1']);
  assert.ok(err.details.missing.includes('E7'));
});

test('反例：标了 degraded 却不写 note 被拒（降级必须明示）', () => {
  const bad = clone(loadFixture('DP-B'));
  delete bad.experience_delta.find((i) => i.axis === 'V2').note;
  const err = expectCode(() => validateProfile(bad), 'experience_delta_undocumented');
  assert.deepEqual(err.details.axes, ['V2']);
});

test('反例：基准档出现降级被拒（delta 会失去参照意义）', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.experience_delta[1] = { axis: 'V2', expected: 'degraded', note: '偷降却被写成基准档' };
  const err = expectCode(() => validateProfile(bad), 'baseline_must_be_full');
  assert.deepEqual(err.details.axes, ['V2']);
});

test('反例：delta_base 指向非 DP-A 被拒', () => {
  const bad = clone(loadFixture('DP-B'));
  bad.delta_base = 'DP-B';
  expectCode(() => validateProfile(bad), 'delta_base_unsupported');
});

test('反例：声明无本机服务端却要求显存被拒', () => {
  const bad = clone(loadFixture('DP-D'));
  bad.edge_requirements.vram_gb_min = 8;
  expectCode(() => validateProfile(bad), 'edge_requirements_contradictory');
});

test('反例：同机部署但两端 OS 无交集被拒', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.terminal_requirements.os = ['macos'];
  expectCode(() => validateProfile(bad), 'os_mismatch');
});

test('反例：网络预算与链路质量不自洽被拒', () => {
  const bad = clone(loadFixture('DP-C'));
  bad.network.network_hop_ms_budget = 0;
  expectCode(() => validateProfile(bad), 'network_budget_inconsistent');
});

test('反例：出现未声明字段被拒（additionalProperties=false）', () => {
  const bad = clone(loadFixture('DP-A'));
  bad.gpu_model = 'RTX 4090';
  expectCode(() => validateProfile(bad), 'profile_invalid');
});

// ── 3. 全档位可装配，且与 §4.1 映射表逐条一致 ────────────────────
test('§4.1 映射表：档位 → 允许引擎的静态表本身封闭且覆盖四档', () => {
  assert.deepEqual(Object.keys(ALLOWED_LIP_SYNC).sort(), [...PROFILE_IDS].sort());
  for (const [pid, engines] of Object.entries(ALLOWED_LIP_SYNC)) {
    for (const e of engines) assert.ok(LIP_SYNC_ENGINES.includes(e), `${pid} 列了未登记的引擎 ${e}`);
  }
});

test('全档位可装配：每档都能装出完整适配器集合，lip_sync 槽与档位配置一致', () => {
  const SLOTS = ['asr', 'tts', 'llm', 'lip_sync', 'presenter', 'facility'];
  for (const profile of listProfiles()) {
    const inst = profile.profile_id === 'DP-C' && profile.lip_sync_engine === 'viseme-fallback' ? 'DP-C-cpu' : profile.profile_id;
    const manifest = assembleAdapters(profile, { instanceId: inst });
    assert.deepEqual(Object.keys(manifest.chain).sort(), [...SLOTS].sort(), `${inst} 装配槽不完整`);
    assert.equal(manifest.chain.lip_sync.real, profile.lip_sync_engine, `${inst} 口型引擎与配置不一致`);
    for (const [slot, pair] of Object.entries(manifest.chain)) {
      assert.ok(typeof pair.real === 'string' && pair.real.length > 0, `${inst}.${slot} 缺 real`);
      assert.match(pair.mock, /^mock-/, `${inst}.${slot} 缺 Mock 对照（切换点必须与原位一致）`);
    }
    assert.equal(manifest.profile_id, profile.profile_id);
    assert.equal(manifest.concurrency_max, profile.concurrency_max);
    // 16 轴必须全部有归属
    const { full, degraded, absent } = manifest.experience_delta;
    assert.equal(full.length + degraded.length + absent.length, 16);
  }
});

test('装配结论体现各档关键差异（并发 / 网络跳 / 显存）', () => {
  const a = resolveDeployment('DP-A');
  const c = resolveDeployment('DP-C');
  const cpu = resolveDeployment('DP-C-cpu');
  const d = resolveDeployment('DP-D');

  assert.equal(a.concurrency_max, 1, 'DP-A 8G 只允许 1 路（§10.1 R-B）');
  assert.equal(a.network_hop_ms_budget, 0);
  assert.equal(a.edge.same_machine, true);

  assert.equal(c.edge.same_machine, false);
  assert.equal(c.terminal.requires_local_gpu, false);
  assert.equal(c.chain.presenter.real, 'browser-video');
  assert.ok(c.network_hop_ms_budget > 0);

  assert.equal(cpu.chain.lip_sync.real, 'viseme-fallback');
  assert.equal(cpu.edge.vram_gb_min, 0, '纯 CPU 服务端不要求显存');
  assert.deepEqual(cpu.experience_delta.degraded.sort(), ['V1', 'V2']);

  assert.equal(d.edge.present, false);
  assert.deepEqual(d.chain.facility.real, 'none', '纯云档无本地中控');
  assert.deepEqual(d.experience_delta.degraded.sort(), ['A4', 'E3', 'E4', 'E5', 'E6', 'E7'],
    '纯云档 A4 + E3–E7 六轴必须显式降级（不得写成 all full 掩盖差异）');
});

// ── 4. 反静默回退（最危险的一类 bug） ────────────────────────────
test('反静默回退：未指定档位必须抛错，不得回退默认档', () => {
  for (const v of [undefined, null, '']) {
    expectCode(() => loadProfile(v), 'profile_not_found');
  }
});

test('反静默回退：未知档位必须抛错，并列出已配置档位', () => {
  const err = expectCode(() => loadProfile('DP-E'), 'profile_not_found');
  assert.ok(err.details.known.includes('DP-A'));
  assert.ok(err.details.known.includes('DP-C-cpu'));
});

test('反静默回退：档位名含路径穿越字符被拒（不得越出配置目录）', () => {
  expectCode(() => loadProfile('../../package'), 'profile_not_found');
  expectCode(() => loadProfile('..\\DP-A'), 'profile_not_found');
});

test('反静默回退：配置目录缺失时抛错而不是返回空档位', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dp-empty-'));
  try {
    expectCode(() => loadProfile('DP-A', { dir }), 'profile_not_found');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  expectCode(() => listProfiles({ dir: path.join(tmpdir(), 'dp-does-not-exist-xyz') }), 'profile_dir_missing');
});

test('反静默回退：目录中混入非法档位时被点名拒收，不是静默跳过', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'dp-bad-'));
  try {
    const bad = clone(loadFixture('DP-A'));
    bad.lip_sync_engine = 'wild-engine';
    await writeFile(path.join(dir, 'DP-A.json'), JSON.stringify(bad), 'utf8');
    const err = expectCode(() => listProfiles({ dir }), 'profile_invalid');
    assert.equal(err.details.instanceId, 'DP-A');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('反静默回退：装配空档位抛错', () => {
  expectCode(() => assembleAdapters(null), 'profile_not_found');
  expectCode(() => assembleAdapters({}), 'assembly_unsupported');
});
