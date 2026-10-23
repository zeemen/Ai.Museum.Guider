/** Normalized PCM synthesis -> generation-owned playback session; no vendor transport here. */
import { assertWire } from '../contract/agent-wire.js';

const safeCodes = new Set(['tts_cancelled', 'tts_timeout', 'tts_invalid_plan', 'tts_invalid_pcm',
  'tts_audio_limit', 'tts_empty_audio', 'tts_invalid_stream', 'tts_playback_failed', 'tts_stop_failed']);
export class StreamingTtsAdapter {
  constructor({ provider, sink, emit, timeoutMs = 60000, stopTimeoutMs = 1000,
    maxAudioBytes = 2880000 } = {}) {
    if (typeof provider?.synthesize !== 'function' || typeof sink?.create !== 'function' || typeof emit !== 'function' ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000 ||
        !Number.isInteger(stopTimeoutMs) || stopTimeoutMs < 1 || stopTimeoutMs > 10000 ||
        !Number.isInteger(maxAudioBytes) || maxAudioBytes < 2 || maxAudioBytes > 5760000) {
      throw new Error('tts_invalid_configuration');
    }
    Object.assign(this, { provider, sink, emit, timeoutMs, stopTimeoutMs, maxAudioBytes });
    this.active = null; this.generation = 0;
  }

  stop({ turnId } = {}) {
    const active = this.active;
    if (!active) return Promise.resolve({ stopped: true });
    if (turnId !== undefined && turnId !== active.turnId) return Promise.resolve({ stale: true });
    return this._stopActive(active);
  }

  _stopActive(active) {
    active.cancel();
    if (active.stopPromise && !active.stopFailed) return active.stopPromise;
    active.stopFailed = false;
    active.stopPromise = Promise.resolve().then(async () => {
      let timer;
      try {
        const result = await Promise.race([Promise.resolve().then(() => active.playback.stop()),
          new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('tts_stop_failed')), this.stopTimeoutMs); })]);
        if (result?.stopped !== true) throw new Error('tts_stop_failed');
        if (this.active === active) this.active = null;
        return { stopped: true };
      } catch { active.stopFailed = true; throw new Error('tts_stop_failed'); }
      finally { clearTimeout(timer); }
    });
    return active.stopPromise;
  }

  async run({ turnId, nextSeq, speechPlan, token, onMark }) {
    if (this.active) throw new Error('tts_busy');
    let segments;
    try {
      segments = structuredClone(speechPlan?.segments);
      if (!Array.isArray(segments) || !segments.length || segments.length > 32 || typeof nextSeq !== 'function') throw 0;
      const ids = new Set(); let textBytes = 0;
      for (const segment of segments) {
        assertWire('speech-segment', segment);
        if (segment.turn_id !== turnId || !segment.text.trim() || ids.has(segment.segment_id)) throw 0;
        ids.add(segment.segment_id); textBytes += Buffer.byteLength(segment.text, 'utf8');
      }
      if (textBytes > 32768) throw 0;
    } catch { throw new Error('tts_invalid_plan'); }
    const controller = new AbortController();
    let rejectStop; let iterator; let totalBytes = 0; let firstAudio = true;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    if (token?.cancelled) return { segments: [], interrupted: true };
    let playback;
    try {
      playback = this.sink.create({ turnId, generation: ++this.generation,
        format: 'pcm_s16le', sampleRate: 24000, channels: 1, signal: controller.signal });
    } catch { controller.abort(); throw new Error('tts_playback_failed'); }
    if (!playback || ['write', 'drain', 'stop'].some(method => typeof playback[method] !== 'function')) {
      controller.abort();
      try { Promise.resolve(playback?.stop?.()).catch(() => {}); } catch { /* best effort */ }
      throw new Error('tts_invalid_configuration');
    }
    const active = { turnId, playback, cancel: () => {
      rejectStop(new Error('tts_cancelled')); controller.abort();
    } };
    this.active = active;
    const check = () => {
      if (controller.signal.aborted || token?.cancelled || this.active !== active) throw new Error('tts_cancelled');
    };
    const unsubscribe = token?.onCancel(() => {
      active.cancel(); void this._stopActive(active).catch(() => {});
    }) ?? (() => {});
    const timer = setTimeout(() => { rejectStop(new Error('tts_timeout')); controller.abort(); }, this.timeoutMs);
    const disposed = new Set();
    const dispose = value => {
      if (!value || disposed.has(value)) return; disposed.add(value);
      try { Promise.resolve(value.return?.()).catch(() => {}); } catch { /* best effort */ }
    };
    const operation = async () => {
      const out = [];
      for (const segment of segments) {
        check();
        const stream = await this.provider.synthesize({ segment: structuredClone(segment), turnId,
          format: 'pcm_s16le', sampleRate: 24000, channels: 1, signal: controller.signal });
        if (typeof stream?.[Symbol.asyncIterator] !== 'function') throw new Error('tts_invalid_stream');
        iterator = stream[Symbol.asyncIterator]();
        if (controller.signal.aborted) { dispose(iterator); check(); }
        let segmentBytes = 0;
        while (true) {
          check(); const item = await iterator.next(); check();
          if (item.done) break;
          const bytes = item.value;
          if (!(bytes instanceof Uint8Array) || bytes.byteLength < 2 || bytes.byteLength > 96000 || bytes.byteLength % 2) {
            throw new Error('tts_invalid_pcm');
          }
          totalBytes += bytes.byteLength; segmentBytes += bytes.byteLength;
          if (totalBytes > this.maxAudioBytes) throw new Error('tts_audio_limit');
          const acknowledged = await playback.write({ bytes: Uint8Array.from(bytes), segmentId: segment.segment_id,
            signal: controller.signal, isCurrent: () => this.active === active && !controller.signal.aborted && !token?.cancelled });
          check();
          if (acknowledged?.played !== true) throw new Error('tts_playback_failed');
          if (firstAudio) { firstAudio = false; onMark?.('T5',{recordingToOutputMs:acknowledged.recordingToOutputMs}); check(); }
        }
        dispose(iterator); iterator = null;
        if (!segmentBytes) throw new Error('tts_empty_audio');
        const durationMs = segmentBytes / 48; // 24kHz * mono * 16bit => 48 bytes/ms.
        this.emit({ type: 'tts.segment', source: 'tts', turnId, seq: nextSeq(), payload: {
          segment_id: segment.segment_id, text: segment.text, clip_id: segment.clip_id ?? null,
          gaze_variant: segment.gaze_variant ?? null, duration_ms: durationMs, is_first: out.length === 0,
        } });
        out.push({ ...segment, audio_duration_ms: durationMs });
      }
      check();
      const drained = await playback.drain(); check();
      if (drained?.drained !== true) throw new Error('tts_playback_failed');
      return { segments: out, interrupted: false };
    };
    try { return await Promise.race([operation(), stopped]); }
    catch (error) {
      if (token?.cancelled || error?.message === 'tts_cancelled') return { segments: [], interrupted: true };
      throw new Error(safeCodes.has(error?.message) ? error.message : 'tts_stream_failed');
    } finally {
      clearTimeout(timer); unsubscribe(); controller.abort(); dispose(iterator);
      // Fail closed: a missing stop acknowledgement must remain observable to the caller.
      await this._stopActive(active);
    }
  }
}
