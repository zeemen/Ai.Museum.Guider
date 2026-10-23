/** Tencent Cloud API 3.0: fixed speech endpoints, TC3 signing, bounded JSON and cancellation. */
import {createHash,createHmac} from 'node:crypto';
const hash=value=>createHash('sha256').update(value).digest('hex');
const hmac=(key,value)=>createHmac('sha256',key).update(value).digest();
export function tencentHeaders({service,action,version,body,secretId,secretKey,timestamp=Math.floor(Date.now()/1000)}){
  const host=`${service}.tencentcloudapi.com`,contentType='application/json; charset=utf-8';
  const date=new Date(timestamp*1000).toISOString().slice(0,10),scope=`${date}/${service}/tc3_request`;
  const signed='content-type;host;x-tc-action';
  const canonical=`POST\n/\n\ncontent-type:${contentType}\nhost:${host}\nx-tc-action:${action.toLowerCase()}\n\n${signed}\n${hash(body)}`;
  const signing=hmac(hmac(hmac('TC3'+secretKey,date),service),'tc3_request');
  const signature=createHmac('sha256',signing).update(`TC3-HMAC-SHA256\n${timestamp}\n${scope}\n${hash(canonical)}`).digest('hex');
  return {'Content-Type':contentType,Host:host,'X-TC-Action':action,'X-TC-Version':version,'X-TC-Timestamp':String(timestamp),
    Authorization:`TC3-HMAC-SHA256 Credential=${secretId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`};
}
export class TencentSpeechClient {
  #secretId;#secretKey;
  constructor({secretId,secretKey,fetchImpl=globalThis.fetch,timeoutMs=60000}={}){
    if(typeof secretId!=='string'||!/^[A-Za-z0-9]{1,256}$/.test(secretId)||typeof secretKey!=='string'||!secretKey||secretKey.length>4096||/[\x00-\x20\x7f]/.test(secretKey)||typeof fetchImpl!=='function'||!Number.isInteger(timeoutMs)||timeoutMs<1||timeoutMs>120000)throw Error('tencent_speech_invalid_configuration');
    this.#secretId=secretId;this.#secretKey=secretKey;this.fetch=fetchImpl;this.timeoutMs=timeoutMs;
  }
  operation(signal){
    const controller=new AbortController();let rejectStop;
    const stopped=new Promise((_,reject)=>{rejectStop=reject;});stopped.catch(()=>{});
    const cancel=()=>{controller.abort();rejectStop(Error('tencent_speech_cancelled'));};
    const check=()=>{if(signal?.aborted||controller.signal.aborted)throw Error('tencent_speech_cancelled');};
    signal?.addEventListener('abort',cancel,{once:true});const timer=setTimeout(cancel,this.timeoutMs);
    return {signal:controller.signal,check,wait:promise=>Promise.race([promise,stopped]),close:()=>{clearTimeout(timer);signal?.removeEventListener('abort',cancel);controller.abort();}};
  }
  async request(service,action,version,payload,operation,maxBytes){
    operation.check();const body=JSON.stringify(payload);
    const headers=tencentHeaders({service,action,version,body,secretId:this.#secretId,secretKey:this.#secretKey});
    let reader;
    try{
      const response=await operation.wait(Promise.resolve().then(async()=>{
        operation.check();const result=await this.fetch(`https://${service}.tencentcloudapi.com/`,{method:'POST',redirect:'error',headers,body,signal:operation.signal});
        if(operation.signal.aborted){void result.body?.cancel().catch(()=>{});operation.check();}return result;
      }));
      reader=response.body?.getReader();operation.check();
      if(!response.ok||!reader||response.headers.get('content-type')?.split(';')[0].trim()!=='application/json')throw Error('tencent_speech_response_failed');
      const parts=[];let length=0;
      while(true){const item=await operation.wait(reader.read());operation.check();if(item.done)break;if((length+=item.value.byteLength)>maxBytes)throw Error('tencent_speech_response_limit');parts.push(item.value);}
      const responseBody=JSON.parse(Buffer.concat(parts).toString('utf8'))?.Response;
      if(!responseBody||typeof responseBody!=='object'||responseBody.Error)throw Error('tencent_speech_response_failed');
      return responseBody;
    }finally{if(reader){void reader.cancel().catch(()=>{});try{reader.releaseLock();}catch{}}}
  }
}
