import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { MicrophoneCapture,PcmFrameQueue,pcm16ToWav } from '../src/presenters/microphone.js';
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
const tick=()=>new Promise(r=>setImmediate(r));
function fixture(options={}){
  const track={stopped:0,listeners:new Map(),stop(){this.stopped++;},getSettings:()=>({echoCancellation:true}),
    addEventListener(type,fn){this.listeners.set(type,fn);},removeEventListener(type){this.listeners.delete(type);}};
  const context={sampleRate:16000,state:'running',destination:{},resume:async()=>{},audioWorklet:{addModule:async()=>{}},
    close:async()=>{context.state='closed';},createMediaStreamSource:()=>({connect(){},disconnect(){}}),
    createGain:()=>({gain:{value:1},connect(){},disconnect(){}})};
  const node={connect(){},disconnect(){},port:{onmessage:null,close(){},postMessage(){queueMicrotask(()=>node.port.onmessage({data:{type:'ended'}}));}}};
  const capture=new MicrophoneCapture({mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track]})},contextFactory:()=>context,nodeFactory:()=>node,...options});
  const frame=bytes=>node.port.onmessage({data:{type:'frame',pcm:bytes.buffer,rms:.25}});
  return{track,context,node,capture,frame};
}

test('Microphone frame queue bounds memory, supports EOF and rejects extra consumers',async()=>{
  const q=new PcmFrameQueue(1);const iter=q[Symbol.asyncIterator]();q.push(new Uint8Array([1,0]));
  assert.throws(()=>q.push(new Uint8Array([2,0])),/backpressure/);assert.throws(()=>q[Symbol.asyncIterator](),/single_consumer/);
  q.finish();assert.deepEqual([...(await iter.next()).value],[1,0]);assert.equal((await iter.next()).done,true);
});

test('Microphone captures expected ASR input, flushes on stop and releases device/context',async()=>{
  const f=fixture();const input=await f.capture.start();const iterator=input.frames[Symbol.asyncIterator]();
  assert.equal(input.sampleRate,16000);assert.equal(input.format,'pcm_s16le');assert.equal(input.processing.echoCancellation,true);
  f.frame(new Uint8Array([1,0,2,0]));assert.deepEqual([...(await iterator.next()).value],[1,0,2,0]);
  const first=f.capture.stop();assert.equal(first,f.capture.stop());await first;
  assert.ok(f.track.stopped>0);assert.equal(f.context.state,'closed');assert.equal((await iterator.next()).done,true);
});

test('Cancelling during permission wait releases a late granted stream and cannot reopen capture',async()=>{
  const late=deferred();const f=fixture({mediaDevices:{getUserMedia:()=>late.promise}});
  const starting=f.capture.start();const rejected=assert.rejects(starting,/microphone_cancelled/);
  await f.capture.cancel();assert.equal(f.context.state,'closed');
  late.resolve({getTracks:()=>[f.track]});await rejected;assert.ok(f.track.stopped>0);assert.equal(f.capture.current,null);
});

test('Permission rejection and unsupported context sample rate clean up without exposing device error',async()=>{
  const f=fixture({mediaDevices:{getUserMedia:async()=>{throw new Error('private device details');}}});
  await assert.rejects(f.capture.start(),/^Error: microphone_start_failed$/);assert.equal(f.context.state,'closed');
  const other=fixture();other.context.sampleRate=48000;await assert.rejects(other.capture.start(),/microphone_start_failed/);assert.equal(other.context.state,'closed');
});

test('Backpressure and physical track end stop capture and reject consumers',async()=>{
  const f=fixture({maxBufferedFrames:1});const input=await f.capture.start();f.frame(new Uint8Array(640));f.frame(new Uint8Array(640));
  await assert.rejects(input.frames.next(),/microphone_backpressure/);await tick();assert.ok(f.track.stopped>0);assert.equal(f.context.state,'closed');
  const ended=fixture();const source=await ended.capture.start();ended.track.listeners.get('ended')();
  await assert.rejects(source.frames.next(),/microphone_device_ended/);await tick();assert.equal(ended.context.state,'closed');
});

test('Returning an ASR input iterator releases microphone instead of recording until timeout',async()=>{
  const f=fixture();const input=await f.capture.start();const iterator=input.frames[Symbol.asyncIterator]();await iterator.return();await tick();
  assert.ok(f.track.stopped>0);assert.equal(f.context.state,'closed');
});

test('Worklet converts/clips floats to little endian PCM, packs 20ms and keeps output silent',async()=>{
  let Processor;const messages=[];
  class Base{constructor(){this.port={postMessage:message=>messages.push(message)};}}
  const code=await readFile(new URL('../src/presenters/pcm-capture-worklet.js',import.meta.url),'utf8');
  vm.runInNewContext(code,{AudioWorkletProcessor:Base,sampleRate:16000,registerProcessor:(_,p)=>{Processor=p;},ArrayBuffer,DataView,Int16Array});
  const processor=new Processor();const samples=new Float32Array(320);samples[0]=-2;samples[1]=1;samples[2]=.5;samples[3]=NaN;
  const output=new Float32Array(320).fill(1);processor.process([[samples]],[[output]]);
  const bytes=new DataView(messages[0].pcm);assert.equal(bytes.byteLength,640);assert.equal(bytes.getInt16(0,true),-32768);assert.equal(bytes.getInt16(2,true),32767);assert.equal(bytes.getInt16(4,true),16384);assert.equal(bytes.getInt16(6,true),0);
  assert.ok(output.every(value=>value===0));
  processor.process([[new Float32Array(20)]],[[output]]);processor.port.onmessage({data:{type:'stop'}});
  assert.equal(messages.at(-2).pcm.byteLength,40);assert.equal(messages.at(-1).type,'ended');
});

test('Captured PCM can be exported as a bounded 16kHz WAV without changing samples',()=>{
  const wav=pcm16ToWav([new Uint8Array([1,0,2,0])]);const view=new DataView(wav.buffer);
  assert.equal(view.getUint32(24,true),16000);assert.equal(view.getUint32(40,true),4);assert.deepEqual([...wav.slice(44)],[1,0,2,0]);
  assert.throws(()=>pcm16ToWav([]),/invalid_recording/);assert.throws(()=>pcm16ToWav([new Uint8Array(3)]),/invalid_recording/);
});

test('Microphone duration cap ends normally without retaining more than configured PCM',async()=>{
  const f=fixture({maxSeconds:1});const input=await f.capture.start();
  for(let i=0;i<51;i++)f.frame(new Uint8Array(640));
  const frames=[];for await(const frame of input.frames)frames.push(frame);
  assert.equal(frames.reduce((n,c)=>n+c.length,0),32000);await tick();assert.equal(f.context.state,'closed');assert.ok(f.track.stopped>0);
});

test('Microphone module-load failure releases an already granted device and keeps error safe',async()=>{
  const f=fixture();f.context.audioWorklet.addModule=async()=>{throw new Error('private path');};
  await assert.rejects(f.capture.start(),/^Error: microphone_start_failed$/);
  assert.ok(f.track.stopped>0);assert.equal(f.context.state,'closed');assert.equal(f.track.listeners.size,0);
});

test('Microphone stop timing fires once before flush/cleanup and cancellation does not report speech end',async()=>{
 let stopped=0,trackStopsAtNotify;let f;f=fixture({onStop:()=>{stopped++;trackStopsAtNotify=f.track.stopped;}});await f.capture.start();await f.capture.stop();await f.capture.stop();assert.equal(stopped,1);assert.equal(trackStopsAtNotify,0);
 let cancelledNotifications=0;const cancelled=fixture({onStop:()=>{cancelledNotifications++;}});await cancelled.capture.start();await cancelled.capture.cancel();assert.equal(cancelled.context.state,'closed');assert.equal(cancelledNotifications,0);
});

test('Microphone exposes only safe permission/device categories and remains retryable',async()=>{
 for(const [name,reason] of [['NotAllowedError','permission'],['SecurityError','permission'],['NotFoundError','missing'],['NotReadableError','busy'],['__proto__','unavailable']]){
  let denied=true;const f=fixture({mediaDevices:{getUserMedia:async()=>{if(denied){const error=new Error('private device/path/token');error.name=name;throw error;}return{getTracks:()=>[f.track]};}}});
  await assert.rejects(f.capture.start(),error=>{assert.equal(error.message,'microphone_start_failed');assert.equal(error.reason,reason);assert.ok(!JSON.stringify(error).includes('private'));return true;});
  assert.equal(f.capture.current,null);denied=false;f.context.state='running';await f.capture.start();await f.capture.cancel();assert.ok(f.track.stopped>0);
 }
});
