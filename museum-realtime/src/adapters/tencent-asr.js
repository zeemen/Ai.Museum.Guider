import {TencentSpeechClient} from './tencent-speech.js';
/** End-of-recording SentenceRecognition. Input stays 16kHz mono PCM; no public audio URLs. */
export class TencentAsrProvider {
  #client;
  constructor({model='16k_zh',...options}={}){
    if(typeof model!=='string'||!/^16k_[A-Za-z0-9_-]{1,64}$/.test(model))throw Error('asr_tencent_invalid_configuration');
    this.model=model;this.#client=new TencentSpeechClient(options);
  }
  async *transcribe({audio,signal}={}){
    if(audio?.format!=='pcm_s16le'||audio.sampleRate!==16000||audio.channels!==1||typeof audio.frames?.[Symbol.asyncIterator]!=='function')throw Error('asr_tencent_invalid_audio');
    const op=this.#client.operation(signal);let iterator;
    try{
      op.check();iterator=audio.frames[Symbol.asyncIterator]();const parts=[];let size=0;
      while(true){const item=await op.wait(iterator.next());op.check();if(item.done)break;const frame=item.value;
        if(!(frame instanceof Uint8Array)||!frame.length||frame.length%2||frame.length>64000||(size+=frame.length)>1920000)throw Error('invalid_audio');parts.push(Buffer.from(frame));}
      if(!size)throw Error('empty_audio');
      const response=await this.#client.request('asr','SentenceRecognition','2019-06-14',{EngSerViceType:this.model,SourceType:1,VoiceFormat:'pcm',Data:Buffer.concat(parts).toString('base64'),DataLen:size},op,32768);
      if(typeof response.Result!=='string'||!response.Result.trim()||Buffer.byteLength(response.Result)>4096)throw Error('invalid_result');
      op.check();yield{type:'final',text:response.Result};
    }catch{throw Error(signal?.aborted?'asr_tencent_cancelled':'asr_tencent_request_failed');}
    finally{op.close();try{Promise.resolve(iterator?.return?.()).catch(()=>{});}catch{}}
  }
}
