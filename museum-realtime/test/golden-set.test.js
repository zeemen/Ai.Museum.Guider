/**
 * Golden Conversation Set 契约测试。
 *
 * 这些断言就是「Golden Set 的机器化守护」：
 *   1. 结构合法（组数 / 轮数 / 枚举封闭集 / 锚点有效）
 *   2. 覆盖度达标（16 类场景 / 4 行为模式 / 六维 / 七 Gate 中的 6 个 / 15 条 rubric）
 *   3. 反路线回退（avatar 动作必须落在 Avatar 指令封闭集内，禁止 3D 遗留字段混入）
 *
 * 任一处内容改动导致覆盖缺口，本测试即失败 —— 这是 5 周多轨道并行不失控的机制之一。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  CATEGORIES,
  MODES,
  DIMS,
  GATES_BY_SCRIPT,
  RUBRICS,
  AVATAR_ACTIONS,
  RANGE,
  loadJsonl,
  loadAnchors,
  loadAvatarSamples,
  validateGoldenSet,
  validateAvatarSamples,
  coverageReport,
} from '../src/golden/golden-set.js';

const items = loadJsonl();
const anchors = loadAnchors();
const samples = loadAvatarSamples();

test('Golden Set 结构合法（组数 / 轮数 / 枚举 / 锚点）', () => {
  const { ok, errors } = validateGoldenSet(items, { anchors });
  assert.equal(ok, true, `校验失败：\n${errors.join('\n')}`);
});

test('Golden Set 组数落在 B02 §134 区间（100–150）', () => {
  assert.ok(items.length >= RANGE.min && items.length <= RANGE.max, `实际 ${items.length}`);
});

test('每组 3–8 轮，n 与 turns 数一致，轮次编号连续', () => {
  for (const g of items) {
    assert.ok(g.n >= 3 && g.n <= 8, `${g.id} 轮数 ${g.n}`);
    assert.equal(g.n, g.turns.length, `${g.id} n 与 turns 不一致`);
    g.turns.forEach((t, i) => assert.equal(t.i, i + 1, `${g.id} 轮次编号错`));
  }
});

test('ID 唯一且符合 GC-<CAT>-<NN>', () => {
  const ids = items.map((g) => g.id);
  assert.equal(new Set(ids).size, ids.length, 'ID 有重复');
  for (const id of ids) assert.match(id, /^GC-[A-Z]{2}-\d{2}$/);
});

test('16 类场景全覆盖，且每类 ≥2 组', () => {
  const per = {};
  for (const g of items) per[g.cat] = (per[g.cat] ?? 0) + 1;
  for (const c of Object.keys(CATEGORIES)) {
    assert.ok(per[c] >= RANGE.perCategoryMin, `类别 ${c}（${CATEGORIES[c]}）仅 ${per[c] ?? 0} 组`);
  }
});

test('四种行为模式（含 clarify / recover / proactive_welcome）均被期望', () => {
  const used = new Set(items.flatMap((g) => g.turns.map((t) => t.mode)));
  for (const m of MODES) assert.ok(used.has(m), `行为模式 ${m} 未被任何剧本期望`);
  assert.ok(used.has('clarify') && used.has('recover'), '歧义/纠正场景必须显式期望 clarify / recover，不能一律 respond');
});

test('六维评分维度均被考察', () => {
  const used = new Set(items.flatMap((g) => g.dims));
  for (const d of DIMS) assert.ok(used.has(d), `维度 ${d} 未被考察`);
});

test('Gate 承载：G1–G5、G7 均有剧本，且不把 G6 标在剧本上', () => {
  const used = new Set(items.flatMap((g) => g.gates));
  for (const gt of GATES_BY_SCRIPT) assert.ok(used.has(gt), `Gate ${gt} 未被承载`);
  assert.ok(!used.has('G6'), 'G6（Stability）应由 Soak Test 覆盖，不应出现在剧本上');
});

test('15 条评分规则（rubric）全部被使用', () => {
  const used = new Set(items.flatMap((g) => g.rubric));
  for (const r of RUBRICS) assert.ok(used.has(r), `rubric ${r} 未被使用`);
});

test('反路线回退：avatar 动作必须落在 Avatar 指令封闭集内', () => {
  for (const g of items) {
    for (const t of g.turns) {
      for (const a of t.avatar ?? []) {
        assert.ok(AVATAR_ACTIONS.includes(a), `${g.id} 第 ${t.i} 轮出现非法 avatar 动作 ${a}`);
      }
    }
  }
});

test('反路线回退：条目内不得出现 3D 遗留字段（gesture / emotion / gaze_target）', () => {
  const banned = ['gesture', 'emotion', 'gaze_target', 'bone', 'skeleton', 'blueprint'];
  const raw = JSON.stringify(items);
  for (const b of banned) {
    assert.ok(!raw.includes(`"${b}"`), `Golden Set 混入 3D 遗留字段 "${b}"`);
  }
});

test('展品锚点：12 个锚点全部被使用，且分布无单一锚点垄断（最大占比 ≤25%）', () => {
  const ids = anchors.anchors.map((a) => a.id);
  const per = {};
  for (const g of items) per[g.anchor] = (per[g.anchor] ?? 0) + 1;
  for (const id of ids) assert.ok(per[id] > 0, `锚点 ${id} 无任何剧本使用`);
  const max = Math.max(...Object.values(per));
  assert.ok(max / items.length <= 0.25, `单一锚点占比 ${(100 * max / items.length).toFixed(0)}% 过高，馆藏替换后样本会偏斜`);
});

test('形象体验样本：B02 §136 六段齐备，含 Avatar Naturalness 维度', () => {
  const { ok, errors } = validateAvatarSamples(samples);
  assert.equal(ok, true, `校验失败：\n${errors.join('\n')}`);
});

test('覆盖报告可生成，且包含全部类别与模式行', () => {
  const rep = coverageReport(items, { anchors, samples });
  for (const c of Object.keys(CATEGORIES)) assert.ok(rep.includes(`${c}(`), `报告缺类别 ${c}`);
  assert.ok(rep.includes('行为模式'));
  assert.ok(rep.includes('G6 Stability 由 Soak Test'));
});
