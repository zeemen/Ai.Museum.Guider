import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,stat,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import * as tts from '../src/settings/tts-config.js';
import * as asr from '../src/settings/asr-config.js';
import {TencentTtsProvider} from '../src/adapters/tencent-tts.js';
import {TencentAsrProvider} from '../src/adapters/tencent-asr.js';
import {startTtsSettings} from '../src/settings/server.js';
for(const [kind,module,Provider] of [['tts',tts,TencentTtsProvider],['asr',asr,TencentAsrProvider]]){
 test(`Tencent is the new ${kind} default, saved credentials are private and account switches do not reuse keys`,async t=>{
  const dir=await mkdtemp(join(tmpdir(),'tencent-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,kind+'.json');
  const initial=await module.loadConfig(path);assert.equal(initial.provider,'tencent');assert.equal(module.publicConfig(initial).hasApiKey,false);
  const config={...initial,secretId:'testIdA',secretKey:'testKeyA'};
  const safe=await module.saveConfig(path,config);assert.equal(safe.hasApiKey,true);assert.ok(!JSON.stringify(safe).includes('testIdA'));assert.ok(!JSON.stringify(safe).includes('testKeyA'));assert.equal((await stat(path)).mode&0o777,0o600);
  assert.ok(module.providerFromConfig(await module.loadConfig(path)) instanceof Provider);
  await module.saveConfig(path,{...config,secretId:'',secretKey:''});assert.equal((await module.loadConfig(path)).secretKey,'testKeyA');
  await module.saveConfig(path,{...config,secretId:'testIdB',secretKey:''});assert.equal((await module.loadConfig(path)).secretKey,'');assert.throws(()=>module.providerFromConfig(awaitableEmpty(config)),new RegExp(kind+'_settings_key_required'));
  await module.saveConfig(path,config);await module.saveConfig(path,{...config,secretId:'',secretKey:'',clearApiKey:true});assert.equal((await module.loadConfig(path)).secretId,'');assert.equal((await module.loadConfig(path)).secretKey,'');
  const legacy={provider:'compatible',model:'custom',baseUrl:'https://example.test/v1',apiKey:'legacy-key',...(kind==='tts'?{voice:'custom'}:{})};
  await module.saveConfig(path,legacy);assert.equal((await module.loadConfig(path)).provider,'compatible');await module.saveConfig(path,{...config,secretId:'',secretKey:''});assert.equal((await module.loadConfig(path)).secretKey,'');assert.equal((await module.loadConfig(path)).apiKey,'');
  for(const invalid of [{...config,baseUrl:'https://evil.test'},{...config,apiKey:'bearer-key'},{...config,secretId:'test\nId'},{...config,secretKey:'key\nvalue'}])assert.throws(()=>module.validateConfig(invalid));
 });
}
function awaitableEmpty(config){return{...config,secretId:'',secretKey:''};}
test('Tencent preview and recording use native providers through existing authenticated settings routes',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'tencent-server-'));t.after(()=>rm(dir,{recursive:true,force:true}));let calls=0;
 const server=await startTtsSettings({configPath:join(dir,'tts.json'),asrConfigPath:join(dir,'asr.json'),fetchImpl:async(url,request)=>{
  calls++;const body=JSON.parse(request.body);assert.match(request.headers.Authorization,/TC3-HMAC-SHA256/);
  return url.includes('tts.')?Response.json({Response:{Audio:'AQACAA==',SessionId:body.SessionId}}):Response.json({Response:{Result:'欢迎来到展厅'}});
 }});t.after(()=>server.close());const url=new URL(server.url),headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`};
 const request=(path,options={})=>fetch(url.origin+path,{...options,headers:{...headers,...options.headers}});
 for(const [kind,module] of [['tts',tts],['asr',asr]]){
  const initial=await(await request('/api/'+kind)).json();assert.equal(initial.provider,'tencent');assert.equal(initial.hasApiKey,false);
  const save=await request('/api/'+kind,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({...module.defaults,secretId:'testId',secretKey:'testKey'})});assert.equal(save.status,200);assert.ok(!(await save.text()).includes('testId'));
 }assert.equal(calls,0);
 const preview=await request('/api/tts/preview',{method:'POST'});assert.equal(preview.status,200);const wav=Buffer.from(await preview.arrayBuffer());assert.equal(wav.readUInt32LE(24),24000);assert.equal(wav.length,48);
 const transcript=await request('/api/asr/transcribe',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:Buffer.from([1,0,2,0])});assert.equal(transcript.status,200);assert.deepEqual(await transcript.json(),{text:'欢迎来到展厅'});assert.equal(calls,2);
});
