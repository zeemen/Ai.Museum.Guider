/**
 * Latency Logger —— 首响与打断时延测量（B04 Task 024）。
 *
 * 里程碑（B02 §24）：
 *   T0 用户说完（EOT）
 *   T1 用户说完被判定（Turn detection done）
 *   T2 Context ready
 *   T3 Agent request sent
 *   T4 Agent first plan/answer ready
 *   T5 TTS first audio
 *   T6 Avatar first motion
 *   T7 AI first meaningful audio（= TTFMA 落点）
 */

export const MARKS = Object.freeze({
  T0: 'user_finished',
  T1: 'turn_detected',
  T2: 'context_ready',
  T3: 'agent_requested',
  T4: 'agent_ready',
  T5: 'tts_first_audio',
  T6: 'avatar_first_motion',
  T7: 'first_meaningful_audio',
});

export class LatencyLogger {
  constructor({ clock = Date.now } = {}) {
    this.clock = clock;
    this.turns = new Map(); // turnId -> { marks:{}, bargeInMs, aborted }
  }

  _turn(turnId) {
    if (!this.turns.has(turnId)) {
      this.turns.set(turnId, { turnId, marks: {}, bargeInMs: null, aborted: false });
    }
    return this.turns.get(turnId);
  }

  mark(turnId, mark, atMs) {
    const t = this._turn(turnId);
    t.marks[mark] = atMs ?? this.clock();
    return this;
  }

  /** 记录打断时延：从 barge-in 检出到 AI 实际停止 */
  bargeIn(turnId, ms) {
    this._turn(turnId).bargeInMs = ms;
    return this;
  }

  abort(turnId) {
    this._turn(turnId).aborted = true;
    return this;
  }

  /** 单 turn 结果 */
  turnReport(turnId) {
    const t = this.turns.get(turnId);
    if (!t) return null;
    const m = t.marks;
    const ttfma = m.T0 !== undefined && m.T7 !== undefined ? m.T7 - m.T0 : null;
    return {
      turn_id: turnId,
      aborted: t.aborted,
      ttfma_ms: ttfma,
      turn_detection_ms: m.T0 !== undefined && m.T1 !== undefined ? m.T1 - m.T0 : null,
      agent_ms: m.T3 !== undefined && m.T4 !== undefined ? m.T4 - m.T3 : null,
      tts_first_audio_ms: m.T4 !== undefined && m.T5 !== undefined ? m.T5 - m.T4 : null,
      avatar_first_motion_ms: m.T4 !== undefined && m.T6 !== undefined ? m.T6 - m.T4 : null,
      barge_in_ms: t.bargeInMs,
      marks: { ...m },
    };
  }

  /** 汇总报告 + Gate 判定（W1 Gate：TTFMA P95 < 2.5s；Barge-in < 400ms） */
  report({ ttfmaP95BudgetMs = 2500, bargeInBudgetMs = 400 } = {}) {
    const turns = [...this.turns.keys()].map((id) => this.turnReport(id));
    const tt = turns.map((t) => t.ttfma_ms).filter((v) => v !== null).sort((a, b) => a - b);
    const bi = turns.map((t) => t.barge_in_ms).filter((v) => v !== null).sort((a, b) => a - b);
    const pct = (arr, p) => {
      if (!arr.length) return null;
      const idx = Math.min(arr.length - 1, Math.ceil((p / 100) * arr.length) - 1);
      return arr[Math.max(0, idx)];
    };
    const p50 = pct(tt, 50);
    const p95 = pct(tt, 95);
    const bargeInP95 = pct(bi, 95);
    return {
      turns,
      turn_count: turns.length,
      ttfma: { p50, p95, samples: tt },
      barge_in: { p95: bargeInP95, samples: bi },
      gates: {
        ttfma_p95_pass: p95 !== null && p95 < ttfmaP95BudgetMs,
        barge_in_pass: bargeInP95 !== null && bargeInP95 < bargeInBudgetMs,
      },
      budget: { ttfmaP95BudgetMs, bargeInBudgetMs },
    };
  }
}
