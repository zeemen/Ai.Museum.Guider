import test from 'node:test';
import assert from 'node:assert/strict';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';
import { CancellationRegistry } from '../src/runtime/cancellation.js';
import { ReviewedAvatarAdapter } from '../src/adapters/reviewed-avatar.js';

const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const fail = async () => { throw new Error('offline'); };
const faulted = async (avatar) => {
  const runtime = new ConversationSkeleton({ sleep: async () => {}, agentAdapter: { respond: fail },
    avatarFactory: () => avatar });
  await assert.rejects(runtime.handleUtterance({ final: '展品介绍' }), /agent_request_failed/);
  assert.equal(runtime.state, 'ERROR');
  return runtime;
};

test('recovery coalesces, awaits reset, cancels old work and never replays query', async () => {
  const gate = deferred(); const commands = [];
  const runtime = await faulted({ apply: c => { commands.push(c); return gate.promise; } });
  const oldTurn = runtime.turnId;
  const first = runtime.recover();
  assert.equal(first, runtime.recover());
  assert.equal(runtime.registry.get(oldTurn).cancelled, true);
  await assert.rejects(runtime.handleUtterance({ final: '新问题' }), /conversation_recovering/);
  assert.equal(runtime.state, 'ERROR');
  gate.resolve({ stopped: true }); await first;
  assert.equal(runtime.state, 'NO_SPEECH');
  assert.equal(runtime.turnId, oldTurn);
  assert.equal(commands.length, 1);
  assert.equal(runtime.events.filter(e => e.type === 'agent.request').length, 1);
});

test('failed recovery remains blocked and retry uses a fresh command id', async () => {
  const commands = [];
  const runtime = await faulted({ apply: async c => {
    commands.push(c); if (commands.length === 1) throw new Error('stop failed'); return { stopped: true };
  } });
  await assert.rejects(runtime.recover(), /stop failed/);
  assert.equal(runtime.state, 'ERROR');
  await runtime.recover();
  assert.notEqual(commands[0].command_id, commands[1].command_id);
  assert.equal(runtime.state, 'NO_SPEECH');
});

test('close during ASR suppresses late events, agent dispatch and further inputs', async () => {
  const gate = deferred(); let calls = 0; let closes = 0;
  const runtime = new ConversationSkeleton({ sleep: () => gate.promise,
    agentAdapter: { respond: async () => { calls++; } },
    avatarFactory: () => ({ apply: async () => ({ stopped: true }), close: async () => { closes++; } }) });
  const work = runtime.handleUtterance({ partials: ['迟到'], final: '旧问题' });
  const first = runtime.close(); assert.equal(first, runtime.close());
  await first; const count = runtime.events.length;
  gate.resolve(); assert.equal((await work).interrupted, true);
  assert.equal(runtime.events.length, count); assert.equal(calls, 0); assert.equal(closes, 1);
  await assert.rejects(runtime.handleUtterance({ final: '新问题' }), /conversation_closed/);
  await assert.rejects(runtime.recover(), /conversation_closed/);
});

test('close wins against pending recovery and always releases owned adapter on reset failure', async () => {
  const gate = deferred(); let calls = 0; let released = 0;
  const runtime = await faulted({ apply: async () => {
    calls++; if (calls === 1) return gate.promise; throw new Error('offline');
  }, close: async () => { released++; } });
  const recovery = runtime.recover(); await Promise.resolve();
  const closing = runtime.close();
  gate.resolve({ stopped: true });
  await assert.rejects(recovery, /conversation_closed/);
  await assert.rejects(closing, /offline/);
  assert.equal(runtime.state, 'ERROR'); assert.equal(released, 1);
  assert.equal(runtime.close(), closing);
});

test('cancellation continues past a broken cleanup listener and releases listeners', () => {
  const registry = new CancellationRegistry(); let called = 0;
  const a = registry.issue(1); a.onCancel(() => { throw new Error('bad adapter'); }); a.onCancel(() => called++);
  registry.issue(2).onCancel(() => called++);
  assert.equal(registry.cancelAll(), 2); assert.equal(called, 2); assert.equal(a._listeners.size, 0);
});

test('reviewed adapter close coalesces and disposes presenter even when stop fails', async () => {
  let disposed = 0;
  const adapter = new ReviewedAvatarAdapter({ traceId: 'TRACE-close', emit: () => {},
    catalogue: { authorize() {}, isAuthorized() {}, defaultClipId() {} },
    presenter: { present() {}, stop: fail, close: async () => { disposed++; } } });
  const first = adapter.close(); assert.equal(first, adapter.close());
  assert.throws(() => adapter.apply({}), /avatar_closed/);
  await assert.rejects(first, /offline/); assert.equal(disposed, 1);
});

test('late agent response after close cannot start playback', async () => {
  const gate = deferred(); const started = deferred(); const commands = [];
  const runtime = new ConversationSkeleton({ sleep: async () => {},
    agentAdapter: { respond: async () => { started.resolve(); return gate.promise; } },
    avatarFactory: () => ({ apply: async c => { commands.push(c); return { stopped: true }; } }) });
  const work = runtime.handleUtterance({ final: '旧问题' }); await started.promise;
  await runtime.close(); const count = runtime.events.length;
  gate.resolve({ invalid: 'late response must be discarded before validation' });
  assert.equal((await work).interrupted, true);
  assert.equal(runtime.events.length, count);
  assert.deepEqual(commands.map(c => c.action), ['reset']);
});

test('successful recovery permits a fresh turn without reusing the failed query', async () => {
  const runtime = new ConversationSkeleton({ sleep: async () => {} });
  const agent = runtime.agent; runtime.agent = { respond: fail };
  await assert.rejects(runtime.handleUtterance({ final: '失败问题' }));
  await runtime.recover(); runtime.agent = agent;
  const result = await runtime.handleUtterance({ final: '新问题' });
  assert.equal(result.interrupted, false); assert.equal(result.turnId, 2);
  assert.equal(runtime.state, 'NO_SPEECH');
  assert.deepEqual(runtime.events.filter(e => e.type === 'agent.request').map(e => e.payload.query.text), ['失败问题', '新问题']);
});
