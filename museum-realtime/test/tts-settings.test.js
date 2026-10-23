import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, stat, rm, chmod } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { defaults, loadConfig, saveConfig, publicConfig, validateConfig, providerFromConfig } from '../src/settings/tts-config.js';
import { startTtsSettings } from '../src/settings/server.js';
import { CompatibleTtsProvider } from '../src/adapters/compatible-tts.js';
const fixture = async t => { const dir = await mkdtemp(join(tmpdir(),'museum-settings-')); t.after(()=>rm(dir,{recursive:true,force:true})); return join(dir,'tts.json'); };
const doubao = {provider:'doubao',model:'seed-tts-2.0',voice:'zh_female_vv_uranus_bigtts',baseUrl:'',apiKey:'secret-A'};
const compatible = { provider:'compatible', model:'my-speech-model', voice:'my-voice', baseUrl:'https://speech.example/v1',apiKey:'secret-B' };
const audioRequest = { segment:{text:'测试'},format:'pcm_s16le',sampleRate:24000,channels:1 };
const collect = async stream => { const parts=[]; for await(const bytes of stream) parts.push(bytes); return Buffer.concat(parts); };

test('TTS settings saves private config atomically and never returns API key', async t=>{
  const path = await fixture(t); assert.equal((await loadConfig(path)).apiKey,'');
  const visible = await saveConfig(path,doubao); assert.equal(visible.hasApiKey,true); assert.ok(!('apiKey' in visible));
  assert.equal((await loadConfig(path)).apiKey,'secret-A'); assert.equal((await stat(path)).mode&0o777,0o600);
  assert.ok(!JSON.stringify(publicConfig(await loadConfig(path))).includes('secret-A'));
});

test('TTS settings retains blank key only for the same provider and endpoint, supports removal', async t=>{
  const path = await fixture(t); await saveConfig(path,compatible);
  await saveConfig(path,{...compatible,model:'another-model',apiKey:''}); assert.equal((await loadConfig(path)).apiKey,'secret-B');
  await saveConfig(path,{...compatible,baseUrl:'https://other.example/v1',apiKey:''}); assert.equal((await loadConfig(path)).apiKey,'');
  await saveConfig(path,doubao); await saveConfig(path,{...compatible,apiKey:''}); assert.equal((await loadConfig(path)).apiKey,'');
  await saveConfig(path,compatible); await saveConfig(path,{...compatible,apiKey:'',clearApiKey:true}); assert.equal((await loadConfig(path)).apiKey,'');
});

test('TTS settings rejects unknown providers, unsafe addresses and world-readable credentials', async t=>{
  for(const config of [{...doubao,provider:'unknown'},{...doubao,model:'not-supported'},
    {...compatible,baseUrl:'http://external.example/v1'},{...compatible,baseUrl:'https://user:password@example.com/v1'},
    {...compatible,baseUrl:'https://example.com/v1?key=secret'},{...compatible,apiKey:'x\r\ny'}]) assert.throws(()=>validateConfig(config),/tts_settings_invalid/);
  const path = await fixture(t); await saveConfig(path,doubao); await chmod(path,0o644);
  await assert.rejects(loadConfig(path),/tts_settings_unavailable/);
  assert.throws(()=>providerFromConfig({...doubao,apiKey:''}),/tts_settings_key_required/);
});

test('Compatible provider sends chosen model and voice only to configured speech endpoint', async ()=>{
  let sent;
  const provider = new CompatibleTtsProvider({...compatible,fetchImpl:async(url,options)=>{
    sent={url,...options};return new Response(new Uint8Array([1,0,2,0]),{headers:{'Content-Type':'application/octet-stream'}});
  }});
  assert.deepEqual([...await collect(provider.synthesize(audioRequest))],[1,0,2,0]);
  assert.equal(sent.url,'https://speech.example/v1/audio/speech'); assert.equal(sent.redirect,'error');
  assert.equal(sent.headers.Authorization,'Bearer secret-B');
  assert.deepEqual(JSON.parse(sent.body),{model:'my-speech-model',voice:'my-voice',input:'测试',response_format:'pcm'});
  assert.ok(!JSON.stringify(provider).includes('secret-B'));
});

test('Compatible provider rejects MP3 and incomplete PCM instead of silently accepting it', async()=>{
  for(const [body,type] of [[new Uint8Array([1]),'application/octet-stream'],[new Uint8Array([1,0]),'audio/mpeg'],[new Uint8Array([1,0]),'audio/L16']]){
    const p=new CompatibleTtsProvider({...compatible,fetchImpl:async()=>new Response(body,{headers:{'Content-Type':type}})});
    await assert.rejects(collect(p.synthesize(audioRequest)),/tts_compatible_request_failed/);
  }
});

test('Compatible provider timeout settles ignored startup and cleans late response', async()=>{
  let resolve;let cancelled=0; const late=new Promise(r=>{resolve=r;});
  const p=new CompatibleTtsProvider({...compatible,timeoutMs:10,fetchImpl:()=>late});
  await assert.rejects(collect(p.synthesize(audioRequest)),/tts_compatible_request_failed/);
  resolve(new Response(new ReadableStream({cancel(){cancelled++;}}))); await new Promise(r=>setImmediate(r));
  assert.equal(cancelled,1);
});

async function serverFixture(t){
  const path=await fixture(t); let calls=0;
  const server=await startTtsSettings({configPath:path,fetchImpl:async()=>{calls++;return new Response(new Uint8Array(480),{headers:{'Content-Type':'audio/pcm'}});}});
  t.after(()=>server.close()); const url=new URL(server.url); const token=new URLSearchParams(url.hash.slice(1)).get('token');
  return {path,server,origin:url.origin,headers:{Authorization:`Bearer ${token}`},calls:()=>calls};
}

test('Settings HTTP requires capability and same-origin, public reads remain redacted',async t=>{
  const f=await serverFixture(t);
  assert.equal((await fetch(f.origin+'/api/tts')).status,401);
  assert.equal((await fetch(f.origin+'/api/tts',{headers:{...f.headers,Origin:'https://foreign.example'}})).status,403);
  const save=await fetch(f.origin+'/api/tts',{method:'PUT',headers:{...f.headers,'Content-Type':'application/json'},body:JSON.stringify(compatible)});
  assert.equal(save.status,200); assert.ok(!(await save.text()).includes('secret-B')); assert.equal(f.calls(),0);
  const visible=await(await fetch(f.origin+'/api/tts',{headers:f.headers})).json();
  assert.equal(visible.hasApiKey,true);assert.ok(!('apiKey'in visible));
  assert.equal((await fetch(f.origin+'/api/tts',{method:'PUT',headers:{...f.headers,'Content-Type':'application/json'},body:'x'.repeat(17000)})).status,413);
});

test('Settings preview explicitly calls chosen service and returns playable WAV',async t=>{
  const f=await serverFixture(t);
  await fetch(f.origin+'/api/tts',{method:'PUT',headers:{...f.headers,'Content-Type':'application/json'},body:JSON.stringify(compatible)});
  const response=await fetch(f.origin+'/api/tts/preview',{method:'POST',headers:f.headers});
  assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'audio/wav');
  const bytes=Buffer.from(await response.arrayBuffer());assert.equal(bytes.toString('ascii',0,4),'RIFF');assert.equal(bytes.length,524);assert.equal(f.calls(),1);
});

test('Settings preview without credentials fails safely without making a request',async t=>{
  const f=await serverFixture(t);
  assert.equal((await fetch(f.origin+'/api/tts/preview',{method:'POST',headers:f.headers})).status,400);assert.equal(f.calls(),0);
});
