import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, webcrypto } from 'node:crypto';
import { HtmlVideoPresenter } from '../src/presenters/html-video.js';

const bytes = new Uint8Array([1, 2, 3]);
function input(generation = 1, extra = {}) {
  return { generation, turnId: generation, isCurrent: () => true,
    asset: { bytes, mimeType: 'video/mp4', sha256: createHash('sha256').update(bytes).digest('hex') }, ...extra };
}
function fixture(t, { autoFrame = true, playFails = false, ...options } = {}) {
  const videos = []; const revoked = []; const children = []; const notices = [];
  class Video extends EventTarget {
    style = {}; videoWidth = 320; videoHeight = 180;
    setAttribute() {}
    removeAttribute(key) { delete this[key]; }
    requestVideoFrameCallback(fn) { this.frame = fn; return 1; }
    cancelVideoFrameCallback() { this.frame = null; }
    async play() {
      if (playFails) throw new Error('browser blocked');
      if (autoFrame) queueMicrotask(() => this.frame?.());
    }
    pause() { this.paused = true; }
    load() { this.released = true; }
    remove() { const i = children.indexOf(this); if (i >= 0) children.splice(i, 1); }
  }
  const presenter = new HtmlVideoPresenter({ container: { appendChild: (v) => children.push(v) },
    document: { createElement: () => { const v = new Video(); videos.push(v); return v; } }, crypto: webcrypto,
    urlApi: { createObjectURL: () => `blob:test-${videos.length}`, revokeObjectURL: (url) => revoked.push(url) },
    onStopped: (notice) => notices.push(notice), ...options });
  t.after(() => presenter.destroy());
  return { presenter, videos, revoked, children, notices };
}
async function until(predicate) {
  for (let i = 0; i < 100; i++) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 1));
  }
  assert.fail('condition not reached');
}

test('Video presenter acknowledges only a decoded frame; stop releases element and Blob', async (t) => {
  const f = fixture(t, { autoFrame: false });
  let acknowledged = false;
  const pending = f.presenter.present(input()).then((value) => { acknowledged = true; return value; });
  await until(() => f.videos.length > 0);
  assert.equal(acknowledged, false);
  assert.equal(f.videos[0].style.opacity, '0');
  f.videos[0].frame();
  assert.equal((await pending).displayed, true);
  assert.equal(f.videos[0].style.opacity, '1');
  assert.equal((await f.presenter.stop({ generation: 1 })).stopped, true);
  assert.equal(f.children.length, 0);
  assert.deepEqual(f.revoked, ['blob:test-1']);
  assert.equal(f.videos[0].released, true);
});

test('Video presenter cancellation during loading rejects and cannot leave a frame behind', async (t) => {
  const f = fixture(t, { autoFrame: false });
  const controller = new AbortController();
  const pending = f.presenter.present(input(1, { signal: controller.signal }));
  const rejection = assert.rejects(pending, /video_cancelled/);
  await until(() => f.videos.length > 0);
  controller.abort();
  await rejection;
  assert.equal(f.children.length, 0);
  assert.equal(f.revoked.length, 1);
});

test('Video presenter late old stop cannot pause a new generation', async (t) => {
  const f = fixture(t);
  await f.presenter.present(input(1));
  await f.presenter.present(input(2));
  assert.equal((await f.presenter.stop({ generation: 1 })).stale, true);
  assert.equal(f.children.length, 1);
  assert.notEqual(f.videos[1].paused, true);
  assert.equal(f.revoked.length, 1);
});

test('Video presenter continuously withdraws a revoked review', async (t) => {
  let allowed = true;
  const f = fixture(t, { revocationCheckMs: 5 });
  await f.presenter.present(input(1, { isCurrent: () => allowed }));
  allowed = false;
  await until(() => f.children.length === 0);
  assert.equal(f.revoked.length, 1);
  assert.equal(f.notices.at(-1).reason, 'video_review_or_generation_changed');
});

test('Video presenter corrupt bytes and unsupported MIME never create a media element', async (t) => {
  const f = fixture(t);
  const value = input(); value.asset.sha256 = '0'.repeat(64);
  await assert.rejects(f.presenter.present(value), /video_hash_mismatch/);
  await assert.rejects(f.presenter.present({ ...input(2), asset: { ...input().asset, mimeType: 'image/jpeg' } }), /video_invalid_presentation/);
  assert.equal(f.videos.length, 0);
});

test('Video presenter load timeout and autoplay failure clean up without acknowledgement', async (t) => {
  const f = fixture(t, { autoFrame: false, loadTimeoutMs: 10 });
  await assert.rejects(f.presenter.present(input()), /video_load_timeout/);
  assert.equal(f.children.length, 0);
  const blocked = fixture(t, { playFails: true });
  await assert.rejects(blocked.presenter.present(input()), /video_play_failed/);
  assert.equal(blocked.children.length, 0);
});

test('Video presenter decode errors after first frame also withdraw playback', async (t) => {
  const f = fixture(t);
  await f.presenter.present(input());
  f.videos[0].dispatchEvent(new Event('error'));
  assert.equal(f.children.length, 0);
  assert.equal(f.revoked.length, 1);
});
