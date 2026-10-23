import { createInterface } from 'node:readline';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLocalSession } from './session.js';

export const usage = `本机导览联调（可选浏览器语音提问与语音输出）
用法：npm run local -- --manifest <目录.json> --media-root <素材目录> --mock-agent
或：npm run local -- --manifest <目录.json> --media-root <素材目录> --agent-origin <origin> --session-id <Resolver会话>
可选：--asr-config <ASR设置文件> 启用浏览器语音提问。
可选：--tts-config <TTS设置文件> 使用保存的语音服务，需先在浏览器点击“启用声音”。
HTTP 凭据只从环境变量 MUSEUM_AGENT_API_KEY 读取。
打开启动时显示的本机 URL，待浏览器显示“已连接”后输入问题。
命令：/status  /interrupt  /recover  /quit
浏览器 URL 包含临时会话凭据，请仅在本机使用。`;

export function parseOptions(args, env = process.env) {
  const values = {};
  const options = new Map([['--manifest', 'manifestPath'], ['--media-root', 'mediaRoot'],
    ['--agent-origin', 'agentOrigin'], ['--session-id', 'sessionId'], ['--tts-config','ttsConfigPath'],['--asr-config','asrConfigPath']]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--help') return { help: true };
    const key = arg === '--mock-agent' ? 'mockAgent' : options.get(arg);
    if (!key || Object.hasOwn(values, key)) throw new Error('local_invalid_options');
    if (key === 'mockAgent') values[key] = true;
    else {
      const value = args[++i];
      if (!value || value.startsWith('--')) throw new Error('local_invalid_options');
      values[key] = value;
    }
  }
  if (!values.manifestPath || !values.mediaRoot) throw new Error('local_paths_required');
  return { ...values, browserAudio:Boolean(values.ttsConfigPath), apiKey: env.MUSEUM_AGENT_API_KEY };
}

const safeText = text => String(text).replace(/[\x00-\x1f\x7f-\x9f]/g, ' ');
const knownCodes = new Set(['local_asr_configuration_required','asr_settings_key_required','asr_settings_unavailable','asr_request_failed','local_tts_configuration_required','tts_settings_key_required','tts_settings_unavailable','tts_request_failed','tts_stop_failed','local_agent_mode_required', 'local_resolver_session_required',
  'local_invalid_options', 'local_paths_required', 'clip_default_unavailable', 'clip_not_approved',
  'clip_hash_mismatch', 'clip_semantic_mismatch', 'clip_file_unavailable', 'clip_invalid_catalogue',
  'clip_catalogue_unavailable', 'agent_invalid_endpoint', 'agent_invalid_configuration',
  'conversation_busy', 'conversation_closed', 'conversation_recovering', 'conversation_not_recoverable',
  'agent_request_failed', 'avatar_request_failed', 'avatar_stop_failed', 'avatar_reset_failed']);
const safeCode = error => knownCodes.has(error?.message) ? error.message : 'local_operation_failed';

export async function runLocalGuide({ args = process.argv.slice(2), env = process.env,
  input = process.stdin, output = process.stdout, signals = process } = {}) {
  const write = text => output.write(text + '\n');
  let session;
  try {
    const options = parseOptions(args, env);
    if (options.help) { write(usage); return 0; }
    session = await createLocalSession(options);
  } catch (error) {
    write(`启动失败：${safeCode(error)}。请检查 Agent/ASR/TTS 配置、Resolver 会话及已审核素材。`);
    return 1;
  }
  const { runtime, host, url, mode, ttsMode, asrMode } = session;
  write(`本机联调已启动，Agent=${mode}；ASR=${asrMode}，TTS=${ttsMode}。${ttsMode==='mock' ? '无语音输出。' : '请先点击浏览器中的启用声音。'}`);
  write(`浏览器地址：${url}`);
  write(asrMode==='browser'?'请在浏览器点击开始说话；终端支持 /status /interrupt /recover /quit。':'连接浏览器后直接输入问题；/status /interrupt /recover /quit。');
  const lines = createInterface({ input, terminal: false });
  let active = null;
  const controls=new Set();
  const control=fn=>{const pending=Promise.resolve().then(fn);controls.add(pending);pending.then(()=>controls.delete(pending),()=>controls.delete(pending));return pending;};
  let finishing = null;
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  const off = runtime.on(event => {
    if (event.type === 'agent.response') {
      write(`回答：${safeText(event.payload.speech_plan.segments.map(s => s.text).join(''))}`);
    }
  });
  const shutdown = () => {
    if (finishing) return finishing;
    finishing = Promise.resolve().then(async () => {
      let code = 0;
      try { await Promise.allSettled([...controls]); await session.close(); }
      catch { code = 1; write('关闭未获停播确认；宿主资源已执行释放，请检查浏览器。'); }
      finally {
        off(); lines.close();
        signals.removeListener('SIGINT', shutdown); signals.removeListener('SIGTERM', shutdown);
        write('本机会话已关闭。'); finish(code);
      }
    });
    return finishing;
  };
  signals.on('SIGINT', shutdown); signals.on('SIGTERM', shutdown);
  lines.on('close', shutdown);
  lines.on('line', line => {
    void (async () => {
      if (finishing) return;
      const text = line.trim();
      if (!text) return;
      if (text === '/quit') { await shutdown(); return; }
      if (text === '/status') { write(`状态：${runtime.state}；轮次：${runtime.turnId}；浏览器：${host.client ? '已建立通道（播放健康由心跳确认）' : '未连接'}`); return; }
      if (text === '/interrupt') {
        await control(async()=>{
        if(asrMode==='browser'){await runtime.cancelTurn();write('已停止当前识别或回答；正在录音时请在浏览器取消。');return;}
        const result = await runtime.interrupt();
        if (result.ok) { runtime.resumeListening(); write('已打断，等待新问题。'); }
        else write('当前没有可打断的回答。');
        });return;
      }
      if (text === '/recover') { await control(async()=>{await runtime.recover(); write('已恢复监听，请输入新问题。');}); return; }
      if (text.startsWith('/')) { write('未知命令，请使用 /status /interrupt /recover /quit。'); return; }
      if (Buffer.byteLength(text, 'utf8') > 4096) { write('问题过长，请缩短后重试。'); return; }
      if(asrMode==='browser'){write('请在浏览器点击开始说话；终端仍支持状态、打断与退出命令。');return;}
      if (active) { write('上一轮尚未结束，可先输入 /interrupt。'); return; }
      if (!host.client) { write('请先打开本机浏览器地址并等待连接完成。'); return; }
      if(ttsMode==='browser' && !await host.checkAudioReady(runtime.turnId)){write('请先在浏览器点击启用声音，再输入问题。');return;}
      if(active || finishing)return;
      active = runtime.handleUtterance({ final: text });
      try { const result = await active; write(result.interrupted ? '本轮已取消。' : '本轮完成，等待新问题。'); }
      finally { active = null; }
    })().catch(error => write(`操作失败：${safeCode(error)}。故障可尝试 /recover，断线请 /quit 后重新启动。`));
  });
  return done;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runLocalGuide();
}
