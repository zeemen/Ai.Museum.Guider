/**
 * 场级（整场走查）评分与要件判定（上位依据：`19` V1.0 §3 / §5 / §6 / §8 / §10.1）。
 *
 * 与 `rubric.js` 的分工（`19` §1.2 三方分工的同一条线）：
 *   - `rubric.js`  → **轮级 → 场级**的「一个人像不像人」：V1–V5 / A1–A4 / T-a–T-e；
 *   - 本模块      → **场级**的「一场导览像不像真人带团」：S1–S5 五阶段 + F-a~F-d 无缝四要件
 *                   + L-a~L-d 联动时序 + E1–E7 七子系统。
 *
 * 这份模块存在的理由只有一个：`19` §10.1 要求「五阶段分别打分、F/L 逐条对错」，
 * 但只要判定停在纸面，最常见的绕法就是 **抽一段最好看的单轮送评**。
 * 所以这里把三件事做成硬约束：
 *  1. **五阶段缺一不可** —— 少任何一段直接 `incomplete`，不给「部分通过」；
 *  2. **要件二元判定** —— F/L 只有 pass / fail（外加有据可查的 waive），没有「基本符合」；
 *  3. **`na` 必须自证** —— 某档不具备某能力可以说，但必须在 `experience_delta` 里声明过；
 *     静默豁免一律判 fail（`19` §7.2 / §7.3）。
 *
 * 分数口径同 `18`：0–5，步进 0.5。
 */

import { NaturalnessError } from './rubric.js';

// 供 CLI 与测试统一从本模块取错误类型（与本模块同生共死的校验错误）
export { NaturalnessError };

/** 五阶段（`19` §2.1）—— 顺序即报告顺序 */
export const STAGES = Object.freeze(['S1', 'S2', 'S3', 'S4', 'S5']);

export const STAGE_LABELS = Object.freeze({
  S1: '迎接 · 识客',
  S2: '定向 · 试探',
  S3: '导览讲解',
  S4: '问答咨询',
  S5: '收束 · 告别',
});

/**
 * 门槛（`19` §8 L2 + §10.1）。
 * ⚠ 任何一项要改都是**裁决变更**（`19` §13），不得在本文件里顺手调。
 */
export const VENUE_THRESHOLDS = Object.freeze({
  /** 五阶段各自的目标分（`19` §8 L2） */
  stageTarget: 4.0,
  /** 木桶线：任一阶段低于此值即 NO-GO */
  floor: 3.5,
  minRaters: 3,
  /** 同一阶段跨评分员允许跨度 */
  maxSpread: 1,
  agreementRate: 0.8,
  /** 整场走查最短时长（`19` §10.1：≥8 分钟真实交互） */
  minDurationMinutes: 8,
  /** 打断 → 声画同停（与 `18` T-c 同口径） */
  bargeInStopMs: 300,
  /** 灯光 / 音量渐变建议下限（`19` §6；0 = 硬切，直接判 fail） */
  transitionMinMs: 300,
  /** 位置切换 → 内容正确率（沿用 G4） */
  currentExhibitAccuracy: 0.99,
});

/**
 * 一票否决事件表（`19` §3 F-a~F-d、§6 L-a~L-d、§5 E1–E7）。
 * `requirement` = 该事件归入的判据编号，报告里按判据聚合。
 * 代码风格同 `rubric.js`：`fb.cs_template` —— 可被日志与报告**受控检索**。
 */
export const VENUE_VETO_EVENTS = Object.freeze({
  // ---- F-a 无模式提示 ----
  'fa.mode_hint': { requirement: 'F-a', label: '出现模式切换提示（提示音 / 复位动画 / 重新唤醒 / 屏幕提示）' },
  'fa.freeze_on_switch': { requirement: 'F-a', label: '阶段切换时数字人突然定格' },
  // ---- F-b 无客服腔 ----
  'fb.cs_template': { requirement: 'F-b', label: '使用模板客服话术（术语黑名单命中）' },
  'fb.repeat_apology_3x': { requirement: 'F-b', label: '「没听懂，请再说一遍」类话术重复 ≥3 次' },
  // ---- F-c 记忆连贯 ----
  'fc.self_intro_repeat': { requirement: 'F-c', label: '同一场次内重复自我介绍' },
  'fc.preference_reask': { requirement: 'F-c', label: '把观众已说过的偏好当新信息重新询问' },
  'fc.context_reset': { requirement: 'F-c', label: '问答从零开始（不承接 S3 已讲内容）' },
  // ---- F-d 退出自然 ----
  'fd.hard_follow': { requirement: 'F-d', label: '硬跟随（观众走到哪讲到哪）' },
  'fd.abrupt_silence': { requirement: 'F-d', label: '突兀静音（说到一半硬停）' },
  'fd.farewell_loop': { requirement: 'F-d', label: '告别循环播放 / 重复告别' },
  // ---- L-a 指令前置 ----
  'la.device_late': { requirement: 'L-a', label: '已说到但设备未响应（手势已指、灯未亮）' },
  // ---- L-b 过渡平滑 ----
  'lb.hard_cut': { requirement: 'L-b', label: '灯光 / 屏幕硬切（无渐变）' },
  'lb.volume_jump': { requirement: 'L-b', label: '音量跳变（忽大忽小）' },
  'lb.screen_flash': { requirement: 'L-b', label: '屏幕闪黑' },
  // ---- L-c 可恢复 ----
  'lc.stuck_on_device': { requirement: 'L-c', label: '设备不响应导致卡住 / 重试 / 中断讲解' },
  'lc.silent_failure': { requirement: 'L-c', label: '联动失败无留痕（静默失败）' },
  // ---- L-d 不抢戏 ----
  'ld.steals_attention': { requirement: 'L-d', label: '灯光 / 音响变化抢走注意力（观众转头看灯）' },
  // ---- E1 场景位置 ----
  'e1.stale_exhibit': { requirement: 'E1', label: '换区后仍讲上一件展品' },
  'e1.wrong_exhibit': { requirement: 'E1', label: '当前展品识别错误导致讲错' },
  // ---- E2 内容数据 ----
  'e2.screen_voice_mismatch': { requirement: 'E2', label: '屏幕与口述不同源（说的和屏上不是一件展品）' },
  // ---- E3 灯光 ----
  'e3.light_late': { requirement: 'E3', label: '灯光变化晚于指向动作' },
  'e3.light_hard_cut': { requirement: 'E3', label: '灯光骤亮 / 骤暗（硬切刺眼）' },
  // ---- E4 音响 ----
  'e4.howl': { requirement: 'E4', label: '与其他点位 / 环境广播啸叫' },
  'e4.aec_missing': { requirement: 'E4', label: 'AEC 参考端未回送（导致打断失效）' },
  // ---- E5 播放控制 ----
  'e5.resume_from_start': { requirement: 'E5', label: '恢复播放从头开始（未续播）' },
  'e5.stop_not_synced': { requirement: 'E5', label: '打断 >300ms 未声画同停' },
  // ---- E6 音量控制 ----
  'e6.three_layer_override': { requirement: 'E6', label: '三层音量互相覆盖（调媒体音量带下 TTS）' },
  'e6.loudness_drift': { requirement: 'E6', label: '目标响度漂移（波动 >3 LU）' },
  // ---- E7 后台中控 ----
  'e7.unauthorized_call': { requirement: 'E7', label: '越权调用设备' },
  'e7.silent_degrade': { requirement: 'E7', label: '设备不可用时静默降级（未留痕）' },
});

/**
 * 判据清单与「是否允许 na」。
 * - F / L 要件：**与硬件无关**，任何档都必须满足 → 不允许 na（`19` §7.1）。
 *   唯一例外是馆方明文要求固定话术（`19` §3 特例），走 `waivers`，必须记录依据。
 * - E1–E7：允许 na，但必须已在 `experience_delta` 声明（`19` §7.2），否则判 fail。
 */
export const REQUIREMENTS = Object.freeze({
  'F-a': { layer: 'seamless', label: '无模式提示', naAllowed: false },
  'F-b': { layer: 'seamless', label: '无客服腔', naAllowed: false, waivable: true },
  'F-c': { layer: 'seamless', label: '记忆连贯', naAllowed: false },
  'F-d': { layer: 'seamless', label: '退出自然', naAllowed: false },
  'L-a': { layer: 'linkage', label: '指令前置', naAllowed: false },
  'L-b': { layer: 'linkage', label: '过渡平滑', naAllowed: false },
  'L-c': { layer: 'linkage', label: '可恢复', naAllowed: false },
  'L-d': { layer: 'linkage', label: '不抢戏', naAllowed: false },
  E1: { layer: 'environment', label: '场景 / 位置', naAllowed: true },
  E2: { layer: 'environment', label: '内容 / 数据', naAllowed: true },
  E3: { layer: 'environment', label: '灯光', naAllowed: true },
  E4: { layer: 'environment', label: '音响', naAllowed: true },
  E5: { layer: 'environment', label: '播放控制', naAllowed: true },
  E6: { layer: 'environment', label: '音量控制', naAllowed: true },
  E7: { layer: 'environment', label: '后台 / 中控', naAllowed: true },
});

export const ALL_REQUIREMENTS = Object.freeze(Object.keys(REQUIREMENTS));

const round2 = (v) => Math.round(v * 100) / 100;

function assert(cond, code, message) {
  if (!cond) throw new NaturalnessError(code, message);
}

/**
 * 校验输入。**宽进严出**：结构不对立刻报错，不猜、不补默认值。
 */
function validateInput(input) {
  assert(input && typeof input === 'object' && !Array.isArray(input), 'venue_input_invalid', '输入必须是对象');
  assert(typeof input.session_id === 'string' && input.session_id.length > 0, 'venue_input_invalid', 'session_id 必填');

  const raters = input.raters;
  assert(Array.isArray(raters) && raters.length > 0, 'venue_input_invalid', 'raters 必须是非空数组');
  assert(new Set(raters).size === raters.length, 'venue_input_invalid', 'raters 不得重复');
  assert(raters.length >= VENUE_THRESHOLDS.minRaters, 'rater_count_insufficient', `整场走查评分员至少 ${VENUE_THRESHOLDS.minRaters} 人（19 §10.1）`);

  assert(Array.isArray(input.stages), 'venue_input_invalid', 'stages 必须是数组');
  const seen = new Set();
  for (const entry of input.stages) {
    assert(entry && typeof entry === 'object', 'venue_input_invalid', 'stages 每项必须是对象');
    assert(STAGES.includes(entry.stage), 'unknown_stage', `未知阶段 ${entry.stage}（只允许 S1–S5）`);
    assert(!seen.has(entry.stage), 'duplicate_stage', `阶段 ${entry.stage} 重复（同一阶段的多次观测请用 occurrences 记）`);
    seen.add(entry.stage);
    assert(entry.ratings && typeof entry.ratings === 'object', 'venue_input_invalid', `阶段 ${entry.stage} 缺 ratings`);
    for (const rater of raters) {
      const value = entry.ratings[rater];
      assert(typeof value === 'number' && Number.isFinite(value), 'ratings_invalid', `阶段 ${entry.stage} 缺评分员 ${rater} 的分数`);
      assert(value >= 0 && value <= 5, 'ratings_invalid', `阶段 ${entry.stage} 的 ${rater} 分数须在 0–5`);
    }
  }

  if (input.duration_minutes != null) {
    assert(typeof input.duration_minutes === 'number' && input.duration_minutes > 0, 'venue_input_invalid', 'duration_minutes 必须是正数');
  }

  const req = input.requirements ?? {};
  assert(typeof req === 'object' && !Array.isArray(req), 'venue_input_invalid', 'requirements 必须是对象');
  for (const [code, value] of Object.entries(req)) {
    assert(Object.hasOwn(REQUIREMENTS, code), 'unknown_requirement', `未知判据 ${code}（见 src/evaluation/venue-rubric.js::REQUIREMENTS）`);
    const verdict = typeof value === 'string' ? value : value?.verdict;
    assert(['pass', 'fail', 'na'].includes(verdict), 'venue_input_invalid', `判据 ${code} 的结论只能是 pass / fail / na`);
  }

  const checks = input.checks ?? [];
  assert(Array.isArray(checks), 'venue_input_invalid', 'checks 必须是数组');
  for (const check of checks) {
    assert(check && typeof check === 'object', 'venue_input_invalid', 'checks 每项必须是对象');
    assert(Object.hasOwn(VENUE_VETO_EVENTS, check.code), 'unknown_veto_event', `否决事件 ${check.code} 不在受控词表内（见 venue-rubric.js::VENUE_VETO_EVENTS）`);
    assert(typeof check.hit === 'boolean', 'venue_input_invalid', `否决事件 ${check.code} 的 hit 必须是布尔值`);
  }

  const objective = input.objective ?? {};
  assert(typeof objective === 'object' && !Array.isArray(objective), 'venue_input_invalid', 'objective 必须是对象');

  const declared = input.experience_delta_declared ?? {};
  assert(typeof declared === 'object' && !Array.isArray(declared), 'venue_input_invalid', 'experience_delta_declared 必须是对象');

  // 馆方豁免（`19` §3 特例：明文要求固定话术）。只对 waivable 判据生效，且必须写明依据。
  const waivers = input.waivers ?? {};
  assert(typeof waivers === 'object' && !Array.isArray(waivers), 'venue_input_invalid', 'waivers 必须是对象');
  for (const [code, waiver] of Object.entries(waivers)) {
    assert(Object.hasOwn(REQUIREMENTS, code), 'unknown_requirement', `未知判据 ${code}`);
    assert(REQUIREMENTS[code].waivable === true, 'waiver_not_allowed', `判据 ${code} 不接受豁免（19 §13：降门槛即裁决变更）`);
    assert(typeof waiver === 'object' && typeof waiver.basis === 'string' && waiver.basis.length > 0, 'waiver_invalid', `判据 ${code} 的豁免必须写明馆方依据（basis）`);
    assert(waiver.single_use_confirmed === true, 'waiver_invalid', `判据 ${code} 的豁免须确认「同一场次未重复播放同一句」（19 §3 特例）`);
  }

  return { raters, requirements: req, checks, objective, declared, waivers };
}

/** 把 requirement 的写法（字符串或对象）统一成 { verdict, evidence } */
function normalizeRequirement(value) {
  if (typeof value === 'string') return { verdict: value, evidence: null };
  return { verdict: value.verdict, evidence: value.evidence ?? null };
}

/**
 * 场级判定。顺序：**结构完整 → L0 要件 → L2 阶段分 → L1 客观项 → 一致性**。
 * 与 `18` 的差别：阶段数固定为 5，样本天然不足，故阶段层**看最小值**（不做 P10 平滑）。
 */
export function scoreVenue(input) {
  const { raters, requirements, checks, objective, declared, waivers } = validateInput(input);

  // ---- 完整性：五阶段缺一不可（19 §10.1）----
  const present = new Set(input.stages.map((s) => s.stage));
  const missing = STAGES.filter((s) => !present.has(s));
  const durationOk = input.duration_minutes == null ? null : input.duration_minutes >= VENUE_THRESHOLDS.minDurationMinutes;

  // ---- L0-1：否决事件按判据聚合 ----
  const hitChecks = checks.filter((c) => c.hit === true);
  const vetoByRequirement = Object.fromEntries(ALL_REQUIREMENTS.map((code) => [code, []]));
  for (const check of hitChecks) {
    const event = VENUE_VETO_EVENTS[check.code];
    vetoByRequirement[event.requirement].push({
      code: check.code,
      label: event.label,
      evidence: check.evidence ?? null,
      stage: check.stage ?? null,
    });
  }

  // ---- L0-2：要件判定（F/L 不许 na；E 的 na 必须有声明）----
  const requirementResults = ALL_REQUIREMENTS.map((code) => {
    const meta = REQUIREMENTS[code];
    const given = requirements[code] ? normalizeRequirement(requirements[code]) : null;
    const vetoes = vetoByRequirement[code];

    let verdict;
    const reasons = [];
    const waiver = waivers[code] ?? null;

    if (vetoes.length > 0) {
      // `19` §3 特例：馆方明文要求固定话术时，**允许该句存在**，但「同一场次重复播放同一句」不豁免。
      const onlyWaivableHit = vetoes.every((v) => v.code === 'fb.cs_template');
      if (waiver && onlyWaivableHit) {
        verdict = 'waived';
        reasons.push(`馆方明文要求固定话术，已豁免：${waiver.basis}（须写入验收报告，19 §3）`);
      } else {
        verdict = 'fail';
        reasons.push(`否决事件：${vetoes.map((v) => v.code).join('、')}`);
      }
    } else if (given == null) {
      // 未逐条判 → 不能算过（19 §10.1「逐条对/错」）
      verdict = 'fail';
      reasons.push('未逐条判定（整场走查要求 F/L/E 逐条对错，不得以总分代替）');
    } else if (given.verdict === 'na') {
      if (!meta.naAllowed) {
        verdict = 'fail';
        reasons.push('该要件不允许 na（F/L 与硬件无关，任何档都须满足，19 §7.1）');
      } else if (declared[code] === true) {
        verdict = 'na';
        reasons.push(`已在 experience_delta 声明不具备该能力（19 §7.2），不计入通过`);
      } else {
        verdict = 'fail';
        reasons.push('声明 na 但未在 experience_delta 登记 —— 静默豁免（19 §7.3）');
      }
    } else if (given.verdict === 'fail') {
      verdict = 'fail';
      reasons.push(given.evidence ? `判定不合格：${given.evidence}` : '判定不合格');
    } else {
      verdict = 'pass';
    }

    return { code, label: meta.label, layer: meta.layer, verdict, evidence: given?.evidence ?? null, vetoes, reasons };
  });

  // ---- L2：五阶段分数（阶段层看最小值，少样本不平滑）----
  const stages = STAGES.map((stage) => {
    const entry = input.stages.find((s) => s.stage === stage);
    if (!entry) {
      return {
        stage,
        label: STAGE_LABELS[stage],
        present: false,
        mean: null,
        min: null,
        status: 'missing',
        reasons: ['该阶段未走查（整场必须 S1→S5 完整，19 §10.1）'],
        values: [],
      };
    }
    const values = raters.map((r) => entry.ratings[r]);
    const mean = round2(values.reduce((a, b) => a + b, 0) / values.length);
    const min = round2(Math.min(...values));
    // 阶段相关的否决事件（check.stage 命中该阶段）
    const stageVetoes = hitChecks.filter((c) => c.stage === stage);
    const reasons = [];
    let status = 'pass';
    if (stageVetoes.length > 0) {
      status = 'veto';
      reasons.push(`阶段内否决事件：${stageVetoes.map((c) => c.code).join('、')}`);
    } else if (min < VENUE_THRESHOLDS.floor) {
      status = 'fail';
      reasons.push(`最低分 ${min} < 木桶线 ${VENUE_THRESHOLDS.floor}`);
    } else if (mean < VENUE_THRESHOLDS.stageTarget) {
      status = 'fail';
      reasons.push(`均值 ${mean} < 阶段目标 ${VENUE_THRESHOLDS.stageTarget}`);
    }
    return {
      stage,
      label: STAGE_LABELS[stage],
      present: true,
      occurrences: entry.occurrences ?? 1,
      mean,
      min,
      status,
      reasons,
      values: values.map(round2),
    };
  });

  // ---- L1：客观项 ----
  const objectiveResults = [];
  if (typeof objective.barge_in_stop_ms === 'number') {
    const ok = objective.barge_in_stop_ms <= VENUE_THRESHOLDS.bargeInStopMs;
    objectiveResults.push({
      code: 'o.barge_in_stop',
      label: `打断 → 声画同停 ${objective.barge_in_stop_ms}ms（≤${VENUE_THRESHOLDS.bargeInStopMs}ms）`,
      ok,
      blocking: true,
    });
  }
  if (typeof objective.linkage_failures_silent === 'number') {
    const ok = objective.linkage_failures_silent === 0;
    objectiveResults.push({
      code: 'o.silent_failures',
      label: `联动静默失败 ${objective.linkage_failures_silent} 次（须 = 0）`,
      ok,
      blocking: true,
    });
  }
  if (typeof objective.current_exhibit_accuracy === 'number') {
    const ok = objective.current_exhibit_accuracy >= VENUE_THRESHOLDS.currentExhibitAccuracy;
    objectiveResults.push({
      code: 'o.current_exhibit',
      label: `当前展品正确率 ${(objective.current_exhibit_accuracy * 100).toFixed(2)}%（≥${(VENUE_THRESHOLDS.currentExhibitAccuracy * 100).toFixed(0)}%）`,
      ok,
      blocking: true,
    });
  }
  if (typeof objective.transition_min_ms === 'number') {
    // 0 = 硬切（L-b 明写不合格）；>0 但低于建议值 → 只记为 warning，不单独阻断
    const hardCut = objective.transition_min_ms === 0;
    const low = objective.transition_min_ms > 0 && objective.transition_min_ms < VENUE_THRESHOLDS.transitionMinMs;
    objectiveResults.push({
      code: 'o.transition',
      label: `最短渐变 ${objective.transition_min_ms}ms（建议 ≥${VENUE_THRESHOLDS.transitionMinMs}ms）`,
      ok: !hardCut,
      warning: low,
      blocking: hardCut,
    });
  }
  if (typeof objective.unauthorized_calls === 'number') {
    objectiveResults.push({
      code: 'o.unauthorized',
      label: `越权调用 ${objective.unauthorized_calls} 次（须 = 0，G5）`,
      ok: objective.unauthorized_calls === 0,
      blocking: true,
    });
  }

  // ---- 评分员一致性 ----
  const calibration = {};
  for (const stage of STAGES) {
    const entry = input.stages.find((s) => s.stage === stage);
    if (!entry) continue;
    let agree = 0;
    let total = 0;
    for (let i = 0; i < raters.length; i += 1) {
      for (let j = i + 1; j < raters.length; j += 1) {
        total += 1;
        if (Math.abs(entry.ratings[raters[i]] - entry.ratings[raters[j]]) <= VENUE_THRESHOLDS.maxSpread) agree += 1;
      }
    }
    calibration[stage] = { within1: total === 0 ? 1 : round2(agree / total), ok: total === 0 ? true : agree / total >= VENUE_THRESHOLDS.agreementRate };
  }
  const calibrationOk = Object.keys(calibration).every((k) => calibration[k].ok);

  const reviewStages = [];
  for (const stage of STAGES) {
    const entry = input.stages.find((s) => s.stage === stage);
    if (!entry) continue;
    const values = raters.map((r) => entry.ratings[r]);
    const spread = Math.max(...values) - Math.min(...values);
    if (spread > VENUE_THRESHOLDS.maxSpread) reviewStages.push({ stage, values, spread });
  }

  // ---- 结论 ----
  const blockers = [];
  for (const req of requirementResults) {
    if (req.verdict === 'fail') blockers.push(`${req.code} ${req.label}：${req.reasons.join('；')}`);
  }
  for (const stage of stages) {
    if (stage.status !== 'pass') blockers.push(`${stage.stage} ${stage.label}：${stage.reasons.join('；')}`);
  }
  for (const obj of objectiveResults) {
    if (obj.blocking && !obj.ok) blockers.push(`L1 ${obj.label}`);
  }
  if (missing.length > 0) blockers.push(`五阶段不完整：缺 ${missing.join('、')}（19 §10.1）`);
  if (durationOk === false) blockers.push(`整场时长 ${input.duration_minutes} 分钟 < ${VENUE_THRESHOLDS.minDurationMinutes} 分钟（19 §10.1）`);

  let verdict;
  if (blockers.length > 0) verdict = 'fail';
  else if (reviewStages.length > 0 || !calibrationOk) verdict = 'review_required';
  else verdict = 'pass';

  const naRequirements = requirementResults.filter((r) => r.verdict === 'na').map((r) => r.code);
  const warnings = objectiveResults.filter((o) => o.warning).map((o) => o.label);

  return {
    rubric: { version: 'V1.0', source: '19 V1.0 §3/§5/§6/§8/§10.1' },
    session_id: input.session_id,
    profile: input.profile ?? null,
    captured_at: input.captured_at ?? null,
    duration_minutes: input.duration_minutes ?? null,
    raters: [...raters],
    completeness: { missing_stages: missing, duration_minutes_ok: durationOk, complete: missing.length === 0 && durationOk !== false },
    stages,
    requirements: requirementResults,
    objective: objectiveResults,
    warnings,
    na_declared: naRequirements,
    calibration: { ok: calibrationOk, stages: calibration },
    review: { required: reviewStages.length > 0 || !calibrationOk, stages: reviewStages },
    blockers,
    // 有 na 声明的场次不能作为「全能力」结论对外（19 §7.2）
    gate_eligible: verdict === 'pass' && naRequirements.length === 0,
    verdict,
  };
}

/**
 * 渲染 Markdown 报告。**必须逐条列出**：只报总分等于没评（`19` §11 第 7 条）。
 */
export function renderVenueMarkdown(report) {
  const lines = [];
  const icon = { pass: '✅', fail: '❌', veto: '⛔', na: '➖', missing: '⬜' };
  lines.push(`# 整场走查报告 · ${report.session_id}`);
  lines.push('');
  lines.push(`- 依据：${report.rubric.source}`);
  lines.push(`- 档位：${report.profile ?? '未声明'}｜时长：${report.duration_minutes ?? '未记录'} 分钟｜评分员：${report.raters.join(' / ')}`);
  lines.push(`- 门槛：五阶段各 ≥${VENUE_THRESHOLDS.stageTarget}、木桶线 ${VENUE_THRESHOLDS.floor}；F/L 要件一票否决`);
  lines.push(`- **结论：${report.verdict}**${report.gate_eligible ? '' : '（不可作为对外全能力结论）'}`);
  lines.push('');

  lines.push('## 五阶段');
  lines.push('');
  lines.push('| 阶段 | 名称 | 观测次数 | 均值 | 最低分 | 判定 | 说明 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const s of report.stages) {
    lines.push(`| ${s.stage} | ${s.label} | ${s.present ? s.occurrences : '—'} | ${s.mean ?? '—'} | ${s.min ?? '—'} | ${icon[s.status] ?? s.status} | ${s.reasons.join('；') || '—'} |`);
  }
  lines.push('');

  lines.push('## 要件（F / L / E）');
  lines.push('');
  lines.push('| 判据 | 名称 | 判定 | 证据 / 说明 |');
  lines.push('|---|---|---|---|');
  for (const r of report.requirements) {
    lines.push(`| ${r.code} | ${r.label} | ${icon[r.verdict] ?? r.verdict} | ${r.reasons.join('；') || r.evidence || '—'} |`);
  }
  lines.push('');

  if (report.objective.length > 0) {
    lines.push('## 客观项（L1）');
    lines.push('');
    lines.push('| 指标 | 判定 |');
    lines.push('|---|---|');
    for (const o of report.objective) {
      lines.push(`| ${o.label} | ${o.ok ? '✅' : '❌'}${o.warning ? '（低于建议值）' : ''} |`);
    }
    lines.push('');
  }

  if (report.na_declared.length > 0) {
    lines.push(`> ⚠ 本场次有 ${report.na_declared.length} 项能力以 \`na\` 声明不具备：${report.na_declared.join('、')} —— 已在 \`experience_delta\` 登记，**不得对外称该档具备该联动**（\`19\` §7.2）。`);
    lines.push('');
  }
  if (report.warnings.length > 0) {
    lines.push(`> 提示：${report.warnings.join('；')}`);
    lines.push('');
  }

  if (report.blockers.length > 0) {
    lines.push('## 阻断项');
    lines.push('');
    for (const b of report.blockers) lines.push(`- ${b}`);
    lines.push('');
  }

  if (report.review.required) {
    lines.push('## 需复评');
    lines.push('');
    for (const r of report.review.stages) {
      lines.push(`- ${r.stage}：跨评分员跨度 ${r.spread}（${r.values.join(' / ')}）`);
    }
    if (!report.calibration.ok) lines.push('- 评分员一致率未达 80%，须重新校准后再评');
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}

/**
 * 空白评分表（整场走查用）。五阶段一次性给全，避免「先评两段看看」。
 */
export function templateVenue(input = {}) {
  const raters = input.raters ?? ['r1', 'r2', 'r3'];
  assert(raters.length >= VENUE_THRESHOLDS.minRaters, 'rater_count_insufficient', `整场走查评分员至少 ${VENUE_THRESHOLDS.minRaters} 人`);
  return {
    session_id: input.sessionId ?? 'venue-sXX',
    profile: input.profile ?? 'DP-A',
    captured_at: null,
    duration_minutes: null,
    raters: [...raters],
    stages: STAGES.map((stage) => ({
      stage,
      occurrences: 1,
      ratings: Object.fromEntries(raters.map((r) => [r, null])),
    })),
    requirements: Object.fromEntries(ALL_REQUIREMENTS.map((code) => [code, { verdict: null, evidence: '' }])),
    checks: [],
    objective: {
      barge_in_stop_ms: null,
      linkage_failures_silent: null,
      current_exhibit_accuracy: null,
      transition_min_ms: null,
      unauthorized_calls: null,
    },
    experience_delta_declared: {},
  };
}
