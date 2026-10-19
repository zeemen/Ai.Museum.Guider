/**
 * 自然度评分锚定 / 场级聚合测试。
 *
 * 对应 `25` V1.0 的四条可判定要求：
 *   1. 维度与门槛封闭（V1–V5 + A1–A4；4.0 / 4.2 / 3.5）—— 不许悄悄加维度或改数字；
 *   2. 轮 → 场的聚合：均值 + P10，少样本退化取最小值（禁止用平均分掩盖短板）；
 *   3. 一票否决与时序事件必须点名命中对应维度，不能只在报告里写一句话；
 *   4. 评分冲突（跨度 >1、一致率 <80%）先拦成 review_required，不得直接 pass。
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ALL_DIMENSIONS, VISUAL_DIMENSIONS, AUDITORY_DIMENSIONS, DIMENSION_LABELS, VETO_EVENTS,
  THRESHOLDS, NaturalnessError, percentile10, templateRatings, scoreSession, renderMarkdown,
} from '../src/evaluation/rubric.js';

const RATERS = ['r1', 'r2', 'r3'];

/** 造一场：`scores` 可以是数字（三人同分）或 {rater: 分数}；`overrides` 按轮次覆盖 */
function buildSession({ turns = 12, scores = 4.5, auditory = null, overrides = {}, sessionId = 'test-session' } = {}) {
  return {
    session_id: sessionId,
    profile: 'DP-A',
    raters: [...RATERS],
    turns: Array.from({ length: turns }, (_, i) => {
      const turnRef = i + 1;
      const base = typeof scores === 'function' ? scores(turnRef) : scores;
      const ratings = Object.fromEntries(RATERS.map((r) => [r, Object.fromEntries(
        ALL_DIMENSIONS.map((axis) => {
          const value = AUDITORY_DIMENSIONS.includes(axis) && auditory != null
            ? (typeof auditory === 'function' ? auditory(turnRef) : auditory)
            : base;
          const override = overrides[turnRef]?.[r]?.[axis];
          return [axis, override ?? value];
        }),
      )]));
      return {
        turn_ref: turnRef,
        ratings,
        veto_events: overrides[turnRef]?.veto_events ?? [],
        timing: overrides[turnRef]?.timing ?? { lip_sync_ms: 60, barge_in_stop_ms: 200 },
      };
    }),
  };
}

const expectCode = (fn, code) => {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof NaturalnessError, `应抛 NaturalnessError，实际 ${err?.name}: ${err?.message}`);
    assert.equal(err.code, code, `错误码应为 ${code}，实际 ${err.code}（${err.message}）`);
    return err;
  }
  assert.fail(`应抛 ${code}，但未抛`);
};

test('维度与门槛与 18 号一致：V1–V5 + A1–A4，4.0 / 4.2 / 3.5', () => {
  assert.deepEqual([...VISUAL_DIMENSIONS], ['V1', 'V2', 'V3', 'V4', 'V5']);
  assert.deepEqual([...AUDITORY_DIMENSIONS], ['A1', 'A2', 'A3', 'A4']);
  assert.equal(ALL_DIMENSIONS.length, 9);
  assert.equal(THRESHOLDS.visualTarget, 4.0);
  assert.equal(THRESHOLDS.auditoryTarget, 4.2);
  assert.equal(THRESHOLDS.floor, 3.5);
  assert.equal(THRESHOLDS.minRaters, 3);
  assert.equal(DIMENSION_LABELS.V2, '嘴形 / 口型');
});

test('一票否决词表覆盖 18 号 §2.1/§2.3/§3 的全部红线，且每条都绑定维度', () => {
  const codes = Object.keys(VETO_EVENTS);
  for (const code of ['v2.teeth_tear', 'v5.melting', 'a4.splice_click', 't.stop_not_synced', 't.splice_gap']) {
    assert.ok(codes.includes(code), `缺红线事件 ${code}`);
  }
  for (const [code, event] of Object.entries(VETO_EVENTS)) {
    assert.match(code, /^[a-z0-9]+\.[a-z0-9_]+$/, `事件名须为受控格式：${code}`);
    assert.ok(event.dimensions.length > 0, `${code} 必须绑定至少一个维度`);
    for (const axis of event.dimensions) assert.ok(ALL_DIMENSIONS.includes(axis), `${code} 绑定了未知维度 ${axis}`);
    assert.ok(event.label.length >= 4, `${code} 必须有人能看懂的中文描述`);
  }
});

test('P10：≥10 轮取最差十分位，<10 轮退化为最小值', () => {
  const twelve = [5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 3.6, 3.6];
  assert.equal(percentile10(twelve), 3.6, '12 轮时第 2 小 = ceil(1.2)');
  assert.equal(percentile10([4.5, 4.4, 4.3]), 4.3, '少样本不享受平滑，直接取最小值');
  assert.equal(percentile10([4.5]), 4.5);
  assert.equal(percentile10([]), null);
});

test('三人一致 4.5：pass，且 gate_eligible', () => {
  const report = scoreSession(buildSession());
  assert.equal(report.verdict, 'pass');
  assert.equal(report.gate_eligible, true);
  assert.equal(report.scope, 'full');
  for (const dim of report.dimensions) {
    assert.equal(dim.mean, 4.5);
    assert.equal(dim.status, 'pass', `${dim.axis} 应通过`);
  }
  assert.equal(report.auditory_overall.status, 'pass');
});

test('均值高但 P10 低于木桶线 → 该维 fail（不看平均分）', () => {
  const overrides = {
    1: { r1: { V3: 3 }, r2: { V3: 3 }, r3: { V3: 3 } },
    2: { r1: { V3: 3 }, r2: { V3: 3 }, r3: { V3: 3 } },
  };
  const report = scoreSession(buildSession({ overrides }));
  const v3 = report.dimensions.find((d) => d.axis === 'V3');
  assert.equal(v3.status, 'fail');
  assert.ok(v3.mean >= 4.0, `均值仍应 ≥4.0，实际 ${v3.mean}`);
  assert.equal(v3.p10, 3);
  assert.equal(report.verdict, 'fail');
  assert.ok(report.blockers.some((b) => b.startsWith('V3')));
});

test('听觉整体按 4.2 判，不按视觉的 4.0', () => {
  const report = scoreSession(buildSession({ auditory: 4 }));
  assert.equal(report.dimensions.find((d) => d.axis === 'A1').status, 'pass', '子项 4.0 ≥ 3.5，子项本身不阻断');
  assert.equal(report.auditory_overall.mean, 4);
  assert.equal(report.auditory_overall.status, 'fail');
  assert.equal(report.verdict, 'fail');
});

test('一票否决把对应维度判 0，并点名轮次', () => {
  const overrides = { 5: { veto_events: ['v2.teeth_tear'] } };
  const report = scoreSession(buildSession({ overrides }));
  const v2 = report.dimensions.find((d) => d.axis === 'V2');
  assert.equal(v2.status, 'veto');
  assert.equal(v2.vetoes[0].turn_ref, 5);
  assert.match(report.blockers.join(' '), /v2\.teeth_tear@turn 5/);
  assert.equal(report.verdict, 'fail');
});

test('时序否决跨维度生效（t.hard_cut → V1 + V4）', () => {
  const overrides = { 7: { veto_events: ['t.hard_cut'] } };
  const report = scoreSession(buildSession({ overrides }));
  assert.equal(report.dimensions.find((d) => d.axis === 'V1').status, 'veto');
  assert.equal(report.dimensions.find((d) => d.axis === 'V4').status, 'veto');
  assert.equal(report.dimensions.find((d) => d.axis === 'V3').status, 'pass');
  assert.ok(report.timing_violations.some((v) => v.code === 't.hard_cut'));
});

test('L1 超阈值即阻断：口型 120ms / 打断 480ms / T4 400ms', () => {
  const overrides = {
    2: { timing: { lip_sync_ms: 120, barge_in_stop_ms: 200 } },
    4: { timing: { lip_sync_ms: 60, barge_in_stop_ms: 480 } },
  };
  const input = buildSession({ overrides });
  input.t4_first_frame_ms = 400;
  const report = scoreSession(input);
  const codes = report.timing_violations.map((v) => v.code);
  assert.deepEqual(codes.sort(), ['l1.barge_in_over_300ms', 'l1.lip_sync_over_80ms', 'l1.t4_over_300ms']);
  assert.equal(report.verdict, 'fail');
});

test('评分跨度 >1 → 先复评，不得直接 pass', () => {
  const overrides = { 3: { r2: { V4: 2.5 } } };
  const report = scoreSession(buildSession({ overrides }));
  assert.equal(report.verdict, 'review_required');
  assert.equal(report.gate_eligible, false);
  assert.equal(report.review.turns[0].turn_ref, 3);
  assert.equal(report.review.turns[0].dimensions[0].axis, 'V4');
});

test('评分员一致率 <80% → 校准未达标并阻断', () => {
  const overrides = {};
  for (let i = 1; i <= 12; i += 1) {
    overrides[i] = { r1: { V1: 5, V2: 5 }, r2: { V1: 4, V2: 4 }, r3: { V1: 3, V2: 3 } };
  }
  const report = scoreSession(buildSession({ overrides }));
  assert.equal(report.calibration.dimensions.V1.ok, false);
  assert.ok(report.calibration.dimensions.V1.within1 < 0.8);
  assert.equal(report.verdict, 'review_required');
});

test('视觉专用场次：可出报告，但 gate_eligible=false 并带告警', () => {
  const input = buildSession({ axes: undefined });
  input.axes = [...VISUAL_DIMENSIONS];
  for (const turn of input.turns) {
    for (const rater of RATERS) {
      for (const axis of AUDITORY_DIMENSIONS) delete turn.ratings[rater][axis];
    }
  }
  const report = scoreSession(input);
  assert.equal(report.scope, 'visual_only');
  assert.equal(report.gate_eligible, false);
  assert.match(report.scope_warning, /不得作为 G7 结论/);
  assert.equal(report.verdict, 'pass', '视觉判定本身仍应给出结论');
});

test('输入非法：评分员不足 / 未知维度 / 未知否决事件 / 分数越界 / 非 0.5 步进', () => {
  const two = buildSession();
  two.raters = ['r1', 'r2'];
  for (const turn of two.turns) delete turn.ratings.r3;
  expectCode(() => scoreSession(two), 'rater_count_insufficient');

  const unknownAxis = buildSession();
  unknownAxis.axes = [...ALL_DIMENSIONS, 'V6'];
  expectCode(() => scoreSession(unknownAxis), 'unknown_dimension');

  const trimmedVisual = buildSession();
  trimmedVisual.axes = ['V1', 'V2', 'A1', 'A2', 'A3', 'A4'];
  expectCode(() => scoreSession(trimmedVisual), 'unknown_dimension');

  const unknownEvent = buildSession({ overrides: { 1: { veto_events: ['v9.magic'] } } });
  expectCode(() => scoreSession(unknownEvent), 'unknown_veto_event');

  const outOfRange = buildSession();
  outOfRange.turns[0].ratings.r1.V1 = 5.5;
  expectCode(() => scoreSession(outOfRange), 'rating_out_of_range');

  const notHalf = buildSession();
  notHalf.turns[0].ratings.r2.V2 = 4.3;
  expectCode(() => scoreSession(notHalf), 'rating_not_half_step');

  const missing = buildSession();
  delete missing.turns[0].ratings.r2.A2;
  expectCode(() => scoreSession(missing), 'missing_rating');
});

test('模板可直接填写并被评分器接受（字段闭环）', () => {
  const template = templateRatings({ sessionId: 'av-g1-s01', turns: 12, raters: RATERS });
  for (const turn of template.turns) {
    for (const rater of RATERS) {
      for (const axis of ALL_DIMENSIONS) turn.ratings[rater][axis] = 4.5;
    }
    turn.timing = { lip_sync_ms: 55, barge_in_stop_ms: 180 };
  }
  const report = scoreSession(template);
  assert.equal(report.verdict, 'pass');
  assert.equal(report.session_id, 'av-g1-s01');
  assert.equal(report.turn_count, 12);
});

test('Markdown 报告含逐维数字、阻断项与口径说明', () => {
  const report = scoreSession(buildSession({ overrides: { 5: { veto_events: ['v5.melting'] } } }));
  const md = renderMarkdown(report);
  assert.match(md, /自然度评分报告/);
  assert.match(md, /V5/);
  assert.match(md, /v5\.melting@turn 5/);
  assert.match(md, /FAIL/);
  assert.match(md, /P10/);
});
