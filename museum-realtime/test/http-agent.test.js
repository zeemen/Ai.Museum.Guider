import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { HttpAgentAdapter } from '../src/adapters/http-agent.js';
import { CancellationToken } from '../src/runtime/cancellation.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { MockTts } from '../src/adapters/mock-tts.js';
import { assertWire } from '../src/contract/agent-wire.js';

function request() {
  return { request_id: 'REQ-1', trace_id: 'trace-1', turn_id: 1, session_id: 'session-1',
    query: { text: '材质是什么？', is_final: true, language: 'zh-CN' }, context: {}, mode: 'respond' };
}
function transport(req = request()) {
  return { responseSeq: 5, envelope: { event_id: 'EVT-12345678-0001', trace_id: req.trace_id,
    session_id: req.session_id, turn_id: req.turn_id, seq: 4, ts: new Date().toISOString(),
    source: 'system', type: 'agent.request', payload: req } };
}
function response(req) {
  return { request_id: req.request_id, trace_id: req.trace_id, turn_id: req.turn_id, status: 'ok',
    speech_plan: { segments: [{ segment_id: 'SEG-01', turn_id: req.turn_id, text: '这是已核实的测试回答。',
      priority: 'answer', streaming: true, clip_id: null }], streaming: true },
    avatar_plan: { clip_id: null, emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' } };
}
function reply(req = request()) {
  const { envelope, responseSeq } = transport(req);
  return { ...envelope, event_id: 'EVT-87654321-0002', type: 'agent.response', source: 'agent', seq: responseSeq, payload: response(req) };
}
function json(value) { return new Response(JSON.stringify(value), { headers: { 'Content-Type': 'application/json' } }); }
function adapter(fetchImpl, options = {}) {
  return new HttpAgentAdapter({ baseUrl: 'http://127.0.0.1:10001', apiKey: 'local-test-key', fetchImpl, ...options });
}
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }
function skeleton(agentAdapter, extra = {}) {
  return new ConversationSkeleton({ sessionId: 'session-1', agentAdapter,
    sleep: async () => {}, ttsFirstAudioMs: 0, ttsTimeScale: 0, ...extra });
}
function assertSeq(sk) {
  const previous = new Map();
  for (const event of sk.events) {
    assertWire('event-envelope', event);
    assert.equal(event.trace_id, sk.traceId);
    assert.ok(event.seq > (previous.get(event.turn_id) ?? -1));
    previous.set(event.turn_id, event.seq);
  }
}

test('HTTP Agent: authenticated real socket round trip and reserved sequence', async () => {
  const seen = [];
  const server = http.createServer(async (incoming, outgoing) => {
    const parts = [];
    for await (const part of incoming) parts.push(part);
    const envelope = JSON.parse(Buffer.concat(parts));
    seen.push({ headers: incoming.headers, path: incoming.url, envelope });
    const result = { ...reply(envelope.payload), seq: Number(incoming.headers['x-response-seq']) };
    outgoing.writeHead(200, { 'Content-Type': 'application/json' });
    outgoing.end(JSON.stringify(result));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const agent = new HttpAgentAdapter({ baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: 'local-test-key' });
    const result = await agent.respond(request(), new CancellationToken(1), transport());
    assert.equal(result.speech_plan.segments[0].text, '这是已核实的测试回答。');
    assert.equal(seen[0].path, '/v2/agent-events');
    assert.equal(seen[0].headers.authorization, 'Bearer local-test-key');
    assert.equal(seen[0].headers['x-response-seq'], '5');
    assert.deepEqual(seen[0].envelope.payload, request());
    assert.ok(!JSON.stringify(agent).includes('local-test-key'));
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

for (const field of ['session_id', 'trace_id', 'turn_id', 'seq', 'source', 'type']) {
  test(`HTTP Agent: reject foreign envelope ${field}`, async () => {
    const value = reply();
    value[field] = { session_id: 'foreign', trace_id: 'foreign', turn_id: 2, seq: 6, source: 'system', type: 'avatar.command' }[field];
    await assert.rejects(adapter(async () => json(value)).respond(request(), null, transport()), /wire_envelope_mismatch/);
  });
}
for (const field of ['request_id', 'trace_id', 'turn_id']) {
  test(`HTTP Agent: reject foreign response ${field}`, async () => {
    const value = reply();
    value.payload[field] = field === 'turn_id' ? 2 : 'foreign';
    await assert.rejects(adapter(async () => json(value)).respond(request(), null, transport()), /wire_response_mismatch/);
  });
}
for (const field of ['gesture', 'emotion', 'gaze_target', 'bones', 'blendshapes', 'cues']) {
  test(`HTTP Agent: reject nested legacy ${field}`, async () => {
    const value = reply();
    value.payload.speech_plan.segments[0][field] = 'legacy';
    await assert.rejects(adapter(async () => json(value)).respond(request(), null, transport()), /wire_legacy_or_unsafe_field/);
  });
}

test('HTTP Agent: validate every speech segment, IDs, and clip whitelist', async () => {
  for (const mutate of [
    (r) => { r.payload.speech_plan.segments[0] = {}; },
    (r) => { r.payload.speech_plan.segments[0].turn_id = 2; },
    (r) => { r.payload.speech_plan.segments.push(structuredClone(r.payload.speech_plan.segments[0])); },
    (r) => { r.payload.avatar_plan.clip_id = '../../unknown'; },
    (r) => { r.payload.speech_plan.segments[0].clip_id = 'unapproved'; },
  ]) {
    const value = reply(); mutate(value);
    await assert.rejects(adapter(async () => json(value)).respond(request(), null, transport()));
  }
  const value = reply(); value.payload.avatar_plan.clip_id = 'approved_clip';
  assert.equal((await adapter(async () => json(value), { allowedClipIds: ['approved_clip'] })
    .respond(request(), null, transport())).avatar_plan.clip_id, 'approved_clip');
});

test('HTTP Agent: invalid HTTP, malformed JSON, and oversized streaming body fail closed', async () => {
  for (const make of [
    () => new Response('private error body', { status: 401 }),
    () => new Response('<html>error</html>'),
    () => new Response('{', { headers: { 'Content-Type': 'application/json' } }),
    () => new Response('x'.repeat(100), { headers: { 'Content-Type': 'application/json' } }),
  ]) {
    await assert.rejects(adapter(async () => make(), { maxResponseBytes: 90 }).respond(request(), null, transport()),
      (error) => !error.message.includes('private error body'));
  }
});

test('HTTP Agent: timeout and cancellation settle even if transport ignores abort', async () => {
  const pending = deferred();
  const token = new CancellationToken(1);
  let signal;
  const agent = adapter(async (_, options) => { signal = options.signal; return pending.promise; });
  const result = agent.respond(request(), token, transport());
  token.cancel();
  await assert.rejects(result, /agent_cancelled/);
  assert.equal(signal.aborted, true);
  assert.equal(token._listeners.size, 0);
  pending.resolve(json(reply()));
  const never = adapter(async () => new Promise(() => {}), { timeoutMs: 5 });
  await assert.rejects(never.respond(request(), null, transport()), /agent_timeout/);
});

test('HTTP Agent: deadline also covers a stalled response body', async () => {
  let cancelled = false;
  const stream = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{')); },
    cancel() { cancelled = true; } });
  await assert.rejects(adapter(async () => new Response(stream, { headers: { 'Content-Type': 'application/json' } }),
    { timeoutMs: 5 }).respond(request(), null, transport()), /agent_timeout/);
  assert.equal(cancelled, true);
});

test('HTTP Agent: request envelope and reserved sequence must match before any fetch', async () => {
  let calls = 0;
  const agent = adapter(async () => { calls++; return json(reply()); });
  await assert.rejects(agent.respond(request(), null, { ...transport(), responseSeq: 7 }), /wire_request_mismatch/);
  const token = new CancellationToken(1); token.cancel();
  await assert.rejects(agent.respond(request(), token, transport()), /agent_cancelled/);
  assert.equal(calls, 0);
});

test('HTTP Agent: reject non-TLS remote URLs, credentials, and redirect configuration', () => {
  for (const baseUrl of ['http://example.com', 'https://user:password@example.com', 'https://example.com/?token=x', 'https://example.com/custom']) {
    assert.throws(() => adapter(async () => {}, { baseUrl }), /agent_invalid_endpoint/);
  }
});

test('Coordinator: full canonical payloads, shared trace, empty real context and one sequence allocator', async () => {
  const agent = { respond: async (req, token, ctx) => {
    assert.deepEqual(req.context, {});
    assert.equal(ctx.responseSeq, ctx.envelope.seq + 1);
    assert.deepEqual(ctx.envelope.payload, req);
    return response(req);
  } };
  const sk = skeleton(agent);
  const result = await sk.handleUtterance({ final: '材质是什么？' });
  assert.equal(result.interrupted, false);
  assert.equal(sk.state, 'NO_SPEECH');
  assertSeq(sk);
  assertWire('agent-request', sk.events.find((e) => e.type === 'agent.request').payload);
  assertWire('agent-response', sk.events.find((e) => e.type === 'agent.response').payload);
});

test('Coordinator: an adapter ignoring cancellation cannot publish into the next turn', async () => {
  const started = deferred(); const pending = deferred();
  let oldRequest;
  const sk = skeleton({ respond: async (req) => {
    if (req.turn_id === 1) { oldRequest = req; started.resolve(); return pending.promise; }
    return response(req);
  } });
  const old = sk.handleUtterance({ final: '旧问题' });
  await started.promise;
  await assert.rejects(sk.handleUtterance({ final: '非法并发问题' }), /conversation_busy/);
  await sk.interrupt();
  sk.resumeListening();
  const next = await sk.handleUtterance({ final: '新问题' });
  pending.resolve(response(oldRequest));
  assert.equal((await old).interrupted, true);
  assert.equal(next.turnId, 2);
  assert.equal(sk.state, 'NO_SPEECH');
  assert.equal(sk.events.filter((e) => e.type === 'agent.response' && e.turn_id === 1).length, 0);
  assert.equal(sk.events.filter((e) => e.type === 'tts.segment' && e.turn_id === 1).length, 0);
  assert.equal(sk.report().turns[0].aborted, true);
  assertSeq(sk);
});

test('Coordinator: cancellation before dispatch leaves a sequence gap and never calls Agent', async () => {
  let called = false;
  const sk = skeleton({ respond: async (req) => { called = true; return response(req); } });
  sk.on((e) => { if (e.type === 'agent.request') void sk.interrupt(); });
  assert.equal((await sk.handleUtterance({ final: '问题' })).interrupted, true);
  assert.equal(called, false);
  assert.ok(!sk.events.some((e) => e.type === 'agent.response'));
  assertSeq(sk);
});

test('Coordinator: invalid response fails closed with no speech and a recoverable ERROR state', async () => {
  const sk = skeleton({ respond: async (req) => ({ ...response(req), turn_id: 99 }) });
  await assert.rejects(sk.handleUtterance({ final: '问题' }), /agent_request_failed/);
  assert.equal(sk.state, 'ERROR');
  assert.ok(!sk.events.some((e) => ['tts.segment', 'agent.response'].includes(e.type)));
  assert.equal(sk.sm.send('recover').ok, true);
  assertSeq(sk);
});

test('Mock TTS: cancellation during first-audio wait never fires first_audio', async () => {
  const token = new CancellationToken(1);
  const emitted = []; const marks = [];
  const tts = new MockTts({ emit: (e) => emitted.push(e), sleep: async () => token.cancel() });
  const result = await tts.run({ turnId: 1, nextSeq: () => 0, speechPlan: response(request()).speech_plan,
    token, onMark: (mark) => marks.push(mark) });
  assert.equal(result.interrupted, true);
  assert.deepEqual(emitted, []);
  assert.deepEqual(marks, []);
});

test('Coordinator + HTTP: aborted network reply cannot play after the next turn completes', async () => {
  const pending = deferred(); const started = deferred();
  let oldEnvelope; let oldSignal;
  const agent = adapter(async (_, options) => {
    const envelope = JSON.parse(options.body);
    if (envelope.turn_id === 1) {
      oldEnvelope = envelope; oldSignal = options.signal; started.resolve(); return pending.promise;
    }
    return json({ ...reply(envelope.payload), seq: Number(options.headers['X-Response-Seq']) });
  });
  const sk = skeleton(agent);
  const old = sk.handleUtterance({ final: '旧问题' });
  await started.promise;
  await sk.interrupt();
  assert.equal((await old).interrupted, true);
  assert.equal(oldSignal.aborted, true);
  sk.resumeListening();
  assert.equal((await sk.handleUtterance({ final: '新问题' })).turnId, 2);
  const count = sk.events.length;
  pending.resolve(json({ ...reply(oldEnvelope.payload), seq: oldEnvelope.seq + 1 }));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sk.events.length, count);
  assert.ok(!sk.events.some((e) => e.turn_id === 1 && ['agent.response', 'tts.segment'].includes(e.type)));
  assertSeq(sk);
});
