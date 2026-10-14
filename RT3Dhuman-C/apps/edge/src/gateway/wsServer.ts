/**
 * Session Gateway(§2.2):WS 接入、会话生命周期、心跳、消息解析。
 * 管理面 REST(指标/健康/知识统计)一并挂在同一 HTTP 服务上。
 */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, type WebSocket } from 'ws';
import { parseEnvelope } from '@rt3d/protocol';
import { CONFIG } from '../config.js';
import type { KnowledgeBase } from '../knowledge/loader.js';
import { Retriever } from '../knowledge/retrieval.js';
import { createLlm } from '../llm/llmAdapter.js';
import { MetricsStore } from '../metrics/metrics.js';
import { Orchestrator } from '../orchestrator/orchestrator.js';
import { createTts } from '../speech/ttsAdapter.js';

const HEARTBEAT_INTERVAL_MS = 10_000;

/** 生产模式:边缘服务直接托管渲染端构建产物(单进程部署,Windows 一体机友好) */
const CLIENT_DIST = resolve(dirname(fileURLToPath(import.meta.url)), '../../../web-client/dist');
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
};

function serveStatic(url: string, res: ServerResponse): boolean {
  if (!existsSync(CLIENT_DIST)) return false;
  const pathname = url.split('?')[0];
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  // 防目录穿越:规范化后必须仍在 dist 内
  const file = normalize(join(CLIENT_DIST, rel));
  if (!file.startsWith(CLIENT_DIST)) return false;
  if (!existsSync(file) || !statSync(file).isFile()) return false;
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
  res.end(readFileSync(file));
  return true;
}

export function startServer(kb: KnowledgeBase): { close: () => void } {
  const retriever = new Retriever(kb);
  const tts = createTts();
  const llm = createLlm();
  const metrics = new MetricsStore();

  const httpServer = createServer((req, res) => handleHttp(req, res, kb, metrics, llm.available));
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/interaction' });

  wss.on('connection', (ws: WebSocket) => {
    const orchestrator = new Orchestrator({
      kb,
      retriever,
      tts,
      llm,
      metrics,
      send: (env) => {
        if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(env));
      },
    });

    let alive = true;
    ws.on('pong', () => {
      alive = true;
    });
    const heartbeat = setInterval(() => {
      if (!alive) {
        ws.terminate();
        return;
      }
      alive = false;
      ws.ping();
    }, HEARTBEAT_INTERVAL_MS);

    ws.on('message', (data) => {
      const env = parseEnvelope(String(data));
      if (!env) {
        ws.send(
          JSON.stringify({ type: 'error', payload: { code: 'BAD_ENVELOPE', message: 'invalid envelope' } }),
        );
        return;
      }
      orchestrator.handleEvent(env);
    });

    ws.on('close', () => {
      clearInterval(heartbeat);
      orchestrator.dispose();
    });
    ws.on('error', () => {
      clearInterval(heartbeat);
      orchestrator.dispose();
    });
  });

  httpServer.listen(CONFIG.port, () => {
    console.log(`[edge] listening on http://localhost:${CONFIG.port}`);
    console.log(`[edge] ws endpoint ws://localhost:${CONFIG.port}/ws/interaction`);
    console.log(`[edge] llm: ${llm.available ? `cloud (${CONFIG.llm.model})` : 'offline fallback (检索直答)'}`);
    console.log(`[edge] client dist: ${existsSync(CLIENT_DIST) ? `serving ${CLIENT_DIST}` : 'not built (dev 模式请另起 vite)'}`);
  });

  return { close: () => httpServer.close() };
}

function handleHttp(
  req: IncomingMessage,
  res: ServerResponse,
  kb: KnowledgeBase,
  metrics: MetricsStore,
  llmAvailable: boolean,
): void {
  const url = req.url ?? '/';
  res.setHeader('Access-Control-Allow-Origin', '*');
  const json = (body: unknown, status = 200): void => {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(body, null, 2));
  };

  if (url === '/api/health') {
    json({ ok: true, llm: llmAvailable ? 'cloud' : 'offline-fallback', ts: Date.now() });
    return;
  }
  if (url === '/api/metrics') {
    json(metrics.summary());
    return;
  }
  if (url === '/api/scene') {
    // 渲染端联动屏静态数据(正式版由 Local Cache 内容包分发,§8.1)
    json({
      museum: kb.museum,
      zones: kb.zones,
      services: kb.services,
      routes: kb.routes,
      exhibits: kb.exhibits.map((e) => ({
        id: e.id,
        zone_id: e.zone_id,
        name: e.name,
        period: e.period,
        brief: e.brief,
        highlights: e.highlights,
        pos: e.pos,
      })),
      faqs: kb.faqs.map((f) => ({ id: f.id, q: f.q })),
    });
    return;
  }
  if (url === '/api/kb') {
    json({
      museum: kb.museum.name,
      zones: kb.zones.length,
      exhibits: kb.exhibits.length,
      services: kb.services.length,
      routes: kb.routes.length,
      faqs: kb.faqs.length,
    });
    return;
  }
  if (!url.startsWith('/api/') && serveStatic(url, res)) return;
  json({ error: 'not found' }, 404);
}
