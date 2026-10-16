/** Local reviewed-video boundary. Never derives clips from legacy gestures. */
import { constants, openSync, readSync, closeSync, fstatSync, realpathSync } from 'node:fs';
import { open, realpath } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { resolve, relative, isAbsolute, extname, sep } from 'node:path';
import { readFileSync } from 'node:fs';
import { validate } from '../contract/validate.js';
import { AgentWireError } from '../contract/agent-wire.js';

const schema = JSON.parse(readFileSync(new URL('../../avatar/clip-catalogue.schema.json', import.meta.url), 'utf8'));
const semantics = ['emotion_tag', 'gaze_variant', 'camera_direction'];
const fail = (code) => { throw new AgentWireError(code); };
const fingerprint = (value) => JSON.stringify(value);

export class ReviewedClipCatalogue {
  #revision = 0;
  #fingerprint = null;
  constructor({ manifestPath, mediaRoot, maxClipBytes = 64 * 1024 * 1024, now = Date.now } = {}) {
    if (typeof manifestPath !== 'string' || typeof mediaRoot !== 'string' ||
        !Number.isSafeInteger(maxClipBytes) || maxClipBytes < 1 || maxClipBytes > 256 * 1024 * 1024 || typeof now !== 'function') {
      fail('clip_invalid_configuration');
    }
    this.manifestPath = resolve(manifestPath);
    this.mediaRoot = realpathSync(mediaRoot);
    this.maxClipBytes = maxClipBytes;
    this.now = now;
    this.#load();
  }

  #load() {
    let fd;
    let manifest;
    try {
      fd = openSync(this.manifestPath, constants.O_RDONLY | constants.O_NOFOLLOW);
      if (!fstatSync(fd).isFile()) fail('clip_catalogue_unavailable');
      const buffer = Buffer.alloc(262145);
      const length = readSync(fd, buffer, 0, buffer.length, 0);
      if (length > 262144) fail('clip_catalogue_too_large');
      manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, length)), (key, value) => {
        if (['__proto__', 'prototype', ...Object.getOwnPropertyNames(Object.prototype)].includes(key)) fail('clip_invalid_catalogue');
        return value;
      });
    } catch { fail('clip_catalogue_unavailable'); }
    finally { if (fd !== undefined) closeSync(fd); }
    if (validate(manifest, schema).length || !Number.isSafeInteger(manifest.revision)) fail('clip_invalid_catalogue');
    const ids = new Set();
    for (const clip of manifest.clips) {
      const components = clip.path.split('/');
      if (ids.has(clip.clip_id) || clip.path.length > 256 ||
          components.some((part) => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === '.' || part === '..') ||
          isAbsolute(clip.path) || clip.path.includes('\\') ||
          !['.mp4', '.webm'].includes(extname(clip.path)) ||
          (extname(clip.path) === '.mp4') !== (clip.mime_type === 'video/mp4') ||
          !Number.isSafeInteger(clip.duration_ms) ||
          ![clip.review_ref, clip.license_ref, clip.emotion_tag].every((s) => s.trim() && s.length <= 256) ||
          !Number.isFinite(Date.parse(clip.valid_until)) || new Date(clip.valid_until).toISOString() !== clip.valid_until) {
        fail('clip_invalid_catalogue');
      }
      ids.add(clip.clip_id);
    }
    if (Object.values(manifest.defaults).some((id) => id !== null && !ids.has(id))) fail('clip_unknown_default');
    const current = fingerprint(manifest);
    if (manifest.revision < this.#revision ||
        (manifest.revision === this.#revision && this.#fingerprint !== current)) fail('clip_catalogue_revision_conflict');
    this.#revision = manifest.revision;
    this.#fingerprint = current;
    return manifest;
  }

  #approved(clip) {
    return clip && clip.rights === 'cleared' && clip.review === 'approved' && clip.labels === 'verified' &&
      Date.parse(clip.valid_until) > this.now();
  }

  approvedClipIds() {
    return new Set(this.#load().clips.filter((clip) => this.#approved(clip)).map((clip) => clip.clip_id));
  }

  defaultClipId(state) {
    const defaults = this.#load().defaults;
    if (!Object.hasOwn(defaults, state) || defaults[state] === null) fail('clip_default_unavailable');
    return defaults[state];
  }

  isAuthorized(asset, expected = {}) {
    try {
      const clip = this.#load().clips.find((item) => item.clip_id === asset.clipId);
      return Boolean(this.#approved(clip) && clip.sha256 === asset.sha256 &&
        !semantics.some((key) => expected[key] != null && expected[key] !== clip[key]));
    } catch { return false; }
  }

  async authorize(clipId, expected = {}) {
    const initial = this.#load();
    const clip = initial.clips.find((item) => item.clip_id === clipId);
    if (!this.#approved(clip)) fail('clip_not_approved');
    if (semantics.some((key) => expected[key] != null && expected[key] !== clip[key])) fail('clip_semantic_mismatch');
    let file;
    let bytes;
    try {
      const path = await realpath(resolve(this.mediaRoot, clip.path));
      const inside = relative(this.mediaRoot, path);
      if (!inside || inside === '..' || inside.startsWith('..' + sep) || isAbsolute(inside)) fail('clip_outside_root');
      file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
      const stat = await file.stat();
      if (!stat.isFile() || stat.size < 1 || stat.size > this.maxClipBytes) fail('clip_file_size');
      bytes = Buffer.alloc(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await file.read(bytes, offset, bytes.length - offset, offset);
        if (!bytesRead) fail('clip_file_changed');
        offset += bytesRead;
      }
      if ((await file.read(Buffer.alloc(1), 0, 1, offset)).bytesRead) fail('clip_file_changed');
    } catch (error) {
      if (error instanceof AgentWireError) throw error;
      fail('clip_file_unavailable');
    } finally { await file?.close(); }
    if (createHash('sha256').update(bytes).digest('hex') !== clip.sha256) fail('clip_hash_mismatch');
    // A revocation or replacement during file I/O must win over the earlier approval.
    const latest = this.#load().clips.find((item) => item.clip_id === clipId);
    if (!this.#approved(latest) || fingerprint(latest) !== fingerprint(clip)) fail('clip_review_changed');
    return { clipId, bytes, mimeType: clip.mime_type, durationMs: clip.duration_ms,
      sha256: clip.sha256, revision: this.#revision };
  }
}
