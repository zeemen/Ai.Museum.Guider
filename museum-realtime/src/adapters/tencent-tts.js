import {randomUUID} from 'node:crypto';
import {TencentSpeechClient} from './tencent-speech.js';
/** TextToVoice returns a bounded PCM response; normalized chunks feed the existing playback adapter. */
export class TencentTtsProvider {
  #client;
  constructor({model='1',voice='501001',...options}={}){
    if(model!=='1'||typeof voice!=='string'||!/^\d{1,9}$/.test(voice)||Number(voice)<1)throw Error('tts_tencent_invalid_configuration');
    this.voice=Number(voice);this.#client=new TencentSpeechClient(options);
  }
  async *synthesize({segment,format,sampleRate,channels,signal}={}){
    if(format!=='pcm_s16le'||sampleRate!==24000||channels!==1||typeof segment?.text!=='string'||!segment.text.trim()||[...segment.text].length>4096)throw Error('tts_tencent_invalid_request');
    const op=this.#client.operation(signal);
    try{
      // Conservative UTF-8 byte limit also respects mixed-language TextToVoice limits.
      const texts=[];let text='';for(const char of segment.text){if(Buffer.byteLength(text+char)>150){texts.push(text);text='';}text+=char;}if(text)texts.push(text);
      let total=0;
      for(const Text of texts){
        op.check();const SessionId=randomUUID();
        const response=await this.#client.request('tts','TextToVoice','2019-08-23',{Text,SessionId,ModelType:1,VoiceType:this.voice,SampleRate:24000,Codec:'pcm'},op,4000000);
        if(response.SessionId!==SessionId||typeof response.Audio!=='string'||!response.Audio.length||response.Audio.length>3840000||response.Audio.length%4||!/^[A-Za-z0-9+/]*={0,2}$/.test(response.Audio))throw Error('invalid_audio');
        const bytes=Buffer.from(response.Audio,'base64');
        if(!bytes.length||bytes.length%2||bytes.toString('base64')!==response.Audio||(total+=bytes.length)>2880000)throw Error('invalid_audio');
        for(let i=0;i<bytes.length;i+=96000){op.check();yield Uint8Array.from(bytes.subarray(i,i+96000));}
      }
    }catch{throw Error(signal?.aborted?'tts_tencent_cancelled':'tts_tencent_request_failed');}
    finally{op.close();}
  }
}
