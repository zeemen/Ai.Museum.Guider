/** Doubao TTS 2.0 official SSE transport. No retries, redirects, or caller-selected endpoints. */
import { randomUUID } from 'node:crypto';
export const DOUBAO_TTS_ENDPOINT = 'https://openspeech.bytedance.com/api/v3/tts/unidirectional/sse';
const fail = code => { throw new Error(code); };
const safeCodes = new Set(['doubao_tts_cancelled', 'doubao_tts_timeout', 'doubao_tts_http_error',
  'doubao_tts_invalid_response', 'doubao_tts_response_limit', 'doubao_tts_service_error',
  'doubao_tts_invalid_audio', 'doubao_tts_incomplete', 'doubao_tts_empty_audio']);

export class DoubaoTtsProvider {
  #apiKey;
  constructor({ apiKey, speaker = 'zh_female_vv_uranus_bigtts', timeoutMs = 30000,
    maxAudioBytes = 2880000, fetchImpl = globalThis.fetch } = {}) {
    if (typeof apiKey !== 'string' || !apiKey || apiKey.length > 4096 || /[\r\n]/.test(apiKey) ||
        typeof speaker !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(speaker) ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000 ||
        !Number.isInteger(maxAudioBytes) || maxAudioBytes < 2 || maxAudioBytes > 5760000 || typeof fetchImpl !== 'function') {
      fail('doubao_tts_invalid_configuration');
    }
    this.#apiKey = apiKey;
    Object.assign(this, { speaker, timeoutMs, maxAudioBytes, fetch: fetchImpl });
  }

  async *synthesize({ segment, format, sampleRate, channels, signal } = {}) {
    if (format !== 'pcm_s16le' || sampleRate !== 24000 || channels !== 1 ||
        typeof segment?.text !== 'string' || !segment.text.trim() || Buffer.byteLength(segment.text, 'utf8') > 12000) {
      fail('doubao_tts_invalid_request');
    }
    if (signal?.aborted) fail('doubao_tts_cancelled');
    const controller = new AbortController(); let rejectStop; let reader; let body;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    // Attach immediately: a downstream consumer can remain suspended at yield.
    stopped.catch(() => {});
    const stop = code => { rejectStop(new Error(code)); controller.abort(); };
    const cancel = () => stop('doubao_tts_cancelled');
    signal?.addEventListener('abort', cancel, { once: true });
    const timer = setTimeout(() => stop('doubao_tts_timeout'), this.timeoutMs);
    const wait = promise => Promise.race([promise, stopped]);
    const check = () => { if (controller.signal.aborted) fail(signal?.aborted ? 'doubao_tts_cancelled' : 'doubao_tts_timeout'); };
    let pending = ''; let data = []; let eventType = ''; let eventBytes = 0;
    let wireBytes = 0; let audioBytes = 0; let carry = Buffer.alloc(0); let finished = false; let eventCount = 0;
    const parseEvent = () => {
      if (!data.length) { eventType = ''; return null; }
      if (++eventCount > 4096) fail('doubao_tts_response_limit');
      let frame;
      try { frame = JSON.parse(data.join('\n')); } catch { fail('doubao_tts_invalid_response'); }
      data = []; eventBytes = 0;
      if (['151', '153'].includes(eventType)) fail('doubao_tts_service_error');
      eventType = '';
      if (!frame || !Number.isInteger(frame.code)) fail('doubao_tts_invalid_response');
      if (frame.code === 20000000) {
        if (frame.data != null && frame.data !== '') fail('doubao_tts_invalid_response');
        finished = true; return null;
      }
      if (frame.code !== 0) fail('doubao_tts_service_error');
      if (frame.data == null || frame.data === '') return null; // sentence metadata
      if (typeof frame.data !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(frame.data)) {
        fail('doubao_tts_invalid_audio');
      }
      const bytes = Buffer.from(frame.data, 'base64');
      if (!bytes.length || bytes.toString('base64') !== frame.data) fail('doubao_tts_invalid_audio');
      audioBytes += bytes.length;
      if (audioBytes > this.maxAudioBytes) fail('doubao_tts_response_limit');
      const joined = Buffer.concat([carry, bytes]);
      const even = joined.length - joined.length % 2;
      carry = Buffer.from(joined.subarray(even));
      return joined.subarray(0, even);
    };
    const line = value => {
      if (value.endsWith('\r')) value = value.slice(0, -1);
      if (Buffer.byteLength(value, 'utf8') > 262144) fail('doubao_tts_response_limit');
      if (value === '') return parseEvent();
      if (value.startsWith('data:')) {
        const text = value.slice(5).replace(/^ /, ''); eventBytes += Buffer.byteLength(text, 'utf8');
        if (eventBytes > 262144) fail('doubao_tts_response_limit');
        data.push(text);
      } else if (value.startsWith('event:')) eventType = value.slice(6).trim();
      return null;
    };
    try {
      const response = await wait(Promise.resolve().then(async () => {
        check();
        const result = await this.fetch(DOUBAO_TTS_ENDPOINT, { method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { 'X-Api-Key': this.#apiKey, 'X-Api-Resource-Id': 'seed-tts-2.0',
            'X-Api-Request-Id': randomUUID(), 'Content-Type': 'application/json', Accept: 'text/event-stream' },
          body: JSON.stringify({ req_params: { text: segment.text, speaker: this.speaker,
            audio_params: { format: 'pcm', sample_rate: 24000 } } }),
        });
        if (controller.signal.aborted) { void result.body?.cancel().catch(() => {}); check(); }
        return result;
      }));
      body = response.body; check();
      if (!response.ok) fail('doubao_tts_http_error');
      if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'text/event-stream' || !body ||
          Number(response.headers.get('content-length')) > 8388608) fail('doubao_tts_invalid_response');
      reader = body.getReader();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      while (!finished) {
        const { done, value } = await wait(reader.read()); check();
        if (value) {
          wireBytes += value.byteLength;
          if (wireBytes > 8388608) fail('doubao_tts_response_limit');
        }
        pending += done ? decoder.decode() : decoder.decode(value, { stream: true });
        let index;
        while (!finished && (index = pending.indexOf('\n')) >= 0) {
          const pcm = line(pending.slice(0, index)); pending = pending.slice(index + 1);
          if (pcm) for (let offset = 0; offset < pcm.length; offset += 96000) { check(); yield Uint8Array.from(pcm.subarray(offset, offset + 96000)); }
        }
        if (Buffer.byteLength(pending, 'utf8') > 262144) fail('doubao_tts_response_limit');
        if (done && !finished) {
          const output = [line(pending), line('')]; pending = '';
          for (const pcm of output) if (pcm) for (let offset = 0; offset < pcm.length; offset += 96000) {
            check(); yield Uint8Array.from(pcm.subarray(offset, offset + 96000));
          }
          break;
        }
      }
      check();
      if (!finished) fail('doubao_tts_incomplete');
      if (!audioBytes) fail('doubao_tts_empty_audio');
      if (carry.length) fail('doubao_tts_invalid_audio');
    } catch (error) {
      fail(signal?.aborted ? 'doubao_tts_cancelled' : safeCodes.has(error?.message) ? error.message : 'doubao_tts_transport_failed');
    } finally {
      clearTimeout(timer); signal?.removeEventListener('abort', cancel); controller.abort();
      if (reader) { void reader.cancel().catch(() => {}); try { reader.releaseLock(); } catch { /* pending read */ } }
      else if (body) void body.cancel().catch(() => {});
    }
  }
}
