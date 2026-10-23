const $=id=>document.getElementById(id);
const token=sessionStorage.getItem('tts-settings-token');
let saved;let dirty=false;let pcm=null;let active=null;let recording=false;let revision=0;
const status=text=>{$('asr-status').textContent=text;};
function controls(){$('asr-transcribe').disabled=Boolean(active)||recording||dirty||!pcm||!saved?.hasApiKey;$('asr-cancel').disabled=!active;}
async function request(path,options={}){const response=await fetch(path,{...options,headers:{Authorization:`Bearer ${token}`,...options.headers}});if(!response.ok)throw new Error('request_failed');return response;}
function renderProvider(){const tencent=$('asr-provider').value==='tencent';$('asr-endpoint-group').hidden=tencent;$('asr-baseUrl').required=!tencent;$('asr-tencent-credentials').hidden=!tencent;$('asr-api-key-group').hidden=tencent;$('asr-provider-help').textContent=tencent?'腾讯云一句话识别，默认中文通用引擎16k_zh。使用16kHz输入，可更换为其他16k引擎。':'服务需支持 /audio/transcriptions；普通聊天 API 不支持录音识别。';}
function hydrate(config){saved=config;dirty=false;for(const key of ['provider','baseUrl','model'])$('asr-'+key).value=config[key];for(const key of ['apiKey','secretId','secretKey'])$('asr-'+key).value='';$('asr-clear-key').checked=false;$('asr-key-state').textContent=config.hasApiKey?'已保存凭据；同一服务留空可保留，变更 SecretId 需填写新 SecretKey。':'尚未配置识别凭据';renderProvider();controls();}
$('asr-provider').addEventListener('change',()=>{const tencent=$('asr-provider').value==='tencent';$('asr-model').value=tencent?'16k_zh':'whisper-1';$('asr-baseUrl').value=tencent?'':'https://api.openai.com/v1';for(const key of ['apiKey','secretId','secretKey'])$('asr-'+key).value='';$('asr-clear-key').checked=false;dirty=true;revision++;active?.abort();$('asr-result').textContent='';$('asr-key-state').textContent='切换服务后请填写对应凭据。';renderProvider();controls();});
$('asr-settings').addEventListener('input',()=>{dirty=true;revision++;active?.abort();$('asr-result').textContent='';status('有未保存的识别设置，请先保存。');controls();});
$('asr-settings').addEventListener('submit',async event=>{
  event.preventDefault();$('asr-save').disabled=true;
  const at=revision;
  try{const input={provider:$('asr-provider').value,model:$('asr-model').value.trim(),baseUrl:$('asr-baseUrl').value.trim(),apiKey:$('asr-apiKey').value.trim(),clearApiKey:$('asr-clear-key').checked};
    if(input.provider==='tencent'){input.secretId=$('asr-secretId').value.trim();input.secretKey=$('asr-secretKey').value.trim();}
    const config=await(await request('/api/asr',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(input)})).json();
    if(at!==revision){status('已保存提交时的配置；当前修改尚未保存。');return;}hydrate(config);status('识别设置已保存。录音后可主动发送测试。');
  }catch{status('保存失败，请检查地址、模型和密钥格式。');}finally{$('asr-save').disabled=false;controls();}
});
$('asr-transcribe').addEventListener('click',async()=>{
  if(active||dirty||recording||!pcm||!saved?.hasApiKey)return;
  const controller=new AbortController();active=controller;const at=revision;controls();$('mic-status').textContent='本次录音用于语音识别测试，麦克风已释放。';$('asr-result').textContent='正在识别…';
  try{const result=await(await request('/api/asr/transcribe',{method:'POST',headers:{'Content-Type':'application/octet-stream'},body:pcm,signal:controller.signal})).json();
    if(!controller.signal.aborted&&at===revision)$('asr-result').textContent=result.text;
  }catch{if(at===revision)$('asr-result').textContent=controller.signal.aborted?'识别已取消。':'识别失败，请检查已保存的 API、模型权限和额度。';}
  finally{if(active===controller)active=null;controls();}
});
$('asr-cancel').addEventListener('click',()=>active?.abort());
addEventListener('microphone-recording',event=>{revision++;active?.abort();pcm=event.detail?.pcm??null;$('asr-result').textContent='';controls();});
addEventListener('microphone-state',event=>{recording=event.detail.recording;controls();});
addEventListener('pagehide',()=>{active?.abort();pcm=null;});
try{hydrate(await(await request('/api/asr')).json());status('默认使用腾讯云语音；可按需切换供应商并填写自己的凭据。');}
catch{$('asr-settings').querySelectorAll('input,button').forEach(el=>el.disabled=true);status('无法读取设置，请重新打开本机设置页。');}
