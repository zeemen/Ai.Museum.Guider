import test from 'node:test';
import assert from 'node:assert/strict';
import { WebAudioPlayer } from '../src/presenters/web-audio.js';
import { BrowserVideoHost } from '../src/presenters/browser-video-host.js';
import { startBrowserHost } from '../src/presenters/browser-host-client.js';
import { SeqAllocator, createEnvelope } from '../src/contract/envelope.js';
const tick=()=>new Promise(r=>setImmediate(r));
function fakeContext(){
  const context={state:'suspended',currentTime:1,output:1,destination:{},sources:[],
    resume:async()=>{context.state='running';},close:async()=>{context.state='closed';},
    getOutputTimestamp:()=>({contextTime:context.output}),
    createBuffer:(_,length)=>{context.samples=new Float32Array(length);return{getChannelData:()=>context.samples};},
    createBufferSource:()=>{const s={connect(){},disconnect(){},stop(){s.stopped=true;},start(time){s.startTime=time;}};context.sources.push(s);return s;},
  };return context;
}
const packet={generation:1,turnId:1,index:0,bytes:new Uint8Array([0,128,0,0,255,127]),leaseMs:1000};
async function setup(t){const context=fakeContext();const audio=new WebAudioPlayer({contextFactory:()=>context});t.after(()=>audio.destroy());await audio.enable();return{audio,context};}

test('WebAudio requires user enable and validates PCM format/order',async t=>{
  const context=fakeContext();const audio=new WebAudioPlayer({contextFactory:()=>context});t.after(()=>audio.destroy());
  await assert.rejects(audio.write(packet),/audio_invalid_chunk/);await audio.enable();
  await assert.rejects(audio.write({...packet,index:1}),/audio_out_of_order/);
  await assert.rejects(audio.write({...packet,bytes:new Uint8Array(3)}),/audio_invalid_chunk/);
});

test('WebAudio played acknowledgement waits for output clock and drain waits for last sample',async t=>{
  const {audio,context}=await setup(t);let played=false;const work=audio.write(packet).then(()=>{played=true;});
  await tick();assert.equal(played,false);assert.deepEqual([...context.samples],[-1,0,32767/32768]);
  context.output=context.sources[0].startTime;await work;assert.equal(played,true);
  let drained=false;const drain=audio.drain({generation:1}).then(()=>{drained=true;});await tick();assert.equal(drained,false);
  context.output=audio.active.end;context.sources[0].onended();await drain;assert.equal(drained,true);
});

test('WebAudio duplicate or skipped chunks cannot replay and stop confirmation is shared',async t=>{
  const {audio,context}=await setup(t);const work=audio.write(packet);context.output=2;await work;
  await assert.rejects(audio.write(packet),/audio_out_of_order/);
  context.currentTime=3;const stop=audio.stop({generation:1});assert.equal(stop,audio.stop({generation:1}));
  await tick();assert.equal(context.sources[0].stopped,true);
  await assert.rejects(audio.write({...packet,generation:2,index:0}),/audio_stop_pending/);
  context.output=3;await stop;
  await assert.rejects(audio.write(packet),/audio_stale/);
  const next=audio.write({...packet,generation:2,turnId:2});context.output=4;await next;
  assert.equal((await audio.stop({generation:1})).stale,true);assert.equal(audio.active.generation,2);
});

test('WebAudio expired lease stops sources and cannot be revived by a delayed probe',async t=>{
  let now=0;const context=fakeContext();const audio=new WebAudioPlayer({contextFactory:()=>context,clock:()=>now});t.after(()=>audio.destroy());await audio.enable();
  const work=audio.write({...packet,leaseMs:100});context.output=2;await work;
  now=101;await new Promise(r=>setTimeout(r,30));assert.equal(audio.active,null);assert.equal(context.sources[0].stopped,true);
  assert.equal(audio.probe({generation:1,turnId:1,leaseMs:100}).state,'stopped');
  await assert.rejects(audio.write({...packet,index:1}),/audio_stale/);
});

test('WebAudio stop cancels a first write still waiting for output and destroy closes context',async t=>{
  const {audio,context}=await setup(t);const work=audio.write(packet);const rejected=assert.rejects(work,/audio_cancelled/);
  await audio.stop({generation:1});await rejected;audio.destroy();assert.equal(context.state,'closed');
});

async function hostFixture(t,overrides={}){
  const seq=new SeqAllocator();const events=[];
  const host=new BrowserVideoHost({sessionId:'audio-session',traceId:'audio-trace',makeExchange:({type,turnId,payload,expectReply})=>{
    const n=seq.next(turnId);const responseSeq=expectReply?seq.next(turnId):null;
    const envelope=createEnvelope({type,source:'system',sessionId:'audio-session',traceId:'audio-trace',turnId,seq:n,
      payload:expectReply?{...payload,reply_seq:responseSeq}:payload});events.push(envelope);return{envelope,responseSeq};
  }});
  const {url}=await host.ready;const parsed=new URL(url);let active=false;const chunks=[];
  const audio={ready:true,enable:async()=>{},probe:()=>({ready:true,state:active?'playing':'stopped'}),
    write:async data=>{active=true;chunks.push(data);return{played:true};},drain:async()=>({drained:true}),
    stop:async()=>{active=false;return{stopped:true};},destroy(){active=false;},...overrides};
  const video={destroy(){},stop:async()=>({stopped:true})};
  const audioStatus={textContent:''};
  const client=await startBrowserHost({audioStatus,token:new URLSearchParams(parsed.hash.slice(1)).get('token'),origin:parsed.origin,presenter:video,audioPlayer:audio});
  t.after(async()=>{client.close();await host.close();});return{host,chunks,events,audio,audioStatus};
}

test('Browser host transports PCM in canonical envelopes and confirms played/drain/stop',async t=>{
  const {host,chunks,events}=await hostFixture(t);assert.equal(await host.checkAudioReady(),true);
  const session=host.create({turnId:1,generation:1,format:'pcm_s16le',sampleRate:24000,channels:1});
  assert.equal((await session.write({bytes:packet.bytes,isCurrent:()=>true})).played,true);
  assert.deepEqual([...chunks[0].bytes],[...packet.bytes]);assert.equal(chunks[0].index,0);
  assert.equal((await session.drain()).drained,true);assert.equal((await session.stop()).stopped,true);
  assert.equal(host.audioActive,null);const event=events.find(e=>e.type==='audio.chunk');assert.equal(event.payload.reply_seq,event.seq+1);
});

test('Browser host abort stops an active audio generation and rejects its late write',async t=>{
  const {host}=await hostFixture(t);const abort=new AbortController();
  const session=host.create({turnId:1,generation:1,format:'pcm_s16le',sampleRate:24000,channels:1,signal:abort.signal});
  await session.write({bytes:packet.bytes,isCurrent:()=>!abort.signal.aborted});abort.abort();await session.stop();
  await assert.rejects(session.write({bytes:packet.bytes,isCurrent:()=>true}),/host_audio_cancelled/);
  assert.equal(host.audioActive,null);
});


test('Browser late cancelled chunk cannot overwrite the confirmed stopped audio status',async t=>{
  let release;const late=new Promise(r=>{release=r;});let entered;const started=new Promise(r=>{entered=r;});
  let fake;
  const f=await hostFixture(t,{write:async()=>{entered();await late;throw new Error('cancelled');},
    stop:async()=>{fake.closedGeneration=1;return{stopped:true};}});fake=f.audio;
  const abort=new AbortController();const session=f.host.create({turnId:1,generation:1,format:'pcm_s16le',sampleRate:24000,channels:1,signal:abort.signal});
  const writing=session.write({bytes:packet.bytes,isCurrent:()=>!abort.signal.aborted});
  const rejected=assert.rejects(writing,/host_audio_cancelled/);await started;abort.abort();await session.stop();await rejected;
  assert.equal(f.audioStatus.textContent,'声音已停止');
  const original=f.events.find(e=>e.type==='audio.chunk');const parsed=new URL((await f.host.ready).url);
  const ack=createEnvelope({type:'audio.played',source:'avatar',sessionId:'audio-session',traceId:'audio-trace',turnId:1,
    seq:original.payload.reply_seq,payload:{request_id:original.payload.request_id,generation:1}});
  const response=await fetch(parsed.origin+'/host/ack',{method:'POST',headers:{Authorization:`Bearer ${new URLSearchParams(parsed.hash.slice(1)).get('token')}`,'X-Host-Client':f.host.client,'Content-Type':'application/json'},body:JSON.stringify(ack)});
  assert.equal(response.status,204);assert.equal(f.host.audioActive,null);
  release();await new Promise(r=>setTimeout(r,15));
  assert.equal(f.audioStatus.textContent,'声音已停止');
});

test('Browser host preserves correlated optional recording-to-output measurement from played ACK',async t=>{
 const seq=new SeqAllocator();const host=new BrowserVideoHost({sessionId:'timing-session',traceId:'timing-trace',makeExchange:({type,turnId,payload,expectReply})=>{
  const n=seq.next(turnId),responseSeq=expectReply?seq.next(turnId):null;return{responseSeq,envelope:createEnvelope({type,source:'system',sessionId:'timing-session',traceId:'timing-trace',turnId,seq:n,payload:expectReply?{...payload,reply_seq:responseSeq}:payload})};}});
 const url=new URL((await host.ready).url),headers={Authorization:`Bearer ${new URLSearchParams(url.hash.slice(1)).get('token')}`,'X-Host-Client':'timing-client'};t.after(()=>host.close());
 const session=host.create({turnId:1,generation:1,format:'pcm_s16le',sampleRate:24000,channels:1});const pending=session.write({bytes:packet.bytes,isCurrent:()=>true});
 const command=await(await fetch(url.origin+'/host/poll',{headers})).json();
 const ack=createEnvelope({type:'audio.played',source:'avatar',sessionId:'timing-session',traceId:'timing-trace',turnId:1,seq:command.payload.reply_seq,payload:{request_id:command.payload.request_id,generation:1,recording_stop_to_output_ms:777}});
 assert.equal((await fetch(url.origin+'/host/ack',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body:JSON.stringify(ack)})).status,204);
 assert.deepEqual(await pending,{played:true,recordingToOutputMs:777});
});

test('output-stop notifications identify the stopped turn so a late callback cannot clear a newer turn',async t=>{
 const context=fakeContext(),stopped=[];const audio=new WebAudioPlayer({contextFactory:()=>context,onStopped:detail=>stopped.push(detail)});t.after(()=>audio.destroy());await audio.enable();
 const first=audio.write(packet);context.output=2;await first;await audio.stop({generation:1});assert.deepEqual(stopped,[{turnId:1,generation:1}]);
 const next=audio.write({...packet,generation:2,turnId:2});context.output=3;await next;assert.equal((await audio.stop({generation:1})).stale,true);assert.equal(stopped.length,1);assert.equal(audio.active.turnId,2);
});
