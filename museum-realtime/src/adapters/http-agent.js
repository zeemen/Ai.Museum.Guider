/** Fixed Agent service endpoint; no tool/device HTTP and no automatic retries. */
import { isDeepStrictEqual } from 'node:util';
import { AgentWireError, assertWire, assertAgentResponse } from '../contract/agent-wire.js';

export class HttpAgentAdapter {
  #apiKey;
  constructor({ baseUrl, apiKey, timeoutMs = 10000, maxResponseBytes = 262144,
    allowedClipIds = [], clipCatalogue = null, fetchImpl = globalThis.fetch } = {}) {
    let url;
    try { url = new URL(baseUrl); }
    catch { throw new AgentWireError('agent_invalid_endpoint'); }
    const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname);
    if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) ||
        url.username || url.password || url.search || url.hash || url.pathname !== '/') {
      throw new AgentWireError('agent_invalid_endpoint');
    }
    if (typeof apiKey !== 'string' || !apiKey || /[\r\n]/.test(apiKey) || apiKey.length > 4096 ||
        !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 30000 ||
        !Number.isInteger(maxResponseBytes) || maxResponseBytes < 1 || maxResponseBytes > 1048576 ||
        typeof fetchImpl !== 'function' || !Array.isArray(allowedClipIds) ||
        (clipCatalogue !== null && (allowedClipIds.length || typeof clipCatalogue.approvedClipIds !== 'function' ||
          typeof clipCatalogue.authorize !== 'function')) ||
        allowedClipIds.some((clip) => typeof clip !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(clip))) {
      throw new AgentWireError('agent_invalid_configuration');
    }
    this.url = new URL('/v2/agent-events', url).href;
    this.#apiKey = apiKey;
    this.timeoutMs = timeoutMs;
    this.maxResponseBytes = maxResponseBytes;
    this.allowedClipIds = new Set(allowedClipIds);
    this.clipCatalogue = clipCatalogue;
    this.fetch = fetchImpl;
  }

  async respond(request, token, { envelope, responseSeq } = {}) {
    assertWire('agent-request', request);
    assertWire('event-envelope', envelope);
    if (envelope.type !== 'agent.request' || envelope.source !== 'system' ||
        !isDeepStrictEqual(envelope.payload, request) ||
        ['trace_id', 'session_id', 'turn_id'].some((key) => envelope[key] !== request[key]) ||
        !Number.isSafeInteger(responseSeq) || responseSeq !== envelope.seq + 1) {
      throw new AgentWireError('wire_request_mismatch');
    }
    if (token?.cancelled) throw new AgentWireError('agent_cancelled');
    // Detach from caller mutations across awaits.
    request = structuredClone(request);
    envelope = structuredClone(envelope);
    const controller = new AbortController();
    let rejectStop;
    const stopped = new Promise((_, reject) => { rejectStop = reject; });
    const stop = (code) => {
      rejectStop(new AgentWireError(code));
      controller.abort();
    };
    const unsubscribe = token?.onCancel(() => stop('agent_cancelled')) ?? (() => {});
    const timer = setTimeout(() => stop('agent_timeout'), this.timeoutMs);
    let reader = null;
    let body = null;
    const operation = async () => {
      if (controller.signal.aborted) throw new AgentWireError('agent_cancelled');
      const result = await this.fetch(this.url, {
        method: 'POST', redirect: 'error', signal: controller.signal,
        headers: { Authorization: `Bearer ${this.#apiKey}`, 'Content-Type': 'application/json',
          'X-Response-Seq': String(responseSeq) },
        body: JSON.stringify(envelope),
      });
      if (controller.signal.aborted) {
        void result.body?.cancel().catch(() => {});
        throw new AgentWireError('agent_cancelled');
      }
      body = result.body;
      if (!result.ok) throw new AgentWireError('agent_http_error');
      if (result.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
          Number(result.headers.get('content-length')) > this.maxResponseBytes || !result.body) {
        throw new AgentWireError('agent_invalid_http_response');
      }
      reader = result.body.getReader();
      const chunks = [];
      let size = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (controller.signal.aborted) throw new AgentWireError('agent_cancelled');
          if (done) break;
          size += value.byteLength;
          if (size > this.maxResponseBytes) throw new AgentWireError('agent_response_too_large');
          chunks.push(value);
        }
      } finally {
        reader.releaseLock();
        reader = null;
      }
      let reply;
      try { reply = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
      catch { throw new AgentWireError('agent_invalid_json'); }
      assertWire('event-envelope', reply);
      if (reply.type !== 'agent.response' || reply.source !== 'agent' || reply.seq !== responseSeq ||
          ['trace_id', 'session_id', 'turn_id'].some((key) => reply[key] !== request[key])) {
        throw new AgentWireError('wire_envelope_mismatch');
      }
      assertAgentResponse(reply.payload, request, {
        allowedClipIds: this.clipCatalogue?.approvedClipIds() ?? this.allowedClipIds,
      });
      if (this.clipCatalogue) {
        const avatar = reply.payload.avatar_plan;
        const targets = [avatar, ...reply.payload.speech_plan.segments];
        for (const target of targets) {
          if (target.clip_id != null) await this.clipCatalogue.authorize(target.clip_id, { ...avatar, ...target });
          if (controller.signal.aborted) throw new AgentWireError('agent_cancelled');
        }
      }
      return reply.payload;
    };
    try {
      const response = await Promise.race([operation(), stopped]);
      if (token?.cancelled) throw new AgentWireError('agent_cancelled');
      return response;
    } catch (error) {
      if (token?.cancelled) throw new AgentWireError('agent_cancelled');
      if (error instanceof AgentWireError) throw error;
      throw new AgentWireError('agent_transport_failed');
    } finally {
      clearTimeout(timer);
      unsubscribe();
      controller.abort();
      // Explicitly cancel streams too, including injected transports that ignore AbortSignal.
      if (reader) void reader.cancel().catch(() => {});
      else if (body) void body.cancel().catch(() => {});
    }
  }
}
