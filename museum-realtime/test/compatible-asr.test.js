import test from 'node:test';
import assert from 'node:assert/strict';
import { CompatibleAsrProvider } from '../src/adapters/compatible-asr.js';
const audio = (frames = [new Uint8Array([1,0,2,0])]) => ({format:'pcm_s16le',sampleRate:16000,channels:1,frames:(async function*(){yield* frames;})()});
const options = {baseUrl:'https://example.test/v1',apiKey:'private-key',model:'user-model'};
const collect = async stream => {const results=[];for await(const item of stream)results.push(item);return results;};
test('compatible ASR submits bounded WAV multipart and emits a single final', async()=>{
  let calls=0;
  const provider=new CompatibleAsrProvider({...options,fetchImpl:async(url,request)=>{
    calls++;assert.equal(url,'https://example.test/v1/audio/transcriptions');assert.equal(request.redirect,'error');
    assert.equal(request.headers.Authorization,'Bearer private-key');assert.equal(request.headers['Content-Type'],undefined);
    assert.equal(request.body.get('model'),'user-model');assert.equal(request.body.get('response_format'),'json');
    const wav=Buffer.from(await request.body.get('file').arrayBuffer());assert.equal(wav.toString('ascii',0,4),'RIFF');
    assert.equal(wav.readUInt32LE(24),16000);assert.equal(wav.readUInt32LE(40),4);
    return Response.json({text:'这件展品是什么？'});
  }});
  assert.deepEqual(await collect(provider.transcribe({audio:audio()})),[{type:'final',text:'这件展品是什么？'}]);
  assert.equal(calls,1);assert.ok(!JSON.stringify(provider).includes('private-key'));
});
test('compatible ASR rejects unsafe endpoints and malformed audio before network',async()=>{
  for(const baseUrl of ['http://example.test','https://user:pass@example.test','https://example.test/?key=secret'])assert.throws(()=>new CompatibleAsrProvider({...options,baseUrl}));
  let calls=0;const provider=new CompatibleAsrProvider({...options,fetchImpl:()=>{calls++;}});
  for(const frames of [[],[new Uint8Array(3)],[new Uint8Array(64002)],Array.from({length:31},()=>new Uint8Array(64000))]){
    await assert.rejects(collect(provider.transcribe({audio:audio(frames)})),/asr_compatible_request_failed/);
  }assert.equal(calls,0);
});
test('compatible ASR bounds and sanitizes provider responses',async()=>{
  for(const response of [new Response('secret-provider-body',{status:401}),Response.json({text:''}),Response.json({text:'x'.repeat(4097)}),new Response('{bad',{headers:{'content-type':'application/json'}}),Response.json({text:'x'.repeat(40000)})]){
    const provider=new CompatibleAsrProvider({...options,fetchImpl:async()=>response});
    await assert.rejects(collect(provider.transcribe({audio:audio()})),{message:'asr_compatible_request_failed'});
  }
});
test('compatible ASR cancellation and timeout do not wait for uncooperative input or fetch',async()=>{
  const controller=new AbortController();controller.abort();let calls=0;
  const provider=new CompatibleAsrProvider({...options,timeoutMs:20,fetchImpl:()=>{calls++;return new Promise(()=>{});}});
  await assert.rejects(collect(provider.transcribe({audio:audio(),signal:controller.signal})),/asr_compatible_cancelled/);assert.equal(calls,0);
  await assert.rejects(collect(provider.transcribe({audio:audio()})),/asr_compatible_request_failed/);
  let returned=0;const blocked={...audio(),frames:{[Symbol.asyncIterator](){return{next:()=>new Promise(()=>{}),return(){returned++;return Promise.resolve({done:true});}};}}};
  await assert.rejects(collect(provider.transcribe({audio:blocked})),/asr_compatible_request_failed/);assert.equal(returned,1);
});
