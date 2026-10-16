/**
 * Mock TTS Adapter（B04 Task 012）—— 流式首音模拟，无外部 API。
 * 真实实现（B04 Task 011）替换本文件；关键契约：**必须流式**，首音不得等全文。
 */

export class MockTts {
  constructor({ emit, sleep, firstAudioMs = 60, timeScale = 1 } = {}) {
    this.emit = emit;
    this.sleep = sleep;
    this.firstAudioMs = firstAudioMs; // 首音前的合成延迟（对应 B02 延迟预算 TTS 150~300ms）
    this.timeScale = timeScale; // 演示用时间压缩；生产为 1
  }

  /**
   * 流式合成 speech_plan 的 segments。
   * @param {object} ctx
   * @param {number} ctx.turnId
   * @param {() => number} ctx.nextSeq
   * @param {object} ctx.speechPlan
   * @param {import('../runtime/cancellation.js').CancellationToken} ctx.token
   * @param {(mark:'T5')=>void} [ctx.onMark]
   * @returns {Promise<{segments:object[], interrupted:boolean}>}
   */
  async run({ turnId, nextSeq, speechPlan, token, onMark }) {
    const out = [];
    const segments = speechPlan.segments ?? [];
    let waitMs = this.firstAudioMs;

    for (let i = 0; i < segments.length; i += 1) {
      if (token?.cancelled) return { segments: out, interrupted: true };

      await this.sleep(waitMs);
      if (token?.cancelled) return { segments: out, interrupted: true };
      if (i === 0) onMark?.('T5');
      if (token?.cancelled) return { segments: out, interrupted: true };

      const seg = segments[i];
      const dur = Math.round((seg.est_duration_ms ?? 1200) * this.timeScale);

      this.emit({
        type: 'tts.segment',
        source: 'tts',
        turnId,
        seq: nextSeq(),
        payload: {
          segment_id: seg.segment_id,
          text: seg.text,
          clip_id: seg.clip_id ?? null,
          gaze_variant: seg.gaze_variant ?? null,
          duration_ms: dur,
          is_first: i === 0,
        },
      });
      out.push({ ...seg, audio_duration_ms: dur });

      waitMs = dur; // 下一段开始前，等当前段播完
    }

    await this.sleep(Math.max(1, Math.round(waitMs * 0.2)));
    if (token?.cancelled) return { segments: out, interrupted: true };

    return { segments: out, interrupted: false };
  }
}
