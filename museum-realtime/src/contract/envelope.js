/** 统一 Event Envelope 工厂（契约：contracts/event-envelope.schema.json）。 */

let counter = 0;

export function nextEventId() {
  counter = (counter + 1) % 10000;
  const rand = Math.floor(Math.random() * 0xffffffff)
    .toString(16)
    .padStart(8, '0');
  return `EVT-${rand}-${String(counter).padStart(4, '0')}`;
}

export function newSessionId(prefix = 'SES') {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
}

export function newTraceId(prefix = 'TRC') {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e4).toString(36)}`;
}

/**
 * 构造一个合法 Event Envelope。
 * @param {object} o
 * @param {string} o.type      命名空间.动作
 * @param {string} o.source    client|asr|agent|tts|avatar|knowledge|ui|system
 * @param {object} o.payload
 * @param {string} o.sessionId
 * @param {string} o.traceId
 * @param {number} o.turnId
 * @param {number} o.seq
 * @param {number} [o.ts]      epoch ms，默认 Date.now()
 */
export function createEnvelope({
  type,
  source,
  payload,
  sessionId,
  traceId,
  turnId,
  seq,
  ts,
}) {
  return {
    event_id: nextEventId(),
    trace_id: traceId,
    session_id: sessionId,
    turn_id: turnId,
    seq,
    type,
    ts: new Date(ts ?? Date.now()).toISOString(),
    source,
    payload: payload ?? {},
  };
}

/** 序列号分配器：每个 turn 一条独立 seq 线。 */
export class SeqAllocator {
  constructor() {
    this.lines = new Map();
  }

  next(turnId) {
    const cur = this.lines.get(turnId) ?? 0;
    this.lines.set(turnId, cur + 1);
    return cur;
  }
}
