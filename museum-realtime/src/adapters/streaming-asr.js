/** Vendor-neutral ASR boundary. Providers own transport and normalize partial/final messages. */
export class StreamingAsrAdapter {
  constructor({ provider, emit, timeoutMs = 60000, maxAudioBytes = 1920000,
    maxResults = 256, maxTextBytes = 4096 } = {}) {
    if (typeof provider?.transcribe !== 'function' || typeof emit !== 'function' ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000 ||
        !Number.isInteger(maxAudioBytes) || maxAudioBytes < 2 || maxAudioBytes > 3840000 ||
        !Number.isInteger(maxResults) || maxResults < 1 || maxResults > 1024 ||
        !Number.isInteger(maxTextBytes) || maxTextBytes < 1 || maxTextBytes > 16384) {
      throw new Error('asr_invalid_configuration');
    }
    Object.assign(this, { provider, emit, timeoutMs, maxAudioBytes, maxResults, maxTextBytes });
  }

  async run({ turnId, nextSeq, input, token }) {
    const audio = input?.audio;
    if (!audio || audio.format !== 'pcm_s16le' || audio.sampleRate !== 16000 || audio.channels !== 1 ||
        typeof audio.frames?.[Symbol.asyncIterator] !== 'function' || typeof nextSeq !== 'function') {
      throw new Error('asr_invalid_audio');
    }
    const controller = new AbortController();
    let rejectStop; let resultIterator; let audioIterator; let count = 0;
    const stopPromise = new Promise((_, reject) => { rejectStop = reject; });
    const stop = code => { rejectStop(new Error(code)); controller.abort(); };
    const unsubscribe = token?.onCancel(() => stop('asr_cancelled')) ?? (() => {});
    const timer = setTimeout(() => stop('asr_timeout'), this.timeoutMs);
    const check = () => { if (controller.signal.aborted || token?.cancelled) throw new Error('asr_cancelled'); };
    const disposed = new Set();
    const dispose = iterator => {
      if (!iterator || disposed.has(iterator)) return;
      disposed.add(iterator);
      // Cleanup must not hold shutdown hostage when a vendor ignores AbortSignal.
      try { Promise.resolve(iterator?.return?.()).catch(() => {}); } catch { /* best effort */ }
    };
    const frames = async function* (limit) {
      let size = 0;
      audioIterator = audio.frames[Symbol.asyncIterator]();
      try {
        while (true) {
          check(); const item = await audioIterator.next(); check();
          if (item.done) return;
          const frame = item.value;
          if (!(frame instanceof Uint8Array) || frame.byteLength < 2 || frame.byteLength > 64000 || frame.byteLength % 2) {
            throw new Error('asr_invalid_audio');
          }
          size += frame.byteLength;
          if (size > limit) throw new Error('asr_audio_limit');
          yield Uint8Array.from(frame);
        }
      } finally { dispose(audioIterator); }
    };
    const operation = async () => {
      check();
      const stream = await this.provider.transcribe({ audio: {
        format: 'pcm_s16le', sampleRate: 16000, channels: 1, frames: frames(this.maxAudioBytes),
      }, signal: controller.signal, turnId });
      if (typeof stream?.[Symbol.asyncIterator] !== 'function') throw new Error('asr_invalid_result');
      resultIterator = stream[Symbol.asyncIterator]();
      if (controller.signal.aborted) { dispose(resultIterator); check(); }
      while (true) {
        check(); const item = await resultIterator.next(); check();
        if (item.done) throw new Error('asr_missing_final');
        if (++count > this.maxResults) throw new Error('asr_result_limit');
        const result = item.value;
        if (!result || !['partial', 'final'].includes(result.type) || typeof result.text !== 'string' ||
            Buffer.byteLength(result.text, 'utf8') > this.maxTextBytes ||
            (result.confidence !== undefined && (!Number.isFinite(result.confidence) || result.confidence < 0 || result.confidence > 1))) {
          throw new Error('asr_invalid_result');
        }
        if (result.type === 'final' && !result.text.trim()) throw new Error('asr_empty_final');
        const payload = { text: result.text, is_final: result.type === 'final' };
        if (result.confidence !== undefined) payload.confidence = result.confidence;
        this.emit({ type: `asr.${result.type}`, source: 'asr', turnId, seq: nextSeq(), payload });
        check();
        if (result.type === 'final') return { text: result.text };
      }
    };
    try { return await Promise.race([operation(), stopPromise]); }
    catch (error) {
      const safe = ['asr_cancelled', 'asr_timeout', 'asr_invalid_audio', 'asr_audio_limit',
        'asr_invalid_result', 'asr_missing_final', 'asr_result_limit', 'asr_empty_final'];
      throw new Error(token?.cancelled ? 'asr_cancelled' : safe.includes(error?.message) ? error.message : 'asr_stream_failed');
    } finally {
      clearTimeout(timer); unsubscribe(); controller.abort();
      dispose(resultIterator); dispose(audioIterator);
    }
  }
}
