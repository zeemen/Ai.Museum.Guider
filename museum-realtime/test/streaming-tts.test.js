import test from 'node:test';
import assert from 'node:assert/strict';
import { StreamingTtsAdapter } from '../src/adapters/streaming-tts.js';
import { CancellationToken } from '../src/runtime/cancellation.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
const defer = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setImmediate(r));
const frames = data => ({ async *[Symbol.asyncIterator]() { yield* data; } });
const plan = { segments: [{ segment_id: 'SEG-01', turn_id: 1, text: '测试回答', priority: 'answer', streaming: true }] };
function setup(options = {}) {
  const events = []; const marks = []; const writes = []; let stopCalls = 0; let seq = 0;
  const playback = { write: async data => { writes.push(data); return { played: true }; },
    drain: async () => ({ drained: true }), stop: async () => { stopCalls++; return { stopped: true }; } };
  const adapter = new StreamingTtsAdapter({ provider: { synthesize: () => frames([new Uint8Array(480)]) },
    sink: { create: () => playback }, emit: e => events.push(e), ...options });
  const token = new CancellationToken(1);
  return { adapter, playback, events, marks, writes, token, stops: () => stopCalls,
    run: (speechPlan = plan) => adapter.run({ turnId: 1, nextSeq: () => ++seq, speechPlan, token, onMark: m => marks.push(m) }) };
}

test('TTS consumes PCM incrementally, waits for playback ack before T5 and drains before completion', async () => {
  const ack = defer(); const second = defer(); let reads = 0;
  const f = setup({ provider: { synthesize: () => ({ async *[Symbol.asyncIterator]() {
    reads++; yield new Uint8Array(480); reads++; await second.promise; yield new Uint8Array(480);
  } }) } });
  f.playback.write = async data => { f.writes.push(data); await ack.promise; return { played: true }; };
  const work = f.run(); await tick(); assert.equal(reads, 1); assert.deepEqual(f.marks, []);
  ack.resolve(); await tick(); assert.deepEqual(f.marks, ['T5']); assert.equal(reads, 2);
  assert.equal(f.events.length, 0); second.resolve();
  const result = await work;
  assert.equal(result.interrupted, false); assert.equal(result.segments[0].audio_duration_ms, 20);
  assert.equal(f.events[0].payload.duration_ms, 20); assert.equal(f.stops(), 1);
  assert.equal(f.token._listeners.size, 0);
});

test('TTS cancellation settles stalled provider and closes a late stream without writing', async () => {
  const late = defer(); let returned = 0; const f = setup({ provider: { synthesize: () => late.promise } });
  const work = f.run(); f.token.cancel(); assert.equal((await work).interrupted, true);
  late.resolve({ [Symbol.asyncIterator]() { return { next: async () => ({ value: new Uint8Array(2) }),
    return: async () => { returned++; return { done: true }; } }; } });
  await tick(); assert.equal(returned, 1); assert.equal(f.writes.length, 0); assert.equal(f.stops(), 1);
});

test('TTS cancellation during a stuck write blocks late first-audio marks', async () => {
  const ack = defer(); const f = setup(); f.playback.write = () => ack.promise;
  const work = f.run(); await tick(); f.token.cancel();
  assert.equal((await work).interrupted, true); ack.resolve({ played: true }); await tick();
  assert.deepEqual(f.marks, []); assert.deepEqual(f.events, []);
});

test('TTS deadline covers stalled playback drain and confirms stop', async () => {
  const f = setup({ timeoutMs: 15 }); f.playback.drain = () => new Promise(() => {});
  await assert.rejects(f.run(), /tts_timeout/); assert.equal(f.stops(), 1);
});

test('TTS rejects malformed, excessive and empty PCM', async () => {
  for (const [data, options, code] of [
    [[new Uint8Array(3)], {}, 'tts_invalid_pcm'], [[new Uint8Array(96002)], {}, 'tts_invalid_pcm'],
    [[new Uint8Array(4), new Uint8Array(4)], { maxAudioBytes: 4 }, 'tts_audio_limit'], [[], {}, 'tts_empty_audio'],
  ]) {
    const f = setup({ provider: { synthesize: () => frames(data) }, ...options });
    await assert.rejects(f.run(), new RegExp(code)); assert.equal(f.stops(), 1);
  }
});

test('TTS validates segment turn and IDs before calling transport or allocating playback', async () => {
  let called = 0;
  const f = setup({ sink: { create: () => { called++; } } });
  for (const p of [{ segments: [] }, { segments: [{ ...plan.segments[0], turn_id: 2 }] },
    { segments: [plan.segments[0], plan.segments[0]] }]) await assert.rejects(f.run(p), /tts_invalid_plan/);
  assert.equal(called, 0);
});

test('TTS failed stop stays observable and blocks new synthesis until explicit successful retry', async () => {
  const f = setup(); let stop = 0;
  f.playback.stop = async () => { if (++stop === 1) throw new Error('private device details'); return { stopped: true }; };
  await assert.rejects(f.run(), /tts_stop_failed/);
  await assert.rejects(f.run(), /tts_busy/);
  await f.adapter.stop({ turnId: 1 }); assert.equal(f.adapter.active, null);
  assert.equal((await f.run()).interrupted, false);
});

test('TTS coalesces concurrent stop calls, rejects missing acknowledgements and bounds stalled stop', async () => {
  const gate = defer(); const f = setup({ stopTimeoutMs: 15, provider: { synthesize: () => new Promise(() => {}) } });
  f.playback.stop = () => gate.promise;
  const work = f.run(); const rejected = assert.rejects(work, /tts_stop_failed/);
  const stop = f.adapter.stop({ turnId: 1 }); assert.equal(stop, f.adapter.stop({ turnId: 1 }));
  await assert.rejects(stop, /tts_stop_failed/); await rejected;
  gate.resolve({ stopped: true }); await tick(); await f.adapter.stop({ turnId: 1 });
  const other = setup(); other.playback.stop = async () => ({});
  await assert.rejects(other.run(), /tts_stop_failed/);
});

test('Coordinator TTS failure stops Avatar and recovers only after reset', async () => {
  const commands = [];
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    ttsFactory: deps => new StreamingTtsAdapter({ ...deps,
      provider: { synthesize() { throw new Error('private provider response'); } },
      sink: { create: () => ({ write() {}, drain() {}, stop: async () => ({ stopped: true }) }) },
    }), avatarFactory: () => ({ apply: async c => { commands.push(c); return { ok: true }; } }),
  });
  await assert.rejects(runtime.handleUtterance({ final: '你好' }), /tts_request_failed/);
  assert.equal(runtime.state, 'ERROR'); assert.equal(runtime.registry.get(1).cancelled, true);
  assert.deepEqual(commands.map(c => c.action), ['start_speaking', 'reset']);
  assert.ok(!JSON.stringify(runtime.events).includes('private provider response'));
  await runtime.recover(); assert.equal(runtime.state, 'NO_SPEECH');
});

test('Coordinator does not acknowledge barge-in until both audio and Avatar stop', async () => {
  const gate = defer(); const entered = defer(); let stopped = 0;
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    ttsFactory: deps => new StreamingTtsAdapter({ ...deps,
      provider: { synthesize: () => frames([new Uint8Array(480)]) },
      sink: { create: () => ({ write: async () => ({ played: true }),
        drain: () => { entered.resolve(); return new Promise(() => {}); },
        stop: async () => { stopped++; await gate.promise; return { stopped: true }; } }) },
    }),
  });
  const work = runtime.handleUtterance({ final: '你好' }); await entered.promise;
  assert.equal(runtime.state, 'AI_SPEAKING'); const interruption = runtime.interrupt(); await tick();
  assert.equal(runtime.state, 'USER_BARGE_IN'); assert.equal(stopped, 1);
  gate.resolve(); assert.equal((await interruption).ok, true); assert.equal(runtime.state, 'AI_INTERRUPTED');
  assert.equal((await work).interrupted, true);
});

test('Coordinator close awaits audio stop, suppresses late marks, and also resets Avatar', async () => {
  const gate = defer(); const entered = defer(); const commands = [];
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    ttsFactory: deps => new StreamingTtsAdapter({ ...deps,
      provider: { synthesize: () => frames([new Uint8Array(480)]) },
      sink: { create: () => ({ write: () => { entered.resolve(); return new Promise(() => {}); },
        drain() {}, stop: async () => { await gate.promise; return { stopped: true }; } }) },
    }), avatarFactory: () => ({ apply: async c => { commands.push(c.action); return { stopped: true, ok: true }; } }),
  });
  const work = runtime.handleUtterance({ final: '你好' }); await entered.promise;
  let closed = false; const closing = runtime.close().then(() => { closed = true; });
  await tick(); assert.equal(closed, false); assert.equal(runtime.closed, true);
  assert.ok(commands.includes('reset')); gate.resolve(); await closing;
  assert.equal((await work).interrupted, true);
  assert.equal(runtime.events.filter(e => e.type === 'tts.segment').length, 0);
});

test('Coordinator keeps failed audio stop unacknowledged even when Avatar reports stopped', async () => {
  const entered = defer(); let failed = true;
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    ttsFactory: deps => new StreamingTtsAdapter({ ...deps,
      provider: { synthesize: () => frames([new Uint8Array(480)]) },
      sink: { create: () => ({ write: async () => ({ played: true }),
        drain: () => { entered.resolve(); return new Promise(() => {}); },
        stop: async () => { if (failed) throw new Error('device offline'); return { stopped: true }; } }) },
    }),
  });
  const work = runtime.handleUtterance({ final: '你好' }); await entered.promise;
  await assert.rejects(runtime.interrupt(), /tts_stop_failed/);
  assert.equal(runtime.state, 'USER_BARGE_IN');
  assert.equal((await work).interrupted, true);
  failed = false; await runtime.recover(); assert.equal(runtime.state, 'NO_SPEECH');
});

test('TTS rejects a queue-only write acknowledgement without declaring first audio', async () => {
  const f = setup(); f.playback.write = async () => ({ queued: true });
  await assert.rejects(f.run(), /tts_playback_failed/); assert.deepEqual(f.marks, []);
});

test('Coordinator rejects injected TTS without stop before creating Avatar resources', () => {
  let created = 0;
  assert.throws(() => new ConversationSkeleton({ ttsFactory: () => ({ run() {} }),
    avatarFactory: () => { created++; } }), /tts_invalid_configuration/);
  assert.equal(created, 0);
});
