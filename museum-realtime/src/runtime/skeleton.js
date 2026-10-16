/**
 * Conversation Skeleton（W1 交付物 · R0）—— 把「能听 → 能答 → 能打断 → 能重听」串成一条可跑的链路。
 *
 * 链路（B03 W1 / 10 总表裁决 17）：
 *   Visitor → Microphone(Mock) → VAD(Mock) → ASR(Mock)
 *     → Turn-taking Engine（12 态 / W1 五态粗投影）
 *     → Mock Agent → Streaming TTS(Mock) → 口型引擎 Adapter(Mock)
 *     → Mock Avatar Player（素材层）
 *
 * 本文件是**编排层**，不实现任何 AI 能力；所有外部依赖都走 Adapter 接口，
 * 所以 D0 验证 / 真实引擎到位后可以逐个替换而不动编排逻辑。
 */

import { TurnStateMachine } from '../turn/turn-state-machine.js';
import { CancellationRegistry } from '../runtime/cancellation.js';
import { LatencyLogger } from '../metrics/latency-logger.js';
import { MockAsr, defaultSleep } from '../adapters/mock-asr.js';
import { MockAgent } from '../adapters/mock-agent.js';
import { MockTts } from '../adapters/mock-tts.js';
import { MockAvatarPlayer } from '../adapters/mock-avatar.js';
import { createEnvelope } from '../contract/envelope.js';
import { assertWire, assertAgentResponse } from '../contract/agent-wire.js';

/** 会话级编排器 */
export class ConversationSkeleton {
  constructor({
    sessionId = 'SES-DEMO-01',
    sleep = defaultSleep,
    agentDelayMs = 0,
    agentAdapter = null,
    contextProvider = null,
    avatarFactory = null,
    ttsFirstAudioMs = 60,
    ttsTimeScale = 1,
    avatarStopLatencyMs = 0,
    wallClock = () => Date.now(),
    /** 虚拟时钟：测试可注入，用于得到确定性时延数字 */
    now = () => Date.now(),
  } = {}) {
    this.sessionId = sessionId;
    this.sleep = sleep;
    this.now = now;
    this.wallClock = wallClock;
    this.events = [];
    this.listeners = new Set();

    this.registry = new CancellationRegistry();
    this.latency = new LatencyLogger({ clock: now });

    this.sm = new TurnStateMachine({
      sessionId,
      now,
      onEvent: (e) => this._publish(e),
    });
    this.traceId = this.sm.traceId;

    const deps = { emit: (e) => this._emitRaw(e), sleep };
    this.asr = new MockAsr(deps);
    this.agent = agentAdapter ?? new MockAgent({ sleep, responseDelayMs: agentDelayMs });
    this.contextProvider = contextProvider ?? (agentAdapter ? (() => ({})) : (({ turnId }) => ({
      space_id: 'SPACE-HALL-A', current_exhibit_id: 'EX-0117', visitor_type: 'general', history_turns: turnId - 1,
    })));
    this.avatar = avatarFactory ? avatarFactory({ emit: deps.emit, sleep, traceId: this.traceId, sessionId,
      makeExchange: ({ type, turnId, payload, expectReply = true }) => {
        const seq = this._nextSeq(turnId);
        const responseSeq = expectReply ? this._nextSeq(turnId) : null;
        const envelope = createEnvelope({ type, source: 'system', sessionId, traceId: this.traceId, turnId, seq,
          ts: this.now(), payload: expectReply ? { ...payload, reply_seq: responseSeq } : payload });
        return { envelope, responseSeq };
      },
      onHostFault: ({ turnId }) => {
        if (turnId !== this.turnId || !['AI_THINKING', 'AI_SPEAKING'].includes(this.state)) return;
        this.registry.cancel(turnId, 'avatar_host_failed');
        this.latency.abort(turnId);
        this._emitRaw({ type: 'avatar.error', source: 'avatar', turnId, payload: { code: 'avatar_host_failed' } });
        this._transition(this.state === 'AI_SPEAKING' ? 'error' : 'agent_error');
      },
    })
      : new MockAvatarPlayer({ emit: deps.emit, sleep, stopLatencyMs: avatarStopLatencyMs });
    this.tts = new MockTts({
      emit: deps.emit,
      sleep,
      firstAudioMs: ttsFirstAudioMs,
      timeScale: ttsTimeScale,
    });
  }

  on(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get state() {
    return this.sm.state;
  }

  get projection() {
    return this.sm.projection;
  }

  get turnId() {
    return this.sm.turnId;
  }

  _nextSeq(turnId) {
    return this.sm.seq.next(turnId);
  }

  /** 所有源头的事件都先汇到这里，统一补全 Envelope 再外发 */
  _emitRaw({ type, source, turnId, seq, payload, ts }) {
    const envelope = createEnvelope({
      type,
      source,
      sessionId: this.sessionId,
      traceId: this.traceId,
      turnId: turnId ?? this.turnId,
      seq: seq ?? this._nextSeq(turnId ?? this.turnId),
      ts: ts ?? this.now(),
      payload,
    });
    this._publish(envelope);
    return envelope;
  }

  _publish(envelope) {
    this.events.push(envelope);
    for (const fn of this.listeners) fn(envelope);
  }

  /** 便捷：状态机迁移 + 断言 */
  _transition(event, payload) {
    return this.sm.send(event, payload);
  }

  /**
   * 跑完一轮完整对话（脚本化用户输入）。
   * @param {{partials?:string[], final:string, stepMs?:number}} script
   */
  async handleUtterance(script) {
    if (this.sm.state === 'IDLE') this._transition('activate');

    if (!this.sm.can('voice_start').ok) throw new Error('conversation_busy');

    // —— 用户开口 ——
    this._transition('voice_start');
    const turnId = this.turnId;
    const token = this.registry.issue(turnId, 'utterance');

    this._transition('speech_continue');
    const asrResult = await this.asr.run({
      turnId,
      nextSeq: () => this._nextSeq(turnId),
      script,
    });

    // —— End-of-Turn ——
    // T0 = 用户真实说完（ASR 出 final）；T1 = 系统判定说完（语义 EOT 完成）
    this.latency.mark(turnId, 'T0', this.now());
    this._transition('silence');
    this._transition('eot');
    this.latency.mark(turnId, 'T1', this.now());

    const agentResult = await this._respond(turnId, token, asrResult.text);
    return agentResult;
  }

  /** Agent → TTS → Avatar（也用于主动迎宾 / 纠错恢复） */
  async _respond(turnId, token, queryText) {
    this._transition('agent_request');
    const current = () => !token.cancelled && this.turnId === turnId && this.registry.get(turnId) === token;
    const discarded = () => {
      this.latency.abort(turnId);
      return { interrupted: true, turnId };
    };
    let response;
    try {
      const context = await this.contextProvider({ sessionId: this.sessionId, turnId, token });
      if (!current()) return discarded();
      this.latency.mark(turnId, 'T2', this.now());
      const request = {
        request_id: `REQ-${turnId}`, trace_id: this.traceId, turn_id: turnId, session_id: this.sessionId,
        query: { text: queryText, is_final: true, language: 'zh-CN' }, context: structuredClone(context),
        mode: 'respond', budget_ms: { first_audio_target_ms: 1200, total_target_ms: 30000 },
      };
      assertWire('agent-request', request);
      // Reserve both slots before synchronous event listeners can interrupt.
      const requestSeq = this._nextSeq(turnId);
      const responseSeq = this._nextSeq(turnId);
      this.latency.mark(turnId, 'T3', this.now());
      const envelope = this._emitRaw({
        type: 'agent.request', source: 'system', turnId, seq: requestSeq, payload: structuredClone(request),
      });
      if (!current()) return discarded();
      response = await this.agent.respond(request, token, { envelope, responseSeq });
      if (!current() || this.state !== 'AI_THINKING') return discarded();
      assertAgentResponse(response, request);
      this.latency.mark(turnId, 'T4', this.now());
      this._emitRaw({ type: 'agent.response', source: 'agent', turnId, seq: responseSeq, payload: structuredClone(response) });
    } catch {
      if (!current()) return discarded();
      this.latency.abort(turnId);
      this._emitRaw({ type: 'agent.error', source: 'system', turnId, payload: { code: 'agent_request_failed' } });
      if (current() && this.state === 'AI_THINKING') this._transition('agent_error');
      throw new Error('agent_request_failed');
    }
    if (!current() || this.state !== 'AI_THINKING') return discarded();

    if (response.status === 'unknown') {
      this._emitRaw({
        type: 'agent.unknown',
        source: 'agent',
        turnId,
        payload: { reason: 'evidence_gate', text: 'NO_GROUNDED_ANSWER' },
      });
    }

    if (!current() || this.state !== 'AI_THINKING') return discarded();

    // —— 口型引擎 + Avatar 就位 ——
    try {
      const avatarResult = await this.avatar.apply({
        command_id: `CMD-${turnId}-speak`,
        trace_id: this.traceId,
        turn_id: turnId,
        action: 'start_speaking',
        clip_id: response.avatar_plan.clip_id,
        emotion_tag: response.avatar_plan.emotion_tag,
        gaze_variant: response.avatar_plan.gaze_variant,
        camera_direction: response.avatar_plan.camera_direction,
        audio_segment_id: response.speech_plan.segments[0].segment_id,
        fade_ms: 120,
      });
      if (current() && !avatarResult?.ok) throw new Error('avatar_not_started');
    } catch {
      if (!current()) return discarded();
      this.latency.abort(turnId);
      this._emitRaw({ type: 'avatar.error', source: 'avatar', turnId, payload: { code: 'avatar_request_failed' } });
      if (this.state === 'AI_THINKING') this._transition('agent_error');
      throw new Error('avatar_request_failed');
    }
    if (!current() || this.state !== 'AI_THINKING') return discarded();
    this.latency.mark(turnId, 'T6', this.now());

    // —— 流式 TTS（首音即 TTFMA 落点）——
    let firstAudioFired = false;
    const ttsPromise = this.tts.run({
      turnId,
      nextSeq: () => this._nextSeq(turnId),
      speechPlan: response.speech_plan,
      token,
      onMark: (m) => {
        if (!current()) return;
        this.latency.mark(turnId, m, this.now());
        if (m === 'T5' && !firstAudioFired) {
          firstAudioFired = true;
          this.latency.mark(turnId, 'T7', this.now());
          this._transition('first_audio');
        }
      },
    });

    const ttsResult = await ttsPromise;
    if (ttsResult.interrupted || !current()) {
      this.latency.abort(turnId);
      return { interrupted: true, turnId, response };
    }

    try {
      const stopped = await this.avatar.apply({ command_id: `CMD-${turnId}-complete`, trace_id: this.traceId,
        turn_id: turnId, action: 'reset' });
      if (current() && !stopped?.stopped && !stopped?.ok) throw new Error('avatar_not_stopped');
    } catch {
      if (!current()) return discarded();
      this.latency.abort(turnId);
      this._emitRaw({ type: 'avatar.error', source: 'avatar', turnId, payload: { code: 'avatar_stop_failed' } });
      if (this.state === 'AI_SPEAKING') this._transition('error');
      throw new Error('avatar_stop_failed');
    }
    if (!current()) return discarded();
    this._transition('turn_complete');
    return { interrupted: false, turnId, response };
  }

  /**
   * 打断（Barge-in）。返回打断时延（ms）。
   * 真实场景由 VAD + AEC + Playback Reference 触发；此处由调用方显式触发。
   */
  async interrupt(reason = 'user_barge_in') {
    const started = this.now();
    const turnId = this.turnId;
    if (this.sm.state !== 'AI_SPEAKING' && this.sm.state !== 'AI_THINKING') {
      return { ok: false, reason: `当前状态 ${this.sm.state} 不支持打断`, latencyMs: null };
    }

    this._transition('barge_in');
    this.registry.cancel(turnId, reason);
    this.latency.abort(turnId);

    await this.avatar.apply({
      command_id: `CMD-${turnId}-stop`,
      trace_id: this.traceId,
      turn_id: turnId,
      action: 'stop_speaking',
    });

    const latencyMs = this.now() - started;
    this.latency.bargeIn(turnId, latencyMs);
    if (this.turnId === turnId && this.state === 'USER_BARGE_IN') this._transition('cancel_ack');
    return { ok: true, latencyMs, turnId };
  }

  /** 打断后重新进入监听（R0 演示的第 4、5 步） */
  resumeListening() {
    return this._transition('turn_closed');
  }

  report() {
    return this.latency.report();
  }
}
