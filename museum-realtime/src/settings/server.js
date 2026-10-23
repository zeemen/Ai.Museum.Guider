import http from 'node:http';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig, saveConfig, publicConfig, providerFromConfig } from './tts-config.js';
import * as asrConfig from './asr-config.js';
import { wavHeader } from '../local/doubao-probe.js';
export const defaultConfigPath = join(homedir(), '.config', 'museum-guide', 'tts.json');
export async function startTtsSettings({ configPath = defaultConfigPath, fetchImpl, asrConfigPath = join(homedir(), '.config', 'museum-guide', 'asr.json') } = {}) {
  await loadConfig(configPath);
  await asrConfig.loadConfig(asrConfigPath);
  const token = randomBytes(32).toString('hex'); let origin; let preview = null; let saves = Promise.resolve(); let closing; let recognition = null;
  const resources = new Map([['/', ['index.html','text/html; charset=utf-8']], ['/settings.js',['settings.js','text/javascript']],
    ['/asr-settings.js',['asr-settings.js','text/javascript']], ['/settings.css',['settings.css','text/css']],['/microphone-check.js',['microphone-check.js','text/javascript']],
    ['/src/presenters/microphone.js',['../presenters/microphone.js','text/javascript']],
    ['/src/presenters/pcm-capture-worklet.js',['../presenters/pcm-capture-worklet.js','text/javascript']]]);
  const reply = (res, status, body, type = 'application/json') => {
    if (res.destroyed || res.writableEnded) return;
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; media-src blob:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'" });
    res.end(Buffer.isBuffer(body) || typeof body === 'string' ? body : JSON.stringify(body));
  };
  const server = http.createServer((req,res) => { void (async () => {
    if (req.headers.host !== new URL(origin).host || (req.headers.origin && req.headers.origin !== origin) ||
        (req.headers['sec-fetch-site'] && !['same-origin','none'].includes(req.headers['sec-fetch-site']))) return reply(res,403,{});
    if (req.method === 'GET' && resources.has(req.url)) {
      const [file,type] = resources.get(req.url); return reply(res,200,await readFile(new URL(file,import.meta.url)),type);
    }
    if (req.method === 'GET' && req.url === '/favicon.ico') return reply(res,204,'');
    const auth = req.headers.authorization ?? ''; const supplied = Buffer.from(auth.slice(7));
    if (!auth.startsWith('Bearer ') || supplied.length !== token.length || !timingSafeEqual(supplied,Buffer.from(token))) return reply(res,401,{});
    if (req.method === 'GET' && req.url === '/api/asr') {
      await saves; return reply(res,200,asrConfig.publicConfig(await asrConfig.loadConfig(asrConfigPath)));
    }
    if (req.method === 'PUT' && req.url === '/api/asr') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(res,415,{});
      const chunks=[];let size=0;
      for await(const chunk of req){if((size+=chunk.length)>16384)return reply(res,413,{});chunks.push(chunk);}
      let input;try{input=JSON.parse(Buffer.concat(chunks).toString('utf8'));}catch{return reply(res,400,{});}
      const operation=saves.then(()=>asrConfig.saveConfig(asrConfigPath,input));saves=operation.catch(()=>{});
      try{return reply(res,200,await operation);}catch{return reply(res,400,{error:'无法保存识别服务设置'});}
    }
    if (req.method === 'POST' && req.url === '/api/asr/transcribe') {
      if(req.headers['content-type']?.split(';')[0] !== 'application/octet-stream')return reply(res,415,{});
      if(recognition)return reply(res,409,{error:'正在识别，请稍候'});
      const controller=new AbortController();recognition=controller;
      const abort=()=>{if(!res.writableEnded)controller.abort();};res.on('close',abort);
      const timer=setTimeout(()=>{controller.abort();req.destroy();},20000);
      try{
        const chunks=[];let size=0;
        for await(const chunk of req){if((size+=chunk.length)>480000)return reply(res,413,{});chunks.push(chunk);}
        clearTimeout(timer);
        if(!size||size%2)return reply(res,400,{});
        await saves;const provider=asrConfig.providerFromConfig(await asrConfig.loadConfig(asrConfigPath),{fetchImpl});
        const pcm=Buffer.concat(chunks);
        const frames=(async function*(){for(let offset=0;offset<pcm.length;offset+=64000)yield pcm.subarray(offset,offset+64000);})();
        for await(const result of provider.transcribe({audio:{format:'pcm_s16le',sampleRate:16000,channels:1,frames},signal:controller.signal})){
          if(result.type==='final')return reply(res,200,{text:result.text});
        }
        throw new Error('missing_final');
      }catch{return reply(res,400,{error:'识别失败，请检查已保存的模型、API 和额度'});}
      finally{clearTimeout(timer);res.removeListener('close',abort);if(recognition===controller)recognition=null;}
    }
    if (req.method === 'GET' && req.url === '/api/tts') {
      await saves; return reply(res,200,publicConfig(await loadConfig(configPath)));
    }
    if (req.method === 'PUT' && req.url === '/api/tts') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return reply(res,415,{});
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; if (size > 16384) return reply(res,413,{}); chunks.push(chunk); }
      let input; try { input = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reply(res,400,{ error: '配置格式不正确' }); }
      const operation = saves.then(() => saveConfig(configPath,input)); saves = operation.catch(() => {});
      try { return reply(res,200,await operation); } catch { return reply(res,400,{ error: '无法保存，请检查服务、模型、地址和密钥格式' }); }
    }
    if (req.method === 'POST' && req.url === '/api/tts/preview') {
      if (preview) return reply(res,409,{error:'试听正在生成，请稍候'});
      const controller = new AbortController(); preview = controller;
      const abort = () => { if (!res.writableEnded) controller.abort(); }; res.on('close',abort);
      try {
        await saves; const config = await loadConfig(configPath); const provider = providerFromConfig(config,{fetchImpl});
        const parts = []; let bytes = 0;
        for await (const pcm of provider.synthesize({ segment:{text:'您好，欢迎来到展厅。'},format:'pcm_s16le',sampleRate:24000,channels:1,signal:controller.signal })) {
          bytes += pcm.length; if (bytes > 2880000) throw new Error('limit'); parts.push(Buffer.from(pcm));
        }
        return reply(res,200,Buffer.concat([wavHeader(bytes),...parts]),'audio/wav');
      } catch { return reply(res,400,{error:'试听失败，请检查已保存的 API、模型权限、音色和额度'}); }
      finally { res.removeListener('close',abort); if (preview === controller) preview = null; }
    }
    reply(res,404,{});
  })().catch(() => reply(res,400,{error:'操作未完成，请检查本机配置'})); });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  origin = `http://127.0.0.1:${server.address().port}`;
  return { url: `${origin}/#token=${token}`, configPath, close() {
    closing ??= Promise.resolve().then(async () => { preview?.abort(); recognition?.abort(); await saves; server.closeAllConnections(); await new Promise(r=>server.close(r)); });
    return closing;
  } };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startTtsSettings();
  process.stdout.write(`TTS 服务设置：${app.url}\n配置保存于本机，地址含临时访问凭据，请勿分享。\n`);
  const close = () => { void app.close().then(()=>{ process.removeListener('SIGINT',close); process.removeListener('SIGTERM',close); }); };
  process.on('SIGINT',close); process.on('SIGTERM',close);
}
