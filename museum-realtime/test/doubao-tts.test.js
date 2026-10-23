import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DoubaoTtsProvider, DOUBAO_TTS_ENDPOINT } from '../src/adapters/doubao-tts.js';
import { StreamingTtsAdapter } from '../src/adapters/streaming-tts.js';
import { saveDoubaoSample } from '../src/local/doubao-probe.js';
import { createLocalSession } from '../src/local/session.js';
const encode = new TextEncoder();
const frame = data => `event: 352\r\ndata: ${JSON.stringify({ code: 0, data: Buffer.from(data).toString('base64') })}\r\n\r\n`;
const finish = 'event: 152\ndata: {"code":20000000,"data":null}\n\n';
const request = { segment: { text: '欢迎来到展厅' }, format: 'pcm_s16le', sampleRate: 24000, channels: 1 };
const collect = async iterable => { const out = []; for await (const bytes of iterable) out.push(Buffer.from(bytes)); return Buffer.concat(out); };
function response(text, step = 13) {
  const bytes = encode.encode(text); let offset = 0;
  return new Response(new ReadableStream({ pull(controller) {
    if (offset >= bytes.length) { controller.close(); return; }
    controller.enqueue(bytes.slice(offset, offset += step));
  } }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } });
}
const provider = (text, options = {}) => new DoubaoTtsProvider({ apiKey: 'test-secret',
  fetchImpl: async () => response(text), ...options });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setImmediate(r));

test('Doubao uses fixed official SSE endpoint, private API key, TTS2.0 and 24kHz PCM', async () => {
  let sent;
  const p = provider(frame([1, 0]) + finish, { fetchImpl: async (url, options) => {
    sent = { url, ...options }; return response(': heartbeat\n\n' + frame([1, 0]) + finish, 1);
  } });
  assert.deepEqual([...await collect(p.synthesize(request))], [1, 0]);
  assert.equal(sent.url, DOUBAO_TTS_ENDPOINT); assert.equal(sent.redirect, 'error');
  assert.equal(sent.headers['X-Api-Key'], 'test-secret'); assert.equal(sent.headers['X-Api-Resource-Id'], 'seed-tts-2.0');
  assert.ok(sent.headers['X-Api-Request-Id']);
  assert.deepEqual(JSON.parse(sent.body).req_params, { text: '欢迎来到展厅', speaker: 'zh_female_vv_uranus_bigtts',
    audio_params: { format: 'pcm', sample_rate: 24000 } });
  assert.ok(!JSON.stringify(p).includes('test-secret'));
});

test('Doubao joins odd PCM boundaries, handles UTF8 metadata and splits large chunks', async () => {
  const meta = 'event: 351\ndata: {"code":0,"data":null,"sentence":{"text":"展厅讲解"}}\n\n';
  const p = provider(meta + frame([1]) + frame([0, 2, 0]) + frame(new Uint8Array(96002)) + finish);
  const chunks = []; for await (const c of p.synthesize(request)) chunks.push(c);
  assert.ok(chunks.every(c => c.length % 2 === 0 && c.length <= 96000));
  assert.equal(Buffer.concat(chunks).length, 96006);
});

test('Doubao requires a terminal success and rejects errors, invalid base64, odd final PCM and empty audio', async () => {
  for (const [text, code] of [
    [frame([0, 0]), 'doubao_tts_incomplete'], [finish, 'doubao_tts_empty_audio'],
    [frame([1]) + finish, 'doubao_tts_invalid_audio'],
    ['data: {"code":0,"data":"bad!"}\n\n', 'doubao_tts_invalid_audio'],
    ['data: {"code":45000000,"message":"private credentials"}\n\n', 'doubao_tts_service_error'],
    ['event: 153\ndata: {"code":0,"data":null}\n\n', 'doubao_tts_service_error'],
    ['data: not-json\n\n', 'doubao_tts_invalid_response'],
  ]) await assert.rejects(collect(provider(text).synthesize(request)), new RegExp(code));
});

test('Doubao rejects HTTP errors without exposing body or retrying and rejects wrong response type', async () => {
  let calls = 0;
  const p = provider('', { fetchImpl: async () => { calls++; return new Response('private response', { status: 429 }); } });
  await assert.rejects(collect(p.synthesize(request)), /^Error: doubao_tts_http_error$/); assert.equal(calls, 1);
  await assert.rejects(collect(provider('', { fetchImpl: async () => new Response('{}') }).synthesize(request)), /doubao_tts_invalid_response/);
});

test('Doubao bounds both PCM output and unterminated SSE frames', async () => {
  await assert.rejects(collect(provider(frame([0, 0, 0, 0]) + finish, { maxAudioBytes: 2 }).synthesize(request)), /doubao_tts_response_limit/);
  await assert.rejects(collect(provider('data: ' + 'x'.repeat(262145), {
    fetchImpl: async () => response('data: ' + 'x'.repeat(262145), 300000),
  }).synthesize(request)), /doubao_tts_response_limit/);
});

test('Doubao cancels stalled response reads and releases stream resources', async () => {
  let cancelled = 0; const entered = deferred(); const abort = new AbortController();
  const p = provider('', { fetchImpl: async () => { entered.resolve(); return new Response(new ReadableStream({
    cancel() { cancelled++; },
  }), { headers: { 'Content-Type': 'text/event-stream' } }); } });
  const work = collect(p.synthesize({ ...request, signal: abort.signal }));
  const rejected = assert.rejects(work, /doubao_tts_cancelled/); await entered.promise; await tick();
  abort.abort(); await rejected; assert.equal(cancelled, 1);
});

test('Doubao timeout settles ignored transport startup and cancels its late response', async () => {
  const late = deferred(); let cancelled = 0;
  const p = provider('', { timeoutMs: 10, fetchImpl: () => late.promise });
  await assert.rejects(collect(p.synthesize(request)), /doubao_tts_timeout/);
  late.resolve(new Response(new ReadableStream({ cancel() { cancelled++; } }), { headers: { 'Content-Type': 'text/event-stream' } }));
  await tick(); assert.equal(cancelled, 1);
});

test('Doubao produces the first PCM before SSE completion when connected to streaming TTS', async () => {
  const end = deferred(); const played = deferred(); let index = 0; let stopped = 0; const marks = [];
  const p = provider('', { fetchImpl: async () => new Response(new ReadableStream({ async pull(c) {
    if (index++ === 0) c.enqueue(encode.encode(frame(new Uint8Array(480))));
    else { await end.promise; c.enqueue(encode.encode(finish)); c.close(); }
  } }), { headers: { 'Content-Type': 'text/event-stream' } }) });
  const tts = new StreamingTtsAdapter({ provider: p, emit() {}, sink: { create: () => ({
    write: async () => { played.resolve(); return { played: true }; }, drain: async () => ({ drained: true }),
    stop: async () => { stopped++; return { stopped: true }; },
  }) } });
  const work = tts.run({ turnId: 1, nextSeq: () => 1, onMark: m => marks.push(m), speechPlan: { segments: [{
    segment_id: 'SEG-01', turn_id: 1, text: '测试', priority: 'answer', streaming: true,
  }] } });
  await played.promise; await tick(); assert.deepEqual(marks, ['T5']); assert.equal(stopped, 0);
  end.resolve(); assert.equal((await work).interrupted, false); assert.equal(stopped, 1);
});

test('Doubao probe writes a private valid WAV and refuses to overwrite an existing file before network', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'museum-doubao-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const outputPath = join(dir, 'sample.wav'); let calls = 0;
  const options = { apiKey: 'test-secret', text: '测试', outputPath,
    fetchImpl: async () => { calls++; return response(frame(new Uint8Array(480)) + finish); } };
  assert.deepEqual(await saveDoubaoSample(options), { bytes: 480, durationMs: 10 });
  const wav = await readFile(outputPath); assert.equal(wav.length, 524); assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(24), 24000); assert.equal(wav.readUInt32LE(40), 480);
  assert.equal((await stat(outputPath)).mode & 0o777, 0o600);
  await assert.rejects(saveDoubaoSample(options), /EEXIST/); assert.equal(calls, 1);
  assert.equal((await readFile(outputPath)).length, 524);
});

test('Doubao probe removes incomplete audio while preserving pre-existing recordings', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'museum-doubao-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const outputPath = join(dir, 'sample.wav');
  await assert.rejects(saveDoubaoSample({ apiKey: 'test-secret', text: '测试', outputPath,
    fetchImpl: async () => response(frame([1, 0])) }), /doubao_tts_incomplete/);
  await assert.rejects(stat(outputPath), /ENOENT/);
  await writeFile(outputPath, 'keep');
  await assert.rejects(saveDoubaoSample({ apiKey: 'test-secret', text: '测试', outputPath }), /EEXIST/);
  assert.equal(await readFile(outputPath, 'utf8'), 'keep');
});

test('Local session never silently falls back to Mock TTS when its real sink is missing', async () => {
  await assert.rejects(createLocalSession({ mockAgent: true, ttsProvider: provider('') }), /local_tts_configuration_required/);
});
