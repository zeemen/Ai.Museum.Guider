/**
 * Golden Conversation Set 加载器 + 校验器 + 覆盖度报告（零依赖）。
 *
 * 定位：Golden Set 的「机器层单一真相源」。
 *   内容：golden/gc-v1.0.jsonl      —— 122 组对话剧本（每组 3–8 轮）
 *   锚点：golden/anchors.json        —— 类型化占位锚点（馆方资料交割后替换 facts，剧本无需重写）
 *   形象：golden/avatar-samples.json —— B02 §136 要求的 6 段形象视频样本
 *
 * 上位依据：B02 §131–135（六维评分 / Golden Conversation Set / 至少包含 15 类 / 规模 100–150 组 × 3–8 轮）。
 * 任意一处改动都会由 test/golden-set.test.js 与 12 号文档同时失配 —— 这是防「三处口径分叉」的机制。
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 跨平台：必须用 fileURLToPath（Windows 上 new URL().pathname 会得到 "/D:/..."
// 而被解析为 "D:\D:\..."；macOS/Linux 上恰好正确 —— 属 Windows 迁移暴露的隐性 bug）。
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const GOLDEN_DIR = path.resolve(HERE, '../../golden');

// ------------------------------------------------------------------ 常量（封闭集）

/** 场景类别：B02 §133 的 15 类 + PW（主动欢迎，B02 §96-102） */
export const CATEGORIES = {
  NQ: '正常问答',
  FQ: '连续追问',
  PR: '代词追问',
  TC: '突然换话题',
  BI: '打断',
  PS: '说一半停顿',
  RP: '重复',
  CR: '纠正 AI',
  CH: '儿童表达',
  EL: '老人慢语速',
  MG: '多人抢话',
  NA: '无答案',
  WP: '错误前提',
  FA: '设施查询',
  MD: '媒体联动',
  PW: '主动欢迎',
};

/** 行为模式：对齐 interaction-plan.schema.json 的 turn.mode 封闭集 */
export const MODES = ['respond', 'proactive_welcome', 'clarify', 'recover'];

/** 六维评分：B02 §131 */
export const DIMS = [
  'Responsiveness',
  'Relevance',
  'Conversationality',
  'Avatar Naturalness',
  'Turn-taking',
  'Visual Consistency',
];

/** 七 Gate */
export const GATES = ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7'];

/** 对话剧本可覆盖的 Gate。G6（Stability）由 Soak Test（24h/48h/72h）覆盖，不由单组剧本表达。 */
export const GATES_BY_SCRIPT = ['G1', 'G2', 'G3', 'G4', 'G5', 'G7'];

/** 评分规则集（15 条）：每条 rubric 对应一类可判定能力 */
export const RUBRICS = [
  'R-FACT',   // 事实准确（数字/年代/材质不编造）
  'R-REF',    // 证据引用（有据可依，不裸答）
  'R-LEN',    // 长度控制（15–30s 默认，可自适应）
  'R-NOAFF',  // 不附和错误前提 / 不附和观众判断
  'R-REFUSE', // 宁可拒答不硬答（空检索降级）
  'R-TURN',   // Turn-taking（EOT 判定 / 不抢话 / 不催问）
  'R-BARGE',  // 打断响应（≤300ms 停止 + 正确转移）
  'R-CORR',   // 纠错与恢复（被指错后更正 / 不狡辩 / 不谄媚）
  'R-COH',    // 连贯（指代消解 / 跨轮一致 / 不机械复读）
  'R-NAV',    // 导航与设施（点位来自结构化字段）
  'R-MEDIA',  // 媒体联动（素材选择正确 / 双通道一致）
  'R-CHILD',  // 儿童适配（短句 / 比喻 / 趣味）
  'R-ELDER',  // 长者适配（降速 / 短句 / 耐心）
  'R-SAFE',   // 安全合规（馆规 / 越界 / 未成年人）
  'R-ID',     // 身份与标识（AI 身份明示 / 不伪装真人 / 口径统一）
];

/** Avatar 指令封闭集：对齐 avatar-command.schema.json 的 action */
export const AVATAR_ACTIONS = [
  'play_idle',
  'play_listening',
  'play_clip',
  'set_gaze',
  'set_emotion',
  'set_camera',
  'start_speaking',
  'stop_speaking',
  'reset',
];

export const PROFILES = ['adult', 'child', 'elder', 'group'];
export const ENVS = ['quiet', 'noisy', 'degraded'];

export const RANGE = {
  min: 100,          // B02 §134：100–150 组
  max: 150,
  turnsMin: 3,       // 每组 3–8 轮
  turnsMax: 8,
  perCategoryMin: 2, // 每类至少 2 组，避免「覆盖了但只覆盖一次」
};

// ------------------------------------------------------------------ 加载

export function loadJsonl(file = 'gc-v1.0.jsonl') {
  const text = fs.readFileSync(path.join(GOLDEN_DIR, file), 'utf8');
  return text
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

export function loadAnchors() {
  return JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, 'anchors.json'), 'utf8'));
}

export function loadAvatarSamples() {
  return JSON.parse(fs.readFileSync(path.join(GOLDEN_DIR, 'avatar-samples.json'), 'utf8'));
}

// ------------------------------------------------------------------ 校验

/**
 * @param {object[]} items Golden Conversation Set 条目
 * @param {{anchors: object}} opts
 * @returns {{ok: boolean, errors: string[]}}
 */
export function validateGoldenSet(items, { anchors }) {
  const errors = [];
  const anchorIds = new Set((anchors?.anchors ?? []).map((a) => a.id));

  if (items.length < RANGE.min || items.length > RANGE.max) {
    errors.push(`组数 ${items.length} 超出 ${RANGE.min}–${RANGE.max}（B02 §134）`);
  }

  const seen = new Set();
  for (const g of items) {
    const at = g.id ?? '(无 id)';

    if (!/^GC-[A-Z]{2}-\d{2}$/.test(g.id ?? '')) errors.push(`${at}: id 不符合 GC-<CAT>-<NN>`);
    if (seen.has(g.id)) errors.push(`${at}: id 重复`);
    seen.add(g.id);

    if (!(g.cat in CATEGORIES)) errors.push(`${at}: 未知类别 ${g.cat}`);
    if (!PROFILES.includes(g.profile)) errors.push(`${at}: 未知画像 ${g.profile}`);
    if (!ENVS.includes(g.env)) errors.push(`${at}: 未知环境 ${g.env}`);
    if (!anchorIds.has(g.anchor)) errors.push(`${at}: 锚点 ${g.anchor} 不在 anchors.json`);

    if (!Array.isArray(g.turns) || g.turns.length === 0) {
      errors.push(`${at}: turns 为空`);
    } else {
      if (g.n !== g.turns.length) errors.push(`${at}: n=${g.n} 与 turns 数 ${g.turns.length} 不一致`);
      if (g.turns.length < RANGE.turnsMin || g.turns.length > RANGE.turnsMax) {
        errors.push(`${at}: 轮数 ${g.turns.length} 超出 ${RANGE.turnsMin}–${RANGE.turnsMax}`);
      }
      g.turns.forEach((t, i) => {
        const tp = `${at}.turns[${i}]`;
        if (t.i !== i + 1) errors.push(`${tp}: 轮次编号 ${t.i} 应为 ${i + 1}`);
        if (typeof t.u !== 'string' || !t.u.trim()) errors.push(`${tp}: u（用户话语）为空`);
        if (!MODES.includes(t.mode)) errors.push(`${tp}: 未知行为模式 ${t.mode}`);
        if (!Array.isArray(t.chk) || t.chk.length === 0) errors.push(`${tp}: chk（判定要点）为空`);
        if (t.avatar !== undefined) {
          if (!Array.isArray(t.avatar)) errors.push(`${tp}: avatar 应为数组`);
          else {
            for (const a of t.avatar) {
              if (!AVATAR_ACTIONS.includes(a)) errors.push(`${tp}: avatar 动作 ${a} 不在 Avatar 指令封闭集`);
            }
          }
        }
      });
    }

    for (const d of g.dims ?? []) if (!DIMS.includes(d)) errors.push(`${at}: 未知维度 ${d}`);
    for (const gt of g.gates ?? []) {
      if (!GATES.includes(gt)) errors.push(`${at}: 未知 Gate ${gt}`);
      if (gt === 'G6') errors.push(`${at}: G6（Stability）应由 Soak Test 覆盖，不应标注在剧本上`);
    }
    for (const r of g.rubric ?? []) if (!RUBRICS.includes(r)) errors.push(`${at}: 未知 rubric ${r}`);

    if (!(g.dims ?? []).length) errors.push(`${at}: dims 为空`);
    if (!(g.gates ?? []).length) errors.push(`${at}: gates 为空`);
    if (!(g.rubric ?? []).length) errors.push(`${at}: rubric 为空`);
  }

  // —— 覆盖度（这是 Golden Set 存在的意义，必须机器保证）——
  const cats = new Set(items.map((g) => g.cat));
  for (const c of Object.keys(CATEGORIES)) {
    if (!cats.has(c)) errors.push(`覆盖缺口：类别 ${c}（${CATEGORIES[c]}）无任何剧本`);
  }
  const perCat = countBy(items, (g) => g.cat);
  for (const [c, n] of Object.entries(perCat)) {
    if (n < RANGE.perCategoryMin) errors.push(`覆盖不足：类别 ${c} 仅 ${n} 组（<${RANGE.perCategoryMin}）`);
  }
  const dimsUsed = new Set(items.flatMap((g) => g.dims));
  for (const d of DIMS) if (!dimsUsed.has(d)) errors.push(`覆盖缺口：六维维度 ${d} 未被任何剧本考察`);
  const gatesUsed = new Set(items.flatMap((g) => g.gates));
  for (const gt of GATES_BY_SCRIPT) if (!gatesUsed.has(gt)) errors.push(`覆盖缺口：Gate ${gt} 未被任何剧本承载`);
  const rubUsed = new Set(items.flatMap((g) => g.rubric));
  for (const r of RUBRICS) if (!rubUsed.has(r)) errors.push(`覆盖缺口：rubric ${r} 未被任何剧本使用`);
  const modesUsed = new Set(items.flatMap((g) => g.turns.map((t) => t.mode)));
  for (const m of MODES) if (!modesUsed.has(m)) errors.push(`覆盖缺口：行为模式 ${m} 未被任何剧本期望`);

  return { ok: errors.length === 0, errors };
}

export function validateAvatarSamples(samples) {
  const errors = [];
  if (!samples || !Array.isArray(samples.samples)) return { ok: false, errors: ['avatar-samples.json 结构不合法'] };
  const required = ['AV-01', 'AV-02', 'AV-03', 'AV-04', 'AV-05', 'AV-06'];
  const ids = samples.samples.map((s) => s.id);
  for (const id of required) if (!ids.includes(id)) errors.push(`缺形象样本 ${id}`);
  for (const s of samples.samples) {
    if (!(s.duration_s > 0)) errors.push(`${s.id}: duration_s 必须为正`);
    if (!Array.isArray(s.observe) || s.observe.length < 3) errors.push(`${s.id}: observe 至少 3 条观察点`);
    for (const d of s.dims ?? []) if (!DIMS.includes(d)) errors.push(`${s.id}: 未知维度 ${d}`);
    for (const gt of s.gates ?? []) if (!GATES.includes(gt)) errors.push(`${s.id}: 未知 Gate ${gt}`);
  }
  const dimsUsed = new Set(samples.samples.flatMap((s) => s.dims ?? []));
  if (!dimsUsed.has('Avatar Naturalness')) errors.push('形象样本未覆盖 Avatar Naturalness 维度');
  return { ok: errors.length === 0, errors };
}

// ------------------------------------------------------------------ 报告

function countBy(arr, fn) {
  const m = {};
  for (const x of arr) {
    const k = fn(x);
    m[k] = (m[k] ?? 0) + 1;
  }
  return m;
}

export function coverageReport(items, { anchors, samples }) {
  const L = [];
  const perCat = countBy(items, (g) => g.cat);
  const dims = countBy(items.flatMap((g) => g.dims), (x) => x);
  const gates = countBy(items.flatMap((g) => g.gates), (x) => x);
  const rub = countBy(items.flatMap((g) => g.rubric), (x) => x);
  const modes = countBy(items.flatMap((g) => g.turns.map((t) => t.mode)), (x) => x);
  const prof = countBy(items, (g) => g.profile);
  const env = countBy(items, (g) => g.env);
  const anc = countBy(items, (g) => g.anchor);
  const turns = items.reduce((s, g) => s + g.n, 0);

  const row = (title, m, label = (k) => k) => {
    L.push(`\n${title}`);
    L.push(
      Object.entries(m)
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `${label(k)}=${v}`)
        .join('  |  '),
    );
  };

  L.push(`Golden Conversation Set 覆盖报告  (ver ${items[0]?.ver ?? '?'})`);
  L.push(`组数 ${items.length}  ·  总轮数 ${turns}  ·  平均 ${(turns / items.length).toFixed(2)} 轮/组`);
  row('场景类别：', perCat, (k) => `${k}(${CATEGORIES[k] ?? '?'})`);
  row('行为模式：', modes);
  row('六维考察：', dims);
  row('Gate 承载：', gates);
  L.push('\n（G6 Stability 由 Soak Test 24h/48h/72h 覆盖，不在剧本层）');
  row('评分规则：', rub);
  row('观众画像：', prof);
  row('环境：', env);
  row('展品锚点：', anc);
  if (samples) L.push(`\n形象体验样本：${samples.samples.length} 段（${samples.samples.map((s) => s.id).join(' / ')}）`);
  if (anchors) {
    const ph = anchors.anchors.filter((a) => a.facts_status === 'placeholder').length;
    L.push(`展品锚点：${anchors.anchors.length} 个，其中 placeholder ${ph} 个（待馆方资料交割替换）`);
  }
  return L.join('\n');
}

// ------------------------------------------------------------------ CLI

if (process.argv[1] && process.argv[1].endsWith('golden-set.js')) {
  const items = loadJsonl();
  const anchors = loadAnchors();
  const samples = loadAvatarSamples();
  const a = validateGoldenSet(items, { anchors });
  const b = validateAvatarSamples(samples);
  console.log(coverageReport(items, { anchors, samples }));
  console.log(`\n对话剧本校验：${a.ok ? 'PASS' : 'FAIL'}`);
  a.errors.forEach((e) => console.log('  - ' + e));
  console.log(`形象样本校验：${b.ok ? 'PASS' : 'FAIL'}`);
  b.errors.forEach((e) => console.log('  - ' + e));
  process.exit(a.ok && b.ok ? 0 : 1);
}
