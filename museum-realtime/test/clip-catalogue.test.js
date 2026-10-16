import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { ReviewedClipCatalogue } from '../src/adapters/clip-catalogue.js';
import { ReviewedAvatarAdapter } from '../src/adapters/reviewed-avatar.js';
import { HttpAgentAdapter } from '../src/adapters/http-agent.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';

const now = Date.parse('2026-10-15T00:00:00.000Z');
const bytes = Buffer.from('synthetic transport fixture, not a decoded video');
const hash = createHash('sha256').update(bytes).digest('hex');
function entry() {
  return { clip_id: 'fixture_talk', path: 'talk.mp4', sha256: hash, mime_type: 'video/mp4', duration_ms: 1000,
    rights: 'cleared', review: 'approved', labels: 'verified', review_ref: 'SYNTHETIC-REVIEW',
    license_ref: 'SELF-CREATED-TEST-BYTES', valid_until: '2027-01-01T00:00:00.000Z',
    emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' };
}
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'museum-clips-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const mediaRoot = join(root, 'media'); await mkdir(mediaRoot);
  await writeFile(join(mediaRoot, 'talk.mp4'), bytes);
  const manifestPath = join(root, 'catalogue.json');
  const manifest = { schema: 'museum-clip-catalogue/0.1', revision: 1,
    defaults: { idle: null, listening: null, thinking: null, speaking: 'fixture_talk', interrupted: null }, clips: [entry()] };
  const save = () => writeFile(manifestPath, JSON.stringify(manifest));
  await save();
  const catalogue = new ReviewedClipCatalogue({ manifestPath, mediaRoot, now: () => now });
  return { root, mediaRoot, manifestPath, manifest, save, catalogue };
}
function command(turnId = 1, action = 'start_speaking') {
  return { command_id: `CMD-${turnId}-${action}`, trace_id: 'trace-1', turn_id: turnId, action,
    clip_id: null, emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' };
}
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }
function player(catalogue, present = async ({ isCurrent }) => assert.ok(isCurrent())) {
  const events = []; const stops = []; const shown = [];
  const presenter = { present: async (data) => { shown.push(data); return present(data); },
    stop: async (data) => { stops.push(data); } };
  const avatar = new ReviewedAvatarAdapter({ catalogue, presenter, emit: (e) => events.push(e), traceId: 'trace-1' });
  return { avatar, presenter, events, stops, shown };
}

test('Clip catalogue: authorized bytes match reviewed hash; no path escapes in returned asset', async (t) => {
  const { catalogue } = await fixture(t);
  assert.deepEqual([...catalogue.approvedClipIds()], ['fixture_talk']);
  const asset = await catalogue.authorize('fixture_talk', command());
  assert.deepEqual(asset.bytes, bytes);
  assert.equal(asset.sha256, hash);
  assert.equal(asset.revision, 1);
  assert.equal(asset.path, undefined);
  assert.equal(catalogue.isAuthorized(asset, command()), true);
});

for (const [field, value] of [['rights', 'denied'], ['review', 'pending'], ['labels', 'pending'],
  ['valid_until', '2026-10-14T00:00:00.000Z']]) {
  test(`Clip catalogue: ${field} revocation removes approval immediately`, async (t) => {
    const { catalogue, manifest, save } = await fixture(t);
    const asset = await catalogue.authorize('fixture_talk');
    manifest.revision++;
    manifest.clips[0][field] = value;
    await save();
    assert.equal(catalogue.approvedClipIds().size, 0);
    assert.equal(catalogue.isAuthorized(asset), false);
    await assert.rejects(catalogue.authorize('fixture_talk'), /clip_not_approved/);
  });
}

test('Clip catalogue: hash tamper, missing file, semantic mismatch and size limit reject', async (t) => {
  const { catalogue, mediaRoot, manifestPath } = await fixture(t);
  await assert.rejects(catalogue.authorize('fixture_talk', { gaze_variant: 'look_left' }), /clip_semantic_mismatch/);
  await writeFile(join(mediaRoot, 'talk.mp4'), Buffer.from('tampered'));
  await assert.rejects(catalogue.authorize('fixture_talk'), /clip_hash_mismatch/);
  const small = new ReviewedClipCatalogue({ manifestPath, mediaRoot, maxClipBytes: 1, now: () => now });
  await assert.rejects(small.authorize('fixture_talk'), /clip_file_size/);
  await rm(join(mediaRoot, 'talk.mp4'));
  await assert.rejects(catalogue.authorize('fixture_talk'), /clip_file_unavailable/);
});

for (const path of ['../outside.mp4', '/absolute.mp4', 'https://example.com/clip.mp4', 'a\\b.mp4', 'a/%2e%2e.mp4', 'talk.png']) {
  test(`Clip catalogue: rejects invalid path ${path}`, async (t) => {
    const { catalogue, manifest, save } = await fixture(t);
    manifest.clips[0].path = path; manifest.revision++; await save();
    await assert.rejects(catalogue.authorize('fixture_talk'), /clip_invalid_catalogue/);
  });
}

test('Clip catalogue: symlink outside media root cannot expose bytes even with matching hash', async (t) => {
  const { catalogue, root, mediaRoot } = await fixture(t);
  const outside = join(root, 'outside.mp4'); await writeFile(outside, bytes);
  await rm(join(mediaRoot, 'talk.mp4')); await symlink(outside, join(mediaRoot, 'talk.mp4'));
  await assert.rejects(catalogue.authorize('fixture_talk'), /clip_outside_root/);
});

test('Clip catalogue: duplicate IDs, unknown defaults and revision rewrites/rollback reject', async (t) => {
  const { catalogue, manifest, save } = await fixture(t);
  manifest.revision = 2; await save(); catalogue.approvedClipIds();
  manifest.revision = 1; await save();
  assert.throws(() => catalogue.approvedClipIds(), /clip_catalogue_revision_conflict/);
  manifest.revision = 2; manifest.clips[0].review = 'pending'; await save();
  assert.throws(() => catalogue.approvedClipIds(), /clip_catalogue_revision_conflict/);
  manifest.revision = 3; manifest.clips.push(entry()); await save();
  assert.throws(() => catalogue.approvedClipIds(), /clip_invalid_catalogue/);
  manifest.clips.pop(); manifest.defaults.idle = 'not-registered'; await save();
  assert.throws(() => catalogue.approvedClipIds(), /clip_unknown_default/);
});

test('Reviewed Avatar: default clip, canonical command, deduplication and stop boundary', async (t) => {
  const { catalogue } = await fixture(t);
  const { avatar, shown, stops, events } = player(catalogue);
  assert.equal((await avatar.apply(command())).ok, true);
  await avatar.apply(command());
  assert.equal(shown.length, 1);
  assert.deepEqual(shown[0].asset.bytes, bytes);
  assert.equal(events[0].payload.content_sha256, hash);
  await avatar.apply(command(1, 'stop_speaking'));
  const late = command(); late.command_id = 'late-same-turn';
  assert.equal((await avatar.apply(late)).stale, true);
  await avatar.apply(command(2));
  assert.equal((await avatar.apply(command(0, 'stop_speaking'))).stale, true);
  assert.equal(stops.length, 1);
  assert.equal(shown.length, 2);
});

test('Reviewed Avatar: stop cancels delayed presenter before commit and cannot affect a newer generation', async (t) => {
  const { catalogue } = await fixture(t);
  const pending = deferred(); const entered = deferred(); const commits = [];
  const { avatar, shown, stops } = player(catalogue, async (data) => {
    if (data.turnId === 1) { entered.resolve(); await pending.promise; }
    if (data.isCurrent()) commits.push(data.generation);
  });
  const old = avatar.apply(command()); await entered.promise;
  await avatar.apply(command(1, 'stop_speaking'));
  await avatar.apply(command(2));
  pending.resolve();
  assert.equal((await old).cancelled, true);
  assert.equal(shown[0].signal.aborted, true);
  assert.deepEqual(commits, [2]);
  assert.equal(stops[0].generation, 1);
});

test('Reviewed Avatar: a revoked review while presentation is pending cannot commit', async (t) => {
  const { catalogue, manifest, save } = await fixture(t);
  const pending = deferred(); const entered = deferred(); const commits = [];
  const { avatar } = player(catalogue, async (data) => {
    entered.resolve(); await pending.promise;
    if (data.isCurrent()) commits.push(data.generation);
  });
  const playing = avatar.apply(command()); await entered.promise;
  manifest.revision++; manifest.clips[0].rights = 'denied'; await save();
  pending.resolve();
  await assert.rejects(playing, /avatar_asset_or_presenter_failed/);
  assert.deepEqual(commits, []);
});

test('Reviewed Avatar: timeout or failed stop is not acknowledged and requires explicit reset', async (t) => {
  const { catalogue } = await fixture(t);
  let failStop = true;
  const avatar = new ReviewedAvatarAdapter({ catalogue, traceId: 'trace-1', emit: () => {}, presenterTimeoutMs: 5,
    presenter: { present: async () => {}, stop: () => failStop ? new Promise(() => {}) : Promise.resolve() } });
  await avatar.apply(command());
  await assert.rejects(avatar.apply(command(1, 'stop_speaking')), /avatar_stop_failed/);
  await assert.rejects(avatar.apply(command(2)), /avatar_presenter_faulted/);
  failStop = false;
  await avatar.apply(command(2, 'reset'));
  assert.equal((await avatar.apply(command(3))).ok, true);
});

test('Reviewed Avatar: trace mismatch, legacy command and reused ID cannot play', async (t) => {
  const { catalogue } = await fixture(t);
  const { avatar, shown } = player(catalogue);
  assert.throws(() => avatar.apply({ ...command(), trace_id: 'foreign' }), /avatar_command_mismatch/);
  assert.throws(() => avatar.apply({ ...command(), gesture: 'wave' }), /wire_legacy_or_unsafe_field/);
  await avatar.apply(command());
  assert.throws(() => avatar.apply({ ...command(), clip_id: 'other' }), /avatar_command_reused/);
  assert.equal(shown.length, 1);
});

function response(req) {
  return { request_id: req.request_id, trace_id: req.trace_id, turn_id: req.turn_id, status: 'ok',
    speech_plan: { streaming: true, segments: [{ segment_id: 'SEG-01', turn_id: req.turn_id,
      text: '测试回答', priority: 'answer', streaming: true }] },
    avatar_plan: { clip_id: null, emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' } };
}

test('Coordinator: reviewed adapter consumes canonical avatar-command and fails closed for missing approval', async (t) => {
  const { catalogue, manifest, save } = await fixture(t);
  const commits = [];
  const sk = new ConversationSkeleton({ sessionId: 'fixture-session', sleep: async () => {},
    agentAdapter: { respond: async (req) => response(req) },
    avatarFactory: ({ emit, traceId }) => new ReviewedAvatarAdapter({ catalogue, traceId, emit,
      presenter: { present: async (data) => { if (data.isCurrent()) commits.push(data.asset.clipId); }, stop: async () => {} } }),
  });
  assert.equal((await sk.handleUtterance({ final: '问题' })).interrupted, false);
  assert.deepEqual(commits, ['fixture_talk']);
  manifest.revision++; manifest.clips[0].review = 'pending'; await save();
  await assert.rejects(sk.handleUtterance({ final: '再问' }), /avatar_request_failed/);
  assert.equal(sk.state, 'ERROR');
  assert.equal(sk.events.filter((e) => e.type === 'tts.segment' && e.turn_id === 2).length, 0);
});

test('HTTP Agent: live catalogue approval and file integrity replace a stale static allowlist', async (t) => {
  const { catalogue, manifest, save } = await fixture(t);
  const req = { request_id: 'REQ-1', trace_id: 'trace-1', session_id: 'session-1', turn_id: 1,
    query: { text: '问题', is_final: true }, context: {}, mode: 'respond' };
  const envelope = { event_id: 'EVT-12345678-0001', trace_id: req.trace_id, session_id: req.session_id,
    turn_id: 1, seq: 4, type: 'agent.request', source: 'system', ts: new Date().toISOString(), payload: req };
  const value = response(req); value.avatar_plan.clip_id = 'fixture_talk';
  const agent = new HttpAgentAdapter({ baseUrl: 'http://127.0.0.1:10001', apiKey: 'fixture-key', clipCatalogue: catalogue,
    fetchImpl: async () => new Response(JSON.stringify({ ...envelope, seq: 5, type: 'agent.response', source: 'agent', payload: value }),
      { headers: { 'Content-Type': 'application/json' } }) });
  assert.equal((await agent.respond(req, null, { envelope, responseSeq: 5 })).avatar_plan.clip_id, 'fixture_talk');
  manifest.revision++; manifest.clips[0].review = 'pending'; await save();
  await assert.rejects(agent.respond(req, null, { envelope, responseSeq: 5 }), /wire_unapproved_clip/);
});

test('Coordinator: normal speech completion waits for presenter stop acknowledgement', async (t) => {
  const { catalogue } = await fixture(t);
  const pending = deferred(); const entered = deferred();
  const sk = new ConversationSkeleton({ agentAdapter: { respond: async (req) => response(req) }, sleep: async () => {},
    avatarFactory: ({ emit, traceId }) => new ReviewedAvatarAdapter({ catalogue, emit, traceId,
      presenter: { present: async () => {}, stop: async () => { entered.resolve(); await pending.promise; } } }) });
  const turn = sk.handleUtterance({ final: '问题' });
  await entered.promise;
  assert.equal(sk.state, 'AI_SPEAKING');
  pending.resolve();
  assert.equal((await turn).interrupted, false);
  assert.equal(sk.state, 'NO_SPEECH');
});

test('Coordinator: failed normal stop cannot falsely report turn completion', async (t) => {
  const { catalogue } = await fixture(t);
  const sk = new ConversationSkeleton({ agentAdapter: { respond: async (req) => response(req) }, sleep: async () => {},
    avatarFactory: ({ emit, traceId }) => new ReviewedAvatarAdapter({ catalogue, emit, traceId,
      presenter: { present: async () => {}, stop: async () => { throw new Error('native stop failed'); } } }) });
  await assert.rejects(sk.handleUtterance({ final: '问题' }), /avatar_stop_failed/);
  assert.equal(sk.state, 'ERROR');
  assert.ok(!sk.events.some((e) => e.type === 'turn.state_changed' && e.payload.reason === 'turn_complete'));
});
