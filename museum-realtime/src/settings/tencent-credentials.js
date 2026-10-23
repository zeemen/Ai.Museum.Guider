/** Saved Tencent credential pair: never return either component to the renderer. */
export function validateTencentCredentials(value){
  const secretId=value.secretId??'',secretKey=value.secretKey??'';
  if(typeof secretId!=='string'||(secretId&&!/^[A-Za-z0-9]{1,256}$/.test(secretId))||typeof secretKey!=='string'||secretKey.length>4096||/[\x00-\x20\x7f]/.test(secretKey)||value.apiKey)throw Error('speech_settings_invalid');
  return {secretId,secretKey};
}
export function retainTencentCredentials(candidate,prior,input){
  if(input.clearApiKey){candidate.secretId='';candidate.secretKey='';return;}
  if(prior.provider!=='tencent')return;
  if(!candidate.secretId)candidate.secretId=prior.secretId;
  if(!candidate.secretKey&&candidate.secretId===prior.secretId)candidate.secretKey=prior.secretKey;
}
export function redactCredentials(config){
  const {apiKey,secretId,secretKey,...safe}=config;
  return {...safe,hasApiKey:config.provider==='tencent'?Boolean(secretId&&secretKey):Boolean(apiKey),
    ...(config.provider==='tencent'?{hasSecretId:Boolean(secretId),hasSecretKey:Boolean(secretKey)}:{})};
}
