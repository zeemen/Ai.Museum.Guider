/**
 * 表演导演(§7.3):把 AnswerPlan/流式分句映射为动作时间线。
 * LLM 只给语义与情绪;动作变体选择、语义锚点定位由本层确定性执行。
 * 增量式:每到一句立刻编排,不等整段回答(全流式原则②)。
 */
import type { ActionCmdPayload, ActionId, EmotionId } from '@rt3d/protocol';

export interface SpokenSentence {
  text: string;
  pts_ms: number;
  duration_ms: number;
}

/** 词级语义锚点:命中词提前 120ms 起手(§7.3) */
const WORD_ANCHORS: Array<{ words: string[]; action: ActionId; target?: string }> = [
  { words: ['右侧', '右边', '东侧'], action: 'point_right' },
  { words: ['左侧', '左边', '西侧'], action: 'point_left' },
  { words: ['大屏', '屏幕', '地图', '标出', '显示在'], action: 'point_screen', target: 'screen-main' },
  { words: ['欢迎'], action: 'wave_welcome' },
  { words: ['再见', '慢走'], action: 'wave_farewell' },
  { words: ['抱歉', '不好意思'], action: 'sorry_hand' },
];

const EMOTION_OPENER: Record<EmotionId, ActionId> = {
  neutral: 'open_palm',
  happy: 'open_palm',
  curious: 'quirk_tilt',
  thinking: 'think_chin',
  sorry: 'sorry_hand',
  welcome: 'wave_welcome',
};

const WORD_LEAD_MS = 120;
const OPENER_OFFSET_MS = 80;
const MIN_ACTION_GAP_MS = 1500;

/** 单轮动作导演:维持"同一时间仅一个主语义动作"的占用状态(§7.2) */
export class TurnDirector {
  private lastAt = -Infinity;
  private sentenceCount = 0;

  constructor(private emotion: EmotionId) {}

  private tryPush(out: ActionCmdPayload[], action: ActionId, at: number, target?: string, hold_ms?: number): void {
    if (at - this.lastAt < MIN_ACTION_GAP_MS) return;
    out.push({ action, anchor_pts_ms: Math.max(0, Math.round(at)), target, hold_ms });
    this.lastAt = at;
  }

  /** 每句到达时调用,返回该句触发的动作指令 */
  onSentence(s: SpokenSentence): ActionCmdPayload[] {
    const out: ActionCmdPayload[] = [];
    if (this.sentenceCount === 0) {
      this.tryPush(out, EMOTION_OPENER[this.emotion] ?? 'open_palm', s.pts_ms + OPENER_OFFSET_MS);
    }
    this.sentenceCount++;

    const charMs = s.text.length > 0 ? s.duration_ms / s.text.length : 0;
    for (const anchor of WORD_ANCHORS) {
      for (const w of anchor.words) {
        const idx = s.text.indexOf(w);
        if (idx >= 0) {
          const at = s.pts_ms + idx * charMs - WORD_LEAD_MS;
          this.tryPush(out, anchor.action, at, anchor.target, anchor.action.startsWith('point') ? 2500 : undefined);
        }
      }
    }
    // 长句中段轻微强调,避免僵立
    if (s.duration_ms > 4000) {
      this.tryPush(out, 'emphasize_beat', s.pts_ms + s.duration_ms * 0.55);
    }
    return out;
  }
}
