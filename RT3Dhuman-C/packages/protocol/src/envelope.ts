/**
 * 统一事件信封(R4, §9.2)。
 * 控制面 WS JSON;高频 FaceFrame 在 PoC 模式下也走 JSON(生产禁止,§9.3),
 * 正式部署替换为媒体面二进制包头。
 */
import { SCHEMA_VERSION } from './enums.js';

export interface Envelope<T = unknown> {
  schema_version: string;
  /** 事件类型,如 `asr.final` / `face.frame` */
  type: string;
  session_id: string;
  /** 每轮递增 turn-<n> */
  turn_id: string;
  /** LLM/TTS/Face 任务代次,打断即失效;客户端只接受当前代次 */
  generation_id: string;
  /** 流内分片排序 */
  seq: number;
  /** UTC 墙钟,仅日志审计用 */
  ts_wall_ms: number;
  /** 本轮媒体时戳(T0 起);音画同步只认 PTS 与播放游标 */
  pts_ms: number;
  trace_id: string;
  payload: T;
}

export interface EnvelopeInit {
  session_id: string;
  turn_id: string;
  generation_id: string;
  trace_id: string;
}

/** 服务端/客户端共用的信封工厂:每个流各自维护 seq 计数 */
export function createEnvelopeFactory(init: EnvelopeInit) {
  let seq = 0;
  return function make<T>(type: string, payload: T, pts_ms = 0): Envelope<T> {
    return {
      schema_version: SCHEMA_VERSION,
      type,
      session_id: init.session_id,
      turn_id: init.turn_id,
      generation_id: init.generation_id,
      seq: seq++,
      ts_wall_ms: Date.now(),
      pts_ms,
      trace_id: init.trace_id,
      payload,
    };
  };
}

/** 入站消息的最小校验(系统边界校验,失败即拒收) */
export function parseEnvelope(raw: string): Envelope | null {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const e = data as Record<string, unknown>;
  if (typeof e.type !== 'string' || e.type.length === 0) return null;
  if (typeof e.session_id !== 'string') return null;
  // 宽容:客户端首条 session.start 可不带 turn/generation
  return {
    schema_version: typeof e.schema_version === 'string' ? e.schema_version : SCHEMA_VERSION,
    type: e.type,
    session_id: e.session_id,
    turn_id: typeof e.turn_id === 'string' ? e.turn_id : '',
    generation_id: typeof e.generation_id === 'string' ? e.generation_id : '',
    seq: typeof e.seq === 'number' ? e.seq : 0,
    ts_wall_ms: typeof e.ts_wall_ms === 'number' ? e.ts_wall_ms : Date.now(),
    pts_ms: typeof e.pts_ms === 'number' ? e.pts_ms : 0,
    trace_id: typeof e.trace_id === 'string' ? e.trace_id : '',
    payload: e.payload ?? {},
  };
}
