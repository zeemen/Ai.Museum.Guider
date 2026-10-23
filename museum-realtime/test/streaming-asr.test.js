import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamingAsrAdapter } from '../src/adapters/streaming-asr.js';
import { CancellationToken } from '../src/runtime/cancellation.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';

const audio = (frames = [new Uint8Array([1, 0, 2, 0])]) => ({ audio: {
  format: 'pcm_s16le', sampleRate: 16000, channels: 1,
  frames: { async *[Symbol.asyncIterator]() { yield* frames; } },
} });
const stream = results => ({ async *[Symbol.asyncIterator]() { yield* results; } });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setImmediate(r));
function setup(provider, options = {}) {
  const events = []; let seq = 0;
  const adapter = new StreamingAsrAdapter({ provider, emit: event => events.push(event), ...options });
  const token = new CancellationToken(1);
  return { adapter, events, token, run: input => adapter.run({ turnId: 1, nextSeq: () => ++seq, input: input ?? audio(), token }) };
}

test('ASR streams bounded PCM, publishes ordered partial/final, and aborts transport after final', async () => {
  let signal; let received;
  const f = setup({ async transcribe(input) {
    signal = input.signal; received = []; for await (const frame of input.audio.frames) received.push([...frame]);
    return stream([{ type: 'partial', text: '青' }, { type: 'final', text: '青铜器', confidence: .9 },
      { type: 'final', text: 'must not replay' }]);
  } });
  assert.deepEqual(await f.run(), { text: '青铜器' });
  assert.deepEqual(received, [[1, 0, 2, 0]]); assert.equal(signal.aborted, true);
  assert.deepEqual(f.events.map(e => [e.type, e.seq]), [['asr.partial', 1], ['asr.final', 2]]);
  assert.equal(f.token._listeners.size, 0);
});

test('ASR cancellation settles even when provider startup ignores abort; late final is discarded', async () => {
  const gate = deferred(); let returned = 0;
  const f = setup({ transcribe: () => gate.promise });
  const work = f.run(); const rejection = assert.rejects(work, /asr_cancelled/);
  f.token.cancel(); await rejection;
  gate.resolve({ [Symbol.asyncIterator]() { return { next: async () => ({ value: { type: 'final', text: '迟到' } }),
    return: async () => { returned++; return { done: true }; } }; } });
  await tick(); assert.equal(returned, 1); assert.deepEqual(f.events, []);
});

test('ASR deadline covers stalled reads and closes result iterator', async () => {
  let closed = 0; let signal;
  const f = setup({ transcribe: input => {
    signal = input.signal;
    return { [Symbol.asyncIterator]() { return { next: () => new Promise(() => {}),
      return: async () => { closed++; return { done: true }; } }; } };
  } }, { timeoutMs: 15 });
  await assert.rejects(f.run(), /asr_timeout/);
  assert.equal(closed, 1); assert.equal(signal.aborted, true); assert.equal(f.token._listeners.size, 0);
});

test('ASR rejects invalid format and malformed, oversized or excessive PCM frames', async () => {
  let calls = 0;
  const provider = { async transcribe({ audio }) { calls++; for await (const _ of audio.frames) { /* pull */ }
    return stream([{ type: 'final', text: 'ok' }]); } };
  const f = setup(provider, { maxAudioBytes: 4 });
  const bad = audio(); bad.audio.sampleRate = 48000;
  await assert.rejects(f.run(bad), /asr_invalid_audio/); assert.equal(calls, 0);
  for (const frames of [[new Uint8Array(3)], [new Uint8Array(64002)], [new Uint8Array(4), new Uint8Array(2)]]) {
    await assert.rejects(f.run(audio(frames)), /asr_invalid_audio|asr_audio_limit/);
  }
});

test('ASR requires a valid nonempty final and bounds provider result count and text', async () => {
  for (const [results, options, code] of [
    [[], {}, 'asr_missing_final'],
    [[{ type: 'final', text: ' ' }], {}, 'asr_empty_final'],
    [[{ type: 'final', text: '好', confidence: NaN }], {}, 'asr_invalid_result'],
    [[{ type: 'final', text: 'oversize' }], { maxTextBytes: 2 }, 'asr_invalid_result'],
    [[{ type: 'partial', text: 'a' }, { type: 'final', text: 'b' }], { maxResults: 1 }, 'asr_result_limit'],
  ]) {
    const f = setup({ transcribe: () => stream(results) }, options);
    await assert.rejects(f.run(), new RegExp(code));
    assert.ok(!f.events.some(e => e.type === 'asr.final'));
  }
});

test('ASR transport errors never expose vendor response or credentials', async () => {
  const f = setup({ transcribe() { throw new Error('secret vendor response'); } });
  await assert.rejects(f.run(), /^Error: asr_stream_failed$/);
});

test('Coordinator consumes injected ASR text, retains trace/sequence and permits next turn after failure recovery', async () => {
  let failed = true; let agentCalls = 0;
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    asrFactory: deps => new StreamingAsrAdapter({ ...deps, provider: { transcribe() {
      if (failed) throw new Error('provider unavailable');
      return stream([{ type: 'partial', text: '你好' }, { type: 'final', text: '你好' }]);
    } } }),
  });
  const original = runtime.agent; runtime.agent = { respond: (...args) => { agentCalls++; return original.respond(...args); } };
  await assert.rejects(runtime.handleUtterance(audio()), /asr_request_failed/);
  assert.equal(runtime.state, 'ERROR'); assert.equal(agentCalls, 0);
  assert.equal(runtime.registry.get(1).cancelled, true);
  await runtime.recover(); failed = false;
  const result = await runtime.handleUtterance(audio());
  assert.equal(result.turnId, 2); assert.equal(result.interrupted, false); assert.equal(agentCalls, 1);
  const request = runtime.events.find(e => e.type === 'agent.request');
  assert.equal(request.payload.query.text, '你好');
  assert.ok(runtime.events.every(e => e.trace_id === runtime.traceId));
  const asrEvents = runtime.events.filter(e => e.turn_id === 2 && e.type.startsWith('asr.'));
  assert.ok(asrEvents[0].seq < asrEvents[1].seq && asrEvents[1].seq < request.seq);
});

test('Coordinator close during streamed ASR cancels transport and never dispatches Agent', async () => {
  let signal; const entered = deferred(); let calls = 0;
  const runtime = new ConversationSkeleton({ asrFactory: deps => new StreamingAsrAdapter({ ...deps,
    provider: { transcribe: input => { signal = input.signal; entered.resolve(); return new Promise(() => {}); } } }),
    agentAdapter: { respond: () => { calls++; } },
  });
  const work = runtime.handleUtterance(audio()); await entered.promise;
  await runtime.close(); assert.equal((await work).interrupted, true);
  assert.equal(signal.aborted, true); assert.equal(calls, 0);
});

test('ASR cancellation from a partial listener blocks subsequent final and disposes once', async () => {
  let closed = 0; let index = 0; const events = []; const token = new CancellationToken(1);
  const adapter = new StreamingAsrAdapter({ provider: { transcribe: () => ({
    [Symbol.asyncIterator]() { return { next: async () => ({ value: { type: index++ ? 'final' : 'partial', text: '识别' } }),
      return: async () => { closed++; return { done: true }; } }; },
  }) }, emit: e => { events.push(e); token.cancel(); } });
  await assert.rejects(adapter.run({ turnId: 1, nextSeq: () => 1, input: audio(), token }), /asr_cancelled/);
  assert.equal(events.length, 1); assert.equal(events[0].type, 'asr.partial'); assert.equal(closed, 1);
});

test('ASR failure closes audio input exactly once and does not retain token listeners', async () => {
  let closed = 0;
  const f = setup({ async transcribe({ audio }) {
    for await (const _ of audio.frames) { /* bounded wrapper rejects first invalid frame */ }
  } });
  const input = audio(); input.audio.frames = { [Symbol.asyncIterator]() { return {
    next: async () => ({ value: new Uint8Array(3) }),
    return: async () => { closed++; return { done: true }; },
  }; } };
  await assert.rejects(f.run(input), /asr_invalid_audio/);
  assert.equal(closed, 1); assert.equal(f.token._listeners.size, 0);
});
