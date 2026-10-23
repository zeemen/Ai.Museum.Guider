import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  STAGES, STAGE_LABELS, REQUIREMENTS, ALL_REQUIREMENTS, VENUE_VETO_EVENTS, VENUE_THRESHOLDS,
  NaturalnessError,
  scoreVenue, renderVenueMarkdown, templateVenue,
} from '../src/evaluation/venue-rubric.js';

const RATERS = ['r1', 'r2', 'r3'];

/** 造一份「全过」的基准输入 */
function baseInput(overrides = {}) {
  return {
    session_id: 'venue-s01',
    profile: 'DP-C',
    captured_at: '2026-10-19T11:00:00+08:00',
    duration_minutes: 12,
    raters: RATERS,
    stages: STAGES.map((stage) => ({
      stage,
      occurrences: 2,
      ratings: { r1: 4.5, r2: 4.5, r3: 4.0 },
    })),
    requirements: Object.fromEntries(ALL_REQUIREMENTS.map((code) => [code, 'pass'])),
    checks: [],
    objective: {
      barge_in_stop_ms: 220,
      linkage_failures_silent: 0,
      current_exhibit_accuracy: 0.995,
      transition_min_ms: 320,
      unauthorized_calls: 0,
    },
    ...overrides,
  };
}

test('受控词表覆盖 19 §3/§6/§5 的全部判据', () => {
  for (const code of ALL_REQUIREMENTS) {
    const events = Object.entries(VENUE_VETO_EVENTS).filter(([, e]) => e.requirement === code);
    assert.ok(events.length > 0, `${code} 必须至少有一条否决事件锚定`);
    for (const [eventCode, event] of events) {
      assert.match(eventCode, /^[a-z0-9]+(\.[a-z0-9_]+)+$/, `${eventCode} 代码风格须与 rubric.js 一致`);
      assert.ok(event.label.length >= 4, `${eventCode} 必须有人能看懂的中文描述`);
    }
  }
});

test('F/L 要件不允许 na（与硬件无关，19 §7.1）', () => {
  for (const code of ['F-a', 'F-b', 'F-c', 'F-d', 'L-a', 'L-b', 'L-c', 'L-d']) {
    assert.equal(REQUIREMENTS[code].naAllowed, false, `${code} 不得允许 na`);
  }
});

test('全过基准 → pass，gate_eligible=true', () => {
  const report = scoreVenue(baseInput());
  assert.equal(report.verdict, 'pass');
  assert.equal(report.gate_eligible, true);
  assert.equal(report.completeness.complete, true);
});

test('缺任一阶段 → fail（不得部分通过，19 §10.1）', () => {
  const input = baseInput({ stages: baseInput().stages.filter((s) => s.stage !== 'S4') });
  const report = scoreVenue(input);
  assert.equal(report.verdict, 'fail');
  assert.ok(report.blockers.some((b) => b.includes('缺 S4')));
  assert.equal(report.completeness.complete, false);
});

test('整场时长不足 8 分钟 → fail', () => {
  const report = scoreVenue(baseInput({ duration_minutes: 6 }));
  assert.equal(report.verdict, 'fail');
  assert.ok(report.blockers.some((b) => b.includes('12') === false && b.includes('8 分钟')));
});

test('任一阶段均值 < 4.0 → 该阶段 fail', () => {
  const stages = baseInput().stages.map((s) => (s.stage === 'S3' ? { ...s, ratings: { r1: 3.8, r2: 3.8, r3: 3.8 } } : s));
  const report = scoreVenue(baseInput({ stages }));
  const s3 = report.stages.find((s) => s.stage === 'S3');
  assert.equal(s3.status, 'fail');
  assert.ok(s3.reasons[0].includes('3.8'));
  assert.equal(report.verdict, 'fail');
});

test('任一阶段最低分 < 3.5 → 木桶线 fail（即使均值达标）', () => {
  const stages = baseInput().stages.map((s) => (s.stage === 'S5' ? { ...s, ratings: { r1: 5, r2: 5, r3: 3.0 } } : s));
  const report = scoreVenue(baseInput({ stages }));
  const s5 = report.stages.find((s) => s.stage === 'S5');
  assert.equal(s5.status, 'fail');
  assert.ok(s5.reasons[0].includes('木桶线'));
});

test('否决事件命中 → 对应判据 fail，即使人工打了 pass', () => {
  const report = scoreVenue(baseInput({
    checks: [{ code: 'fb.repeat_apology_3x', hit: true, stage: 'S4', evidence: '第 4 问起连说 3 次' }],
  }));
  const fb = report.requirements.find((r) => r.code === 'F-b');
  assert.equal(fb.verdict, 'fail');
  assert.ok(fb.reasons[0].includes('fb.repeat_apology_3x'));
  assert.equal(report.verdict, 'fail');
});

test('阶段级否决事件（check.stage 命中）→ 该阶段 veto', () => {
  const report = scoreVenue(baseInput({
    checks: [{ code: 'fd.abrupt_silence', hit: true, stage: 'S5' }],
  }));
  const s5 = report.stages.find((s) => s.stage === 'S5');
  assert.equal(s5.status, 'veto');
});

test('要件未逐条判定 → fail（禁止只给总分，19 §10.1 / §11-7）', () => {
  const input = baseInput();
  delete input.requirements['L-c'];
  const report = scoreVenue(input);
  const lc = report.requirements.find((r) => r.code === 'L-c');
  assert.equal(lc.verdict, 'fail');
  assert.ok(lc.reasons[0].includes('未逐条判定'));
});

test('E 项 na 必须有 experience_delta 声明，否则按静默豁免判 fail（19 §7.3）', () => {
  const withDeclaration = baseInput({
    requirements: { ...baseInput().requirements, E3: 'na' },
    experience_delta_declared: { E3: true },
  });
  const ok = scoreVenue(withDeclaration);
  assert.equal(ok.requirements.find((r) => r.code === 'E3').verdict, 'na');
  assert.equal(ok.verdict, 'pass');
  assert.equal(ok.gate_eligible, false, '有 na 声明的场次不得作为全能力结论对外');

  const withoutDeclaration = baseInput({ requirements: { ...baseInput().requirements, E3: 'na' } });
  const bad = scoreVenue(withoutDeclaration);
  assert.equal(bad.requirements.find((r) => r.code === 'E3').verdict, 'fail');
  assert.ok(bad.requirements.find((r) => r.code === 'E3').reasons[0].includes('静默豁免'));
});

test('F 项 na 直接 fail（不许豁免）', () => {
  const report = scoreVenue(baseInput({ requirements: { ...baseInput().requirements, 'F-a': 'na' } }));
  assert.equal(report.requirements.find((r) => r.code === 'F-a').verdict, 'fail');
});

test('馆方豁免只对 F-b 生效，且须写明依据 + 确认未重复（19 §3 特例）', () => {
  const waived = scoreVenue(baseInput({
    checks: [{ code: 'fb.cs_template', hit: true, stage: 'S1', evidence: '统一迎宾语' }],
    waivers: { 'F-b': { basis: '馆方明文要求统一迎宾语（2026-10 文件）', single_use_confirmed: true } },
  }));
  assert.equal(waived.requirements.find((r) => r.code === 'F-b').verdict, 'waived');

  // 同一句重复播放不豁免
  const repeated = scoreVenue(baseInput({
    checks: [{ code: 'fb.repeat_apology_3x', hit: true, stage: 'S4' }],
    waivers: { 'F-b': { basis: '馆方明文要求统一迎宾语（2026-10 文件）', single_use_confirmed: true } },
  }));
  assert.equal(repeated.requirements.find((r) => r.code === 'F-b').verdict, 'fail');

  // 没写依据 → 输入非法
  assert.throws(() => scoreVenue(baseInput({ waivers: { 'F-b': { single_use_confirmed: true } } })), NaturalnessError);
  // 其它要件不可豁免
  assert.throws(() => scoreVenue(baseInput({ waivers: { 'F-c': { basis: 'x', single_use_confirmed: true } } })), NaturalnessError);
});

test('客观项：打断 >300ms / 静默失败 >0 / 正确率 <99% / 硬切 → blocking', () => {
  const cases = [
    [{ ...baseInput().objective, barge_in_stop_ms: 350 }, 'o.barge_in_stop'],
    [{ ...baseInput().objective, linkage_failures_silent: 2 }, 'o.silent_failures'],
    [{ ...baseInput().objective, current_exhibit_accuracy: 0.97 }, 'o.current_exhibit'],
    [{ ...baseInput().objective, transition_min_ms: 0 }, 'o.transition'],
    [{ ...baseInput().objective, unauthorized_calls: 1 }, 'o.unauthorized'],
  ];
  for (const [objective, code] of cases) {
    const report = scoreVenue(baseInput({ objective }));
    assert.equal(report.verdict, 'fail', `${code} 应阻断`);
  }
});

test('渐变低于建议值但非硬切 → 只 warning，不阻断', () => {
  const report = scoreVenue(baseInput({ objective: { ...baseInput().objective, transition_min_ms: 120 } }));
  assert.equal(report.verdict, 'pass');
  assert.ok(report.warnings.some((w) => w.includes('120ms')));
});

test('评分跨度 >1 → review_required（不许带病通过）', () => {
  const stages = baseInput().stages.map((s) => (s.stage === 'S2' ? { ...s, ratings: { r1: 5, r2: 3.5, r3: 4.5 } } : s));
  const report = scoreVenue(baseInput({ stages }));
  assert.equal(report.verdict, 'review_required');
  assert.ok(report.review.stages.some((r) => r.stage === 'S2'));
});

test('非法输入全部拒绝', () => {
  assert.throws(() => scoreVenue({ ...baseInput(), raters: ['r1', 'r2'] }), /至少 3 人/);
  assert.throws(() => scoreVenue(baseInput({ stages: [{ stage: 'S9', ratings: { r1: 4, r2: 4, r3: 4 } }] })), NaturalnessError);
  assert.throws(() => scoreVenue(baseInput({ stages: [...baseInput().stages, baseInput().stages[0]] })), /重复/);
  assert.throws(() => scoreVenue(baseInput({ requirements: { ...baseInput().requirements, 'X-1': 'pass' } })), NaturalnessError);
  assert.throws(() => scoreVenue(baseInput({ checks: [{ code: 'made.up', hit: true }] })), /受控词表/);
  assert.throws(() => scoreVenue(baseInput({ checks: [{ code: 'fb.cs_template', hit: 'yes' }] })), NaturalnessError);
});

test('模板：五阶段一次给全，要件逐条留待显式判定', () => {
  const template = templateVenue({ raters: RATERS });
  assert.deepEqual(template.stages.map((s) => s.stage), STAGES);
  assert.equal(Object.keys(template.requirements).length, ALL_REQUIREMENTS.length);
  for (const stage of STAGES) {
    assert.ok(Object.hasOwn(STAGE_LABELS, stage));
  }
  assert.throws(() => templateVenue({ raters: ['r1', 'r2'] }), NaturalnessError);
});

test('报告渲染：阻断项与 na 声明都必须显式出现', () => {
  const report = scoreVenue(baseInput({
    checks: [{ code: 'e1.stale_exhibit', hit: true, stage: 'S3' }],
    requirements: { ...baseInput().requirements, E3: 'na' },
    experience_delta_declared: { E3: true },
  }));
  const text = renderVenueMarkdown(report);
  assert.ok(text.includes('e1.stale_exhibit'));
  assert.ok(text.includes('不得对外称该档具备该联动'));
  assert.ok(text.includes('阻断项'));
  assert.ok(text.includes('S3'));
});
