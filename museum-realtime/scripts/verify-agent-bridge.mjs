/** Explicit integration check: requires B Python venv; starts only disposable loopback fixtures. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { ReviewedClipCatalogue } from '../src/adapters/clip-catalogue.js';
import { ReviewedAvatarAdapter } from '../src/adapters/reviewed-avatar.js';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { HttpAgentAdapter } from '../src/adapters/http-agent.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { assertWire, assertAgentResponse } from '../src/contract/agent-wire.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.MUSEUM_TEST_PYTHON ?? resolve(root, '../Ai-museum-Guider-GPT/museum-ai-guide/.venv/bin/python');
const reviewedAvatar = process.argv.includes('--reviewed-avatar');
const outputArg = process.argv.slice(2).find((arg) => arg !== '--reviewed-avatar');
const output = resolve(outputArg ?? resolve(root, reviewedAvatar ? 'docs/evaluation/reviewed-avatar-http.json' : 'docs/evaluation/agent-bridge-http.json'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function exercise(state) {
  const key = randomBytes(24).toString('hex');
  const child = spawn(python, [resolve(root, 'test/fixtures/agent-service.py')], {
    env: { ...process.env, MUSEUM_TEST_AGENT_KEY: key, MUSEUM_TEST_EVIDENCE_STATE: state },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const exited = once(child, 'exit');
  const lines = createInterface({ input: child.stdout });
  child.stderr.on('data', () => {}); // Fixture errors never become visitor-facing diagnostics.
  let timeout;
  let assetDirectory;
  try {
    const first = await Promise.race([
      once(lines, 'line').then(([line]) => JSON.parse(line)),
      exited.then(() => { throw new Error('agent_fixture_exited_before_ready'); }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('agent_fixture_start_timeout')), 8000); }),
    ]);
    clearTimeout(timeout);
    const deadline = Date.now() + 5000;
    let ready = false;
    while (Date.now() < deadline) {
      try { ready = (await fetch(`${first.url}/health`, { signal: AbortSignal.timeout(500) })).ok; }
      catch { /* Bound startup polling; no production services. */ }
      if (ready) break;
      await sleep(20);
    }
    assert.ok(ready, 'fixture did not become ready');
    let catalogue;
    let manifest;
    let manifestPath;
    let avatarFactory;
    let presentations = 0;
    let stops = 0;
    if (reviewedAvatar) {
      assetDirectory = await mkdtemp(join(tmpdir(), 'museum-reviewed-http-'));
      const content = Buffer.from('self-created synthetic transport bytes; not decoded video');
      await writeFile(join(assetDirectory, 'fixture.mp4'), content);
      manifestPath = join(assetDirectory, 'catalogue.json');
      manifest = { schema: 'museum-clip-catalogue/0.1', revision: 1,
        defaults: { idle: null, listening: null, thinking: null, speaking: 'fixture_talk', interrupted: null },
        clips: [{ clip_id: 'fixture_talk', path: 'fixture.mp4',
          sha256: createHash('sha256').update(content).digest('hex'), mime_type: 'video/mp4', duration_ms: 1000,
          rights: 'cleared', review: 'approved', labels: 'verified', review_ref: 'SYNTHETIC-TRANSPORT-REVIEW',
          license_ref: 'SELF-CREATED-TEST-BYTES', valid_until: '2099-01-01T00:00:00.000Z',
          emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' }] };
      await writeFile(manifestPath, JSON.stringify(manifest));
      catalogue = new ReviewedClipCatalogue({ manifestPath, mediaRoot: assetDirectory });
      avatarFactory = ({ emit, traceId }) => new ReviewedAvatarAdapter({ catalogue, emit, traceId,
        presenter: { present: async (data) => {
          assert.ok(data.isCurrent()); assert.deepEqual(data.asset.bytes, content); presentations++;
        }, stop: async () => { stops++; } } });
    }
    const agent = new HttpAgentAdapter({ baseUrl: first.url, apiKey: key, timeoutMs: 5000, clipCatalogue: catalogue ?? null });
    const sk = new ConversationSkeleton({ sessionId: first.session_id, agentAdapter: agent, avatarFactory,
      ttsFirstAudioMs: 1, ttsTimeScale: 0.001 });
    const result = await sk.handleUtterance({ final: '这件展品是什么材质？', stepMs: 1 });
    assert.equal(result.interrupted, false);
    assert.equal(result.response.status, state === 'CONFIRMED' ? 'ok' : 'unknown');
    assert.equal(result.response.avatar_plan.clip_id, null);
    const req = sk.events.find((e) => e.type === 'agent.request');
    const reply = sk.events.find((e) => e.type === 'agent.response');
    assert.equal(reply.seq, req.seq + 1);
    assert.deepEqual(req.payload.context, {});
    assertAgentResponse(reply.payload, req.payload, { allowedClipIds: new Set() });
    const previous = new Map();
    for (const event of sk.events) {
      assertWire('event-envelope', event);
      assert.equal(event.trace_id, sk.traceId);
      assert.ok(event.seq > (previous.get(event.turn_id) ?? -1));
      previous.set(event.turn_id, event.seq);
    }
    const denied = await fetch(`${first.url}/v2/agent-events`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Response-Seq': String(req.seq + 1) },
      body: JSON.stringify(req),
    });
    assert.equal(denied.status, 401);
    await denied.arrayBuffer();
    const forged = structuredClone(req);
    forged.payload.context.space_id = 'forged-space';
    const mismatch = await fetch(`${first.url}/v2/agent-events`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json',
        'X-Response-Seq': String(req.seq + 1) }, body: JSON.stringify(forged),
    });
    assert.equal(mismatch.status, 409);
    await mismatch.arrayBuffer();
    let reviewedPlayback;
    if (reviewedAvatar) {
      assert.equal(presentations, 1);
      assert.equal(stops, 1);
      manifest.revision++; manifest.clips[0].rights = 'denied';
      await writeFile(manifestPath, JSON.stringify(manifest));
      await assert.rejects(sk.handleUtterance({ final: '这件展品是什么材质？', stepMs: 1 }), /avatar_request_failed/);
      assert.equal(sk.events.filter((event) => event.type === 'tts.segment' && event.turn_id === 2).length, 0);
      assert.equal(presentations, 1);
      reviewedPlayback = { verified_bytes_presented: 1, normal_stop_acknowledged: true, revoked_clip_blocks_next_turn: true,
        decoded_video_acceptance: null };
    }
    return { reviewed_playback: reviewedPlayback, evidence_fixture: state, status: result.response.status, sequence_and_trace: 'PASS',
      authentication: 'PASS', forged_context_denied: true, tts_events: sk.events.filter((e) => e.type === 'tts.segment').length };
  } finally {
    clearTimeout(timeout);
    lines.close();
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGTERM');
    let stopTimer;
    try {
      await Promise.race([exited, new Promise((_, reject) => {
        stopTimer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('fixture_stop_timeout')); }, 5000);
      })]);
    } finally { clearTimeout(stopTimer); if (assetDirectory) await rm(assetDirectory, { recursive: true, force: true }); }
  }
}

const report = { scope: 'A-node-coordinator-to-B-python-agent-loopback', completed: false,
  knowledge: 'synthetic fixture', context: 'real Resolver with MemoryContextStore',
  asr: 'mock', tts: 'mock', avatar: reviewedAvatar ? 'reviewed byte adapter with recording presenter' : 'mock', production_data_used: false, physical_device_acceptance: null };
try {
  report.cases = [];
  for (const state of ['CONFIRMED', 'UNKNOWN']) report.cases.push(await exercise(state));
  report.completed = true;
  report.temporary_services_stopped = true;
} catch (error) {
  report.error = error.message;
  process.exitCode = 1;
}
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify(report));
