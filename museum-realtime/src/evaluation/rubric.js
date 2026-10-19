/**
 * 自然度评分锚定与场级聚合（上位依据：`18` V1.2 §2 / §2.3 / §3 + `25` V1.0）。
 *
 * 这份模块只做三件事，全部服务于同一个目的 —— **让「自然」这个形容词可以被判定**：
 *  1. **封闭的维度集**：视觉 V1–V5 + 听觉 A1–A4。多一个少一个都报错，防止评分表悄悄长出新维度；
 *  2. **一票否决事件表**：`18` §2.1 / §2.3 / §3 里写死的机制级失败点，在这里变成**受控枚举**——
 *     评分员不能凭印象写「感觉有点糊」，只能从表里点名，点到就把该维判 0；
 *  3. **轮 → 场的聚合口径**：一场（一次完整导览）由多个轮次组成，**禁止挑好看的片段**
 *     —— 场级同时看**均值**与**最差十分位（P10）**，木桶线 3.5 不因平均分高而放松。
 *
 * 三条不可让步的行为：
 *  1. **样本不足不得平滑** —— 少于 10 轮时 P10 退化为最小值（`18` §2.2 的「不看平均分」在少样本下更严）；
 *  2. **评分冲突必须拦在判定之前** —— 同一轮评分跨度 >1 分、或评分员间一致率 <80% 时，
 *     结论只能是 `review_required`，不得直接 pass；
 *  3. **只评视觉不算过 G7** —— 缺听觉轴的场次可以出报告，但 `gate_eligible=false`（`18` §2.3）。
 *
 * 分数口径：0–5，步进 0.5；0 只保留给一票否决与「完全不可用」，正常打分从 1 起。
 */

/** 视觉五维（`18` §2.1）—— 顺序即报告顺序，不做重排 */
export const VISUAL_DIMENSIONS = Object.freeze(['V1', 'V2', 'V3', 'V4', 'V5']);

/** 听觉轴四子项（`18` §2.3，不是「第六维」） */
export const AUDITORY_DIMENSIONS = Object.freeze(['A1', 'A2', 'A3', 'A4']);

export const ALL_DIMENSIONS = Object.freeze([...VISUAL_DIMENSIONS, ...AUDITORY_DIMENSIONS]);

export const DIMENSION_LABELS = Object.freeze({
  V1: '表情',
  V2: '嘴形 / 口型',
  V3: '头部（含视线）',
  V4: '躯干',
  V5: '手部',
  A1: '韵律与重音',
  A2: '停顿与呼吸',
  A3: '语气词与人味',
  A4: '无合成痕迹',
});

/**
 * 门槛（`18` §2.1 / §2.2 / §2.3 / §3）。
 * ⚠ 任何一项要改都是**裁决变更**（`18` §10），不得在此文件里顺手调。
 */
export const THRESHOLDS = Object.freeze({
  /** 视觉每维场级目标 */
  visualTarget: 4.0,
  /** 听觉整体场级目标（沿用 G7 Natural Speech） */
  auditoryTarget: 4.2,
  /** 木桶线：任一维（含听觉子项）低于此值即 NO-GO */
  floor: 3.5,
  /** 过程门 UX-G3 的均值放宽（木桶线不变） */
  processGateTarget: 3.8,
  /** 评分员下限（`18` §7.2：含 1 名非项目组成员） */
  minRaters: 3,
  /** 同一轮跨评分员的允许跨度；超过即复评 */
  maxSpread: 1,
  /** 评分员间一致率下限（±1 分内视为一致） */
  agreementRate: 0.8,
  /** 少于该轮次时 P10 退化为最小值 */
  p10MinTurns: 10,
  /** L1 客观项 */
  lipSyncMs: 80,
  bargeInStopMs: 300,
  t4FirstFrameMs: 300,
});

/**
 * 一票否决事件表（`18` §2.1 / §2.3 / §3）。
 * `dimensions` = 该事件命中后判 0 的维度；`layer` = L0 机制级 / T 时序。
 * 错误码风格统一为 `v2.teeth_tear`，便于在报告与日志里作为**受控词表**检索。
 */
export const VETO_EVENTS = Object.freeze({
  // ---- V1 表情 ----
  'v1.emotion_contradiction': { layer: 'mechanism', dimensions: ['V1'], label: '情绪与语义明显矛盾（讲悲伤展品却笑脸）' },
  'v1.expression_jitter': { layer: 'mechanism', dimensions: ['V1'], label: '同一轮内表情反复抖动' },
  // ---- V2 嘴形 ----
  'v2.ghosting': { layer: 'mechanism', dimensions: ['V2'], label: '口型区域重影' },
  'v2.teeth_tear': { layer: 'mechanism', dimensions: ['V2'], label: '牙齿撕裂' },
  'v2.mouth_smear': { layer: 'mechanism', dimensions: ['V2'], label: '糊嘴（口型区域糊成一团）' },
  'v2.voice_picture_split': { layer: 'mechanism', dimensions: ['V2'], label: '声音已停嘴还在动 / 反之' },
  // ---- V3 头部 ----
  'v3.gaze_contradiction': { layer: 'mechanism', dimensions: ['V3'], label: '视线与指代对象矛盾（说「这件」却看别处且无理由）' },
  'v3.head_jitter': { layer: 'mechanism', dimensions: ['V3'], label: '头部高频抖动' },
  // ---- V4 躯干 ----
  'v4.clipping': { layer: 'mechanism', dimensions: ['V4'], label: '明显穿模 / 形变' },
  'v4.statue': { layer: 'mechanism', dimensions: ['V4'], label: '持续静止如雕像（无呼吸微动）' },
  // ---- V5 手部 ----
  'v5.extra_finger': { layer: 'mechanism', dimensions: ['V5'], label: '手部多余指' },
  'v5.melting': { layer: 'mechanism', dimensions: ['V5'], label: '手部融化' },
  'v5.sticky': { layer: 'mechanism', dimensions: ['V5'], label: '手指粘连' },
  // ---- A1 韵律 ----
  'a1.monotone': { layer: 'mechanism', dimensions: ['A1'], label: '全篇平铺无起伏（念稿腔）' },
  'a1.question_as_statement': { layer: 'mechanism', dimensions: ['A1'], label: '疑问句读成陈述句导致语义改变' },
  // ---- A2 停顿呼吸 ----
  'a2.no_breath_20s': { layer: 'mechanism', dimensions: ['A2'], label: '长句无换气达 20s 以上' },
  'a2.word_split_pause': { layer: 'mechanism', dimensions: ['A2'], label: '停顿落在词内部（切词）' },
  // ---- A3 语气词 ----
  'a3.robot_tail': { layer: 'mechanism', dimensions: ['A3'], label: '机器尾音（句尾固定上扬 / 拖长）' },
  'a3.same_tone_multi_turn': { layer: 'mechanism', dimensions: ['A3'], label: '多轮同一语调无变化' },
  'a3.repeat_script': { layer: 'mechanism', dimensions: ['A3'], label: '重复同一话术' },
  // ---- A4 合成痕迹 ----
  'a4.splice_click': { layer: 'mechanism', dimensions: ['A4'], label: '可辨识拼接断点（音色 / 音量跳变、重叠字）' },
  'a4.buzz': { layer: 'mechanism', dimensions: ['A4'], label: '电流声 / 金属音' },
  'a4.volume_jump': { layer: 'mechanism', dimensions: ['A4'], label: '音量突变' },
  'a4.noise_gate': { layer: 'mechanism', dimensions: ['A4'], label: '噪声门「吸音」痕迹' },
  // ---- 时序（`18` §3）----
  't.lip_phase': { layer: 'timing', dimensions: ['V2'], label: '口型与音频不同相（>80ms）' },
  't.gesture_late': { layer: 'timing', dimensions: ['V5'], label: '语音过半才起手 / 讲完才比划' },
  't.stop_not_synced': { layer: 'timing', dimensions: ['V2', 'V5'], label: '打断 >300ms 未声画同停' },
  't.hard_cut': { layer: 'timing', dimensions: ['V1', 'V4'], label: '素材切换硬切（无 200–300ms 交叉淡化）' },
  't.splice_gap': { layer: 'timing', dimensions: ['A4'], label: '语音分段拼接断点（>500ms 非语义静默 / 吃字 / 重复字）' },
});

export class NaturalnessError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'NaturalnessError';
    this.code = code;
  }
}

const round2 = (n) => Math.round(n * 100) / 100;

const isHalfStep = (v) => Math.abs(v * 2 - Math.round(v * 2)) < 1e-9;

/**
 * 最差十分位（nearest-rank）。少于 `p10MinTurns` 轮时直接返回最小值 ——
 * 少样本不享受「平滑」，否则 3 轮里一轮 2 分、两轮 4 分就能被均值抬过去。
 */
export function percentile10(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length < THRESHOLDS.p10MinTurns) return sorted[0];
  const rank = Math.max(1, Math.ceil(0.1 * sorted.length));
  return sorted[rank - 1];
}

function validateInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new NaturalnessError('ratings_invalid', '评分配置必须是对象');
  }
  if (typeof input.session_id !== 'string' || !input.session_id.trim()) {
    throw new NaturalnessError('ratings_invalid', '缺 session_id');
  }
  if (!Array.isArray(input.raters) || input.raters.length < THRESHOLDS.minRaters) {
    throw new NaturalnessError(
      'rater_count_insufficient',
      `评分员至少 ${THRESHOLDS.minRaters} 人（18 §7.2），实际 ${Array.isArray(input.raters) ? input.raters.length : 0}`,
    );
  }
  if (new Set(input.raters).size !== input.raters.length) {
    throw new NaturalnessError('ratings_invalid', '评分员 id 重复');
  }
  if (!Array.isArray(input.turns) || input.turns.length === 0) {
    throw new NaturalnessError('ratings_invalid', 'turns 不得为空');
  }

  const axes = input.axes ?? ALL_DIMENSIONS;
  if (!Array.isArray(axes) || axes.length === 0) {
    throw new NaturalnessError('ratings_invalid', 'axes 必须是非空数组');
  }
  if (new Set(axes).size !== axes.length) {
    throw new NaturalnessError('ratings_invalid', 'axes 存在重复维度');
  }
  for (const axis of axes) {
    if (!ALL_DIMENSIONS.includes(axis)) {
      throw new NaturalnessError('unknown_dimension', `未知维度 ${axis}（只允许 V1–V5 / A1–A4）`);
    }
  }
  for (const axis of VISUAL_DIMENSIONS) {
    if (!axes.includes(axis)) {
      throw new NaturalnessError('unknown_dimension', `视觉五维不可裁剪，缺 ${axis}`);
    }
  }

  const seen = new Set();
  for (const turn of input.turns) {
    if (!turn || typeof turn !== 'object') {
      throw new NaturalnessError('ratings_invalid', 'turn 必须是对象');
    }
    if (!Number.isInteger(turn.turn_ref) || turn.turn_ref < 1) {
      throw new NaturalnessError('ratings_invalid', `turn_ref 必须是 ≥1 的整数，实际 ${JSON.stringify(turn.turn_ref)}`);
    }
    if (seen.has(turn.turn_ref)) {
      throw new NaturalnessError('ratings_invalid', `turn_ref 重复：${turn.turn_ref}`);
    }
    seen.add(turn.turn_ref);

    if (!turn.ratings || typeof turn.ratings !== 'object') {
      throw new NaturalnessError('ratings_invalid', `turn ${turn.turn_ref} 缺 ratings`);
    }
    for (const rater of input.raters) {
      const sheet = turn.ratings[rater];
      if (!sheet || typeof sheet !== 'object') {
        throw new NaturalnessError('missing_rating', `turn ${turn.turn_ref} 缺评分员 ${rater} 的评分`);
      }
      for (const axis of axes) {
        const value = sheet[axis];
        if (typeof value !== 'number' || Number.isNaN(value)) {
          throw new NaturalnessError('missing_rating', `turn ${turn.turn_ref} / ${rater} 缺 ${axis}`);
        }
        if (value < 0 || value > 5) {
          throw new NaturalnessError('rating_out_of_range', `turn ${turn.turn_ref} / ${rater} / ${axis} = ${value}，允许 0–5`);
        }
        if (!isHalfStep(value)) {
          throw new NaturalnessError('rating_not_half_step', `turn ${turn.turn_ref} / ${rater} / ${axis} = ${value}，只允许 0.5 步进`);
        }
      }
    }
    for (const extra of Object.keys(turn.ratings)) {
      if (!input.raters.includes(extra)) {
        throw new NaturalnessError('unknown_rater', `turn ${turn.turn_ref} 出现未登记的评分员 ${extra}`);
      }
    }

    const events = turn.veto_events ?? [];
    if (!Array.isArray(events)) {
      throw new NaturalnessError('ratings_invalid', `turn ${turn.turn_ref} 的 veto_events 必须是数组`);
    }
    for (const code of events) {
      if (!Object.hasOwn(VETO_EVENTS, code)) {
        throw new NaturalnessError(
          'unknown_veto_event',
          `turn ${turn.turn_ref} 的否决事件 ${code} 不在受控词表内（见 src/evaluation/rubric.js::VETO_EVENTS）`,
        );
      }
    }

    const timing = turn.timing;
    if (timing != null) {
      if (typeof timing !== 'object' || Array.isArray(timing)) {
        throw new NaturalnessError('ratings_invalid', `turn ${turn.turn_ref} 的 timing 必须是对象`);
      }
      for (const key of ['lip_sync_ms', 'barge_in_stop_ms']) {
        const value = timing[key];
        if (value == null) continue;
        if (typeof value !== 'number' || Number.isNaN(value) || value < 0) {
          throw new NaturalnessError('ratings_invalid', `turn ${turn.turn_ref} 的 timing.${key} 必须是非负数`);
        }
      }
    }
  }

  return { axes };
}

/** 生成空白评分表（三名评分员 × 轮次 × 维度，全部占位为 null） */
export function templateRatings({ sessionId = 'av-g1-sXX', turns = 12, raters = ['r1', 'r2', 'r3'], axes = ALL_DIMENSIONS } = {}) {
  const blank = Object.fromEntries(axes.map((axis) => [axis, null]));
  return {
    session_id: sessionId,
    profile: 'DP-A',
    captured_at: null,
    axes: [...axes],
    raters: [...raters],
    t4_first_frame_ms: null,
    turns: Array.from({ length: turns }, (_, i) => ({
      turn_ref: i + 1,
      stage: null,
      ratings: Object.fromEntries(raters.map((r) => [r, { ...blank }])),
      veto_events: [],
      timing: { lip_sync_ms: null, barge_in_stop_ms: null },
    })),
  };
}

/**
 * 场级聚合。判定顺序严格按 `18` §4：L0 机制级 → L1 客观 → L2 主观。
 * 返回的是**证据对象**（含逐维数字与否决明细），不是一句结论 —— Gate 报告要能复盘。
 */
export function scoreSession(input) {
  const { axes } = validateInput(input);
  const raters = input.raters;
  const visualOnly = !AUDITORY_DIMENSIONS.every((axis) => axes.includes(axis));

  const perTurn = input.turns.map((turn) => {
    const scores = {};
    for (const axis of axes) {
      scores[axis] = raters.reduce((sum, r) => sum + turn.ratings[r][axis], 0) / raters.length;
    }
    return { turn_ref: turn.turn_ref, stage: turn.stage ?? null, scores, veto_events: turn.veto_events ?? [], timing: turn.timing ?? null };
  });

  // ---- L0：一票否决 + 时序 ----
  const vetoByDimension = Object.fromEntries(ALL_DIMENSIONS.map((axis) => [axis, []]));
  const timingViolations = [];
  for (const turn of perTurn) {
    for (const code of turn.veto_events) {
      const event = VETO_EVENTS[code];
      for (const axis of event.dimensions) {
        vetoByDimension[axis].push({ code, turn_ref: turn.turn_ref, label: event.label });
      }
      if (event.layer === 'timing') timingViolations.push({ code, turn_ref: turn.turn_ref, label: event.label });
    }
    const timing = turn.timing ?? {};
    if (typeof timing.lip_sync_ms === 'number' && timing.lip_sync_ms > THRESHOLDS.lipSyncMs) {
      timingViolations.push({
        code: 'l1.lip_sync_over_80ms',
        turn_ref: turn.turn_ref,
        label: `口型同步 ${timing.lip_sync_ms}ms > ${THRESHOLDS.lipSyncMs}ms`,
      });
    }
    if (typeof timing.barge_in_stop_ms === 'number' && timing.barge_in_stop_ms > THRESHOLDS.bargeInStopMs) {
      timingViolations.push({
        code: 'l1.barge_in_over_300ms',
        turn_ref: turn.turn_ref,
        label: `打断停口 ${timing.barge_in_stop_ms}ms > ${THRESHOLDS.bargeInStopMs}ms`,
      });
    }
  }
  if (typeof input.t4_first_frame_ms === 'number' && input.t4_first_frame_ms > THRESHOLDS.t4FirstFrameMs) {
    timingViolations.push({
      code: 'l1.t4_over_300ms',
      turn_ref: null,
      label: `T4 首帧 ${input.t4_first_frame_ms}ms > ${THRESHOLDS.t4FirstFrameMs}ms（RC1 口径）`,
    });
  }

  // ---- L2：逐维场级分数 ----
  const dimensions = axes.map((axis) => {
    const layer = AUDITORY_DIMENSIONS.includes(axis) ? 'auditory' : 'visual';
    // 听觉子项只守木桶线：4.2 是 A1–A4 的**整体**门槛（18 §2.3），不逐子项要求 4.2，
    // 否则「A1 稍弱、A2–A4 很强」这种合理分布会被判死，反而逼评分员凑分。
    const target = layer === 'auditory' ? THRESHOLDS.floor : THRESHOLDS.visualTarget;
    const values = perTurn.map((t) => t.scores[axis]);
    const vetoes = vetoByDimension[axis];
    const mean = round2(values.reduce((a, b) => a + b, 0) / values.length);
    const p10 = round2(percentile10(values));
    const min = round2(Math.min(...values));

    let status = 'pass';
    const reasons = [];
    if (vetoes.length > 0) {
      status = 'veto';
      reasons.push(`一票否决：${vetoes.map((v) => `${v.code}@turn ${v.turn_ref}`).join('、')}`);
    } else if (mean < target || p10 < THRESHOLDS.floor) {
      status = 'fail';
      reasons.push(`均值 ${mean} / P10 ${p10} 未达 ${target} 与 ${THRESHOLDS.floor} 的组合要求`);
    }

    return { axis, label: DIMENSION_LABELS[axis], layer, target, mean, p10, min, status, vetoes, reasons, values: values.map(round2) };
  });

  // ---- 听觉整体（A1–A4 的轮内均值再聚合）----
  let auditoryOverall = null;
  if (!visualOnly) {
    const perTurnAuditory = perTurn.map((t) => AUDITORY_DIMENSIONS.reduce((sum, axis) => sum + t.scores[axis], 0) / AUDITORY_DIMENSIONS.length);
    const mean = round2(perTurnAuditory.reduce((a, b) => a + b, 0) / perTurnAuditory.length);
    const p10 = round2(percentile10(perTurnAuditory));
    const vetoed = AUDITORY_DIMENSIONS.some((axis) => vetoByDimension[axis].length > 0);
    let status = 'pass';
    const reasons = [];
    if (vetoed) {
      status = 'veto';
      reasons.push('听觉子项存在一票否决');
    } else if (mean < THRESHOLDS.auditoryTarget || p10 < THRESHOLDS.floor) {
      status = 'fail';
      reasons.push(`整体 ${mean} / P10 ${p10} 未达 ${THRESHOLDS.auditoryTarget} 与 ${THRESHOLDS.floor} 的组合要求`);
    }
    auditoryOverall = { target: THRESHOLDS.auditoryTarget, mean, p10, min: round2(Math.min(...perTurnAuditory)), status, reasons };
  }

  // ---- 评分员一致性 ----
  const calibration = {};
  for (const axis of axes) {
    let agree = 0;
    let total = 0;
    for (let i = 0; i < raters.length; i += 1) {
      for (let j = i + 1; j < raters.length; j += 1) {
        for (const turn of input.turns) {
          total += 1;
          if (Math.abs(turn.ratings[raters[i]][axis] - turn.ratings[raters[j]][axis]) <= THRESHOLDS.maxSpread) agree += 1;
        }
      }
    }
    const rate = total === 0 ? 1 : round2(agree / total);
    calibration[axis] = { within1: rate, ok: rate >= THRESHOLDS.agreementRate };
  }
  const calibrationOk = Object.values(calibration).every((c) => c.ok);

  // ---- 需复评的轮次（跨评分员跨度 >1）----
  const reviewTurns = [];
  for (const turn of input.turns) {
    const spreadDims = [];
    for (const axis of axes) {
      const values = raters.map((r) => turn.ratings[r][axis]);
      const spread = Math.max(...values) - Math.min(...values);
      if (spread > THRESHOLDS.maxSpread) spreadDims.push({ axis, values, spread });
    }
    if (spreadDims.length > 0) reviewTurns.push({ turn_ref: turn.turn_ref, dimensions: spreadDims });
  }

  // ---- 结论 ----
  const blockers = [];
  for (const dim of dimensions) {
    if (dim.status !== 'pass') blockers.push(`${dim.axis}: ${dim.reasons.join('；')}`);
  }
  if (auditoryOverall && auditoryOverall.status !== 'pass') blockers.push(`A*: ${auditoryOverall.reasons.join('；')}`);
  if (timingViolations.length > 0) blockers.push(`L1: ${timingViolations.map((v) => v.label).join('；')}`);

  let verdict;
  if (blockers.length > 0) verdict = 'fail';
  else if (reviewTurns.length > 0 || !calibrationOk) verdict = 'review_required';
  else verdict = 'pass';

  return {
    rubric: { version: 'V1.0', source: '18 V1.2 §2/§2.3/§3 + 25 V1.0' },
    session_id: input.session_id,
    profile: input.profile ?? null,
    captured_at: input.captured_at ?? null,
    scope: visualOnly ? 'visual_only' : 'full',
    raters: [...raters],
    turn_count: perTurn.length,
    dimensions,
    auditory_overall: auditoryOverall,
    timing_violations: timingViolations,
    calibration: { ok: calibrationOk, dimensions: calibration },
    review: { required: reviewTurns.length > 0 || !calibrationOk, turns: reviewTurns },
    gate_eligible: !visualOnly && verdict === 'pass',
    scope_warning: visualOnly ? '缺听觉轴 A1–A4：本报告只覆盖视觉，不得作为 G7 结论（18 §2.3）' : null,
    verdict,
    blockers,
  };
}

const fmt = (v) => (v == null ? '—' : Number.isInteger(v) ? `${v}.0` : String(v));

/** 渲染 Gate 报告（Markdown）。数字全部来自 `scoreSession`，不在这里做二次判断。 */
export function renderMarkdown(report) {
  const lines = [];
  lines.push(`# 自然度评分报告 · ${report.session_id}`);
  lines.push('');
  lines.push(`- 档位：${report.profile ?? '未标注'}｜评分员：${report.raters.join(' / ')}｜轮次：${report.turn_count}｜口径：${report.scope === 'full' ? '五维 + 听觉' : '仅视觉（不得作为 G7 结论）'}`);
  lines.push(`- 结论：**${report.verdict === 'pass' ? 'PASS' : report.verdict === 'fail' ? 'FAIL' : 'REVIEW REQUIRED'}**${report.gate_eligible ? '' : '（不可进 Gate）'}`);
  lines.push(`- 门槛：视觉 ≥${THRESHOLDS.visualTarget} / 听觉 ≥${THRESHOLDS.auditoryTarget} / 木桶线 ${THRESHOLDS.floor}｜P10 = 最差十分位（<${THRESHOLDS.p10MinTurns} 轮取最小值）`);
  if (report.scope_warning) lines.push(`- ⚠ ${report.scope_warning}`);
  lines.push('');
  lines.push('## 逐维结果');
  lines.push('');
  lines.push('| 维度 | 名称 | 均值 | P10 | 最低 | 目标 | 状态 | 说明 |');
  lines.push('|---|---|---|---|---|---|---|---|');
  for (const dim of report.dimensions) {
    const status = dim.status === 'pass' ? '✅' : dim.status === 'veto' ? '⛔ 否决' : '❌';
    lines.push(`| ${dim.axis} | ${dim.label} | ${fmt(dim.mean)} | ${fmt(dim.p10)} | ${fmt(dim.min)} | ${dim.target} | ${status} | ${dim.reasons.join('；') || '—'} |`);
  }
  if (report.auditory_overall) {
    const a = report.auditory_overall;
    const status = a.status === 'pass' ? '✅' : a.status === 'veto' ? '⛔ 否决' : '❌';
    lines.push(`| A* | 听觉整体 | ${fmt(a.mean)} | ${fmt(a.p10)} | ${fmt(a.min)} | ${a.target} | ${status} | ${a.reasons.join('；') || '—'} |`);
  }
  lines.push('');
  if (report.timing_violations.length > 0) {
    lines.push('## L1 客观违规');
    lines.push('');
    for (const v of report.timing_violations) {
      lines.push(`- \`${v.code}\`${v.turn_ref ? `（turn ${v.turn_ref}）` : ''}：${v.label}`);
    }
    lines.push('');
  }
  lines.push('## 评分员一致性');
  lines.push('');
  lines.push(`- 总体：${report.calibration.ok ? '达标' : '**未达标**'}（±1 分内视为一致，下限 ${THRESHOLDS.agreementRate}）`);
  lines.push(`- 逐维：${Object.entries(report.calibration.dimensions).map(([k, v]) => `${k} ${v.within1}${v.ok ? '' : '⚠'}`).join('｜')}`);
  if (report.review.turns.length > 0) {
    lines.push('');
    lines.push('## 需复评轮次');
    lines.push('');
    for (const turn of report.review.turns) {
      lines.push(`- turn ${turn.turn_ref}：${turn.dimensions.map((d) => `${d.axis}(${d.values.join(' / ')}，跨度 ${d.spread})`).join('；')}`);
    }
  }
  lines.push('');
  lines.push('## 阻断项');
  lines.push('');
  if (report.blockers.length === 0) lines.push('- 无');
  else for (const b of report.blockers) lines.push(`- ${b}`);
  lines.push('');
  lines.push('> 判据来源：`18` V1.2 §2/§2.3/§3 + `25` V1.0。`verdict=review_required` 时**不得**先判通过再补评 —— 复评完成前结论无效。');
  return `${lines.join('\n')}\n`;
}
