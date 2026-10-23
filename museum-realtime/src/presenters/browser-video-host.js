/** Local-only, single-renderer capability bridge. Bytes can only originate in a trusted presenter call. */
import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkHostEvent } from './host-protocol.js';

const envelope = JSON.parse(readFileSync(new URL('../../contracts/event-envelope.schema.json', import.meta.url)));
const payloads = JSON.parse(readFileSync(new URL('../../avatar/host-messages.schema.json', import.meta.url))).definitions;
const schemas = { envelope, payloads };
const files = new Map([
  ...['voice-presentation','browser-voice','microphone','pcm-capture-worklet'].map(name=>[`/src/presenters/${name}.js`,new URL(`./${name}.js`,import.meta.url)]),
  ['/src/presenters/browser-host-client.js', new URL('./browser-host-client.js', import.meta.url)],
  ['/src/presenters/web-audio.js', new URL('./web-audio.js', import.meta.url)],
  ['/src/presenters/html-video.js', new URL('./html-video.js', import.meta.url)],
  ['/src/presenters/host-protocol.js', new URL('./host-protocol.js', import.meta.url)],
  ['/src/contract/validate.js', new URL('../contract/validate.js', import.meta.url)],
]);
const page = readFileSync(new URL('./visitor-ui/index.html', import.meta.url), 'utf8');
const boot = `import {startBrowserHost} from '/src/presenters/browser-host-client.js';
const token=new URLSearchParams(location.hash.slice(1)).get('token');history.replaceState(null,'',location.pathname);
if(location.pathname==='/preview'){
 document.querySelector('#status').textContent='界面预览 · 未连接导览服务';
 document.querySelector('#voice-panel').hidden=false;
 document.querySelector('#voice-phase').textContent='界面预览';
 document.querySelector('#voice-status').textContent='预览模式：语音操作暂不可用。正式会话中可开始提问。';
 document.querySelectorAll('button').forEach(button=>button.disabled=true);
}else startBrowserHost({token,container:document.querySelector('#avatar-stage'),status:document.querySelector('#status'),audioButton:document.querySelector('#enable-audio'),audioStatus:document.querySelector('#audio-status'),voicePanel:document.querySelector('#voice-panel')})
.then(host=>{addEventListener('pagehide',()=>host.close(),{once:true});})
.catch(()=>{document.querySelector('#status').textContent='连接失败，请从本机启动入口重新打开导览';});`;
const css = readFileSync(new URL('./visitor-ui/style.css', import.meta.url), 'utf8');

export class BrowserVideoHost {
  #token = randomBytes(32).toString('hex');
  constructor({ sessionId, traceId, makeExchange, onVoiceStart = null, onVoiceInput = null, onVoiceCancel = null, onFault = () => {}, timeoutMs = 3000,
    probeEveryMs = 100, leaseMs = 1000, maxAssetBytes = 64 * 1024 * 1024 } = {}) {
    if (typeof sessionId !== 'string' || !sessionId || typeof traceId !== 'string' || !traceId ||
        typeof makeExchange !== 'function' || typeof onFault !== 'function' ||
        !Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 10000 ||
        !Number.isInteger(leaseMs) || leaseMs < 100 || leaseMs > 2000 ||
        !Number.isInteger(probeEveryMs) || probeEveryMs < 20 || probeEveryMs * 3 > leaseMs ||
        !Number.isInteger(maxAssetBytes) || maxAssetBytes < 1 || maxAssetBytes > 64 * 1024 * 1024) {
      throw new Error('host_invalid_configuration');
    }
    Object.assign(this, { onVoiceStart,onVoiceInput,onVoiceCancel,makeExchange, onFault, timeoutMs, probeEveryMs, leaseMs, maxAssetBytes });
    this.expected = { session_id: sessionId, trace_id: traceId };
    this.voiceGeneration=0;
    this.cancelledReplies = new Map();
    this.pending = new Map(); this.queue = []; this.active = null; this.closed = false;
    this.server = http.createServer((req, res) => { void this.#route(req, res).catch(() => this.#reply(res, 400)); });
    this.ready = new Promise((resolve, reject) => {
      this.server.once('error', reject);
      this.server.listen(0, '127.0.0.1', () => {
        this.origin = `http://127.0.0.1:${this.server.address().port}`;
        resolve({ url: `${this.origin}/#token=${this.#token}` });
      });
    });
  }

  #reply(res, status, body, type = 'application/json') {
    if (res.writableEnded || res.destroyed) return;
    res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; media-src blob:; connect-src 'self'; frame-ancestors 'none'" });
    res.end(body === undefined ? undefined : (typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)));
  }

  #exchange(type, turnId, payload, expectReply = true) {
    const result = this.makeExchange({ type, turnId, payload, expectReply });
    const event = checkHostEvent(result.envelope, schemas, this.expected);
    if (event.type !== type || event.turn_id !== turnId) throw new Error('host_invalid_allocator');
    if (expectReply && event.payload.reply_seq !== result.responseSeq) throw new Error('host_invalid_allocator');
    return result;
  }

  async #route(req, res) {
    if (req.headers.host !== new URL(this.origin).host || (req.headers.origin && req.headers.origin !== this.origin) ||
        (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) return this.#reply(res, 403);
    if (req.method === 'GET' && ['/', '/preview'].includes(req.url)) return this.#reply(res, 200, page, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/host-page.js') return this.#reply(res, 200, boot, 'text/javascript');
    if (req.method === 'GET' && req.url === '/host.css') return this.#reply(res, 200, css, 'text/css');
    if (req.method === 'GET' && req.url === '/guide-draft.png') return this.#reply(res, 200, readFileSync(new URL('./visitor-ui/guide-draft.png', import.meta.url)), 'image/png');
    if (req.method === 'GET' && req.url === '/favicon.ico') return this.#reply(res, 204);
    if (req.method === 'GET' && files.has(req.url)) return this.#reply(res, 200, readFileSync(files.get(req.url)), 'text/javascript');
    const token = Buffer.from((req.headers.authorization ?? '').replace(/^Bearer /, ''));
    const valid = token.length === 64 && timingSafeEqual(token, Buffer.from(this.#token));
    if (!valid || !req.headers.authorization?.startsWith('Bearer ')) return this.#reply(res, 401);
    const client = req.headers['x-host-client'];
    if (typeof client !== 'string' || !/^[a-zA-Z0-9-]{1,100}$/.test(client)) return this.#reply(res, 400);
    if (this.client && client !== this.client) return this.#reply(res, 409);
    this.client = client;
    if (req.method === 'GET' && req.url === '/host/schema') return this.#reply(res, 200, schemas);
    if (req.method === 'GET' && req.url === '/host/config') {
      this.bootstrap ??= this.#exchange('ui.host_ready', 0, { protocol: 'museum-host/0.1', voice_enabled:typeof this.onVoiceInput==='function' }, false).envelope;
      return this.#reply(res, 200, this.bootstrap);
    }
    if (req.method === 'POST' && req.url === '/host/voice/start') {
      if(this.closed || !this.onVoiceInput)return this.#reply(res,409);
      if(this.voiceBusy || this.voiceTicket)return this.#reply(res,409);
      this.voiceBusy=true;
      try{
        const inputTurnId=await this.onVoiceStart?.();
        if(this.closed)throw new Error('closed');
        const exchange=this.#exchange('microphone.capture',0,{request_id:randomUUID(),generation:++this.voiceGeneration,...(Number.isSafeInteger(inputTurnId)?{input_turn_id:inputTurnId}:{})});
        this.voiceTicket=exchange;
        this.voiceTimer=setTimeout(()=>{this.voiceTicket=null;},30000);
        return this.#reply(res,200,exchange.envelope);
      }finally{this.voiceBusy=false;}
    }
    if (req.method === 'POST' && req.url === '/host/voice') {
      if(req.headers['content-type']?.split(';')[0]!=='application/json')return this.#reply(res,415);
      if(this.voiceBusy || !this.voiceTicket)return this.#reply(res,409);
      this.voiceBusy=true;const ticket=this.voiceTicket;this.voiceTicket=null;clearTimeout(this.voiceTimer);
      const controller=new AbortController();this.voiceController=controller;
      const abort=()=>{if(!res.writableEnded){controller.abort();void this.onVoiceCancel?.();}};res.on('close',abort);
      const timer=setTimeout(()=>{controller.abort();req.destroy();},20000);
      try{
        let size=0;const chunks=[];
        for await(const chunk of req){if((size+=chunk.length)>650000)return this.#reply(res,413);chunks.push(chunk);}
        clearTimeout(timer);
        const event=checkHostEvent(JSON.parse(Buffer.concat(chunks).toString('utf8')),schemas,this.expected);
        const p=event.payload;const original=ticket.envelope.payload;
        if(event.type!=='microphone.recorded'||event.seq!==ticket.responseSeq||event.turn_id!==0||p.request_id!==original.request_id||p.generation!==original.generation)return this.#reply(res,422);
        let result={text:'',answer:'',ok:false};
        if(!p.cancelled){
          const bytes=Buffer.from(p.bytes_base64,'base64');
          if(!bytes.length||bytes.length>480000||bytes.length%2||bytes.toString('base64')!==p.bytes_base64)return this.#reply(res,422);
          result=await this.onVoiceInput(bytes,controller.signal,{generation:original.generation});
        }
        if(this.closed||controller.signal.aborted)return;
        return this.#reply(res,200,this.#exchange('microphone.result',0,{request_id:p.request_id,generation:p.generation,...result},false).envelope);
      }finally{clearTimeout(timer);res.removeListener('close',abort);this.voiceBusy=false;if(this.voiceController===controller)this.voiceController=null;}
    }
    if (req.method === 'GET' && req.url === '/host/poll') {
      if (this.poll) return this.#reply(res, 409);
      if (this.queue.length) return this.#reply(res, 200, this.queue.shift());
      this.poll = res;
      const timer = setTimeout(() => { if (this.poll === res) { this.poll = null; this.#reply(res, 204); } }, 1000);
      res.on('close', () => { clearTimeout(timer); if (this.poll === res) this.poll = null; });
      return;
    }
    if (req.method === 'POST' && req.url === '/host/ack') {
      if (req.headers['content-type']?.split(';')[0] !== 'application/json') return this.#reply(res, 415);
      const chunks = []; let length = 0;
      for await (const chunk of req) { length += chunk.length; if (length > 8192) return this.#reply(res, 413); chunks.push(chunk); }
      let event;
      try { event = checkHostEvent(JSON.parse(Buffer.concat(chunks).toString('utf8')), schemas, this.expected); }
      catch { return this.#reply(res, 422); }
      const pending = this.pending.get(event.payload.request_id);
      if (!pending) {
        const retired=this.cancelledReplies.get(event.payload.request_id);
        if(retired && event.seq===retired.responseSeq && event.turn_id===retired.turnId && event.payload.generation===retired.generation &&
          [retired.replyType,retired.replyType.startsWith('audio.')?'audio.failed':'avatar.failed'].includes(event.type)) return this.#reply(res,204);
        return this.#reply(res,410);
      }
      if (event.seq !== pending.responseSeq || event.turn_id !== pending.turnId || event.payload.generation !== pending.generation ||
          ![pending.replyType, pending.replyType.startsWith('audio.') ? 'audio.failed' : 'avatar.failed'].includes(event.type)) return this.#reply(res, 422);
      this.#finish(event.payload.request_id, ['avatar.failed','audio.failed'].includes(event.type) ? new Error('host_video_failed') : null, event.payload);
      return this.#reply(res, 204);
    }
    this.#reply(res, 404);
  }

  publishVoiceUpdate({turnId,generation,phase,text='',segments=[]}) {
    if(this.closed)return false;
    if(!Number.isSafeInteger(turnId)||turnId<1||!Number.isSafeInteger(generation)||generation<1||
       typeof text!=='string'||Buffer.byteLength(text)>4096||!Array.isArray(segments)||segments.length>32||
       segments.some(s=>typeof s?.text!=='string'||!s.text.trim()||s.text.length>4096)||
       segments.reduce((size,s)=>size+Buffer.byteLength(s.text),0)>32768)throw new Error('host_invalid_voice_update');
    const event=this.#exchange('ui.voice_update',turnId,{request_id:randomUUID(),generation,phase,text,
      segments:segments.map(s=>({segment_id:s.segment_id,text:s.text}))},false).envelope;
    if(this.poll){const response=this.poll;this.poll=null;this.#reply(response,200,event);}
    else{
      // Informational updates are bounded independently; never discard audio/video controls.
      const queued=this.queue.filter(e=>e.type==='ui.voice_update');
      if(queued.length>=4)this.queue=this.queue.filter(e=>e!==queued[0]);
      this.queue.push(event);
    }
    return true;
  }

  #finish(id, error, value) {
    const pending = this.pending.get(id);
    if (!pending) return;
    if(['host_audio_cancelled','host_cancelled'].includes(error?.message)){
      this.cancelledReplies.set(id,{responseSeq:pending.responseSeq,turnId:pending.turnId,generation:pending.generation,replyType:pending.replyType});
      if(this.cancelledReplies.size>64)this.cancelledReplies.delete(this.cancelledReplies.keys().next().value);
    }
    this.pending.delete(id); clearTimeout(pending.timer);
    this.queue = this.queue.filter((event) => event.payload.request_id !== id);
    if (error) pending.reject(error); else pending.resolve(value);
  }

  async #send(type, turnId, fields) {
    if (this.closed || this.pending.size >= 8) return Promise.reject(new Error('host_unavailable'));
    const request_id = randomUUID();
    const { envelope: event, responseSeq } = this.#exchange(type, turnId, { request_id, ...fields });
    const promise = new Promise((resolve, reject) => {
      this.pending.set(request_id, { resolve, reject, turnId, responseSeq, generation: fields.generation,
        replyType: { 'avatar.present': 'avatar.displayed', 'avatar.stop': 'avatar.stopped', 'avatar.probe': 'avatar.health', 'audio.chunk':'audio.played','audio.drain':'audio.drained','audio.stop':'audio.stopped','audio.probe':'audio.health' }[type],
        timer: setTimeout(() => this.#finish(request_id, new Error('host_ack_timeout')), this.timeoutMs) });
    });
    if (type === 'avatar.present' && this.active) this.active.requestId = request_id;
    if (this.poll) { const response = this.poll; this.poll = null; this.#reply(response, 200, event); }
    else this.queue.push(event);
    return promise;
  }

  #clear(active) {
    clearTimeout(active.timer);
    active.signal?.removeEventListener('abort', active.abort);
    if (this.active === active) this.active = null;
  }

  #current(active) {
    try { return this.active === active && !active.signal?.aborted && active.isCurrent(); }
    catch { return false; }
  }

  #fault(active, code) {
    if (this.active !== active) return;
    this.#clear(active);
    this.#finish(active.requestId, new Error(code));
    void this.#send('avatar.stop', active.turnId, { generation: active.generation }).catch(() => {});
    try { this.onFault({ turnId: active.turnId, code }); } catch { /* observer */ }
  }

  #probe(active) {
    active.timer = setTimeout(async () => {
      if (this.active !== active) return;
      if (!this.#current(active)) return this.#fault(active, 'host_review_or_turn_changed');
      try {
        const reply = await this.#send('avatar.probe', active.turnId, { generation: active.generation, lease_ms: this.leaseMs });
        if (this.active !== active) return;
        if (reply.state === 'stopped' || (active.displayed && reply.state !== 'displayed')) return this.#fault(active, 'host_playback_lost');
        this.#probe(active);
      } catch { this.#fault(active, 'host_disconnected'); }
    }, this.probeEveryMs);
  }

  async present({ asset, generation, turnId, signal, isCurrent }) {
    await this.ready;
    if (this.closed) throw new Error('host_closed');
    if (!(asset?.bytes instanceof Uint8Array) || !asset.bytes.byteLength || asset.bytes.byteLength > this.maxAssetBytes ||
        !Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(turnId) || turnId < 0 ||
        typeof isCurrent !== 'function' || signal?.aborted || !isCurrent() ||
        createHash('sha256').update(asset.bytes).digest('hex') !== asset.sha256) throw new Error('host_invalid_presentation');
    if (this.active) await this.stop({ generation: this.active.generation, turnId: this.active.turnId });
    if (this.closed) throw new Error('host_closed');
    const active = { generation, turnId, signal, isCurrent, displayed: false };
    this.active = active;
    active.abort = () => { void this.stop({ generation, turnId }).catch(() => {}); };
    signal?.addEventListener('abort', active.abort, { once: true });
    const pending = this.#send('avatar.present', turnId, { generation, lease_ms: this.leaseMs,
      asset: { bytes_base64: Buffer.from(asset.bytes).toString('base64'), sha256: asset.sha256,
        mime_type: asset.mimeType, clip_id: asset.clipId } });
    this.#probe(active);
    try {
      const reply = await pending;
      if (!this.#current(active)) throw new Error('host_cancelled');
      active.displayed = true;
      return { displayed: true, generation, width: reply.width, height: reply.height };
    } catch (error) { this.#fault(active, 'host_presentation_failed'); throw error; }
  }

  async stop({ generation, turnId }) {
    await this.ready;
    const active = this.active;
    if (active && active.generation !== generation) return { stale: true };
    if (active) { this.#clear(active); this.#finish(active.requestId, new Error('host_cancelled')); }
    const reply = await this.#send('avatar.stop', turnId ?? active?.turnId ?? 0, { generation });
    return { stopped: true, generation: reply.generation };
  }

  async checkAudioReady(turnId = 0) {
    await this.ready;
    const reply = await this.#send('audio.probe',turnId,{generation:0,lease_ms:this.leaseMs});
    return reply.ready;
  }

  create({turnId,generation,format,sampleRate,channels,signal}) {
    if(this.closed || this.audioActive || format!=='pcm_s16le' || sampleRate!==24000 || channels!==1 ||
      !Number.isSafeInteger(turnId) || turnId<1 || !Number.isSafeInteger(generation) || generation<1) throw new Error('host_audio_invalid');
    const active={turnId,generation,index:0,pending:new Set(),signal}; this.audioActive=active;
    const stop=()=>{
      if(active.stopPromise)return active.stopPromise;
      clearTimeout(active.timer);signal?.removeEventListener('abort',active.abort);
      for(const id of active.pending)this.#finish(id,new Error('host_audio_cancelled'));
      active.stopPromise=this.ready.then(()=>this.#send('audio.stop',turnId,{generation})).then(()=>{
        if(this.audioActive===active)this.audioActive=null;return {stopped:true};
      }).catch(error=>{active.stopPromise=null;throw error;});
      return active.stopPromise;
    };
    const fault=()=>{
      if(this.audioActive!==active)return;
      void stop().catch(()=>{});
      try{this.onFault({turnId,code:'host_audio_failed'});}catch{}
    };
    const probe=()=>{
      active.timer=setTimeout(async()=>{
        if(this.audioActive!==active || active.stopPromise)return;
        try{
          const health=await this.#send('audio.probe',turnId,{generation,lease_ms:this.leaseMs});
          if(!health.ready || health.state!=='playing')return fault();
          probe();
        }catch{fault();}
      },this.probeEveryMs);
    };
    active.abort=()=>{void stop().catch(()=>{});};signal?.addEventListener('abort',active.abort,{once:true});
    return {
      write:async({bytes,isCurrent,segmentId})=>{
        await this.ready;
        if(this.audioActive!==active || signal?.aborted || !isCurrent() || !(bytes instanceof Uint8Array) ||
            !bytes.length || bytes.length>96000 || bytes.length%2)throw new Error('host_audio_cancelled');
        // Capture pending ids so cancellation can remove an undelivered chunk.
        const before=new Set(this.pending.keys());
        const request=this.#send('audio.chunk',turnId,{generation,index:active.index++,...(segmentId?{segment_id:segmentId}:{}),lease_ms:this.leaseMs,bytes_base64:Buffer.from(bytes).toString('base64')});
        const ids=[...this.pending.keys()].filter(id=>!before.has(id));for(const id of ids)active.pending.add(id);
        if(!active.timer)probe();
        let reply;try{reply=await request;}finally{for(const id of ids)active.pending.delete(id);}
        if(this.audioActive!==active || signal?.aborted || !isCurrent())throw new Error('host_audio_cancelled');
        return {played:true,...(reply?.recording_stop_to_output_ms!==undefined?{recordingToOutputMs:reply.recording_stop_to_output_ms}:{})};
      },
      drain:async()=>{await this.#send('audio.drain',turnId,{generation});return {drained:true};},
      stop,
    };
  }

  close() {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    clearTimeout(this.voiceTimer);this.voiceTicket=null;this.voiceController?.abort();
    this.closePromise = this.ready.then(async () => {
      if (this.active) this.#fault(this.active, 'host_closed');
      if(this.audioActive){clearTimeout(this.audioActive.timer);this.audioActive.signal?.removeEventListener('abort',this.audioActive.abort);this.audioActive=null;}
      for (const id of [...this.pending.keys()]) this.#finish(id, new Error('host_closed'));
      this.cancelledReplies.clear();
      if (this.poll) { this.#reply(this.poll, 204); this.poll = null; }
      this.server.closeAllConnections();
      await new Promise((resolve, reject) => this.server.close(error => error ? reject(error) : resolve()));
    });
    return this.closePromise;
  }
}
