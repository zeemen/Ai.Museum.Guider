/* ==========================================================================
 * UE 指令网关（Instruction Gateway）
 * --------------------------------------------------------------------------
 * 职责：把浏览器下发的《驱动协议 v1》指令，转交给 UE 数字人。
 *
 * 三种运行模式（按现场条件选）：
 *   mock               网关自己扮演 UE：校验 + 打印 + 模拟播放回 ack。
 *                      用于 UE 未就绪时先跑通"大脑 → 协议 → 表现层"整条链路，
 *                      也是 UE 团队开发时的对照参照物。
 *   forward <ws://…>   把指令转发给真正的 UE 侧 WebSocket 监听。
 *   sink               仅作为落点：指令打到 /api/ue/signal，只为抓包与排错。
 *
 * 两种用法：
 *   ① 独立进程   node server/ue-gateway.js --mock --port 8890
 *   ② 内嵌进主服务  require('./ue-gateway').createGateway({ mode: 'mock' })
 *                  主服务把它挂在同一个端口上，展厅只需要开一个进程。
 * ========================================================================== */
'use strict'

var ws = require('./lib/ws')
var protocol = require('../assets/js/protocol.js')

/* ====================================================================== */
/* 工厂：创建一个网关实例                                                  */
/* ====================================================================== */
function createGateway(options) {
  options = options || {}

  var MODE = options.mode || 'sink'          // mock | forward | sink
  var FORWARD = options.forwardUrl || null
  var VERBOSE = !!options.verbose
  var SERVE_CONSOLE_AT = options.serveConsoleAt ||
    (options.server ? ['/ue-console/'] : ['/', '/console', '/ue-console/'])
  var LOG = typeof options.logger === 'function' ? options.logger : function () {}
  var MOCK = MODE === 'mock'

  var gw = options.server || ws.createServer()

  var stats = { received: 0, byType: {}, acks: 0, errors: 0, lastSeq: -1, deduped: 0 }
  var recent = []
  var upstream = null
  var upstreamReady = false

  /* ---------------- 模拟 UE：按协议真实回 ack，并模拟播放时长 -------------- */
  var mockState = { speaking: false, speakTimer: null, seq: -1 }

  /* id 去重：协议规定 id 是幂等键——同 id 的非 control 指令只执行一次
   * （传输层重连重放时保证数字人不会把同一句话念两遍）。有界集合防泄漏。 */
  var seenIds = []
  function alreadySeen(id) {
    if (!id) return false
    var i = seenIds.indexOf(id)
    if (i !== -1) return true
    seenIds.push(id)
    if (seenIds.length > 200) seenIds.shift()
    return false
  }

  function mockHandle(client, msg) {
    var v = protocol.validate(msg)
    if (!v.ok) {
      stats.errors++
      LOG('warn', '指令校验失败：' + v.error + ' → ' + JSON.stringify(msg).slice(0, 120))
      client.send(JSON.stringify({
        v: 1, proto: 'guide-driver', type: 'ack', id: msg && msg.id,
        payload: { error: v.error },
      }))
      return
    }
    /* id 幂等：control 类允许重发（hello/interrupt 需要应答），其余只执行一次 */
    if (msg.type !== 'control' && alreadySeen(msg.id)) {
      stats.deduped++
      LOG('dim', '重复指令 ' + msg.id + '（幂等去重），忽略')
      return
    }
    /* seq 排序：seq=0 表示未参与排序、恒执行；正数 seq 必须严格递增 */
    if (typeof msg.seq === 'number' && msg.seq > 0 && msg.seq <= mockState.seq && msg.type !== 'control') {
      stats.deduped++
      return   // 乱序过期指令，丢弃
    }
    if (typeof msg.seq === 'number' && msg.seq > 0) mockState.seq = msg.seq

    var p = msg.payload || {}
    switch (msg.type) {
      case 'control':
        if (p.action === 'hello') {
          mockAck(client, msg, {
            action: 'hello', renderer: 'mock-metahuman',
            capabilities: {
              lipSync: 'arkit',
              visemes: protocol.VISEME_KEYS,
              gestures: Object.keys(protocol.GESTURES),
            },
          })
          LOG('ok', '握手完成（模拟 UE 已就位）')
        } else if (p.action === 'interrupt') {
          if (mockState.speakTimer) { clearTimeout(mockState.speakTimer); mockState.speakTimer = null }
          if (mockState.speaking) {
            mockState.speaking = false
            mockAck(client, msg, { state: 'done', interrupted: true })
            LOG('', '　└ 打断：停止发声（响应 < 250ms）')
          }
        } else if (p.action === 'reset' || p.action === 'greet') {
          LOG('', '　└ ' + (p.action === 'greet' ? '开场迎宾动作' : '复位到待机'))
          mockAck(client, msg, { state: 'done' })
        } else if (p.action === 'standby') {
          LOG('', '　└ 进入待机，开始 idle 微动作')
        }
        break

      case 'mood':
        LOG('', '　└ 表情 → ' + (p.label || p.name) +
          (p.arkit ? '（' + Object.keys(p.arkit).length + ' 个 blendshape）' : ''))
        break

      case 'expression':
        LOG('', '　└ 表情微调 → ' + p.name + ' × ' + (p.intensity == null ? 1 : p.intensity))
        break

      case 'gesture':
        LOG('', '　└ 动作 → ' + (p.label || p.name) +
          '（资源 ' + (p.animSeq || '未映射') + '，' + p.duration + 'ms）')
        break

      case 'gaze':
        LOG('', '　└ 视线 x=' + Number(p.x).toFixed(2) + ' y=' + Number(p.y).toFixed(2) +
          ' 转头 ' + p.headTurn + '°')
        break

      case 'speak':
        if (p.state === 'start') {
          mockState.speaking = true
          mockAck(client, msg, { state: 'playing' })
          var n = (p.visemes || []).length
          LOG('', '　└ 开始发声：「' + String(p.text || '').slice(0, 22) + '…」')
          LOG('', '　　 音素 ' + n + ' 段 / 预计 ' + Math.round(p.duration) + 'ms' +
            (p.visemes && p.visemes.length ? '，首段 ' + p.visemes[0].p + ' @' + p.visemes[0].t0 + 'ms' : ''))
          if (mockState.speakTimer) clearTimeout(mockState.speakTimer)
          mockState.speakTimer = setTimeout(function () {
            mockState.speaking = false
            mockState.speakTimer = null
            mockAck(client, msg, { state: 'done' })
            LOG('ok', '　└ 播放完成，已回 ack done')
          }, Math.max(500, p.duration || 1500))
        } else {
          mockState.speaking = false
          if (mockState.speakTimer) { clearTimeout(mockState.speakTimer); mockState.speakTimer = null }
          mockAck(client, msg, { state: 'done' })
        }
        break

      default:
        if (msg.type !== 'ping') LOG('warn', '未知指令类型，已忽略：' + msg.type)
    }
  }

  function mockAck(client, msg, payload) {
    stats.acks++
    client.send(JSON.stringify({
      v: 1, proto: 'guide-driver', type: 'ack', id: msg.id,
      ts: Date.now(), payload: payload,
    }))
  }

  /* ---------------- 连接 ---------------- */
  gw.on('connection', function (client, req) {
    LOG('ok', '浏览器已接入指令通道（' + ((req && req.socket && req.socket.remoteAddress) || '?') + '）' +
      (MOCK ? ' · 模拟 UE 模式' : ''))

    client.on('message', function (raw) {
      var msg
      try { msg = JSON.parse(raw) } catch (e) {
        LOG('warn', '收到非 JSON 消息，忽略：' + String(raw).slice(0, 80))
        return
      }
      if (msg.type === 'ping') { client.send(JSON.stringify({ type: 'pong', ts: Date.now() })); return }

      ingest(msg)

      /* 客户端互通（浏览器 ↔ UE 双向中继）：
       * UE 以 WS 客户端身份连入网关，非 mock 模式下把协议指令转播给
       * 其他客户端 —— 这是 UE 收到浏览器指令的唯一通道；
       * UE 回的 hello / ack 也借此广播回浏览器（/ue-console/ 监视页同样受益）。 */
      if (!MOCK) {
        var text = JSON.stringify(msg)
        gw.sockets.forEach(function (other) {
          if (other !== client && other.alive) { try { other.send(text) } catch (e) {} }
        })
      }

      if (MOCK) mockHandle(client, msg)
      if (upstream && upstreamReady) {
        try { upstream.send(JSON.stringify(msg)) } catch (e) {}
      }
    })
  })

  function ingest(msg) {
    stats.received++
    stats.byType[msg.type] = (stats.byType[msg.type] || 0) + 1
    recent.unshift({ ts: Date.now(), msg: msg })
    if (recent.length > 200) recent.pop()
    if (VERBOSE) LOG('dim', '收到 ' + msg.type + ' seq=' + msg.seq)
  }

  /* ---------------- 指令转发上游（真正的 UE） ---------------- */
  if (FORWARD && typeof FORWARD === 'string') {
    var WebSocketClient = (options.WebSocketClient) || global.WebSocket
    if (!WebSocketClient) {
      LOG('warn', '当前 Node 无内置 WebSocket 客户端，forward 模式不可用；请改用 mock 模式或升级 Node')
    } else {
      (function connectUpstream() {
        LOG('', '正在连接上游 UE：' + FORWARD)
        var up = new WebSocketClient(FORWARD)
        up.onopen = function () {
          upstream = up
          upstreamReady = true
          LOG('ok', '上游 UE 已连接')
          // 上游作为"浏览器角色"再连一次会形成回环，这里只做单向转发
        }
        up.onmessage = function (ev) {
          try { gw.broadcast(String(ev.data)) } catch (e) {}
        }
        up.onclose = function () {
          upstreamReady = false
          LOG('warn', '上游 UE 断开，5 秒后重连')
          setTimeout(connectUpstream, 5000)
        }
        up.onerror = function () { LOG('warn', '上游 UE 连接异常') }
      })()
    }
  }

  /* ---------------- HTTP：中转接口 + 实时控制台 ---------------- */
  gw.on('request', function (req, res, mark) {
    var url = (req.url || '').split('?')[0]

    if (req.method === 'OPTIONS' && url === '/api/ue/signal') {
      mark()
      res.writeHead(204, CORS_HEADERS)
      return res.end()
    }

    if (url === '/health' || url === '/api/ue/health') {
      mark()
      return json(res, 200, {
        ok: true, mode: MODE, clients: gw.sockets.size,
        upstream: upstreamReady, stats: stats,
      })
    }

    if (url === '/api/ue/status') {
      mark()
      return json(res, 200, {
        ok: true, mode: MODE, stats: stats,
        recent: recent.slice(0, 30).map(function (r) { return r.msg }),
      })
    }

    // HTTP 传输：POST /api/ue/signal 与 WS 走同一套协议
    if (url === '/api/ue/signal' && req.method === 'POST') {
      mark()
      var body = ''
      req.on('data', function (c) { body += c; if (body.length > 1e6) req.destroy() })
      req.on('end', function () {
        var msg
        try { msg = JSON.parse(body) } catch (e) {
          return json(res, 400, { ok: false, error: '请求体不是合法 JSON' })
        }
        var v = protocol.validate(msg)
        if (!v.ok) { stats.errors++; return json(res, 400, { ok: false, error: v.error }) }
        ingest(msg)
        if (MOCK) mockHandle({ send: function () {} }, msg)   // HTTP 无回执通道
        gw.broadcast(JSON.stringify(msg))
        json(res, 200, { ok: true, delivered: gw.sockets.size })
      })
      return
    }

    if (SERVE_CONSOLE_AT.indexOf(url) !== -1) {
      mark()
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(consoleHtml())
    }
  })

  function close() { gw.close() }

  return {
    server: gw,
    sockets: gw.sockets,
    broadcast: gw.broadcast,
    stats: stats,
    recent: recent,
    mode: MODE,
    close: close,
  }
}

/* ====================================================================== */
/* HTTP 小工具                                                             */
/* ====================================================================== */
var CORS_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Cache-Control': 'no-store',
}

function json(res, code, obj) {
  if (res.headersSent) return
  res.writeHead(code, CORS_HEADERS)
  res.end(JSON.stringify(obj))
}

/* ====================================================================== */
/* 实时指令控制台（给 UE 同学看协议长什么样）                                */
/* ====================================================================== */
function consoleHtml() {
  return [
    '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    '<title>UE 指令网关 · 驱动协议 v1 实时控制台</title>',
    '<style>',
    '*{box-sizing:border-box}body{margin:0;background:#0b1421;color:#dbe8f5;',
    "font:13px/1.7 -apple-system,BlinkMacSystemFont,'PingFang SC',sans-serif}",
    'header{padding:16px 20px;border-bottom:1px solid rgba(255,255,255,.1)}',
    'h1{margin:0;font-size:15px;font-weight:600}',
    'p.sub{margin:5px 0 0;color:#7f97b3;font-size:12px}',
    '.stats{display:flex;gap:18px;padding:12px 20px;border-bottom:1px solid rgba(255,255,255,.1);flex-wrap:wrap}',
    '.stat{color:#7f97b3}.stat b{color:#7fd3ff;font-weight:600}',
    '.log{padding:10px 0;max-height:calc(100vh - 150px);overflow:auto}',
    '.row{display:grid;grid-template-columns:88px 76px 1fr;gap:10px;padding:6px 20px;border-bottom:1px solid rgba(255,255,255,.05)}',
    '.row:hover{background:rgba(255,255,255,.03)}',
    '.t{color:#5d7290;font-variant-numeric:tabular-nums}',
    '.ty{color:#7fb2e8}.msg{color:#a9c3dd;font-family:ui-monospace,Menlo,monospace;white-space:pre-wrap;word-break:break-all}',
    '.empty{padding:40px;text-align:center;color:#5d7290}',
    '</style></head><body>',
    '<header><h1>UE 指令网关 · 驱动协议 v1 实时控制台</h1>',
    '<p class="sub">浏览器下发的每一条驱动指令都会出现在这里。UE 侧收到同样内容，就应产生一致的表情、动作与口型。</p></header>',
    '<div class="stats" id="stats"></div><div class="log" id="log"><div class="empty">等待指令…</div></div>',
    '<script>',
    'var log=document.getElementById("log"),statsEl=document.getElementById("stats"),rows=[];',
    'function pad(n){return(n<10?"0":"")+n}',
    'function summ(m){var p=m.payload||{};switch(m.type){',
    'case"mood":return"表情 → "+(p.label||p.name);',
    'case"expression":return"表情微调 → "+p.name+" × "+(p.intensity==null?1:p.intensity);',
    'case"gesture":return"动作 → "+(p.label||p.name)+"（"+(p.animSeq||"未映射")+"）";',
    'case"gaze":return"视线 x="+(+p.x).toFixed(2)+" 转头"+p.headTurn+"°";',
    'case"speak":return p.state==="start"?("发声：「"+String(p.text||"").slice(0,24)+"」"+(p.visemes?(" 音素"+p.visemes.length+"段"):"")):"停止发声";',
    'case"control":return"控制 → "+p.action;default:return JSON.stringify(p).slice(0,60)}}',
    'function render(){if(!rows.length)return;log.innerHTML="";',
    'rows.slice(0,80).forEach(function(r){var d=document.createElement("div");d.className="row";',
    'var a=document.createElement("span");a.className="t";a.textContent=r.t;',
    'var b=document.createElement("span");b.className="ty";b.textContent=r.m.type;',
    'var c=document.createElement("span");c.className="msg";c.textContent=summ(r.m);',
    'd.appendChild(a);d.appendChild(b);d.appendChild(c);log.appendChild(d)})}',
    'function base(){return location.pathname.replace(/\\/ue-console\\/?$/,"").replace(/\\/$/,"")}',
    'function connect(){var ws=new WebSocket((location.protocol==="https:"?"wss://":"ws://")+location.host+base());',
    'ws.onmessage=function(e){var m;try{m=JSON.parse(e.data)}catch(x){return}',
    'var d=new Date();rows.unshift({t:pad(d.getHours())+":"+pad(d.getMinutes())+":"+pad(d.getSeconds()),m:m});',
    'if(rows.length>200)rows.pop();render()};',
    'ws.onclose=function(){setTimeout(connect,2000)}}',
    'function refresh(){fetch(base()+"/health").then(function(r){return r.json()}).then(function(j){',
    'statsEl.innerHTML="<div class=stat>模式 <b>"+j.mode+"</b></div><div class=stat>浏览器连接 <b>"+j.clients+',
    '"</b></div><div class=stat>收到指令 <b>"+j.stats.received+"</b></div><div class=stat>回执 <b>"+j.stats.acks+',
    '"</b></div><div class=stat>校验失败 <b>"+j.stats.errors+"</b></div>"}).catch(function(){})}',
    'setInterval(refresh,2000);refresh();connect();',
    '</script></body></html>',
  ].join('')
}

/* ====================================================================== */
/* 独立进程入口                                                            */
/* ====================================================================== */
function startCli(argv) {
  argv = argv || process.argv.slice(2)
  function arg(name, def) {
    var i = argv.indexOf('--' + name)
    if (i === -1) return def
    var v = argv[i + 1]
    return (v && v.indexOf('--') !== 0) ? v : true
  }

  var PORT = Number(arg('port', 8890))
  var HOST = String(arg('host', '0.0.0.0'))
  var MOCK = !!arg('mock', false)
  var FORWARD = arg('forward', null)
  var VERBOSE = !!arg('verbose', false)

  var COLORS = { ok: '\x1b[32m', warn: '\x1b[33m', err: '\x1b[31m', dim: '\x1b[90m', '': '' }
  function log(level, text) {
    var t = new Date().toLocaleTimeString('zh-CN')
    console.log((COLORS[level] || '') + '[' + t + ']' + (level ? ' ' + level.toUpperCase() : '') +
      '\x1b[0m ' + text)
  }

  var gateway = createGateway({
    mode: MOCK ? 'mock' : (FORWARD ? 'forward' : 'sink'),
    forwardUrl: typeof FORWARD === 'string' ? FORWARD : null,
    verbose: VERBOSE,
    logger: log,
    serveConsoleAt: ['/', '/console', '/ue-console/'],
  })

  var shown = HOST === '0.0.0.0' ? 'localhost' : HOST
  gateway.server.listen(PORT, HOST, function () {
    console.log('')
    log('ok', 'UE 指令网关已启动')
    console.log('    模式        ' + (MOCK ? '模拟 UE（不需要真实 UE 即可联调）'
      : (FORWARD ? '转发到 ' + FORWARD : '仅落点（抓包排错）')))
    console.log('    指令通道    ws://' + shown + ':' + PORT)
    console.log('    HTTP 中转   POST http://' + shown + ':' + PORT + '/api/ue/signal')
    console.log('    实时控制台  http://' + shown + ':' + PORT + '/')
    console.log('')
    if (MOCK) log('', '浏览器 config.js 设 renderer.ue.player = "ws"，signalingUrl 指向本进程')
    console.log('')
  })

  process.on('SIGINT', function () { log('', '正在退出…'); gateway.close(); process.exit(0) })
}

if (require.main === module) startCli()

module.exports = { createGateway: createGateway, consoleHtml: consoleHtml, startCli: startCli }
