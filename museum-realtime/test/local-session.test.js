import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import { EventEmitter } from 'node:events';
import http from 'node:http';
import { createEnvelope } from '../src/contract/envelope.js';
import { createLocalSession } from '../src/local/session.js';
import { parseOptions, runLocalGuide } from '../src/local/cli.js';
import { startBrowserHost } from '../src/presenters/browser-host-client.js';

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'museum-local-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const bytes = Buffer.from('synthetic bytes for recording presenter only');
  await writeFile(join(dir, 'fixture.webm'), bytes);
  const manifest = { schema: 'museum-clip-catalogue/0.1', revision: 1,
    defaults: { idle: null, listening: null, thinking: null, speaking: 'fixture', interrupted: null },
    clips: [{ clip_id: 'fixture', path: 'fixture.webm', sha256: createHash('sha256').update(bytes).digest('hex'),
      mime_type: 'video/webm', duration_ms: 1000, rights: 'cleared', review: 'approved', labels: 'verified',
      review_ref: 'SYNTHETIC-ONLY', license_ref: 'SELF-CREATED', valid_until: '2099-01-01T00:00:00.000Z',
      emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' }] };
  const manifestPath = join(dir, 'catalogue.json');
  await writeFile(manifestPath, JSON.stringify(manifest));
  return { manifestPath, mediaRoot: dir, mockAgent: true };
}
function presenter() {
  return { active: false, async present() { this.active = true; return { width: 320, height: 180 }; },
    async stop() { this.active = false; return { stopped: true }; }, destroy() { this.active = false; } };
}
async function connect(url) {
  const parsed = new URL(url); const view = presenter();
  const client = await startBrowserHost({ origin: parsed.origin,
    token: new URLSearchParams(parsed.hash.slice(1)).get('token'), presenter: view });
  return { view, client, origin: parsed.origin };
}
async function until(predicate) {
  for (let i = 0; i < 300; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 5)); }
  assert.fail('expected local session state not reached');
}

test('local options require explicit mode, reject unknown or duplicate flags, keep key in env', async () => {
  const parsed = parseOptions(['--manifest','m.json','--media-root','media','--mock-agent'], { MUSEUM_AGENT_API_KEY: 'secret' });
  assert.equal(parsed.apiKey, 'secret'); assert.equal(parsed.mockAgent, true);
  assert.throws(() => parseOptions(['--api-key','secret']), /local_invalid_options/);
  assert.throws(() => parseOptions(['--manifest','a','--manifest','b']), /local_invalid_options/);
  await assert.rejects(createLocalSession({}), /local_agent_mode_required/);
  await assert.rejects(createLocalSession({ mockAgent: true, agentOrigin: 'http://localhost' }), /local_agent_mode_required/);
  await assert.rejects(createLocalSession({ agentOrigin: 'http://localhost' }), /local_resolver_session_required/);
});

test('local preflight refuses an empty production catalogue before serving a browser', async () => {
  await assert.rejects(createLocalSession({ mockAgent: true,
    manifestPath: new URL('../avatar/clip-catalogue.json', import.meta.url).pathname,
    mediaRoot: new URL('../avatar', import.meta.url).pathname }), /clip_default_unavailable/);
});

test('local assembly plays reviewed bytes, interrupts, and releases its port', async t => {
  const session = await createLocalSession(await fixture(t));
  const { view, client, origin } = await connect(session.url);
  t.after(async () => { client.close(); await session.close().catch(() => {}); });
  const work = session.runtime.handleUtterance({ final: '测试问题' });
  await until(() => session.runtime.state === 'AI_SPEAKING'); assert.equal(view.active, true);
  await session.runtime.interrupt(); session.runtime.resumeListening();
  assert.equal((await work).interrupted, true); assert.equal(view.active, false);
  assert.equal(session.runtime.state, 'NO_SPEECH');
  await session.close(); assert.equal(session.host.server.listening, false);
  await assert.rejects(fetch(origin), /fetch failed/);
});

test('interactive CLI supports disconnected guard, question, status, interrupt, and quit', async t => {
  const options = await fixture(t); const input = new PassThrough(); const output = new PassThrough();
  const signals = new EventEmitter(); let text = ''; output.on('data', chunk => { text += chunk; });
  const running = runLocalGuide({ args: ['--manifest',options.manifestPath,'--media-root',options.mediaRoot,'--mock-agent'], input, output, signals });
  await until(() => text.includes('浏览器地址：'));
  input.write('尚未连接的问题\n'); await until(() => text.includes('请先打开本机浏览器'));
  const url = text.match(/浏览器地址：(\S+)/)[1]; const { client } = await connect(url);
  t.after(async () => { input.write('/quit\n'); await running; client.close(); });
  input.write('/status\n测试提问\n'); await until(() => text.includes('回答：'));
  input.write('/interrupt\n'); await until(() => text.includes('本轮已取消。'));
  input.write('/quit\n'); assert.equal(await running, 0);
  assert.ok(text.includes('已打断，等待新问题。')); assert.ok(text.includes('本机会话已关闭。'));
  assert.equal(signals.listenerCount('SIGINT'), 0); assert.equal(signals.listenerCount('SIGTERM'), 0);
});

test('CLI startup errors never echo supplied paths or secret values', async () => {
  const output = new PassThrough(); let text = ''; output.on('data', c => { text += c; });
  const code = await runLocalGuide({ args: ['--manifest','/sensitive-path','--media-root','/private-media','--mock-agent'],
    env: { MUSEUM_AGENT_API_KEY: 'secret-token' }, output });
  assert.equal(code, 1); assert.ok(!text.includes('sensitive-path')); assert.ok(!text.includes('secret-token'));
});


test('local HTTP mode preserves Resolver session, auth and empty context assertions', async t => {
  const config = await fixture(t); let request;
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const c of req) chunks.push(c);
    const event = JSON.parse(Buffer.concat(chunks)); request = { event, path: req.url, auth: req.headers.authorization };
    const payload = { request_id: event.payload.request_id, trace_id: event.trace_id, turn_id: event.turn_id,
      status: 'unknown', speech_plan: { streaming: true, segments: [{ segment_id: 'SEG-01', turn_id: event.turn_id,
        text: '测试信息尚待确认', priority: 'answer', streaming: true, est_duration_ms: 1000 }] },
      avatar_plan: { clip_id: null, emotion_tag: 'neutral', gaze_variant: 'look_visitor', camera_direction: 'front' } };
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(createEnvelope({ type: 'agent.response', source: 'agent', sessionId: event.session_id,
      traceId: event.trace_id, turnId: event.turn_id, seq: Number(req.headers['x-response-seq']), payload })));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  const session = await createLocalSession({ ...config, mockAgent: false,
    agentOrigin: `http://127.0.0.1:${server.address().port}`, apiKey: 'fixture-key', sessionId: 'RESOLVER-fixture' });
  const { client } = await connect(session.url);
  t.after(async () => { await session.close().catch(() => {}); client.close(); });
  const work = session.runtime.handleUtterance({ final: 'HTTP 测试问题' });
  await until(() => session.runtime.state === 'AI_SPEAKING');
  assert.equal(request.path, '/v2/agent-events'); assert.equal(request.auth, 'Bearer fixture-key');
  assert.equal(request.event.session_id, 'RESOLVER-fixture'); assert.deepEqual(request.event.payload.context, {});
  await session.runtime.interrupt(); assert.equal((await work).interrupted, true);
});

test('local voice session reads user-selected provider/model from saved settings', async t => {
  const { saveConfig } = await import('../src/settings/tts-config.js');
  const config = await fixture(t); let requested;
  const server = http.createServer(async (req,res) => {
    const chunks=[];for await(const c of req) chunks.push(c);
    requested={path:req.url,auth:req.headers.authorization,body:JSON.parse(Buffer.concat(chunks))};
    res.writeHead(200,{'Content-Type':'audio/pcm'});res.end(Buffer.alloc(480));
  });
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  t.after(async()=>{server.closeAllConnections();await new Promise(r=>server.close(r));});
  const ttsConfigPath = join(config.mediaRoot,'tts-settings.json');
  await saveConfig(ttsConfigPath,{provider:'compatible',model:'user-model',voice:'user-voice',
    baseUrl:`http://127.0.0.1:${server.address().port}/v1`,apiKey:'user-key'});
  const session=await createLocalSession({...config,ttsConfigPath,audioSink:{create:()=>({
    write:async()=>({played:true}),drain:async()=>({drained:true}),stop:async()=>({stopped:true}),
  })}});
  const {client}=await connect(session.url);
  t.after(async()=>{await session.close().catch(()=>{});client.close();});
  const result=await session.runtime.handleUtterance({final:'测试问题'});
  assert.equal(result.interrupted,false);assert.equal(session.runtime.state,'NO_SPEECH');
  assert.equal(requested.path,'/v1/audio/speech');assert.equal(requested.auth,'Bearer user-key');
  assert.equal(requested.body.model,'user-model');assert.equal(requested.body.voice,'user-voice');
  assert.equal(session.runtime.events.filter(e=>e.type==='tts.segment').length,1);
});

test('local session sends recorded PCM through compatible ASR into Agent and playback', async t => {
  const { CompatibleAsrProvider } = await import('../src/adapters/compatible-asr.js');
  let transcribed = false;
  const asrProvider = new CompatibleAsrProvider({ baseUrl:'https://example.test/v1',apiKey:'test-private',model:'chosen-asr',
    fetchImpl:async(_url,request)=>{assert.ok(request.body.get('file').size>44);transcribed=true;return Response.json({text:'语音展品提问'});} });
  const session=await createLocalSession({...await fixture(t),asrProvider});
  const {client,view}=await connect(session.url);
  t.after(async()=>{client.close();await session.close().catch(()=>{});});
  const events=session.runtime.events;
  const work=session.runtime.handleUtterance({audio:{format:'pcm_s16le',sampleRate:16000,channels:1,
    frames:(async function*(){yield new Uint8Array([1,0,2,0]);})()}});
  await until(()=>session.runtime.state==='AI_SPEAKING');
  assert.equal(transcribed,true);assert.equal(view.active,true);
  assert.ok(events.some(event=>event.type==='asr.final'&&event.payload.text==='语音展品提问'));
  await session.runtime.interrupt();assert.equal((await work).interrupted,true);
});

test('voice tickets are authenticated, one-use and scoped before invoking ASR',async t=>{
 let calls=0;const asrProvider={async *transcribe(){calls++;yield {type:'final',text:'语音问题'};}};
 const session=await createLocalSession({...await fixture(t),asrProvider});
 const {client}=await connect(session.url);t.after(async()=>{client.close();await session.close().catch(()=>{});});
 // The renderer is already claimed by connect(); obtain its id only through the host fixture.
 const url=new URL(session.url);const headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`,'X-Host-Client':session.host.client};
 const request=(path,options={})=>fetch(url.origin+path,{...options,headers:{...headers,...options.headers}});
 assert.equal((await fetch(url.origin+'/host/voice/start',{method:'POST'})).status,401);
 const ticket=await(await request('/host/voice/start',{method:'POST'})).json();assert.equal(ticket.type,'microphone.capture');
 assert.equal((await request('/host/voice/start',{method:'POST'})).status,409);
 const recorded=createEnvelope({sessionId:ticket.session_id,traceId:ticket.trace_id,turnId:0,seq:ticket.payload.reply_seq,
   type:'microphone.recorded',source:'avatar',payload:{request_id:ticket.payload.request_id,generation:ticket.payload.generation,cancelled:false,bytes_base64:'AQACAA=='}});
 const upload=request('/host/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(recorded)});
 await until(()=>session.runtime.state==='AI_SPEAKING');await session.runtime.cancelTurn();
 const response=await upload;assert.equal(response.status,200);const result=await response.json();assert.equal(result.type,'microphone.result');assert.equal(result.payload.text,'语音问题');assert.equal(calls,1);
 assert.equal((await request('/host/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(recorded)})).status,409);assert.equal(calls,1);
});

test('voice cancellation during ASR releases the provider and restores listening',async t=>{
 let aborted=false;const asrProvider={async *transcribe({signal}){await new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve();},{once:true}));yield{type:'final',text:'late'};}};
 const session=await createLocalSession({...await fixture(t),asrProvider});const {client}=await connect(session.url);t.after(async()=>{client.close();await session.close().catch(()=>{});});
 const work=session.runtime.handleUtterance({audio:{format:'pcm_s16le',sampleRate:16000,channels:1,frames:(async function*(){yield new Uint8Array([1,0]);})()}});
 await until(()=>session.runtime.state==='USER_SPEAKING');await session.runtime.cancelTurn();assert.equal((await work).interrupted,true);assert.equal(aborted,true);assert.equal(session.runtime.state,'NO_SPEECH');assert.ok(!session.runtime.events.some(e=>e.type==='agent.response'));
});

test('voice ASR failure recovers on next ticket and forged correlation never calls provider',async t=>{
 let fail=true,calls=0;const asrProvider={async *transcribe(){calls++;if(fail)throw Error('private-vendor-error');yield{type:'final',text:'重新提问'};}};
 const session=await createLocalSession({...await fixture(t),asrProvider});const {client}=await connect(session.url);t.after(async()=>{client.close();await session.close().catch(()=>{});});
 const url=new URL(session.url);const headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`,'X-Host-Client':session.host.client};
 const request=(path,options={})=>fetch(url.origin+path,{...options,headers:{...headers,...options.headers}});
 const start=async()=>await(await request('/host/voice/start',{method:'POST'})).json();
 const upload=(ticket,seq=ticket.payload.reply_seq,cancelled=false)=>request('/host/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(createEnvelope({sessionId:ticket.session_id,traceId:ticket.trace_id,turnId:0,seq,type:'microphone.recorded',source:'avatar',payload:{request_id:ticket.payload.request_id,generation:ticket.payload.generation,cancelled,bytes_base64:'AQACAA=='}}))});
 let ticket=await start();assert.equal((await upload(ticket,ticket.payload.reply_seq+1)).status,422);assert.equal(calls,0);
 ticket=await start();const failure=await(await upload(ticket)).json();assert.equal(failure.payload.ok,false);assert.ok(!JSON.stringify(failure).includes('private-vendor'));assert.equal(session.runtime.state,'ERROR');
 fail=false;ticket=await start();assert.equal(session.runtime.state,'NO_SPEECH');assert.equal((await upload(ticket,undefined,true)).status,200);assert.equal(calls,1);
});

test('CLI immediately quitting after cancellation waits for accepted interrupt acknowledgement',async t=>{
 const options=await fixture(t),input=new PassThrough(),output=new PassThrough(),signals=new EventEmitter();let text='';output.on('data',chunk=>{text+=chunk;});
 const running=runLocalGuide({args:['--manifest',options.manifestPath,'--media-root',options.mediaRoot,'--mock-agent'],input,output,signals});
 await until(()=>text.includes('浏览器地址：'));const {client}=await connect(text.match(/浏览器地址：(\S+)/)[1]);t.after(()=>client.close());
 input.write('测试问题\n');await until(()=>text.includes('回答：'));input.write('/interrupt\n/quit\n');assert.equal(await running,0);
 assert.ok(text.indexOf('已打断，等待新问题。')>=0);assert.ok(text.indexOf('已打断，等待新问题。')<text.indexOf('本机会话已关闭。'));
 assert.equal(signals.listenerCount('SIGTERM'),0);
});
