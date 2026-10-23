/** Explicit user-owned /audio/speech endpoint, raw 24kHz PCM only. */
export class CompatibleTtsProvider {
  #apiKey;
  constructor({ baseUrl, apiKey, model, voice, fetchImpl = globalThis.fetch, timeoutMs = 60000 } = {}) {
    let url; try { url = new URL(baseUrl.replace(/\/+$/, '') + '/audio/speech'); } catch { throw new Error('tts_compatible_invalid_configuration'); }
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname))) ||
        url.username || url.password || url.hash || url.search || typeof apiKey !== 'string' || !apiKey || /[\x00-\x20\x7f]/.test(apiKey) || apiKey.length > 4096 ||
        ![model,voice].every(s => typeof s === 'string' && /^[\w./:-]{1,128}$/.test(s)) || typeof fetchImpl !== 'function' ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new Error('tts_compatible_invalid_configuration');
    this.#apiKey = apiKey; Object.assign(this, { url: url.href, model, voice, fetch: fetchImpl, timeoutMs });
  }
  async *synthesize({ segment, format, sampleRate, channels, signal } = {}) {
    if (format !== 'pcm_s16le' || sampleRate !== 24000 || channels !== 1 || typeof segment?.text !== 'string' ||
        !segment.text.trim() || [...segment.text].length > 4096) throw new Error('tts_compatible_invalid_request');
    const controller = new AbortController(); let rejectStop; let reader; let body;
    const stopped = new Promise((_, reject) => { rejectStop = reject; }); stopped.catch(() => {});
    const cancel = () => { rejectStop(new Error('tts_compatible_cancelled')); controller.abort(); };
    const check = () => { if (controller.signal.aborted || signal?.aborted) throw new Error('tts_compatible_cancelled'); };
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(cancel, this.timeoutMs); const wait = p => Promise.race([p, stopped]);
    let total = 0; let carry = Buffer.alloc(0);
    try {
      check();
      const response = await wait(Promise.resolve().then(async () => {
        check(); const response = await this.fetch(this.url, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { Authorization: `Bearer ${this.#apiKey}`, 'Content-Type': 'application/json', Accept: 'application/octet-stream' },
          body: JSON.stringify({ model: this.model, voice: this.voice, input: segment.text, response_format: 'pcm' }) });
        if (controller.signal.aborted) { void response.body?.cancel().catch(() => {}); check(); } return response;
      }));
      body = response.body; check();
      if (!response.ok || !body || !['audio/pcm','application/octet-stream'].includes(response.headers.get('content-type')?.split(';')[0].trim())) {
        throw new Error('tts_compatible_response_failed');
      }
      reader = body.getReader();
      while (true) {
        const { done, value } = await wait(reader.read()); check(); if (done) break;
        total += value.byteLength; if (total > 2880000) throw new Error('tts_compatible_response_limit');
        const joined = Buffer.concat([carry,value]); const even = joined.length - joined.length % 2;
        carry = Buffer.from(joined.subarray(even));
        for (let i = 0; i < even; i += 96000) { check(); yield Uint8Array.from(joined.subarray(i,Math.min(i+96000,even))); }
      }
      if (!total || carry.length) throw new Error('tts_compatible_invalid_pcm');
    } catch { throw new Error(signal?.aborted ? 'tts_compatible_cancelled' : 'tts_compatible_request_failed'); }
    finally {
      clearTimeout(timer); signal?.removeEventListener('abort', cancel); controller.abort();
      if (reader) { void reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch {} }
      else if (body) void body.cancel().catch(() => {});
    }
  }
}
