/**
 * Mock Avatar Player（B04 Task 019/021/022/023 的骨架对照）—— 替代真实 2D 形象播放器。
 *
 * 契约要点：
 *  - 只接受 contracts/avatar-command.schema.json 描述的指令；
 *  - 素材层状态机基础版（B04 Task 020）只暴露 **W1 五态粗投影**；
 *  - 收到 stop_speaking / reset 时必须**立即**回 avatar.event(stopped)，用于测 Barge-in 时延。
 */

import { W1_ENABLED_PROJECTIONS } from '../turn/turn-state-machine.js';

export const MEDIA_SLOTS = Object.freeze({
  idle: 'clips/idle_base.mp4',
  listening: 'clips/listen_nod.mp4',
  thinking: 'clips/think_hold.mp4',
  speaking: 'clips/speak_neutral.mp4',
  interrupted: 'clips/speak_hold_frame.png',
});

export class MockAvatarPlayer {
  constructor({ emit, sleep, stopLatencyMs = 0 } = {}) {
    this.emit = emit;
    this.sleep = sleep;
    this.stopLatencyMs = stopLatencyMs; // 真实播放器收口延迟（用于测 Barge-in 时延）
    this.current = 'IDLE';
    this.currentClip = MEDIA_SLOTS.idle;
    this.playing = false;
  }

  /** 接收一条指令并执行（Mock 立即返回，真实实现含素材切换与淡化） */
  async apply(command) {
    const { seq, action } = command;
    const turnId = command.turn_id ?? command.turnId;
    switch (action) {
      case 'play_idle':
        this.current = 'IDLE';
        this.currentClip = MEDIA_SLOTS.idle;
        break;
      case 'play_listening':
        this.current = 'LISTENING';
        this.currentClip = MEDIA_SLOTS.listening;
        break;
      case 'start_speaking':
        this.current = 'SPEAKING';
        this.playing = true;
        this.currentClip = command.clip_id ? `clips/${command.clip_id}.mp4` : MEDIA_SLOTS.speaking;
        break;
      case 'play_clip':
        this.currentClip = `clips/${command.clip_id}.mp4`;
        break;
      case 'stop_speaking':
        this.playing = false;
        this.current = 'INTERRUPTED';
        this.currentClip = MEDIA_SLOTS.interrupted;
        if (this.stopLatencyMs) await this.sleep(this.stopLatencyMs);
        this._emit('avatar.event', turnId, seq, {
          action: 'stopped',
          interrupted: true,
          clip_id: command.clip_id ?? null,
        });
        return { stopped: true };
      case 'reset':
        this.playing = false;
        this.current = 'IDLE';
        this.currentClip = MEDIA_SLOTS.idle;
        break;
      default:
        break;
    }

    this._emit('avatar.event', turnId, seq, {
      action,
      clip_id: command.clip_id ?? null,
      emotion_tag: command.emotion_tag ?? null,
      gaze_variant: command.gaze_variant ?? null,
      camera_direction: command.camera_direction ?? null,
      projection: this.current,
      playing: this.playing,
    });
    return { ok: true, projection: this.current };
  }

  /** 供契约测试：五态粗投影是否被支持 */
  static supportsProjection(p) {
    return W1_ENABLED_PROJECTIONS.includes(p);
  }

  _emit(type, turnId, seq, payload) {
    this.emit({ type, source: 'avatar', turnId, seq, payload });
  }
}
