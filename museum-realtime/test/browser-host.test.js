import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { BrowserVideoHost } from '../src/presenters/browser-video-host.js';
import { startBrowserHost } from '../src/presenters/browser-host-client.js';
import { createEnvelope, SeqAllocator } from '../src/contract/envelope.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';

const bytes = new Uint8Array([1, 2, 3]);
const asset = { clipId: 'fixture', bytes, mimeType: 'video/webm', sha256: createHash('sha256').update(bytes).digest('hex') };
function deferred() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }
function fakePresenter() {
  return { active: null, commits: [], stops: [],
    async present(data) {
      this.active = { generation: data.generation };
      if (this.wait) await this.wait;
      if (!data.isCurrent()) throw new Error('cancelled');
      this.commits.push(data.generation);
      return { displayed: true, width: 320, height: 180 };
    },
    async stop({ generation }) {
      if (this.active && this.active.generation !== generation) return { stale: true };
      this.stops.push(generation); this.active = null; return { stopped: true };
    },
    destroy() { this.active = null; },
  };
}
async function fixture(t, options = {}) {
  const seq = new SeqAllocator(); const sent = [];
  const host = new BrowserVideoHost({ sessionId: 'session-1', traceId: 'trace-1',
    makeExchange: ({ type, turnId, payload, expectReply }) => {
      const n = seq.next(turnId); const responseSeq = expectReply ? seq.next(turnId) : null;
      const event = createEnvelope({ type, source: 'system', sessionId: 'session-1', traceId: 'trace-1', turnId,
        seq: n, payload: expectReply ? { ...payload, reply_seq: responseSeq } : payload });
      sent.push(event); return { envelope: event, responseSeq };
    }, ...options });
  const { url } = await host.ready;
  const parsed = new URL(url); const token = new URLSearchParams(parsed.hash.slice(1)).get('token');
  let client;
  t.after(async () => { client?.close(); await host.close(); });
  return { host, token, origin: parsed.origin, sent, connect: async (presenter = fakePresenter()) => {
    client = await startBrowserHost({ token, origin: parsed.origin, presenter }); return { client, presenter };
  } };
}
function headers(token, client = 'fixture-client') { return { Authorization: `Bearer ${token}`, 'X-Host-Client': client }; }
async function until(predicate) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise((r) => setTimeout(r, 2)); }
  assert.fail('condition not reached');
}

test('Browser host: real loopback envelope and bytes, frame acknowledgement and stop', async (t) => {
  const f = await fixture(t);
  const { presenter } = await f.connect();
  assert.equal((await f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true })).displayed, true);
  assert.deepEqual(presenter.commits, [1]);
  assert.equal((await f.host.stop({ generation: 1, turnId: 1 })).stopped, true);
  assert.equal(presenter.active, null);
  const request = f.sent.find((e) => e.type === 'avatar.present');
  assert.equal(request.payload.reply_seq, request.seq + 1);
  assert.equal(Buffer.from(request.payload.asset.bytes_base64, 'base64').compare(Buffer.from(bytes)), 0);
});

test('Browser host: missing auth, wrong Origin, and a second renderer cannot claim the channel', async (t) => {
  const f = await fixture(t);
  assert.equal((await fetch(f.origin + '/host/config')).status, 401);
  assert.equal((await fetch(f.origin + '/host/config', { headers: { ...headers(f.token), Origin: 'https://foreign.example' } })).status, 403);
  const first = await fetch(f.origin + '/host/config', { headers: headers(f.token) });
  assert.equal(first.status, 200); await first.arrayBuffer();
  const second = await fetch(f.origin + '/host/config', { headers: headers(f.token, 'foreign-client') });
  assert.equal(second.status, 409);
  assert.equal((await fetch(f.origin + '/../../etc/passwd', { headers: headers(f.token) })).status, 404);
});

test('Browser host: foreign or wrong-sequence acknowledgement cannot finish playback', async (t) => {
  const f = await fixture(t, { probeEveryMs: 300, timeoutMs: 1000 });
  const pending = f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true });
  const req = await (await fetch(f.origin + '/host/poll', { headers: headers(f.token) })).json();
  const ack = { ...req, event_id: 'EVT-12345678-0001', source: 'avatar', type: 'avatar.displayed',
    seq: req.payload.reply_seq, payload: { request_id: req.payload.request_id, generation: 1, width: 320, height: 180 } };
  const post = (value) => fetch(f.origin + '/host/ack', { method: 'POST', headers: { ...headers(f.token), 'Content-Type': 'application/json' }, body: JSON.stringify(value) });
  assert.equal((await post({ ...ack, trace_id: 'foreign' })).status, 422);
  assert.equal((await post({ ...ack, seq: ack.seq + 1 })).status, 422);
  assert.equal((await post(ack)).status, 204);
  assert.equal((await pending).displayed, true);
  assert.equal((await post(ack)).status, 410);
});

test('Browser host: cancellation while frame is pending cannot commit a late frame', async (t) => {
  const f = await fixture(t);
  const presenter = fakePresenter(); const wait = deferred(); presenter.wait = wait.promise;
  await f.connect(presenter);
  const signal = new AbortController();
  const playing = f.host.present({ asset, generation: 1, turnId: 1, signal: signal.signal, isCurrent: () => !signal.signal.aborted });
  const rejected = assert.rejects(playing, /host_cancelled/);
  await until(() => presenter.active !== null);
  signal.abort(); await rejected;
  await until(() => presenter.active === null);
  wait.resolve();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(presenter.commits, []);
});

test('Browser host: disconnect after first frame reports a fault, not a successful stop', async (t) => {
  const fault = deferred();
  const f = await fixture(t, { timeoutMs: 100, probeEveryMs: 30, leaseMs: 200, onFault: fault.resolve });
  const { client } = await f.connect();
  await f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true });
  client.close();
  assert.equal((await fault.promise).code, 'host_disconnected');
  assert.equal(f.host.active, null);
});

test('Browser host: review revocation is checked in Node and stops the renderer', async (t) => {
  const fault = deferred(); let approved = true;
  const f = await fixture(t, { probeEveryMs: 30, leaseMs: 200, onFault: fault.resolve });
  const { presenter } = await f.connect();
  await f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => approved });
  approved = false;
  assert.equal((await fault.promise).code, 'host_review_or_turn_changed');
  await until(() => presenter.active === null);
});

test('Browser host: an undelivered timed-out command is removed instead of replayed later', async (t) => {
  const f = await fixture(t, { timeoutMs: 50, probeEveryMs: 300 });
  await assert.rejects(f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true }), /host_ack_timeout/);
  assert.ok(!f.host.queue.some((e) => e.type === 'avatar.present'));
});

test('Coordinator: a host failure cancels the current turn and cannot poison the next turn', async () => {
  let fault; let allocator;
  const sk = new ConversationSkeleton({ avatarFactory: (deps) => {
    fault = deps.onHostFault; allocator = deps.makeExchange;
    return { apply: async () => ({ ok: true }) };
  } });
  sk.sm.send('activate'); sk.sm.send('voice_start'); sk.sm.send('eot'); sk.sm.send('agent_request');
  sk.registry.issue(1);
  const exchange = allocator({ type: 'avatar.stop', turnId: 1, payload: { request_id: 'fixture', generation: 1 } });
  assert.equal(exchange.responseSeq, exchange.envelope.seq + 1);
  fault({ turnId: 99 }); assert.equal(sk.state, 'AI_THINKING');
  fault({ turnId: 1 });
  assert.equal(sk.state, 'ERROR'); assert.equal(sk.registry.get(1).cancelled, true);
});

test('Browser host: an expired renderer lease cannot be revived by a delayed probe', async (t) => {
  const f = await fixture(t, { probeEveryMs: 30, leaseMs: 100, timeoutMs: 200 });
  const presenter = fakePresenter(); const original = presenter.present;
  presenter.present = async function (data) { this.input = data; return original.call(this, data); };
  await f.connect(presenter);
  await f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true });
  clearTimeout(f.host.active.timer); // Model a stopped coordinator heartbeat, while TCP remains open.
  await new Promise((r) => setTimeout(r, 125));
  assert.equal(presenter.input.isCurrent(), false);
  const { envelope } = f.host.makeExchange({ type: 'avatar.probe', turnId: 1, expectReply: true,
    payload: { request_id: 'late-probe', generation: 1, lease_ms: 100 } });
  // Deliver one late, otherwise valid probe through the pending HTTP poll.
  await until(() => f.host.poll !== null && f.host.poll !== undefined);
  const poll = f.host.poll; f.host.poll = null;
  poll.writeHead(200, { 'Content-Type': 'application/json' }); poll.end(JSON.stringify(envelope));
  await until(() => presenter.active === null);
  assert.equal(presenter.input.isCurrent(), false);
});

test('Browser host: concurrent close callers share completed server shutdown', async (t) => {
  const f = await fixture(t);
  await f.connect();
  await f.host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true });
  const first = f.host.close();
  assert.equal(first, f.host.close());
  assert.equal(f.host.closed, true);
  await first;
  assert.equal(f.host.server.listening, false);
  assert.equal(f.host.active, null);
  assert.equal(f.host.pending.size, 0);
  assert.equal(f.host.queue.length, 0);
  await assert.rejects(fetch(f.origin + '/'), /fetch failed/);
  await assert.rejects(f.host.present({ asset, generation: 2, turnId: 2, isCurrent: () => true }), /host_closed/);
  assert.equal(f.host.active, null);
});

test('Browser host: close before listen completes prevents a queued presentation', async () => {
  const host = new BrowserVideoHost({ sessionId: 'early', traceId: 'early', makeExchange: () => {
    assert.fail('closed host must not allocate commands');
  } });
  const work = host.present({ asset, generation: 1, turnId: 1, isCurrent: () => true });
  const rejected = assert.rejects(work, /host_closed/);
  const closing = host.close(); assert.equal(closing, host.close());
  await Promise.all([closing, rejected]);
  assert.equal(host.server.listening, false); assert.equal(host.active, null);
});
