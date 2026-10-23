/**
 * 跨 provider 横向评测（10 总表 §7 #21 的第二半）。
 *
 * 目的不是"选一个最强模型"，而是回答三个可判定问题：
 *   1. 同一批展馆问句，各家的**成功率 / 时延**是否满足 TTFMA 预算；
 *   2. 换 provider 后**回答内容漂移多大**（用于判断能否互为备份）；
 *   3. 失败时**错误码分布**是否指向配置问题（401/超时）而非模型能力。
 *
 * 评测只读配置、不改配置；报告落 JSON + Markdown，可进 CI 作为回归基线。
 */

/** 分位数（线性插值，n=1 直接返回该值） */
export function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * p;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

/** 粗粒度文本相似度：字符 2-gram Jaccard（够用于"漂移有多大"的判断，不用于质量评分） */
export function textSimilarity(a, b) {
  const grams = (s) => {
    const t = String(s || '').replace(/\s+/g, '');
    const set = new Set();
    for (let i = 0; i < t.length - 1; i += 1) set.add(t.slice(i, i + 2));
    if (t.length === 1) set.add(t);
    return set;
  };
  const A = grams(a); const B = grams(b);
  if (A.size === 0 && B.size === 0) return 1;
  let inter = 0;
  for (const g of A) if (B.has(g)) inter += 1;
  return Number((inter / (A.size + B.size - inter)).toFixed(4));
}

/**
 * @param {object} opts
 * @param {object} opts.gateway createModelGateway 的返回值
 * @param {string[]} opts.instances 参与评测的实例 id
 * @param {Array<{id:string, prompt:string, system?:string}>} opts.cases
 * @param {number} [opts.repeats] 每个用例重复次数（取时延分布）
 * @param {Function} [opts.onProgress]
 */
export async function evaluateProviders({ gateway, instances, cases, repeats = 1, onProgress = () => {} }) {
  if (!Array.isArray(instances) || instances.length === 0) throw new Error('instances 不能为空');
  if (!Array.isArray(cases) || cases.length === 0) throw new Error('cases 不能为空');

  const runs = [];
  const texts = new Map(); // `${instance}::${caseId}` → 最后一次文本

  for (const instance of instances) {
    for (const c of cases) {
      for (let r = 0; r < repeats; r += 1) {
        const started = Date.now();
        try {
          const out = await gateway.generate({ instance, prompt: c.prompt, system: c.system });
          const latencyMs = Date.now() - started;
          texts.set(`${instance}::${c.id}`, out.text);
          runs.push({
            instance, caseId: c.id, repeat: r, ok: true, latencyMs,
            gatewayLatencyMs: out.trace?.latencyMs ?? latencyMs,
            usage: out.usage, textLength: out.text.length, errorCode: null,
          });
        } catch (err) {
          runs.push({
            instance, caseId: c.id, repeat: r, ok: false, latencyMs: Date.now() - started,
            gatewayLatencyMs: null, usage: null, textLength: 0, errorCode: err.code || 'unknown',
            errorMessage: err.message,
          });
        }
        onProgress({ instance, caseId: c.id, repeat: r });
      }
    }
  }

  const summary = instances.map((instance) => {
    const mine = runs.filter((r) => r.instance === instance);
    const ok = mine.filter((r) => r.ok);
    const lat = ok.map((r) => r.latencyMs);
    const errors = {};
    for (const r of mine.filter((x) => !x.ok)) errors[r.errorCode] = (errors[r.errorCode] || 0) + 1;
    return {
      instance,
      runs: mine.length,
      ok: ok.length,
      successRate: Number((ok.length / mine.length).toFixed(3)),
      p50Ms: percentile(lat, 0.5),
      p95Ms: percentile(lat, 0.95),
      p99Ms: percentile(lat, 0.99),
      meanOutputTokens: ok.length
        ? Number((ok.reduce((s, r) => s + (r.usage?.output_tokens ?? 0), 0) / ok.length).toFixed(1))
        : null,
      errors,
    };
  });

  // 以第一个实例为参照，算内容漂移（只对双方都成功的用例）
  const reference = instances[0];
  const drift = {};
  for (const instance of instances.slice(1)) {
    const sims = [];
    for (const c of cases) {
      const a = texts.get(`${reference}::${c.id}`);
      const b = texts.get(`${instance}::${c.id}`);
      if (typeof a === 'string' && typeof b === 'string') sims.push(textSimilarity(a, b));
    }
    drift[instance] = sims.length
      ? { vs: reference, cases: sims.length, meanSimilarity: Number((sims.reduce((s, v) => s + v, 0) / sims.length).toFixed(4)), min: Math.min(...sims) }
      : { vs: reference, cases: 0, meanSimilarity: null, min: null };
  }

  return {
    generatedAt: new Date().toISOString(),
    configFingerprint: gateway.fingerprint(),
    instances, cases: cases.map((c) => c.id), repeats,
    summary, drift, runs,
  };
}

/** 渲染成可直接贴进报告的 Markdown */
export function renderEvalMarkdown(result) {
  const lines = [];
  lines.push('# Model Gateway 横向评测');
  lines.push('');
  lines.push(`- 配置指纹：\`${result.configFingerprint}\`｜用例 ${result.cases.length} 条 × 重复 ${result.repeats} 次｜生成于 ${result.generatedAt}`);
  lines.push('');
  lines.push('| 实例 | 成功率 | P50 | P95 | P99 | 平均输出 token | 错误分布 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const s of result.summary) {
    const errs = Object.entries(s.errors).map(([k, v]) => `${k}×${v}`).join('、') || '—';
    lines.push(`| ${s.instance} | ${(s.successRate * 100).toFixed(1)}% | ${fmt(s.p50Ms)} | ${fmt(s.p95Ms)} | ${fmt(s.p99Ms)} | ${s.meanOutputTokens ?? '—'} | ${errs} |`);
  }
  if (Object.keys(result.drift).length > 0) {
    lines.push('');
    lines.push('**内容漂移**（2-gram Jaccard，仅统计双方都成功的用例；1.0 = 完全一致）');
    lines.push('');
    lines.push('| 实例 | 参照 | 可比用例 | 平均相似度 | 最低 |');
    lines.push('|---|---|---|---|---|');
    for (const [k, d] of Object.entries(result.drift)) {
      lines.push(`| ${k} | ${d.vs} | ${d.cases} | ${d.meanSimilarity ?? '—'} | ${d.min ?? '—'} |`);
    }
  }
  return lines.join('\n');
}

function fmt(v) {
  return v === null || v === undefined ? '—' : `${Math.round(v)} ms`;
}
