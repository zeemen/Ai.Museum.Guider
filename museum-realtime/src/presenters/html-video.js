/** Browser/Electron renderer for already-authorized video bytes; never accepts asset URLs. */
export class VideoPresenterError extends Error {
  constructor(code) { super(code); this.name = 'VideoPresenterError'; this.code = code; }
}

export class HtmlVideoPresenter {
  constructor({ container, document = globalThis.document, urlApi = globalThis.URL,
    crypto = globalThis.crypto, loadTimeoutMs = 5000, revocationCheckMs = 100, onStopped = () => {} } = {}) {
    if (!container || typeof container.appendChild !== 'function' || !document?.createElement ||
        !urlApi?.createObjectURL || !urlApi?.revokeObjectURL || !crypto?.subtle ||
        !Number.isInteger(loadTimeoutMs) || loadTimeoutMs < 1 || loadTimeoutMs > 30000 ||
        !Number.isInteger(revocationCheckMs) || revocationCheckMs < 1 || revocationCheckMs > 1000 ||
        typeof onStopped !== 'function') throw new VideoPresenterError('video_invalid_configuration');
    Object.assign(this, { container, document, urlApi, crypto, loadTimeoutMs, revocationCheckMs, onStopped });
    this.active = null;
    this.lastGeneration = 0;
    this.destroyed = false;
  }

  #dispose(record, reason) {
    if (record.disposed) return;
    record.disposed = true;
    clearTimeout(record.timeout);
    clearInterval(record.monitor);
    record.signal?.removeEventListener('abort', record.abort);
    const video = record.video;
    if (video) {
      video.removeEventListener('error', record.error);
      if (record.frameId != null) video.cancelVideoFrameCallback?.(record.frameId);
      video.pause();
      video.removeAttribute('src');
      video.load();
      video.remove();
    }
    if (record.url) this.urlApi.revokeObjectURL(record.url);
    if (this.active === record) this.active = null;
    // Notification is observational; a UI callback must not prevent resource release.
    try { this.onStopped({ generation: record.generation, reason }); } catch { /* released */ }
  }

  async present({ asset, generation, turnId, signal, isCurrent }) {
    if (this.destroyed || !Number.isSafeInteger(generation) || generation < 1 || generation <= this.lastGeneration ||
        !Number.isSafeInteger(turnId) || turnId < 0 || typeof isCurrent !== 'function' ||
        !['video/mp4', 'video/webm'].includes(asset?.mimeType) || !/^[0-9a-f]{64}$/.test(asset?.sha256 ?? '') ||
        !(asset?.bytes instanceof Uint8Array) || !asset.bytes.byteLength || asset.bytes.byteLength > 256 * 1024 * 1024) {
      throw new VideoPresenterError('video_invalid_presentation');
    }
    if (signal?.aborted) throw new VideoPresenterError('video_cancelled');
    if (this.active) this.active.cancel('video_superseded');
    this.lastGeneration = generation;
    let rejectCancelled;
    const cancelled = new Promise((_, reject) => { rejectCancelled = reject; });
    const record = { generation, turnId, signal, disposed: false };
    this.active = record;
    const current = () => {
      try { return this.active === record && !record.disposed && !signal?.aborted && isCurrent(); }
      catch { return false; }
    };
    record.cancel = (reason) => {
      rejectCancelled(new VideoPresenterError(reason));
      this.#dispose(record, reason);
    };
    record.abort = () => record.cancel('video_cancelled');
    signal?.addEventListener('abort', record.abort, { once: true });
    record.timeout = setTimeout(() => record.cancel('video_load_timeout'), this.loadTimeoutMs);
    const work = async () => {
      // Copy once: hashing and Blob creation must use the same immutable snapshot.
      const bytes = new Uint8Array(asset.bytes);
      const digest = await this.crypto.subtle.digest('SHA-256', bytes);
      const actual = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
      if (!current()) throw new VideoPresenterError('video_cancelled');
      if (actual !== asset.sha256) throw new VideoPresenterError('video_hash_mismatch');
      const video = this.document.createElement('video');
      record.video = video;
      video.muted = true;
      video.playsInline = true;
      video.loop = true;
      video.preload = 'auto';
      video.setAttribute('aria-label', '数字人视频');
      Object.assign(video.style, { width: '100%', height: '100%', objectFit: 'contain', opacity: '0' });
      const firstFrame = new Promise((resolve, reject) => {
        record.error = () => reject(new VideoPresenterError('video_decode_failed'));
        video.addEventListener('error', record.error, { once: true });
        if (typeof video.requestVideoFrameCallback !== 'function') {
          reject(new VideoPresenterError('video_frame_api_unavailable'));
          return;
        }
        record.frameId = video.requestVideoFrameCallback(() => {
          if (!current()) reject(new VideoPresenterError('video_cancelled'));
          else if (!video.videoWidth || !video.videoHeight) reject(new VideoPresenterError('video_empty_frame'));
          else resolve();
        });
      });
      record.url = this.urlApi.createObjectURL(new Blob([bytes], { type: asset.mimeType }));
      video.src = record.url;
      this.container.appendChild(video);
      await Promise.all([firstFrame, Promise.resolve().then(() => video.play()).catch(() => {
        throw new VideoPresenterError('video_play_failed');
      })]);
      if (!current()) throw new VideoPresenterError('video_cancelled');
      video.style.opacity = '1';
      clearTimeout(record.timeout);
      // Keep the decode-error listener active after first-frame acknowledgement.
      video.removeEventListener('error', record.error);
      record.error = () => record.cancel('video_decode_failed');
      video.addEventListener('error', record.error, { once: true });
      record.monitor = setInterval(() => { if (!current()) record.cancel('video_review_or_generation_changed'); }, this.revocationCheckMs);
      return { displayed: true, generation, width: video.videoWidth, height: video.videoHeight };
    };
    try { return await Promise.race([work(), cancelled]); }
    catch (error) {
      this.#dispose(record, 'video_failed');
      if (error instanceof VideoPresenterError) throw error;
      throw new VideoPresenterError('video_presentation_failed');
    }
  }

  async stop({ generation }) {
    if (!Number.isSafeInteger(generation) || generation < 0) throw new VideoPresenterError('video_invalid_generation');
    const record = this.active;
    if (record && record.generation !== generation) return { stale: true };
    this.lastGeneration = Math.max(this.lastGeneration, generation);
    if (record) record.cancel('video_stopped');
    return { stopped: true, generation };
  }

  destroy() {
    this.destroyed = true;
    this.active?.cancel('video_destroyed');
  }
}
