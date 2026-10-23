import { pcm16ToWav } from '../presenters/microphone.js';

/** End-of-recording transcription; normalizes one final result for StreamingAsrAdapter. */
export class CompatibleAsrProvider {
  #apiKey;
  constructor({ baseUrl, apiKey, model, fetchImpl = globalThis.fetch, timeoutMs = 60000 } = {}) {
    let url;
    try { url = new URL(baseUrl.replace(/\/+$/, '') + '/audio/transcriptions'); }
    catch { throw new Error('asr_compatible_invalid_configuration'); }
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) ||
        url.username || url.password || url.hash || url.search || typeof apiKey !== 'string' || !apiKey ||
        /[\x00-\x20\x7f]/.test(apiKey) || apiKey.length > 4096 || typeof model !== 'string' || !/^[\w./:-]{1,128}$/.test(model) ||
        typeof fetchImpl !== 'function' || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) {
      throw new Error('asr_compatible_invalid_configuration');
    }
    this.#apiKey = apiKey;
    Object.assign(this, { url: url.href, model, fetch: fetchImpl, timeoutMs });
  }
  async *transcribe({ audio, signal } = {}) {
    if (audio?.format !== 'pcm_s16le' || audio.sampleRate !== 16000 || audio.channels !== 1 ||
        typeof audio.frames?.[Symbol.asyncIterator] !== 'function') throw new Error('asr_compatible_invalid_audio');
    const controller = new AbortController();
    let rejectStop; let iterator; let reader;
    const stopped = new Promise((_, reject) => { rejectStop = reject; }); stopped.catch(() => {});
    const cancel = () => { controller.abort(); rejectStop(new Error('asr_compatible_cancelled')); };
    const check = () => { if (signal?.aborted || controller.signal.aborted) throw new Error('asr_compatible_cancelled'); };
    const wait = value => Promise.race([value, stopped]);
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, this.timeoutMs);
    try {
      check(); iterator = audio.frames[Symbol.asyncIterator]();
      const chunks = []; let bytes = 0;
      while (true) {
        const item = await wait(iterator.next()); check(); if (item.done) break;
        const frame = item.value;
        if (!(frame instanceof Uint8Array) || !frame.length || frame.length > 64000 || frame.length % 2 ||
            (bytes += frame.length) > 1920000) throw new Error('asr_compatible_invalid_audio');
        chunks.push(Uint8Array.from(frame));
      }
      const form = new FormData();
      form.set('file', new Blob([pcm16ToWav(chunks)], { type: 'audio/wav' }), 'recording.wav');
      form.set('model', this.model); form.set('response_format', 'json');
      const response = await wait(Promise.resolve().then(async () => {
        check();
        const result = await this.fetch(this.url, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { Authorization: `Bearer ${this.#apiKey}`, Accept: 'application/json' }, body: form });
        if (controller.signal.aborted) { void result.body?.cancel().catch(() => {}); check(); }
        return result;
      }));
      check(); reader = response.body?.getReader();
      if (!response.ok || !reader || response.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') {
        throw new Error('asr_compatible_invalid_response');
      }
      const parts = []; let size = 0;
      while (true) {
        const item = await wait(reader.read()); check(); if (item.done) break;
        if ((size += item.value.byteLength) > 32768) throw new Error('asr_compatible_response_limit');
        parts.push(item.value);
      }
      const result = JSON.parse(Buffer.concat(parts).toString('utf8'));
      if (typeof result?.text !== 'string' || !result.text.trim() || Buffer.byteLength(result.text) > 4096) {
        throw new Error('asr_compatible_invalid_response');
      }
      check(); yield { type: 'final', text: result.text };
    } catch { throw new Error(signal?.aborted ? 'asr_compatible_cancelled' : 'asr_compatible_request_failed'); }
    finally {
      clearTimeout(timer); signal?.removeEventListener('abort', cancel); controller.abort();
      try { Promise.resolve(iterator?.return?.()).catch(() => {}); } catch { /* bounded best effort */ }
      if (reader) { void reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch {} }
    }
  }
}
