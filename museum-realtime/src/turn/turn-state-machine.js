/**
 * Turn-taking Engine —— 12 态状态机（W1 契约先行）。
 *
 * 依据：
 *  - B02 §17 Turn 状态（NO_SPEECH / USER_STARTING / USER_SPEAKING / USER_PAUSING /
 *    USER_FINISHED / AI_SPEAKING / USER_BARGE_IN）
 *  - B03 W1（IDLE / LISTENING / THINKING / SPEAKING / INTERRUPTED 五态粗投影）
 *  - 10 总表裁决 ⑨③：12 态为终态模型，W1 启用 5 态粗投影，W8 扩至完整态集
 *
 * 设计要点：
 *  1. 状态机**永远**跑 12 态终态模型；Avatar / UI 层通过 `projection` 消费粗态。
 *     这样 W8 扩态时**不需要改状态机**，只是让消费者开始读细态。
 *  2. 每次迁移产出一条 `turn.state_changed` Event Envelope —— 状态变化本身就是契约事件。
 *  3. 非法迁移一律**拒绝并保持原状态**（返回 ok:false），不抛异常，交由上层记 ERROR 态。
 */

import { createEnvelope, SeqAllocator, newSessionId, newTraceId } from '../contract/envelope.js';

/** 12 态终态模型 */
export const STATES = Object.freeze([
  'IDLE',
  'NO_SPEECH',
  'USER_STARTING',
  'USER_SPEAKING',
  'USER_PAUSING',
  'USER_FINISHED',
  'AI_THINKING',
  'AI_SPEAKING',
  'USER_BARGE_IN',
  'AI_INTERRUPTED',
  'RECOVERING',
  'ERROR',
]);

/** W1 五态粗投影（Avatar / UI 只消费这 5 个） */
export const W1_PROJECTION = Object.freeze({
  IDLE: 'IDLE',
  NO_SPEECH: 'LISTENING',
  USER_STARTING: 'LISTENING',
  USER_SPEAKING: 'LISTENING',
  USER_PAUSING: 'LISTENING',
  USER_FINISHED: 'THINKING',
  AI_THINKING: 'THINKING',
  AI_SPEAKING: 'SPEAKING',
  USER_BARGE_IN: 'INTERRUPTED',
  AI_INTERRUPTED: 'INTERRUPTED',
  RECOVERING: 'LISTENING',
  ERROR: 'IDLE',
});

/** W1 启用的粗态集合 */
export const W1_ENABLED_PROJECTIONS = Object.freeze([
  'IDLE',
  'LISTENING',
  'THINKING',
  'SPEAKING',
  'INTERRUPTED',
]);

/** 迁移表：from → { event: to } */
export const TRANSITIONS = Object.freeze({
  IDLE: { activate: 'NO_SPEECH', reset: 'IDLE' },
  NO_SPEECH: {
    voice_start: 'USER_STARTING',
    eot: 'USER_FINISHED',
    proactive: 'AI_THINKING',
    reset: 'IDLE',
  },
  USER_STARTING: {
    speech_continue: 'USER_SPEAKING',
    eot: 'USER_FINISHED',
    asr_fail: 'ERROR',
    cancel: 'NO_SPEECH',
  },
  USER_SPEAKING: {
    silence: 'USER_PAUSING',
    eot: 'USER_FINISHED',
    asr_fail: 'ERROR',
  },
  USER_PAUSING: {
    voice_resume: 'USER_SPEAKING',
    eot: 'USER_FINISHED',
    pause_timeout: 'USER_FINISHED',
  },
  USER_FINISHED: {
    agent_request: 'AI_THINKING',
    cancel: 'NO_SPEECH',
  },
  AI_THINKING: {
    first_audio: 'AI_SPEAKING',
    agent_error: 'ERROR',
    barge_in: 'USER_BARGE_IN',
    cancel: 'NO_SPEECH',
  },
  AI_SPEAKING: {
    segment_end: 'AI_SPEAKING',
    turn_complete: 'NO_SPEECH',
    barge_in: 'USER_BARGE_IN',
    error: 'ERROR',
  },
  USER_BARGE_IN: {
    cancel_ack: 'AI_INTERRUPTED',
    eot: 'USER_FINISHED',
  },
  AI_INTERRUPTED: {
    turn_closed: 'NO_SPEECH',
    correction: 'RECOVERING',
  },
  RECOVERING: {
    agent_request: 'AI_THINKING',
    turn_closed: 'NO_SPEECH',
  },
  ERROR: {
    reset: 'IDLE',
    recover: 'NO_SPEECH',
  },
});

export class TurnStateMachine {
  /**
   * @param {object} [opts]
   * @param {string} [opts.sessionId]
   * @param {number} [opts.turnId]   初始 turn 编号
   * @param {(e:object)=>void} [opts.onEvent] 事件出口（WS / 日志 / 测试）
   * @param {() => number} [opts.now] 注入时钟（便于测试与重放）
   */
  constructor(opts = {}) {
    this.sessionId = opts.sessionId ?? newSessionId();
    this.turnId = opts.turnId ?? 0;
    this.traceId = newTraceId();
    this.state = 'IDLE';
    this.since = (opts.now ?? Date.now)();
    this.seq = new SeqAllocator();
    this.onEvent = opts.onEvent ?? (() => {});
    this.now = opts.now ?? Date.now;
    this.history = [{ state: 'IDLE', at: this.since, reason: 'init' }];
  }

  /** 当前状态的 W1 粗投影 */
  get projection() {
    return W1_PROJECTION[this.state];
  }

  /**
   * 判定一次迁移是否合法（不产生副作用）。
   * @returns {{ok:boolean, to:string|null, reason?:string}}
   */
  can(event) {
    const table = TRANSITIONS[this.state];
    const to = table ? table[event] : undefined;
    if (!to) {
      return {
        ok: false,
        to: null,
        reason: `非法迁移：${this.state} --${event}--> (无目标状态)`,
      };
    }
    return { ok: true, to };
  }

  /**
   * 执行一次迁移。
   * @param {string} event
   * @param {object} [payload] 附加到事件载荷
   * @returns {{ok:boolean, from:string, to:string|null, event?:object, reason?:string}}
   */
  send(event, payload = {}) {
    const verdict = this.can(event);
    const from = this.state;

    if (!verdict.ok) {
      return { ok: false, from, to: null, reason: verdict.reason };
    }

    const to = verdict.to;
    // 进入第一个用户态时开启新 turn
    if (from === 'IDLE' || from === 'NO_SPEECH') {
      if (to === 'USER_STARTING' || to === 'AI_THINKING') this.turnId += 1;
    }
    if (from === 'AI_INTERRUPTED' || from === 'USER_FINISHED') {
      // 落到下一轮时保持 turn 连续，由调用方决定续接
    }

    this.state = to;
    this.since = this.now();
    this.history.push({ state: to, at: this.since, reason: event });

    const envelope = createEnvelope({
      type: 'turn.state_changed',
      source: 'system',
      sessionId: this.sessionId,
      traceId: this.traceId,
      turnId: this.turnId,
      seq: this.seq.next(this.turnId),
      ts: this.since,
      payload: {
        state: to,
        projection: W1_PROJECTION[to],
        turn_id: this.turnId,
        since_ms: this.since,
        reason: event,
        ...payload,
      },
    });

    this.onEvent(envelope);
    return { ok: true, from, to, event: envelope };
  }

  /** 强制回到 IDLE（异常兜底 / 终端重置） */
  reset() {
    this.state = 'IDLE';
    this.since = this.now();
    this.history.push({ state: 'IDLE', at: this.since, reason: 'reset' });
  }

  snapshot() {
    return {
      state: this.state,
      projection: this.projection,
      turn_id: this.turnId,
      since_ms: this.since,
      reason: this.history.at(-1)?.reason,
    };
  }
}

/** 供契约测试使用：验证迁移表自洽（目标状态必须是合法状态） */
export function assertTransitionTableConsistent() {
  const problems = [];
  for (const [from, table] of Object.entries(TRANSITIONS)) {
    if (!STATES.includes(from)) problems.push(`未知源状态：${from}`);
    for (const [event, to] of Object.entries(table)) {
      if (!STATES.includes(to)) problems.push(`未知目标状态：${from} --${event}--> ${to}`);
    }
  }
  for (const s of STATES) {
    if (!W1_PROJECTION[s]) problems.push(`状态 ${s} 缺少 W1 粗投影`);
    if (!TRANSITIONS[s]) problems.push(`状态 ${s} 缺少迁移表条目`);
  }
  return problems;
}
