#!/usr/bin/env node
/* ==========================================================================
 * 展馆智能导览员 · 应用服务（单进程单端口）
 * --------------------------------------------------------------------------
 * 一个进程同时提供四件事，展厅部署时只需开这一个：
 *   /                 观众端（数字人舞台 + 对话）
 *   /admin/           管理后台（对话记录、满意度、知识库维护）
 *   /api/tts          语音合成 + 音素时间轴（供数字人口型驱动）
 *   /ue-console/      UE 指令网关实时控制台（协议联调用）
 *
 * 为什么坚持零依赖：展厅现场常常没有外网，`node server/app-server.js` 能跑起来
 * 比什么都重要。除 Node 内置模块外不 require 任何第三方包。
 *
 * 环境变量：
 *   PORT              监听端口（发布平台注入，默认 8080）
 *   HOST              绑定地址（默认 0.0.0.0，必须如此才能被反代访问）
 *   TTS_PROVIDER      local | tencent | volcengine（默认 local）
 *   UE_GATEWAY_MODE   mock | sink | off（默认 mock：没有真 UE 也能跑通整条链路）
 *   UE_FORWARD_URL    转发目标，如 ws://192.168.1.20:8890（设置了就覆盖 mock）
 *   GUIDE_LOG=quiet   关闭访问日志
 * ========================================================================== */
'use strict'

var http = require('http')
var fs = require('fs')
var path = require('path')
var url = require('url')

var ROOT = path.join(__dirname, '..')
var tts = require('./lib/tts')
var ueGateway = require('./ue-gateway')

var PORT = Number(process.env.PORT || 8080)
var HOST = process.env.HOST || '0.0.0.0'
var QUIET = process.env.GUIDE_LOG === 'quiet'

/* ---------------- MIME ---------------- */
var MIME = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
}

/* 永不对外暴露的路径段：源码、文档、测试与缓存都不该出现在公网上。
 * 观众端真正需要的只有 index.html、config.js、assets/**、admin/**。 */
var BLOCKED = [
  'node_modules', '.git', '.github', '.cache', '.workbuddy',
  'docs', 'server', 'tools', 'ue', 'scripts', 'deploy',
]

/* 根目录下不该被直接下载的文件 */
var BLOCKED_FILES = ['package.json', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'server.js']

function log(level, text) {
  if (QUIET && level === 'dim') return
  var t = new Date().toLocaleTimeString('zh-CN')
  var C = { ok: '\x1b[32m', warn: '\x1b[33m', err: '\x1b[31m', dim: '\x1b[90m', '': '' }
  console.log((C[level] || '') + '[' + t + ']' + (level ? ' ' + level.toUpperCase() : '') + '\x1b[0m ' + text)
}

function json(res, code, obj) {
  if (res.headersSent) return
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(JSON.stringify(obj))
}

function readBody(req, limit) {
  return new Promise(function (resolve, reject) {
    var body = ''
    req.on('data', function (c) {
      body += c
      if (body.length > (limit || 200000)) { req.destroy(); reject(new Error('请求体过大')) }
    })
    req.on('end', function () { resolve(body) })
    req.on('error', reject)
  })
}

/* ====================================================================== */
/* UE 指令网关：与主服务共用一个端口                                        */
/* ====================================================================== */
var ueMode = String(process.env.UE_GATEWAY_MODE || 'mock').toLowerCase()
var ueForward = process.env.UE_FORWARD_URL || null
if (ueForward) ueMode = 'forward'          // 配了转发目标，就以真实 UE 为准

/* 主服务的 HTTP 服务器。
 * 挂了网关时，我们**通过网关的事件总线**注册 request 处理 —— 因为 ws.js 在事件
 * 总线跑完后会补一个 404，直接挂在 http server 上的监听器会永远排在它后面，
 * 静态文件就全变成 404 了。总线内注册才能拿到 /api/ue/* 之后的第二顺位。 */
var gateway = null
if (ueMode !== 'off') {
  gateway = ueGateway.createGateway({
    mode: ueForward ? 'forward' : (ueMode === 'sink' ? 'sink' : 'mock'),
    forwardUrl: ueForward,
    logger: log,
    serveConsoleAt: ['/ue-console/', '/ue-console'],
  })
}

var server = gateway ? gateway.server.server : http.createServer(handleRequest)

if (gateway) {
  gateway.server.on('request', function (req, res, mark) {
    handleRequest(req, res, mark)
  })
}

function handleRequest(req, res, mark) {
  if (res.headersSent) { if (mark) mark(); return }   // 网关已处理
  if (mark) mark()

  var parsed = url.parse(req.url || '/')
  var pathname = decodeURIComponent(parsed.pathname || '/')
  var t0 = Date.now()

  res.on('finish', function () {
    if (!QUIET && pathname.indexOf('/api/') !== 0) {
      log('dim', req.method + ' ' + pathname + ' → ' + res.statusCode + ' (' + (Date.now() - t0) + 'ms)')
    }
  })

  /* ---------- 健康检查：发布平台与运维都用它 ---------- */
  if (pathname === '/api/health' || pathname === '/healthz') {
    return json(res, 200, {
      ok: true,
      app: 'ai-museum-guide',
      time: new Date().toISOString(),
      uptimeSec: Math.round(process.uptime()),
      tts: process.env.TTS_PROVIDER || 'local',
      ueGateway: gateway ? gateway.mode : 'off',
      ueClients: gateway ? gateway.sockets.size : 0,
    })
  }

  /* ---------- 业务接口：不该落到静态文件 ---------- */
  if (pathname.indexOf('/api/') === 0) {
    if (pathname === '/api/tts' && req.method === 'POST') return handleTts(req, res)
    if (pathname.indexOf('/api/tts/audio/') === 0 && req.method === 'GET') {
      return serveTtsAudio(pathname.slice('/api/tts/audio/'.length), res)
    }
    if (pathname === '/api/ue/status' && req.method === 'GET' && gateway) {
      return json(res, 200, { ok: true, mode: gateway.mode, stats: gateway.stats })
    }
    return json(res, 404, { ok: false, error: 'no such api', path: pathname })
  }

  if (pathname === '/health' && !gateway) {
    return json(res, 200, { ok: true, app: 'ai-museum-guide' })
  }

  /* ---------- 静态资源 ---------- */
  serveStatic(pathname, parsed, req, res)
}

/* ====================================================================== */
/* /api/tts —— 语音合成 + 音素时间轴                                       */
/* ====================================================================== */
function handleTts(req, res) {
  readBody(req, 200000).then(function (body) {
    var payload
    try { payload = JSON.parse(body || '{}') } catch (e) {
      return json(res, 400, { ok: false, error: '请求体不是合法 JSON' })
    }
    var text = String(payload.text || '').slice(0, 600).trim()
    if (!text) return json(res, 400, { ok: false, error: 'text 不能为空' })

    return tts.synthesize(text, {
      provider: payload.provider || process.env.TTS_PROVIDER || 'local',
      voice: payload.voice,
      sessionId: payload.sessionId,
    }).then(function (r) {
      json(res, 200, r)
    }).catch(function (err) {
      // 合成彻底失败也不能让数字人哑掉：前端会退回浏览器语音
      json(res, 200, {
        ok: true, provider: 'none', audioUrl: null, duration: 0, visemes: [], text: text,
        note: '服务端合成失败，请前端使用浏览器语音兜底：' + err.message,
      })
    })
  }).catch(function (err) {
    json(res, 413, { ok: false, error: err.message })
  })
}

function serveTtsAudio(name, res) {
  if (!/^[a-f0-9]{8,40}\.(mp3|wav|ogg|m4a|pcm)$/.test(name)) {
    return json(res, 400, { ok: false, error: '非法文件名' })
  }
  var file = path.join(tts.CACHE_DIR, name)
  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return json(res, 404, { ok: false, error: '音频不存在或已回收' })
    var type = MIME[path.extname(name)] || 'audio/mpeg'
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      'Cache-Control': 'public, max-age=86400, immutable',
      'Accept-Ranges': 'bytes',
    })
    fs.createReadStream(file).pipe(res)
  })
}

/* ====================================================================== */
/* 静态文件                                                                */
/* ====================================================================== */
function serveStatic(pathname, parsed, req, res) {
  var rel = pathname.replace(/^\/+/, '')

  // 目录 → 目录下的 index.html
  if (rel === '' || rel.charAt(rel.length - 1) === '/' || !path.extname(rel)) {
    var asDir = rel.replace(/\/+$/, '')
    var dirIndex = path.join(ROOT, asDir, 'index.html')
    if (fs.existsSync(dirIndex)) {
      // 必须带尾斜杠，否则页面里的 ./admin.css 会被解析成 /admin.css
      if (rel !== '' && rel.charAt(rel.length - 1) !== '/') {
        res.writeHead(301, { Location: '/' + asDir + '/' + (parsed.search || '') })
        return res.end()
      }
      return sendFile(dirIndex, req, res)
    }

    // 允许省略 .html 后缀
    var asHtml = path.join(ROOT, rel + '.html')
    if (fs.existsSync(asHtml)) return sendFile(asHtml, req, res)

    return notFound(res, pathname)
  }

  var target = path.join(ROOT, rel)
  if (!insideRoot(target)) return json(res, 403, { ok: false, error: 'forbidden' })
  sendFile(target, req, res)
}

function insideRoot(p) {
  var resolved = path.resolve(p)
  if (resolved.indexOf(path.resolve(ROOT) + path.sep) !== 0) return false
  var rel = path.relative(ROOT, resolved)
  if (BLOCKED_FILES.indexOf(rel) !== -1) return false
  var parts = rel.split(path.sep)
  for (var i = 0; i < parts.length; i++) {
    if (BLOCKED.indexOf(parts[i]) !== -1) return false
    if (parts[i].charAt(0) === '.' && parts[i] !== '.well-known') return false
  }
  return true
}

function sendFile(file, req, res) {
  if (!insideRoot(file)) return json(res, 403, { ok: false, error: 'forbidden' })

  fs.stat(file, function (err, st) {
    if (err || !st.isFile()) return notFound(res, req.url)

    var ext = path.extname(file).toLowerCase()
    var type = MIME[ext] || 'application/octet-stream'
    var etag = '"' + st.size.toString(16) + '-' + Math.round(st.mtimeMs).toString(16) + '"'

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag })
      return res.end()
    }

    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': st.size,
      // HTML 绝不缓存（改版即时生效）；其余资源靠 ETag 协商缓存，避免刷旧
      'Cache-Control': ext === '.html' ? 'no-cache, must-revalidate' : 'no-cache',
      'ETag': etag,
      // 允许麦克风（语音提问）与同源像素流嵌入
      'Permissions-Policy': 'microphone=(self)',
      'X-Content-Type-Options': 'nosniff',
    })

    if (req.method === 'HEAD') return res.end()
    fs.createReadStream(file).pipe(res)
  })
}

function notFound(res, p) {
  if (res.headersSent) return
  res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' })
  res.end(
    '<!DOCTYPE html><meta charset="utf-8"><title>404</title>' +
    '<body style="font:15px/1.7 -apple-system,\'PingFang SC\',sans-serif;padding:60px;color:#334">' +
    '<h2 style="margin:0 0 8px">404 · 页面不存在</h2>' +
    '<p style="color:#7b8a9b">' + escapeHtml(p) + '</p>' +
    '<p><a href="/" style="color:#1f7ae0">返回导览首页</a> · ' +
    '<a href="/admin/" style="color:#1f7ae0">管理后台</a></p>'
  )
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
  })
}

/* ====================================================================== */
/* 启动                                                                    */
/* ====================================================================== */
// http.createServer(handleRequest) 分支已直接绑定，无需再挂一次

// http.createServer() 分支（未挂网关）需要自己处理 upgrade 之外的监听
server.listen(PORT, HOST, function () {
  var shown = HOST === '0.0.0.0' ? 'localhost' : HOST
  console.log('')
  log('ok', '展馆智能导览员 已启动')
  console.log('    观众端      http://' + shown + ':' + PORT + '/')
  console.log('    管理后台    http://' + shown + ':' + PORT + '/admin/')
  console.log('    健康检查    http://' + shown + ':' + PORT + '/api/health')
  console.log('    TTS 合成    POST http://' + shown + ':' + PORT + '/api/tts   [' +
    (process.env.TTS_PROVIDER || 'local') + ']')
  if (gateway) {
    console.log('    UE 指令通道 ws://' + shown + ':' + PORT + '/   [' + gateway.mode + ']')
    console.log('    UE 控制台   http://' + shown + ':' + PORT + '/ue-console/')
  } else {
    console.log('    UE 指令通道 已关闭（UE_GATEWAY_MODE=off）')
  }
  console.log('    运行时      node ' + process.version + ' · PID ' + process.pid)
  console.log('')

  tts.pruneCache()
  setInterval(function () { tts.pruneCache() }, 3600 * 1000).unref()

  if (gateway && gateway.mode === 'mock') {
    log('', '当前为模拟 UE：浏览器 config.js 里 renderer.ue.signalingUrl 指向本机即可联调')
  }
})

server.on('error', function (err) {
  if (err.code === 'EADDRINUSE') {
    log('err', '端口 ' + PORT + ' 已被占用。换一个：PORT=8081 node server/app-server.js')
  } else {
    log('err', '服务启动失败：' + err.message)
  }
  process.exit(1)
})

function shutdown(sig) {
  log('', '收到 ' + sig + '，正在优雅退出…')
  if (gateway) gateway.close()
  try { server.close() } catch (e) {}
  setTimeout(function () { process.exit(0) }, 300)
}
process.on('SIGINT', function () { shutdown('SIGINT') })
process.on('SIGTERM', function () { shutdown('SIGTERM') })
