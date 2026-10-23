import {VoicePresentation} from './voice-presentation.js';
import {MicrophoneCapture} from './microphone.js';
import {checkHostEvent} from './host-protocol.js';
/** Push-to-talk only. Audio travels to the authenticated coordinator, never a browser-owned model URL. */
export function startBrowserVoice({panel,request,schemas,expected,audioReady=true}){
  const $=id=>panel.querySelector('#'+id);let active=null;let closed=false;
  const labels={idle:'等待提问',permission:'等待麦克风权限',recording:'正在倾听',processing:'正在识别',preparing:'准备讲解',speaking:'正在讲解',completed:'本轮完成',cancelled:'已取消',failed:'请重试',closed:'会话已关闭'};
  const state=phase=>{panel.dataset.phase=phase;const label=$('voice-phase');if(label)label.textContent=labels[phase];};
  const status=(text,phase)=>{$('voice-status').textContent=text;if(phase)state(phase);};
  const presentation=new VoicePresentation({transcript:$('voice-transcript'),caption:$('voice-caption'),status:$('voice-status'),onState:state});
  const capture=new MicrophoneCapture({onLevel:(level,seconds)=>{const meter=$('voice-level'),remaining=$('voice-remaining');if(meter)meter.value=level;if(remaining)remaining.textContent=`还可说 ${Math.max(0,15-Math.floor(seconds))} 秒`;},onStop:()=>{if(active&&!active.controller.signal.aborted&&active.stoppedAt===undefined)active.stoppedAt=performance.now();}});
  function controls(){ $('voice-start').disabled=closed||!audioReady||Boolean(active);$('voice-stop').disabled=closed||!active||active.phase!=='recording';$('voice-cancel').disabled=closed||!active; }
  function reply(ticket,bytes,cancelled){const id=crypto.randomUUID().replaceAll('-','');return {...expected,event_id:`EVT-${id.slice(0,8)}-0000`,turn_id:0,seq:ticket.payload.reply_seq,type:'microphone.recorded',source:'avatar',ts:new Date().toISOString(),payload:{request_id:ticket.payload.request_id,generation:ticket.payload.generation,cancelled,bytes_base64:bytes}};}
  async function start(){
    if(active||closed||!audioReady)return;const current={phase:'recording',controller:new AbortController()};active=current;presentation.reset();const meter=$('voice-level'),remaining=$('voice-remaining');if(meter)meter.value=0;if(remaining)remaining.textContent='还可说 15 秒';controls();status('请允许麦克风权限，最多录制15秒。','permission');$('voice-transcript').textContent='';$('voice-answer').textContent='';
    // Start AudioContext synchronously inside the user gesture, before requesting the ticket.
    const input=capture.start();input.catch(()=>{});
    const cancelled=new Promise((_,reject)=>current.controller.signal.addEventListener('abort',()=>reject(new Error('cancelled')),{once:true}));cancelled.catch(()=>{});
    try{
      const response=await request('/host/voice/start',{method:'POST'});
      if(!response.ok)throw new Error('voice_not_ready');
      current.ticket=checkHostEvent(await response.json(),schemas,expected);
      if(current.ticket.type!=='microphone.capture')throw new Error('voice_invalid_ticket');
      presentation.begin(current.ticket.payload.input_turn_id);
      if(current.controller.signal.aborted)throw new Error('cancelled');
      const audio=await Promise.race([input,cancelled]);const chunks=[];let size=0;
      status('正在录音，结束后将识别并生成导览回答。','recording');
      for await(const frame of audio.frames){chunks.push(frame);size+=frame.length;}
      if(current.controller.signal.aborted)throw new Error('cancelled');
      current.phase='processing';controls();status('正在识别并生成回答，可取消本轮。','processing');
      const bytes=new Uint8Array(size);let offset=0;for(const frame of chunks){bytes.set(frame,offset);offset+=frame.length;}
      let binary='';for(let i=0;i<bytes.length;i+=8192)binary+=String.fromCharCode(...bytes.subarray(i,i+8192));
      current.submitted=true;
      const result=await request('/host/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(reply(current.ticket,btoa(binary),false)),signal:current.controller.signal});current.sent=true;
      if(!result.ok)throw new Error('voice_failed');
      const event=checkHostEvent(await result.json(),schemas,expected);
      if(event.type!=='microphone.result'||event.payload.request_id!==current.ticket.payload.request_id||event.payload.generation!==current.ticket.payload.generation)throw new Error('voice_invalid_result');
      if(current.controller.signal.aborted||closed)return;
      $('voice-transcript').textContent=event.payload.text?`你说：${event.payload.text}`:'';
      $('voice-answer').textContent=event.payload.answer;
      status(event.payload.ok?'本轮完成，可以继续提问。':'本轮未完成，请重新开始；系统将在新一轮恢复。',event.payload.ok?'completed':'failed');
    }catch(error){
      const guidance={permission:'麦克风权限未开启。请在浏览器地址栏允许麦克风后重试。',missing:'未找到麦克风。请连接麦克风后重试。',busy:'麦克风暂时不可用。请检查是否被其他应用占用后重试。',unavailable:'麦克风无法启动。请检查设备和浏览器权限后重试。'};
      if(!closed)status(current.controller.signal.aborted?'本轮已取消，等待停止确认后可重新提问。':guidance[error?.reason]??'无法完成本轮，请先启用声音，检查麦克风及语音服务后重试。',current.controller.signal.aborted?'cancelled':'failed');
    }
    finally{
      presentation.stop(current.ticket?.payload.input_turn_id);await capture.cancel();
      if(current.ticket&&!current.submitted){await request('/host/voice',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(reply(current.ticket,'',true))}).catch(()=>{});}
      if(active===current)active=null;controls();
    }
  }
  const stop=()=>{if(active?.phase==='recording'){status('正在结束录音…');void capture.stop();}};
  const cancel=()=>{presentation.stop(active?.ticket?.payload.input_turn_id);active?.controller.abort();void capture.cancel();};
  $('voice-start').addEventListener('click',start);$('voice-stop').addEventListener('click',stop);$('voice-cancel').addEventListener('click',cancel);panel.hidden=false;state('idle');if(!audioReady)status('请先点击启用声音，再开始提问。');controls();
  const close=()=>{closed=true;cancel();void capture.destroy();$('voice-start').removeEventListener('click',start);$('voice-stop').removeEventListener('click',stop);$('voice-cancel').removeEventListener('click',cancel);state('closed');controls();};
  close.setAudioReady=ready=>{if(closed)return;const changed=audioReady!==Boolean(ready);audioReady=Boolean(ready);controls();if(changed&&!active)status(audioReady?'声音已准备好，点击开始说话。':'声音暂不可用，请重新启用声音。','idle');};
  close.update=event=>{if(active&&!active.controller.signal.aborted&&event.payload.generation===active.ticket?.payload.generation)presentation.update(event);};
  close.showSegment=(turnId,segmentId)=>presentation.output(turnId,segmentId);
  close.stopOutput=turnId=>presentation.stop(turnId);
  close.firstOutput=turnId=>{
    if(!active||closed||active.phase!=='processing'||active.controller.signal.aborted||active.ticket?.payload.input_turn_id!==turnId||active.stoppedAt===undefined||active.measured)return null;
    const ms=Math.ceil(performance.now()-active.stoppedAt);if(!Number.isSafeInteger(ms)||ms<0||ms>120000)return null;
    active.measured=true;return ms;
  };
  return close;
}
