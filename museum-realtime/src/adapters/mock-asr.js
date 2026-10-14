/**
 * Mock ASR Adapter（B04 Task 010）—— 无外部 API 依赖，脚本化产出 partial / final。
 * 真实实现（B04 Task 009）替换本文件即可，接口签名保持一致。
 *
 * 契约：ASR **必须**流式产出 partial，最后一帧为 final（is_final=true）。
 */

export const defaultSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class MockAsr {
  constructor({ emit, sleep = defaultSleep } = {}) {
    this.emit = emit;
    this.sleep = sleep;
  }

  /**
   * 模拟一次用户语音的流式识别。
   * @param {object} ctx
   * @param {number} ctx.turnId
   * @param {() => number} ctx.nextSeq 序列号来源（由编排层统一分配，保证全局单调）
   * @param {{partials?:string[], final:string, stepMs?:number}} ctx.script
   */
  async run({ turnId, nextSeq, script }) {
    const step = script.stepMs ?? 0;

    for (const p of script.partials ?? []) {
      if (step) await this.sleep(step);
      this._emit('asr.partial', turnId, nextSeq(), { text: p, is_final: false });
    }

    if (step) await this.sleep(step);
    this._emit('asr.final', turnId, nextSeq(), {
      text: script.final,
      is_final: true,
      confidence: 0.96,
    });

    return { text: script.final };
  }

  _emit(type, turnId, seq, payload) {
    this.emit({ type, source: 'asr', turnId, seq, payload });
  }
}
