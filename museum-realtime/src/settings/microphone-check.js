import {MicrophoneCapture,pcm16ToWav} from '/src/presenters/microphone.js';
const $=id=>document.getElementById(id);let generation=0;let recordingUrl;let busy=false;
const status=text=>{$('mic-status').textContent=text;};
function controls(recording){
  busy=recording;$('mic-start').disabled=recording;$('mic-stop').disabled=!recording;$('mic-cancel').disabled=!recording;
  dispatchEvent(new CustomEvent('microphone-state',{detail:{recording}}));
}
function clearRecording(){
  dispatchEvent(new CustomEvent('microphone-recording',{detail:null}));
  $('mic-playback').pause();$('mic-playback').removeAttribute('src');$('mic-playback').load();$('mic-download').removeAttribute('href');$('mic-playback').hidden=true;$('mic-download').hidden=true;
  if(recordingUrl){URL.revokeObjectURL(recordingUrl);recordingUrl=null;}
}
const capture=new MicrophoneCapture({onLevel:(rms,seconds)=>{
  $('mic-level').value=rms;$('mic-duration').textContent=`已采集 ${seconds.toFixed(1)} 秒`;
}});
$('mic-start').addEventListener('click',async()=>{
  if(busy)return;const current=++generation;controls(true);clearRecording();$('audio').pause();
  $('mic-level').value=0;$('mic-duration').textContent='等待麦克风授权';status('请允许浏览器使用麦克风，最多录制15秒。');
  try{
    const input=await capture.start();if(current!==generation)return;
    status('正在本页录音，请说一句话；音频不会上传。');
    const chunks=[];
    for await(const frame of input.frames){if(current!==generation)break;chunks.push(frame);}
    if(current!==generation)return;
    if(!chunks.length){status('未采集到音频，请检查麦克风后重试。');return;}
    const bytes=pcm16ToWav(chunks);dispatchEvent(new CustomEvent('microphone-recording',{detail:{pcm:bytes.slice(44)}}));recordingUrl=URL.createObjectURL(new Blob([bytes],{type:'audio/wav'}));
    $('mic-playback').src=recordingUrl;$('mic-playback').hidden=false;
    $('mic-download').href=recordingUrl;$('mic-download').hidden=false;
    status('录音已结束，麦克风已释放。可试听或下载本页录音；尚未发送给语音识别服务。');
  }catch(error){if(current===generation){$('mic-duration').textContent='未完成录音';$('mic-level').value=0;status(error.message==='microphone_cancelled'?'录音已结束，未采集音频。':'无法完成录音，请检查麦克风权限、设备或浏览器支持后重试。');}}
  finally{if(current===generation){await capture.stop().catch(()=>{});controls(false);}}
});
$('mic-stop').addEventListener('click',()=>{status('正在结束录音…');void capture.stop().catch(()=>status('录音未完成，请重试。'));});
$('mic-cancel').addEventListener('click',async()=>{
  generation++;await capture.cancel();clearRecording();controls(false);$('mic-level').value=0;$('mic-duration').textContent='录音已取消';status('录音已取消，音频已丢弃。');
});
addEventListener('pagehide',()=>{generation++;void capture.destroy();clearRecording();});
