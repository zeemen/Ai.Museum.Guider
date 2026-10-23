import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,stat,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {saveConfig,loadConfig} from '../src/settings/asr-config.js';
import {startTtsSettings} from '../src/settings/server.js';
const config={provider:'compatible',model:'my-asr',baseUrl:'https://example.test/v1',apiKey:'private-asr'};
test('ASR config remains private, preserves same-origin key and clears changed endpoint',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'asr-settings-'));t.after(()=>rm(dir,{recursive:true,force:true}));const path=join(dir,'asr.json');
 const safe=await saveConfig(path,config);assert.equal(safe.hasApiKey,true);assert.equal(safe.apiKey,undefined);assert.equal((await stat(path)).mode&0o777,0o600);
 await saveConfig(path,{...config,apiKey:'',model:'other'});assert.equal((await loadConfig(path)).apiKey,'private-asr');
 await saveConfig(path,{...config,baseUrl:'https://other.test/v1',apiKey:''});assert.equal((await loadConfig(path)).apiKey,'');
 await assert.rejects(saveConfig(path,{...config,baseUrl:'http://remote.test/v1'}));
});
test('settings ASR upload requires auth, bounds PCM, uses saved model and sanitizes failures',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'asr-server-'));t.after(()=>rm(dir,{recursive:true,force:true}));let calls=0;
 const app=await startTtsSettings({configPath:join(dir,'tts.json'),asrConfigPath:join(dir,'asr.json'),fetchImpl:async(url,request)=>{calls++;assert.equal(url,'https://example.test/v1/audio/transcriptions');assert.equal(request.body.get('model'),'my-asr');return Response.json({text:'展品识别测试'});}});t.after(()=>app.close());
 const url=new URL(app.url);const headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`};
 const request=(path,options={})=>fetch(url.origin+path,{...options,headers:{...headers,...options.headers}});
 assert.equal((await fetch(url.origin+'/api/asr')).status,401);
 const saved=await request('/api/asr',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)});assert.equal(saved.status,200);assert.ok(!(await saved.text()).includes('private-asr'));assert.equal(calls,0);
 for(const body of [new Uint8Array(0),new Uint8Array(3),new Uint8Array(480002)]){const response=await request('/api/asr/transcribe',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body});assert.ok([400,413].includes(response.status));}assert.equal(calls,0);
 const response=await request('/api/asr/transcribe',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:new Uint8Array([1,0])});assert.deepEqual(await response.json(),{text:'展品识别测试'});assert.equal(calls,1);
 const page=await(await request('/')).text();assert.ok(page.includes('asr-transcribe'));assert.ok(page.includes('asr-settings.js'));
 assert.equal((await request('/asr-settings.js')).status,200);
});
