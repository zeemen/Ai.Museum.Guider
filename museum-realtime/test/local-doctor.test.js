import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,chmod} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {PassThrough} from 'node:stream';
import {inspectLocalDeployment,runDoctor} from '../src/local/doctor.js';
import {saveConfig as saveAsr} from '../src/settings/asr-config.js';
import {saveConfig as saveTts} from '../src/settings/tts-config.js';
async function fixture(t){
 const dir=await mkdtemp(join(tmpdir(),'museum-doctor-'));t.after(()=>rm(dir,{recursive:true,force:true}));const bytes=Buffer.from('synthetic fixture');await writeFile(join(dir,'fixture.webm'),bytes);
 const manifest={schema:'museum-clip-catalogue/0.1',revision:1,defaults:{idle:null,listening:null,thinking:null,speaking:'fixture',interrupted:null},clips:[{clip_id:'fixture',path:'fixture.webm',sha256:createHash('sha256').update(bytes).digest('hex'),mime_type:'video/webm',duration_ms:1000,rights:'cleared',review:'approved',labels:'verified',review_ref:'SYNTHETIC',license_ref:'SYNTHETIC',valid_until:'2099-01-01T00:00:00.000Z',emotion_tag:'neutral',gaze_variant:'look_visitor',camera_direction:'front'}]};
 const manifestPath=join(dir,'catalogue.json');await writeFile(manifestPath,JSON.stringify(manifest));return{dir,manifest,manifestPath,mediaRoot:dir,mockAgent:true};
}
test('offline doctor distinguishes a valid mock assembly from configured voice services',async t=>{
 const options=await fixture(t);const report=await inspectLocalDeployment(options);assert.equal(report.configured,true);assert.equal(report.voiceConfigured,false);assert.equal(report.networkRequests,0);assert.equal(report.checks.find(c=>c.id==='agent').status,'warn');assert.ok(Object.values(report.acceptance).every(value=>value==='pending'));
});
test('doctor validates private speech settings and never makes network requests or exposes secrets',async t=>{
 const options=await fixture(t);const asrConfigPath=join(options.dir,'asr.json'),ttsConfigPath=join(options.dir,'tts.json');
 await saveAsr(asrConfigPath,{provider:'compatible',baseUrl:'https://secret-asr.test/v1',model:'asr-model',apiKey:'private-asr'});
 await saveTts(ttsConfigPath,{provider:'compatible',baseUrl:'https://secret-tts.test/v1',model:'tts-model',voice:'voice',apiKey:'private-tts'});
 const original=globalThis.fetch;globalThis.fetch=()=>{throw Error('network prohibited');};t.after(()=>{globalThis.fetch=original;});
 const report=await inspectLocalDeployment({...options,mockAgent:false,agentOrigin:'https://secret-agent.test',sessionId:'private-session',apiKey:'private-agent',asrConfigPath,ttsConfigPath});assert.equal(report.voiceConfigured,true);assert.equal(report.networkRequests,0);
 const text=JSON.stringify(report);for(const value of ['private-asr','private-tts','private-agent','private-session','secret-agent','secret-asr',options.dir])assert.ok(!text.includes(value));
 await chmod(asrConfigPath,0o644);const failed=await inspectLocalDeployment({...options,asrConfigPath,ttsConfigPath});assert.equal(failed.configured,false);assert.equal(failed.checks.find(c=>c.id==='asr').status,'fail');
});
test('doctor refuses corrupted, expired and empty production materials',async t=>{
 const options=await fixture(t);await writeFile(join(options.dir,'fixture.webm'),'tampered');assert.equal((await inspectLocalDeployment(options)).configured,false);
 options.manifest.clips[0].valid_until='2000-01-01T00:00:00.000Z';await writeFile(options.manifestPath,JSON.stringify(options.manifest));assert.equal((await inspectLocalDeployment(options)).checks.find(c=>c.id==='avatar').status,'fail');
 const report=await inspectLocalDeployment({manifestPath:new URL('../avatar/clip-catalogue.json',import.meta.url).pathname,mediaRoot:new URL('../avatar',import.meta.url).pathname,mockAgent:true});assert.equal(report.configured,false);
});
test('doctor collects multiple failures and CLI returns sanitized actionable output',async t=>{
 const options=await fixture(t);const report=await inspectLocalDeployment({...options,mockAgent:false,agentOrigin:'http://unsafe.test',sessionId:'session',apiKey:'secret',asrConfigPath:'/private-missing',ttsConfigPath:'/private-missing'});assert.equal(report.checks.filter(c=>c.status==='fail').length,3);
 const output=new PassThrough();let text='';output.on('data',c=>{text+=c;});assert.equal(await runDoctor({args:['--bad','private-secret'],output}),1);assert.ok(!text.includes('private-secret'));
 text='';assert.equal(await runDoctor({args:['--manifest',options.manifestPath,'--media-root',options.mediaRoot,'--mock-agent'],output}),0);assert.equal(JSON.parse(text).voiceConfigured,false);
});
