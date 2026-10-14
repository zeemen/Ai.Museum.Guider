/**
 * Realtime Connector(§8.1):WS 连接、信封收发、代次门控、断线重连。
 * 客户端只接受当前 generation_id;flush 后旧代次数据一律丢弃(§9.3)。
 */
import { type Envelope, parseEnvelope, SCHEMA_VERSION } from '@rt3d/protocol';

type Handler = (env: Envelope) => void;

const RECONNECT_DELAY_MS = 1500;

export class EdgeClient {
  private ws: WebSocket | null = null;
  private handlers = new Map<string, Handler[]>();
  private seq = 0;
  private invalidatedGens = new Set<string>();
  sessionId = `sess-web-${Math.random().toString(36).slice(2, 8)}`;
  connected = false;

  connect(): void {
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    this.ws = new WebSocket(`${proto}://${location.host}/ws/interaction`);
    this.ws.onopen = () => {
      this.connected = true;
      this.send('session.start', { client: 'web-poc', audio_mode: 'client_tts', lang: 'zh' });
      this.dispatch({ type: '_connected' } as unknown as Envelope);
    };
    this.ws.onmessage = (ev) => {
      const env = parseEnvelope(String(ev.data));
      if (!env) return;
      if (env.type === 'flush') {
        const inv = (env.payload as { invalidated_generation_id: string }).invalidated_generation_id;
        this.invalidatedGens.add(inv);
        this.dispatch(env);
        return;
      }
      // 代次门控:被 flush 的代次残留数据直接丢弃
      if (env.generation_id && this.invalidatedGens.has(env.generation_id)) return;
      this.dispatch(env);
    };
    this.ws.onclose = () => {
      this.connected = false;
      this.dispatch({ type: '_disconnected' } as unknown as Envelope);
      setTimeout(() => this.connect(), RECONNECT_DELAY_MS);
    };
    this.ws.onerror = () => this.ws?.close();
  }

  on(type: string, handler: Handler): void {
    const list = this.handlers.get(type) ?? [];
    this.handlers.set(type, [...list, handler]);
  }

  private dispatch(env: Envelope): void {
    for (const h of this.handlers.get(env.type) ?? []) h(env);
    for (const h of this.handlers.get('*') ?? []) h(env);
  }

  send(type: string, payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const env: Envelope = {
      schema_version: SCHEMA_VERSION,
      type,
      session_id: this.sessionId,
      turn_id: '',
      generation_id: '',
      seq: this.seq++,
      ts_wall_ms: Date.now(),
      pts_ms: 0,
      trace_id: '',
      payload,
    };
    this.ws.send(JSON.stringify(env));
  }
}

export type { Envelope };
