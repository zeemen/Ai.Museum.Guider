import {startBrowserVoice} from './browser-voice.js';
import { WebAudioPlayer } from './web-audio.js';
import { HtmlVideoPresenter } from './html-video.js';
import { checkHostEvent } from './host-protocol.js';

/** Starts one capability-scoped host page. Optional voice input is delegated to the authenticated coordinator. */
export async function startBrowserHost({ token, container, status, fetchImpl = globalThis.fetch,
  voicePanel = null, presenter = null, audioPlayer = null, audioButton = null, audioStatus = null, origin = globalThis.location.origin } = {}) {
  if (!/^[0-9a-f]{64}$/.test(token ?? '')) throw new Error('host_authentication_required');
  const clientId = crypto.randomUUID();
  const abort = new AbortController();
  const headers = { Authorization: `Bearer ${token}`, 'X-Host-Client': clientId };
  const request = (path, options = {}) => fetchImpl(origin + path, { ...options, headers: { ...headers, ...options.headers },
    signal: options.signal ? AbortSignal.any([abort.signal,options.signal]) : abort.signal, redirect: 'error', cache: 'no-store' });
  const schemas = await (await request('/host/schema')).json();
  const readyResponse = await request('/host/config');
  if (!readyResponse.ok) throw new Error('host_connection_rejected');
  const ready = checkHostEvent(await readyResponse.json(), schemas);
  if (ready.type !== 'ui.host_ready') throw new Error('host_invalid_bootstrap');
  const expected = { session_id: ready.session_id, trace_id: ready.trace_id };
  const seenSeq = new Map([[ready.turn_id, ready.seq]]);
  const receipts = new Map();
  let active = null;
  let closed = false;
  let closeVoice=null;
  const text = (value) => { if (status) status.textContent = value; };
  const audio = audioPlayer ?? new WebAudioPlayer({onStopped:({turnId}={})=>{closeVoice?.stopOutput(turnId);if(!closed)audioText('声音已停止');}});
  const audioText = value => { if(audioStatus)audioStatus.textContent=value; };
  closeVoice=voicePanel&&ready.payload.voice_enabled?startBrowserVoice({panel:voicePanel,request,schemas,expected,audioReady:audio.ready}):null;
  const enableAudio = async()=>{
    try{await audio.enable();closeVoice?.setAudioReady(true);audioText('声音已启用');if(audioButton)audioButton.disabled=true;}
    catch{closeVoice?.setAudioReady(false);audioText('声音无法启用，请检查浏览器音频权限');}
    if(audioButton&&!closed)audioButton.disabled=audio.ready;
  };
  audioButton?.addEventListener('click',enableAudio);if(audioButton)audioButton.disabled=audio.ready;
  const video = presenter ?? new HtmlVideoPresenter({ container, onStopped: () => text('画面已停止') });
  async function acknowledge(event, type, payload) {
    const id = crypto.randomUUID().replaceAll('-', '');
    const reply = { event_id: `EVT-${id.slice(0, 8)}-${parseInt(id.slice(-4), 16) % 10000}`,
      ...expected, turn_id: event.turn_id, seq: event.payload.reply_seq, type, source: 'avatar',
      ts: new Date().toISOString(), payload };
    reply.event_id = `EVT-${id.slice(0, 8)}-${String(parseInt(id.slice(-4), 16) % 10000).padStart(4, '0')}`;
    checkHostEvent(reply, schemas, expected);
    const result = await request('/host/ack', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(reply) });
    if (!result.ok && result.status !== 410) throw new Error('host_ack_rejected');
    return reply;
  }
  async function handle(event) {
    const p = event.payload;
    const base = { request_id: p.request_id, generation: p.generation };
    try {
      if(event.type==='ui.voice_update'){closeVoice?.update(event);return;}
      if(event.type.startsWith('audio.')) {
        if(event.type==='audio.probe'){
          closeVoice?.setAudioReady(audio.ready);if(!audio.ready && audioButton)audioButton.disabled=false;
          return await acknowledge(event,'audio.health',{...base,...audio.probe({generation:p.generation,turnId:event.turn_id,leaseMs:p.lease_ms})});
        }
        if(event.type==='audio.chunk'){
          const binary=atob(p.bytes_base64);const bytes=Uint8Array.from(binary,c=>c.charCodeAt(0));
          await audio.write({generation:p.generation,turnId:event.turn_id,index:p.index,bytes,leaseMs:p.lease_ms});
          audioText('正在播放讲解');closeVoice?.showSegment(event.turn_id,p.segment_id);
          const elapsed=p.index===0?closeVoice?.firstOutput(event.turn_id):null;
          return await acknowledge(event,'audio.played',{...base,...(elapsed!==null&&elapsed!==undefined?{recording_stop_to_output_ms:elapsed}:{})});
        }
        if(event.type==='audio.drain'){
          await audio.drain({generation:p.generation});audioText('本轮语音已播完');return await acknowledge(event,'audio.drained',base);
        }
        if(event.type==='audio.stop'){
          const result=await audio.stop({generation:p.generation});if(result.stale)throw new Error('audio_stale');
          closeVoice?.stopOutput(event.turn_id);audioText('声音已停止');return await acknowledge(event,'audio.stopped',base);
        }
      }
      if (event.type === 'avatar.present') {
        active?.controller.abort();
        const current = { generation: p.generation, turnId: event.turn_id, controller: new AbortController(),
          expires: performance.now() + p.lease_ms, state: 'loading' };
        active = current;
        text('正在准备画面');
        const binary = atob(p.asset.bytes_base64);
        const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
        const shown = await video.present({ asset: { bytes, mimeType: p.asset.mime_type, sha256: p.asset.sha256 },
          generation: p.generation, turnId: event.turn_id, signal: current.controller.signal,
          isCurrent: () => !closed && active === current && performance.now() < current.expires });
        current.state = 'displayed';
        text('讲解画面已就绪');
        return await acknowledge(event, 'avatar.displayed', { ...base, width: shown.width, height: shown.height });
      }
      if (event.type === 'avatar.stop') {
        const same = active?.generation === p.generation;
        if (same) { active.controller.abort(); active = null; }
        const stopped = await video.stop({ generation: p.generation });
        if (stopped.stale) return await acknowledge(event, 'avatar.failed', { ...base, code: 'stale' });
        text('已停止，等待下一轮');
        return await acknowledge(event, 'avatar.stopped', base);
      }
      if (event.type === 'avatar.probe') {
        let state = 'stopped';
        if (active?.generation === p.generation && active.turnId === event.turn_id) {
          if (performance.now() >= active.expires) {
            active.controller.abort();
            await video.stop({ generation: active.generation });
            active.state = 'stopped';
          } else active.expires = performance.now() + p.lease_ms;
          state = active.state === 'displayed' && !video.active ? 'stopped' : active.state;
        }
        return await acknowledge(event, 'avatar.health', { ...base, state });
      }
      throw new Error('host_unsupported_message');
    } catch {
      if(event.type.startsWith('audio.')) {
        closeVoice?.stopOutput(event.turn_id);audioText(audio.closedGeneration >= p.generation ? '声音已停止' : '声音未播放或已停止');return await acknowledge(event,'audio.failed',{...base,code:'audio_failed'});
      }
      if (event.type === 'avatar.present' && active?.generation === p.generation) active.state = 'stopped';
      if (!active || active.generation === p.generation) text('视频未显示或已停止');
      return await acknowledge(event, 'avatar.failed', { ...base, code: 'video_failed' });
    }
  }
  async function loop() {
    try {
      while (!closed) {
        const response = await request('/host/poll');
        if (response.status === 204) continue;
        if (!response.ok) throw new Error('host_poll_failed');
        const event = checkHostEvent(await response.json(), schemas, expected);
        if (!['ui.voice_update','avatar.present', 'avatar.stop', 'avatar.probe','audio.chunk','audio.drain','audio.stop','audio.probe'].includes(event.type)) throw new Error('host_invalid_command');
        const key = event.payload.request_id;
        const serialized = JSON.stringify(event);
        if (receipts.has(key)) {
          if (receipts.get(key).serialized !== serialized) throw new Error('host_request_reused');
          continue; // Poll delivery never retries; duplicate input cannot replay display.
        }
        if (event.seq <= (seenSeq.get(event.turn_id) ?? -1) || receipts.size >= 1024) throw new Error('host_replay_or_capacity');
        seenSeq.set(event.turn_id, event.seq);
        if (!['ui.voice_update','avatar.probe','audio.probe','audio.chunk'].includes(event.type)) receipts.set(key, { serialized });
        void handle(event).catch(() => close());
      }
    } catch { close(); }
  }
  function close() {
    if (closed) return;
    closed = true;
    closeVoice?.();abort.abort();
    active?.controller.abort();
    video.destroy();audio.destroy();audioButton?.removeEventListener('click',enableAudio);if(audioButton)audioButton.disabled=true;audioText('连接已关闭，声音已停止');
    text('连接已关闭，请从本机启动入口重新打开导览');
  }
  text('已连接，可以开始导览');
  const completion = loop();
  return { close, completion };
}
