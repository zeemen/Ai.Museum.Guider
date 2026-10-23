/** User-initiated, browser-local capture. Never sends audio to a service by itself. */
export class PcmFrameQueue {
  constructor(limit=50,onReturn=()=>{}){this.onReturn=onReturn;this.limit=limit;this.frames=[];this.waiting=null;this.ended=false;this.error=null;this.taken=false;}
  push(frame){
    if(this.ended)return;
    if(this.waiting){const waiter=this.waiting;this.waiting=null;waiter.resolve({value:frame,done:false});return;}
    if(this.frames.length>=this.limit)throw new Error('microphone_backpressure');
    this.frames.push(frame);
  }
  finish(error=null){
    if(this.ended)return;this.ended=true;this.error=error;
    if(error)this.frames=[];
    if(this.waiting){const waiter=this.waiting;this.waiting=null;error?waiter.reject(error):waiter.resolve({done:true});}
  }
  [Symbol.asyncIterator](){if(this.taken)throw new Error('microphone_single_consumer');this.taken=true;return this;}
  next(){
    if(this.error)return Promise.reject(this.error);
    if(this.frames.length)return Promise.resolve({value:this.frames.shift(),done:false});
    if(this.ended)return Promise.resolve({done:true});
    if(this.waiting)return Promise.reject(new Error('microphone_concurrent_read'));
    return new Promise((resolve,reject)=>{this.waiting={resolve,reject};});
  }
  return(){this.frames=[];this.finish();this.onReturn();return Promise.resolve({done:true});}
}
export class MicrophoneCapture {
  constructor({mediaDevices=globalThis.navigator?.mediaDevices,contextFactory=()=>new AudioContext({sampleRate:16000}),
    nodeFactory=(context)=>new AudioWorkletNode(context,'museum-pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1],channelCount:1,channelCountMode:'explicit'}),
    onLevel=()=>{},onStop=()=>{},maxSeconds=15,maxBufferedFrames=50}={}){
    if(typeof onStop!=='function'||!Number.isInteger(maxSeconds)||maxSeconds<1||maxSeconds>60||!Number.isInteger(maxBufferedFrames)||maxBufferedFrames<1||maxBufferedFrames>100)throw new Error('microphone_invalid_configuration');
    Object.assign(this,{mediaDevices,contextFactory,nodeFactory,onLevel,onStop,maxSeconds,maxBufferedFrames});this.current=null;this.destroyed=false;
  }
  async start(){
    if(this.destroyed||this.current)throw new Error('microphone_busy_or_closed');
    const record={queue:new PcmFrameQueue(this.maxBufferedFrames,()=>{void this.stop().catch(()=>{});}),bytes:0,cancelled:false,tracks:[],stopping:false};this.current=record;
    const check=()=>{if(record.cancelled||this.current!==record)throw new Error('microphone_cancelled');};
    try{
      if(typeof this.mediaDevices?.getUserMedia!=='function')throw new Error('microphone_unavailable');
      // Create/resume the context during the user's click, before the permission await.
      record.context=this.contextFactory();
      if(record.context.sampleRate!==16000)throw new Error('microphone_sample_rate_unsupported');
      const resumed=Promise.resolve(record.context.resume());resumed.catch(()=>{});
      record.stream=await this.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true,autoGainControl:true},video:false});
      record.tracks=record.stream.getTracks();
      if(record.cancelled||this.current!==record){for(const track of record.tracks)track.stop();check();}
      record.trackEnded=()=>{void this._finish(record,new Error('microphone_device_ended')).catch(()=>{});};
      for(const track of record.tracks)track.addEventListener?.('ended',record.trackEnded);
      await resumed;check();
      await record.context.audioWorklet.addModule('/src/presenters/pcm-capture-worklet.js');check();
      if(record.context.state!=='running')throw new Error('microphone_context_suspended');
      record.node=this.nodeFactory(record.context);
      record.source=record.context.createMediaStreamSource(record.stream);record.gain=record.context.createGain();record.gain.gain.value=0;
      record.ended=new Promise(resolve=>{record.endWorklet=resolve;});
      record.node.port.onmessage=event=>{
        if(this.current!==record||record.cancelled)return;
        if(event.data?.type==='ended'){record.endWorklet();return;}
        if(event.data?.type!=='frame')return;
        try{
          if(!(event.data.pcm instanceof ArrayBuffer))throw new Error('microphone_invalid_frame');
          const bytes=new Uint8Array(event.data.pcm);
          if(!bytes.length||bytes.length>640||bytes.length%2)throw new Error('microphone_invalid_frame');
          if(record.bytes+bytes.length>this.maxSeconds*32000){void this.stop().catch(()=>{});return;}
          record.bytes+=bytes.length;
          record.queue.push(bytes);
          if(record.bytes>=this.maxSeconds*32000)void this.stop().catch(()=>{});
          this.onLevel(Number.isFinite(event.data.rms)?Math.max(0,Math.min(1,event.data.rms)):0,record.bytes/32000);
        }catch(error){void this._finish(record,error).catch(()=>{});}
      };
      record.source.connect(record.node);record.node.connect(record.gain);record.gain.connect(record.context.destination);
      record.timer=setTimeout(()=>{void this.stop().catch(()=>{});},this.maxSeconds*1000);
      const settings=record.tracks[0]?.getSettings?.()??{};
      return{format:'pcm_s16le',sampleRate:16000,channels:1,frames:record.queue,
        processing:{echoCancellation:settings.echoCancellation??null,noiseSuppression:settings.noiseSuppression??null,autoGainControl:settings.autoGainControl??null}};
    }catch(error){
      const safeError=new Error(record.cancelled||error?.message==='microphone_cancelled'?'microphone_cancelled':'microphone_start_failed');
      // Only expose an allowlisted category; browser/device exception messages may contain private details.
      safeError.reason=new Map([['NotAllowedError','permission'],['SecurityError','permission'],['NotFoundError','missing'],['NotReadableError','busy']]).get(error?.name)??'unavailable';
      await this._finish(record,safeError);throw safeError;
    }
  }
  _finish(record,error=null){
    if(record.cleanup)return record.cleanup;
    record.cancelled=Boolean(error);clearTimeout(record.timer);
    for(const track of record.tracks){track.removeEventListener?.('ended',record.trackEnded);track.stop();}
    record.source?.disconnect();record.node?.disconnect();record.gain?.disconnect();record.node?.port.close();
    record.queue.finish(error);
    record.cleanup=Promise.resolve().then(async()=>{try{await record.context?.close();}finally{if(this.current===record)this.current=null;}});
    return record.cleanup;
  }
  stop(){
    const record=this.current;if(!record)return Promise.resolve();if(record.stopPromise)return record.stopPromise;
    if(!record.node){record.cancelled=true;return this._finish(record,new Error('microphone_cancelled'));}
    try{this.onStop();}catch{}
    record.stopPromise=(async()=>{
      clearTimeout(record.timer);for(const track of record.tracks)track.stop();
      let timer;
      try{record.node.port.postMessage({type:'stop'});await Promise.race([record.ended,new Promise(resolve=>{timer=setTimeout(resolve,250);})]);}
      finally{clearTimeout(timer);await this._finish(record);}
    })();return record.stopPromise;
  }
  cancel(){const record=this.current;return record?this._finish(record,new Error('microphone_cancelled')):Promise.resolve();}
  destroy(){this.destroyed=true;return this.cancel();}
}
export function pcm16ToWav(chunks){
  const length=chunks.reduce((sum,c)=>sum+c.byteLength,0);
  if(!length||length>1920000||chunks.some(c=>!(c instanceof Uint8Array)||c.byteLength%2))throw new Error('microphone_invalid_recording');
  const bytes=new Uint8Array(44+length);const view=new DataView(bytes.buffer);const text=(offset,value)=>{for(let i=0;i<value.length;i++)bytes[offset+i]=value.charCodeAt(i);};
  text(0,'RIFF');view.setUint32(4,36+length,true);text(8,'WAVEfmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);
  view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,length,true);
  let offset=44;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}return bytes;
}
