/** Local-only, single-renderer capability bridge. Bytes can only originate in a trusted presenter call. */
import http from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { checkHostEvent } from './host-protocol.js';

const envelope = JSON.parse(readFileSync(new URL('../../contracts/event-envelope.schema.json', import.meta.url)));
const payloads = JSON.parse(readFileSync(new URL('../../avatar/host-messages.schema.json', import.meta.url))).definitions;
const schemas = { envelope, payloads };
const files = new Map([
  ['/src/presenters/browser-host-client.js', new URL('./browser-host-client.js', import.meta.url)],
  ['/src/presenters/html-video.js', new URL('./html-video.js', import.meta.url)],
  ['/src/presenters/host-protocol.js', new URL('./host-protocol.js', import.meta.url)],
  ['/src/contract/validate.js', new URL('../contract/validate.js', import.meta.url)],
]);
const page = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>导览数字人 · 本机宿主</title><link rel="stylesheet" href="/host.css"><main><h1>导览数字人</h1><p id="status" role="status">正在连接本机宿主</p><section id="avatar-stage" aria-label="数字人显示区"></section><p>画面由本机协调器控制，仅接收审核后的视频。</p></main><script type="module" src="/host-page.js"></script></html>';
const boot = `import {startBrowserHost} from '/src/presenters/browser-host-client.js';
const token=new URLSearchParams(location.hash.slice(1)).get('token');history.replaceState(null,'',location.pathname);
startBrowserHost({token,container:document.querySelector('#avatar-stage'),status:document.querySelector('#status')})
.then(host=>{addEventListener('pagehide',()=>host.close(),{once:true});})
.catch(()=>{document.querySelector('#status').textContent='连接失败，请由本机协调器重新建立会话';});`;
const css = 'body{margin:0;background:#f4f1ea;color:#26352f;font:16px system-ui}main{max-width:800px;margin:auto;padding:24px 20px}h1{font-size:28px}#avatar-stage{width:100%;aspect-ratio:16/9;background:#14231f;border-radius:12px;overflow:hidden}p{line-height:1.6}#status{padding:12px;background:white;border-radius:8px}';

export class BrowserVideoHost {
  #token = randomBytes(32).toString('hex');
  constructor({ sessionId, traceId, makeExchange, onFault = () => {}, timeoutMs = 3000,
    probeEveryMs = 100, leaseMs = 1000, maxAssetBytes = 64 * 1024 * 1024 } = {}) {
    if (typeof sessionId !== 'string' || !sessionId || typeof traceId !== 'string' || !traceId ||
        typeof makeExchange !== 'function' || typeof onFault !== 'function' ||
        !Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 10000 ||
        !Number.isInteger(leaseMs) || leaseMs < 100 || leaseMs > 2000 ||
        !Number.isInteger(probeEveryMs) || probeEveryMs < 20 || probeEveryMs * 3 > leaseMs ||
        !Number.isInteger(maxAssetBytes) || maxAssetBytes < 1 || maxAssetBytes > 64 * 1024 * 1024) {
      throw new Error('host_invalid_configuration');
    }
    Object.assign(this, { makeExchange, onFault, timeoutMs, probeEveryMs, leaseMs, maxAssetBytes });
    this.expected = { session_id: sessionId, trace_id: traceId };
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
    if (expectReply && event.payload.reply_seq !== result.responseSeq) throw new Error('host_invalid_allocator');
    return result;
  }

  async #route(req, res) {
    if (req.headers.host !== new URL(this.origin).host || (req.headers.origin && req.headers.origin !== this.origin) ||
        (req.headers['sec-fetch-site'] && !['same-origin', 'none'].includes(req.headers['sec-fetch-site']))) return this.#reply(res, 403);
    if (req.method === 'GET' && req.url === '/') return this.#reply(res, 200, page, 'text/html; charset=utf-8');
    if (req.method === 'GET' && req.url === '/host-page.js') return this.#reply(res, 200, boot, 'text/javascript');
    if (req.method === 'GET' && req.url === '/host.css') return this.#reply(res, 200, css, 'text/css');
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
      this.bootstrap ??= this.#exchange('ui.host_ready', 0, { protocol: 'museum-host/0.1' }, false).envelope;
      return this.#reply(res, 200, this.bootstrap);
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
      if (!pending) return this.#reply(res, 410);
      if (event.seq !== pending.responseSeq || event.turn_id !== pending.turnId || event.payload.generation !== pending.generation ||
          ![pending.replyType, 'avatar.failed'].includes(event.type)) return this.#reply(res, 422);
      this.#finish(event.payload.request_id, event.type === 'avatar.failed' ? new Error('host_video_failed') : null, event.payload);
      return this.#reply(res, 204);
    }
    this.#reply(res, 404);
  }

  #finish(id, error, value) {
    const pending = this.pending.get(id);
    if (!pending) return;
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
        replyType: { 'avatar.present': 'avatar.displayed', 'avatar.stop': 'avatar.stopped', 'avatar.probe': 'avatar.health' }[type],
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
    if (!(asset?.bytes instanceof Uint8Array) || !asset.bytes.byteLength || asset.bytes.byteLength > this.maxAssetBytes ||
        !Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(turnId) || turnId < 0 ||
        typeof isCurrent !== 'function' || signal?.aborted || !isCurrent() ||
        createHash('sha256').update(asset.bytes).digest('hex') !== asset.sha256) throw new Error('host_invalid_presentation');
    if (this.active) await this.stop({ generation: this.active.generation, turnId: this.active.turnId });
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

  async close() {
    await this.ready;
    if (this.closed) return;
    this.closed = true;
    if (this.active) this.#fault(this.active, 'host_closed');
    for (const id of [...this.pending.keys()]) this.#finish(id, new Error('host_closed'));
    if (this.poll) { this.#reply(this.poll, 204); this.poll = null; }
    this.server.closeAllConnections();
    await new Promise((resolve) => this.server.close(resolve));
  }
}
