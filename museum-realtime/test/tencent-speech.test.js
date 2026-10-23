import test from 'node:test';
import assert from 'node:assert/strict';
import {TencentAsrProvider} from '../src/adapters/tencent-asr.js';
import {TencentTtsProvider} from '../src/adapters/tencent-tts.js';
import {tencentHeaders} from '../src/adapters/tencent-speech.js';
const credentials={secretId:'testSecretId',secretKey:'testSecretKey'};
const audio=frames=>({format:'pcm_s16le',sampleRate:16000,channels:1,frames:(async function*(){yield* (frames??[new Uint8Array([1,0,2,0])]);})()});
const speech={segment:{text:'欢迎来到展厅'},format:'pcm_s16le',sampleRate:24000,channels:1};
async function collect(iterable){const items=[];for await(const item of iterable)items.push(item);return items;}
const ttsResponse=(request,bytes=Buffer.from([1,0,2,0]))=>Response.json({Response:{Audio:bytes.toString('base64'),SessionId:JSON.parse(request.body).SessionId}});
test('Tencent TC3 signing matches an independent Python HMAC vector with UTC date',()=>{
 const headers=tencentHeaders({service:'tts',action:'TextToVoice',version:'2019-08-23',body:'{"Text":"你好","SessionId":"test"}',...credentials,timestamp:1700000000});
 assert.equal(headers.Host,'tts.tencentcloudapi.com');assert.equal(headers['X-TC-Timestamp'],'1700000000');
 assert.equal(headers.Authorization,'TC3-HMAC-SHA256 Credential=testSecretId/2023-11-14/tts/tc3_request, SignedHeaders=content-type;host;x-tc-action, Signature=ca61ccb316dd7beeb4855e324cbded9455250c4bc6ab1b448078448b70b50667');
});
test('Tencent ASR uses fixed native endpoint, signed PCM data and selected 16k model',async()=>{
 let calls=0;const provider=new TencentAsrProvider({...credentials,model:'16k_en',fetchImpl:async(url,request)=>{
  calls++;assert.equal(url,'https://asr.tencentcloudapi.com/');assert.equal(request.redirect,'error');assert.equal(request.headers['X-TC-Action'],'SentenceRecognition');assert.equal(request.headers['X-TC-Version'],'2019-06-14');assert.match(request.headers.Authorization,/TC3-HMAC-SHA256/);assert.ok(!Object.values(request.headers).includes(credentials.secretKey));
  assert.deepEqual(JSON.parse(request.body),{EngSerViceType:'16k_en',SourceType:1,VoiceFormat:'pcm',Data:'AQACAA==',DataLen:4});return Response.json({Response:{Result:'Hello museum'}});
 }});assert.deepEqual(await collect(provider.transcribe({audio:audio()})),[{type:'final',text:'Hello museum'}]);assert.equal(calls,1);assert.ok(!JSON.stringify(provider).includes('testSecret'));
});
test('Tencent ASR rejects empty, odd, oversized or wrong-rate audio before network',async()=>{
 let calls=0;const provider=new TencentAsrProvider({...credentials,fetchImpl:async()=>{calls++;}});
 for(const frames of [[],[new Uint8Array(3)],[new Uint8Array(64002)],Array.from({length:31},()=>new Uint8Array(64000))])await assert.rejects(collect(provider.transcribe({audio:audio(frames)})),/asr_tencent_request_failed/);
 await assert.rejects(collect(provider.transcribe({audio:{...audio(),sampleRate:8000}})),/asr_tencent_invalid_audio/);assert.equal(calls,0);assert.throws(()=>new TencentAsrProvider({...credentials,model:'8k_zh'}));
});
test('Tencent TTS uses 24kHz PCM, selected voice and bounded Unicode-safe sequential text chunks',async()=>{
 const texts=[];const provider=new TencentTtsProvider({...credentials,voice:'501002',fetchImpl:async(url,request)=>{
  assert.equal(url,'https://tts.tencentcloudapi.com/');assert.equal(request.headers['X-TC-Action'],'TextToVoice');assert.equal(request.headers['X-TC-Version'],'2019-08-23');const body=JSON.parse(request.body);texts.push(body.Text);assert.equal(body.Codec,'pcm');assert.equal(body.SampleRate,24000);assert.equal(body.VoiceType,501002);assert.equal(body.ModelType,1);assert.ok(Buffer.byteLength(body.Text)<=150);return ttsResponse(request);
 }});const text='博物馆🌟'.repeat(45);const result=await collect(provider.synthesize({...speech,segment:{text}}));assert.equal(texts.join(''),text);assert.ok(texts.length>1);assert.equal(result.length,texts.length);assert.ok(!JSON.stringify(provider).includes('testSecret'));
});
test('Tencent providers redact HTTP and API errors, reject invalid or oversized JSON/results',async()=>{
 for(const response of [Response.json({Response:{Error:{Message:'private-vendor-error'}}}),new Response('private-vendor-error',{status:401}),Response.json({Response:{Result:''}}),Response.json({Response:{Result:'x'.repeat(4097)}}),Response.json({Response:{Result:'x'.repeat(40000)}})]){
  const provider=new TencentAsrProvider({...credentials,fetchImpl:async()=>response});await assert.rejects(collect(provider.transcribe({audio:audio()})),{message:'asr_tencent_request_failed'});
 }
 for(const Audio of ['AQ==','!!!!','']){
  const provider=new TencentTtsProvider({...credentials,fetchImpl:async(_url,request)=>Response.json({Response:{Audio,SessionId:JSON.parse(request.body).SessionId}})});
 await assert.rejects(collect(provider.synthesize(speech)),{message:'tts_tencent_request_failed'});
 }
 const provider=new TencentTtsProvider({...credentials,fetchImpl:async()=>Response.json({Response:{Audio:'AQACAA==',SessionId:'wrong'}})});await assert.rejects(collect(provider.synthesize(speech)),/tts_tencent_request_failed/);
});
test('Tencent deadline/cancel settles ignored fetch and disposes late responses',async()=>{
 for(const kind of ['asr','tts']){
  let resolve,cancelled=0;const late=new Promise(r=>{resolve=r;});const Provider=kind==='asr'?TencentAsrProvider:TencentTtsProvider;
  const provider=new Provider({...credentials,timeoutMs:10,fetchImpl:()=>late});const invoke=signal=>kind==='asr'?provider.transcribe({audio:audio(),signal}):provider.synthesize({...speech,signal});
  await assert.rejects(collect(invoke()),new RegExp(kind+'_tencent_request_failed'));
  resolve(new Response(new ReadableStream({cancel(){cancelled++;}}),{headers:{'content-type':'application/json'}}));await new Promise(r=>setImmediate(r));assert.equal(cancelled,1);
  const controller=new AbortController();controller.abort();await assert.rejects(collect(invoke(controller.signal)),new RegExp(kind+'_tencent_cancelled'));
 }
});
test('Tencent ASR deadline covers ignored audio reads and returns iterator',async()=>{
 let returned=0;const frames={[Symbol.asyncIterator](){return{next:()=>new Promise(()=>{}),return:()=>{returned++;return Promise.resolve({done:true});}};}};
 const provider=new TencentAsrProvider({...credentials,timeoutMs:10});await assert.rejects(collect(provider.transcribe({audio:{...audio(),frames}})),/asr_tencent_request_failed/);assert.equal(returned,1);
});

test('Tencent TTS cancellation prevents synthesis of subsequent text chunks',async()=>{
 let calls=0;const controller=new AbortController();const provider=new TencentTtsProvider({...credentials,fetchImpl:async(_url,request)=>{calls++;return ttsResponse(request);}});
 const iterator=provider.synthesize({...speech,segment:{text:'展'.repeat(120)},signal:controller.signal})[Symbol.asyncIterator]();
 assert.equal((await iterator.next()).done,false);controller.abort();await assert.rejects(iterator.next(),/tts_tencent_cancelled/);assert.equal(calls,1);
});

test('Tencent clients reject missing, malformed credentials without network setup',()=>{
 for(const Provider of [TencentAsrProvider,TencentTtsProvider])for(const invalid of [{...credentials,secretId:''},{...credentials,secretKey:''},{...credentials,secretId:'test\nId'},{...credentials,secretKey:'test\nKey'},{...credentials,timeoutMs:0}])assert.throws(()=>new Provider(invalid));
});
