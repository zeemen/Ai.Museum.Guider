const token = new URLSearchParams(location.hash.slice(1)).get('token') ?? sessionStorage.getItem('tts-settings-token');
if (token) sessionStorage.setItem('tts-settings-token',token);
history.replaceState(null,'',location.pathname);
const $ = id => document.getElementById(id);
const form = $('settings'); let saved; let audioUrl; let dirty = false; let revision = 0; let micActive = false;
const status = text => { $('status').textContent = text; };
async function request(path, options = {}) {
  const response = await fetch(path,{...options,headers:{Authorization:`Bearer ${token}`,...options.headers}});
  if (!response.ok) throw new Error('request_failed'); return response;
}
function renderProvider() {
  const provider=$('provider').value;const tencent=provider==='tencent',doubao=provider==='doubao';
  $('model').readOnly=tencent||doubao;$('endpoint-group').hidden=provider!=='compatible';$('baseUrl').required=provider==='compatible';
  $('tencent-credentials').hidden=!tencent;$('api-key-group').hidden=tencent;
  $('provider-help').textContent=tencent?'默认使用腾讯云基础语音合成。模型类型为1，默认音色501001（智兰）；可填写支持24kHz的其他音色 ID。开通与费用以腾讯云控制台为准。':doubao?'使用豆包语音服务的 API Key。免费试用额度以你的控制台为准。':'支持 /audio/speech 接口和 24kHz PCM 输出；普通聊天模型 API 不能用于语音合成。';
}
function hydrate(config) {
  saved = config; dirty = false; revision++;
  for (const field of ['provider','model','voice','baseUrl']) $(field).value = config[field];
  $('apiKey').value = ''; $('secretId').value='';$('secretKey').value=''; $('clear-key').checked = false;
  $('key-state').textContent = config.hasApiKey ? '已保存凭据。留空可保留同一服务的凭据；变更 SecretId 需填写新 SecretKey。' : '尚未配置密钥';
  $('preview').disabled = micActive || !config.hasApiKey; renderProvider();
}
$('provider').addEventListener('change',()=>{
  const provider=$('provider').value;
  $('model').value=provider==='tencent'?'1':provider==='doubao'?'seed-tts-2.0':'';
  $('voice').value=provider==='tencent'?'501001':provider==='doubao'?'zh_female_vv_uranus_bigtts':'';
  $('baseUrl').value='';for(const key of ['apiKey','secretId','secretKey'])$(key).value='';$('clear-key').checked=false;
  dirty=true;revision++;$('audio').pause();$('audio').hidden=true;
  $('key-state').textContent='切换服务后请填写该服务的凭据。';$('preview').disabled=true;renderProvider();
});
form.addEventListener('input',()=>{ dirty = true; revision++; $('audio').pause(); $('audio').hidden = true; $('preview').disabled = true; status('有未保存的修改，请先保存。'); });
form.addEventListener('submit',async event=>{
  event.preventDefault(); $('save').disabled = true;const at=revision;
  try {
    const config = Object.fromEntries(['provider','model','voice','baseUrl','apiKey'].map(k=>[k,$(k).value.trim()]));
    if(config.provider==='tencent'){config.secretId=$('secretId').value.trim();config.secretKey=$('secretKey').value.trim();}
    config.clearApiKey = $('clear-key').checked;
    const result=await (await request('/api/tts',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(config)})).json();
    if(at!==revision){status('已保存提交时的配置；当前修改尚未保存。');return;}hydrate(result);
    status(saved.hasApiKey ? '设置已保存。可生成试听验证；支持语音设置的新会话将在下次启动时使用此配置。' : '设置已保存，请填入服务凭据后再试听。');
  } catch { status('保存失败，请检查配置格式。'); }
  finally { $('save').disabled = false; }
});
$('preview').addEventListener('click',async()=>{
  const startedAt = revision; $('preview').disabled = true; status('正在生成试听…');
  try {
    const blob = await (await request('/api/tts/preview',{method:'POST'})).blob();
    if (startedAt !== revision) { status('设置已修改，请保存后重新试听。'); return; }
    if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = URL.createObjectURL(blob);
    $('audio').src = audioUrl; $('audio').hidden = false; status('试听已生成，请点击播放。');
  } catch { status('试听失败，请检查已保存的 API、模型权限、音色和额度。'); }
  finally { $('preview').disabled = micActive || dirty || !saved?.hasApiKey; }
});
addEventListener('pagehide',()=>{ $('audio').pause(); if(audioUrl) URL.revokeObjectURL(audioUrl); });
try { hydrate(await (await request('/api/tts')).json()); status('请选择服务并填写自己的 API。'); }
catch { form.querySelectorAll('input,select,button').forEach(el=>el.disabled=true); status('无法读取设置，请使用本机启动命令重新打开设置页。'); }

addEventListener('microphone-state',event=>{micActive=event.detail.recording;$('preview').disabled=micActive||dirty||!saved?.hasApiKey;});
