import { readFile, mkdir, open, rename, unlink, lstat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { DoubaoTtsProvider } from '../adapters/doubao-tts.js';
import { CompatibleTtsProvider } from '../adapters/compatible-tts.js';
import { TencentTtsProvider } from '../adapters/tencent-tts.js';
import { validateTencentCredentials,retainTencentCredentials,redactCredentials } from './tencent-credentials.js';
export const defaults = { provider: 'tencent', model: '1', voice: '501001', baseUrl: '' };
const fail = () => { throw new Error('tts_settings_invalid'); };
export function validateConfig(value) {
  if(value?.provider!=='tencent')return validateLegacy(value);
  if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['provider','model','voice','baseUrl','apiKey','secretId','secretKey'].includes(k))||
    value.model!=='1' || value.baseUrl!=='' || typeof value.voice!=='string' || !/^\d{1,9}$/.test(value.voice) || Number(value.voice)<1)fail();
  let credentials;try{credentials=validateTencentCredentials(value);}catch{fail();}
  return {provider:'tencent',model:value.model,voice:value.voice,baseUrl:'',apiKey:'',...credentials};
}
function validateLegacy(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some(k => !['provider','model','voice','baseUrl','apiKey'].includes(k)) ||
      !['doubao','compatible'].includes(value.provider) ||
      !['model','voice'].every(k => typeof value[k] === 'string' && /^[\w./:-]{1,128}$/.test(value[k])) ||
      typeof value.baseUrl !== 'string' || typeof value.apiKey !== 'string' ||
      value.apiKey.length > 4096 || /[\x00-\x20\x7f]/.test(value.apiKey)) fail();
  if (value.provider === 'doubao') {
    if (value.model !== 'seed-tts-2.0' || value.baseUrl !== '' || !/^[\w-]+$/.test(value.voice)) fail();
  } else {
    let url; try { url = new URL(value.baseUrl); } catch { fail(); }
    if (!((url.protocol === 'https:' || (url.protocol === 'http:' && ['127.0.0.1','localhost','[::1]'].includes(url.hostname)))) ||
        url.username || url.password || url.search || url.hash || value.baseUrl.length > 2048 ||
        !/^\/(?:[a-zA-Z0-9_-]+\/?)*$/.test(url.pathname)) fail();
  }
  return { provider: value.provider, model: value.model, voice: value.voice,
    baseUrl: value.provider === 'compatible' ? value.baseUrl.replace(/\/+$/, '') : '', apiKey: value.apiKey };
}
export function publicConfig(config) { return redactCredentials(config); }
export async function loadConfig(path) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.isSymbolicLink() || info.size > 16384 || (info.mode & 0o077)) fail();
    return validateConfig(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return { ...defaults, apiKey: '', secretId:'',secretKey:'' };
    throw new Error('tts_settings_unavailable');
  }
}
export async function saveConfig(path, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) ||
      Object.keys(input).some(k => !['provider','model','voice','baseUrl','apiKey','clearApiKey','secretId','secretKey'].includes(k)) ||
      (input.clearApiKey !== undefined && typeof input.clearApiKey !== 'boolean')) fail();
  const prior = await loadConfig(path);
  const candidate = validateConfig({ provider: input.provider, model: input.model, voice: input.voice,
    baseUrl: input.baseUrl, apiKey: input.apiKey ?? '', ...(input.provider==='tencent'?{secretId:input.secretId??'',secretKey:input.secretKey??''}:{}) });
  if(candidate.provider==='tencent')retainTencentCredentials(candidate,prior,input);
  else if (input.clearApiKey) candidate.apiKey = '';
  else if (!candidate.apiKey && candidate.provider === prior.provider && candidate.baseUrl === prior.baseUrl) candidate.apiKey = prior.apiKey;
  const folder = dirname(path); await mkdir(folder, { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`; let file;
  try {
    file = await open(temporary, 'wx', 0o600); await file.writeFile(JSON.stringify(candidate)); await file.sync();
    await file.close(); file = null; await rename(temporary, path);
  } finally { await file?.close(); await unlink(temporary).catch(() => {}); }
  return publicConfig(candidate);
}
export function providerFromConfig(value, { fetchImpl } = {}) {
  const config = validateConfig(value);
  if(config.provider==='tencent'){if(!config.secretId||!config.secretKey)throw new Error('tts_settings_key_required');return new TencentTtsProvider({...config,fetchImpl});}
  if (!config.apiKey) throw new Error('tts_settings_key_required');
  return config.provider === 'doubao' ? new DoubaoTtsProvider({ apiKey: config.apiKey, speaker: config.voice, fetchImpl })
    : new CompatibleTtsProvider({ ...config, fetchImpl });
}
