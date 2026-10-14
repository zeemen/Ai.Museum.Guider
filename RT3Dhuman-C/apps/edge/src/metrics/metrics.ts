/**
 * 可观测性(§13):每轮延迟瀑布 T0–T5 + 百分位统计。
 * 判断真实瓶颈,不凭感觉优化。
 */
import type { AnswerMode, IntentId } from '@rt3d/protocol';

export interface TurnTrace {
  turn_id: string;
  session_id: string;
  trace_id: string;
  intent?: IntentId;
  answer_mode?: AnswerMode;
  query?: string;
  /** 各锚点墙钟 ms */
  t1_asr_final?: number;
  t2_retrieval?: number;
  t3_llm_first?: number;
  t4_tts_first?: number;
  t5_first_audio?: number;
  interrupted?: boolean;
}

const MAX_TRACES = 500;

export class MetricsStore {
  private traces: TurnTrace[] = [];

  begin(trace: TurnTrace): TurnTrace {
    this.traces.push(trace);
    if (this.traces.length > MAX_TRACES) this.traces = this.traces.slice(-MAX_TRACES);
    return trace;
  }

  find(turnId: string): TurnTrace | undefined {
    return this.traces.find((t) => t.turn_id === turnId);
  }

  /** SLO 口径(R2):asr.final → 声卡首播 */
  latencies(): number[] {
    return this.traces
      .filter((t) => t.t1_asr_final !== undefined && t.t5_first_audio !== undefined)
      .map((t) => t.t5_first_audio! - t.t1_asr_final!);
  }

  percentile(values: number[], p: number): number | null {
    if (values.length === 0) return null;
    const sorted = [...values].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
    return sorted[Math.max(0, idx)];
  }

  summary(): Record<string, unknown> {
    const lat = this.latencies();
    const modeCount: Record<string, number> = {};
    for (const t of this.traces) {
      if (t.answer_mode) modeCount[t.answer_mode] = (modeCount[t.answer_mode] ?? 0) + 1;
    }
    return {
      turns: this.traces.length,
      interrupted: this.traces.filter((t) => t.interrupted).length,
      answer_modes: modeCount,
      first_audio_latency_ms: {
        p50: this.percentile(lat, 50),
        p95: this.percentile(lat, 95),
        p99: this.percentile(lat, 99),
        samples: lat.length,
      },
      recent: this.traces.slice(-20).map((t) => ({
        turn: t.turn_id,
        intent: t.intent,
        mode: t.answer_mode,
        query: t.query,
        waterfall_ms:
          t.t1_asr_final !== undefined
            ? {
                t2_retrieval: t.t2_retrieval !== undefined ? t.t2_retrieval - t.t1_asr_final : null,
                t3_llm_first: t.t3_llm_first !== undefined ? t.t3_llm_first - t.t1_asr_final : null,
                t4_tts_first: t.t4_tts_first !== undefined ? t.t4_tts_first - t.t1_asr_final : null,
                t5_first_audio: t.t5_first_audio !== undefined ? t.t5_first_audio - t.t1_asr_final : null,
              }
            : null,
        interrupted: t.interrupted ?? false,
      })),
    };
  }
}
