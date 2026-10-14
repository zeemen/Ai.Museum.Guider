/* ==========================================================================
 * 展馆智能导览员 · UE5 数字人渲染器（像素流 Pixel Streaming）
 * --------------------------------------------------------------------------
 * 与 renderer-svg.js 实现完全相同的接口，因此 Stage / 对话大脑无需感知差异。
 *
 * 三种播放器后端（按现场条件切换，接口一致）：
 *   epic  —— 复用 Epic 官方像素流前端库 window.PixelStreaming（生产推荐）
 *   ws    —— 内置的原生 WebRTC 客户端，直连 UE 信令服务（Cirrus），无需外部库
 *   mock  —— 本地占位渲染器：不连 GPU 主机，但完整消费协议指令并把指令流
 *            可视化出来。用于 UE 团队未就绪前，先把"大脑→协议→表现层"整条链路
 *            跑通并验收；也是给 UE 侧的联调参照物。
 *
 * 音频归属：UE 渲染器由 UE 自己播音频（随像素流回传），因此
 *   capabilities.streamsAudio = true，Stage 不会再播浏览器音频，避免双声。
 * ========================================================================== */
(function (global) {
  'use strict'

  var P = global.GuideProtocol

  var DEFAULTS = {
    player: 'mock',
    // 信令服务地址（UE 打包时 -PixelStreamingURL=ws://<host>:8888）
    signalingUrl: '',
    // 官方前端库模式下，页面里注入的全局对象名
    globalName: 'PixelStreaming',
    streamerId: '',          // 留空则自动订阅第一个可用流
    autoConnect: true,
    // 像素流画质（官方库参数）
    quality: { MinQP: 20, MaxQP: 40, TargetBitrate: 20000 },
    // mock 模式下是否显示指令监视器
    showCommandMonitor: true,
    // 无信号多久视为离线（毫秒）
    offlineAfterMs: 8000,
    // 指令镜像通道：把每条协议指令同时转发到这台 WS（通常指向 UE 指令网关）。
    // mock 占位渲染器也走它 —— 这样没有 GPU 主机时，/ue-console/ 依然能看到真实流量。
    mirrorUrl: '',
  }

  function createUeRenderer() {
    return {
      kind: 'ue-pixelstreaming',
      label: 'UE5 数字人（像素流）',
      capabilities: {
        dimensional: true,
        lipSync: 'arkit',
        expressions: true,
        gestures: true,
        gaze: true,
        streamsAudio: true,     // ★ UE 播放音频，浏览器不要重复播
      },

      mount: function (container, config) {
        var cfg = Object.assign({}, DEFAULTS, config || {})
        var handlers = { state: [], speakEnd: [], status: [] }
        var status = 'idle'
        var player = null          // 当前播放器后端
        var conn = null            // 连接资源句柄
        var lastSignalAt = 0
        var watchdog = 0
        var speakToken = 0

        /* ---------------- DOM：视频层 + 状态角标 + 指令监视器 ---------------- */
        var root = document.createElement('div')
        root.className = 'ue-stage'
        root.innerHTML =
          '<div class="ue-video-slot"></div>' +
          '<div class="ue-badge" data-role="badge">正在连接数字人…</div>' +
          '<div class="ue-monitor" data-role="monitor" hidden>' +
          '  <div class="ue-monitor-hd">驱动指令流（协议 v1）</div>' +
          '  <div class="ue-monitor-bd" data-role="monitor-body"></div>' +
          '</div>'
        container.innerHTML = ''
        container.appendChild(root)

        var slot = root.querySelector('.ue-video-slot')
        var badge = root.querySelector('[data-role="badge"]')
        var monitor = root.querySelector('[data-role="monitor"]')
        var monitorBody = root.querySelector('[data-role="monitor-body"]')
        if (cfg.player === 'mock' && cfg.showCommandMonitor) monitor.hidden = false

        /* ---------------- 指令镜像通道（可选） ----------------
         * 独立于播放器后端：不管 UE 是真在线还是占位渲染，指令都同步一份到网关，
         * 供 /ue-console/ 实时观察与抓包。断线自动重连，重连期间指令进队列不丢。 */
        var mirror = null
        if (cfg.mirrorUrl && global.GuideTransport) {
          mirror = global.GuideTransport.create({
            kind: 'ws', url: cfg.mirrorUrl,
            maxAttempts: 6,   // 平台不支持 WS 时安静放弃，别让每个访客都去敲服务器
          })
          mirror.connect()
        }
        function mirrorSend(command) {
          if (mirror) { try { mirror.send(command) } catch (e) {} }
        }

        function emit(name, arg) {
          var l = handlers[name] || []
          for (var i = 0; i < l.length; i++) { try { l[i](arg) } catch (e) {} }
        }
        function setStatus(s, text) {
          status = s
          badge.textContent = text || s
          badge.setAttribute('data-status', s)
          emit('status', { status: s, text: text })
          emit('state', { kind: 'ue', status: s })
        }

        /* ---------------- 指令监视器：把发往 UE 的指令可视化 ---------------- */
        function logCommand(command) {
          if (!monitorBody) return
          var row = document.createElement('div')
          row.className = 'ue-monitor-row'
          var label = describe(command)
          row.innerHTML = '<span class="ue-monitor-t">' + fmtTime(command.ts) + '</span>' +
                          '<span class="ue-monitor-type">' + command.type + '</span>' +
                          '<span class="ue-monitor-txt"></span>'
          row.querySelector('.ue-monitor-txt').textContent = label
          monitorBody.insertBefore(row, monitorBody.firstChild)
          while (monitorBody.childNodes.length > 60) monitorBody.removeChild(monitorBody.lastChild)
        }
        function describe(c) {
          var p = c.payload || {}
          switch (c.type) {
            case 'mood': return p.label || p.name
            case 'gesture': return (p.label || p.name) + ' → ' + (p.animSeq || '未配置动作资源')
            case 'expression': return p.name + ' × ' + (p.intensity == null ? 1 : p.intensity)
            case 'gaze': return 'x=' + p.x.toFixed(2) + ' y=' + p.y.toFixed(2) + ' 转头 ' + p.headTurn + '°'
            case 'speak':
              if (p.state !== 'start') return '停止发声'
              return '「' + String(p.text || '').slice(0, 16) + (String(p.text || '').length > 16 ? '…' : '') + '」' +
                     (p.visemes ? ' · ' + p.visemes.length + ' 音素 / ' + Math.round(p.duration) + 'ms' : ' · 近似口型')
            case 'control': return p.action + (p.reason ? ' (' + p.reason + ')' : '')
            default: return JSON.stringify(p).slice(0, 40)
          }
        }
        function fmtTime(ts) {
          var d = new Date(ts || Date.now())
          return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds())
        }
        function pad(n) { return (n < 10 ? '0' : '') + n }

        /* ---------------- 播放器后端 1：Epic 官方像素流前端库 ---------------- */
        function mountEpic() {
          var Lib = global[cfg.globalName]
          if (!Lib) {
            setStatus('error', '未找到官方像素流前端库，已回退本地占位渲染器')
            return mountMock()
          }
          var ps = new Lib({
            signallingServerUrl: cfg.signalingUrl,
            initialSettings: {
              AutoConnect: true,
              AutoPlayVideo: true,
              ...(cfg.quality || {}),
            },
          })
          ps.addEventListener('videoInitialized', function () {
            var v = ps.rootElement && ps.rootElement.querySelector('video')
            if (v) { v.className = 'ue-video'; slot.appendChild(v) }
            setStatus('online', '数字人在线')
          })
          ps.addEventListener('webRtcConnecting', function () { setStatus('connecting', '正在建立像素流…') })
          ps.addEventListener('webRtcConnected', function () { setStatus('online', '数字人在线'); lastSignalAt = Date.now() })
          ps.addEventListener('webRtcDisconnected', function () { setStatus('offline', '数字人连接中断') })
          ps.addEventListener('playStream', function () { lastSignalAt = Date.now() })
          try { ps.activate() } catch (e) {}
          player = 'epic'
          conn = { kind: 'epic', instance: ps }
          startWatchdog()
          return Promise.resolve()
        }

        /* ---------------- 播放器后端 2：内置原生 WebRTC 客户端（Cirrus 信令） ----------
         * 消息约定与 UE5 自带信令服务一致：
         *   → {type:'list'} 取流列表
         *   → {type:'subscribe', streamerId} 订阅
         *   → {type:'answer', sdp} 回 answer
         *   → {type:'iceCandidate', candidate} 交换 ICE
         *   ← {type:'offer'|'iceCandidate'|'streamerList'|'playerCount'}
         * 玩家→UE 的自定义指令走名为 sendDataChannel 的数据通道。
         * -------------------------------------------------------------- */
        function mountWs() {
          if (!cfg.signalingUrl) {
            setStatus('error', '未配置信令地址，已回退本地占位渲染器')
            return mountMock()
          }
          setStatus('connecting', '正在连接信令服务…')
          var video = document.createElement('video')
          video.className = 'ue-video'
          video.autoplay = true
          video.playsInline = true
          video.muted = false
          slot.appendChild(video)

          var pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] })
          var sendCh = null
          var sig = new WebSocket(cfg.signalingUrl)

          function sendSig(obj) { try { sig.send(JSON.stringify(obj)) } catch (e) {} }

          sig.onopen = function () { sendSig({ type: 'list' }) }
          sig.onmessage = function (ev) {
            var msg
            try { msg = JSON.parse(ev.data) } catch (e) { return }
            lastSignalAt = Date.now()
            switch (msg.type) {
              case 'list':
                if (msg.streamers && msg.streamers.length) {
                  var sid = cfg.streamerId || (msg.streamers.find(function (s) { return s.ready }) || msg.streamers[0]).id
                  setStatus('connecting', '正在订阅数字人视频流…')
                  sendSig({ type: 'subscribe', streamerId: sid })
                } else {
                  setStatus('offline', '展厅数字人未开机（信令服务无可用流）')
                }
                break
              case 'streamerList':
                if (msg.ids && msg.ids.length) sendSig({ type: 'subscribe', streamerId: cfg.streamerId || msg.ids[0] })
                break
              case 'offer':
                pc.setRemoteDescription(new RTCSessionDescription(msg))
                  .then(function () { return pc.createAnswer() })
                  .then(function (answer) { return pc.setLocalDescription(answer) })
                  .then(function () { sendSig({ type: 'answer', sdp: pc.localDescription.sdp }) })
                  .catch(function () { setStatus('error', '像素流协商失败') })
                break
              case 'iceCandidate':
                if (msg.candidate) pc.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(function () {})
                break
              case 'playerCount':
                // 观众数变化可用于运营统计，这里只记录
                break
            }
          }
          sig.onerror = function () { setStatus('error', '信令连接异常') }
          sig.onclose = function () { setStatus('offline', '信令连接已断开') }

          pc.addTransceiver('video', { direction: 'recvonly' })
          pc.addTransceiver('audio', { direction: 'recvonly' })
          sendCh = pc.createDataChannel('sendDataChannel')

          pc.ontrack = function (ev) {
            if (ev.streams && ev.streams[0]) {
              video.srcObject = ev.streams[0]
              video.play().catch(function () {})
              setStatus('online', '数字人在线')
            }
          }
          pc.onicecandidate = function (ev) {
            if (ev.candidate) sendSig({ type: 'iceCandidate', candidate: ev.candidate })
          }
          pc.onconnectionstatechange = function () {
            if (pc.connectionState === 'connected') setStatus('online', '数字人在线')
            else if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') setStatus('offline', '数字人连接中断')
          }

          player = 'ws'
          conn = {
            kind: 'ws',
            pc: pc,
            sig: sig,
            channel: function () { return sendCh },
            close: function () {
              try { if (sendCh) sendCh.close() } catch (e) {}
              try { pc.close() } catch (e) {}
              try { sig.close() } catch (e) {}
            },
          }
          startWatchdog()
          return Promise.resolve()
        }

        /* ---------------- 播放器后端 3：本地占位渲染器（mock） ----------------
         * 完整读取协议指令，驱动一个本地 SVG 形象 + 指令监视器，
         * 让整条链路在没有 GPU 主机时也能被验收。
         * -------------------------------------------------------------- */
        var mockAvatar = null
        function mountMock() {
          var box = document.createElement('div')
          box.className = 'ue-mock'
          box.innerHTML =
            '<div class="ue-mock-frame"><div class="ue-mock-portrait"></div></div>' +
            '<div class="ue-mock-note">本地占位渲染器 · 未接入 GPU 主机<br>' +
            '<span>协议指令已按 UE 契约生成，接入展厅主机后自动切换</span></div>'
          slot.appendChild(box)
          var portrait = box.querySelector('.ue-mock-portrait')
          // 复用 SVG 形象作为占位，同时验证协议映射正确
          mockAvatar = global.GuideAvatar.create(portrait, { width: 320, height: 500 })
          mockAvatar.setMood('idle')
          player = 'mock'
          conn = { kind: 'mock' }
          setStatus('mock', '本地占位渲染器（协议链路已通）')
          return Promise.resolve()
        }

        /* ---------------- 离线看门狗：展厅主机掉线要有明确提示 ---------------- */
        function startWatchdog() {
          stopWatchdog()
          if (!cfg.offlineAfterMs) return
          watchdog = global.setInterval(function () {
            if (player === 'mock') return
            if (lastSignalAt && Date.now() - lastSignalAt > cfg.offlineAfterMs && status === 'online') {
              setStatus('offline', '数字人信号中断（请检查展厅主机）')
            }
          }, 3000)
        }
        function stopWatchdog() { if (watchdog) { global.clearInterval(watchdog); watchdog = 0 } }

        /* ---------------- 把指令发到 UE ---------------- */
        function toUE(command) {
          var url = cfg.signalingUrl
          var wire = JSON.stringify(command)
          if (player === 'epic') {
            var ps = conn && conn.instance
            if (ps && typeof ps.sendMessage === 'function') {
              try { ps.sendMessage(wire); return true } catch (e) { return false }
            }
            return false
          }
          if (player === 'ws') {
            var ch = conn && conn.channel && conn.channel()
            if (ch && ch.readyState === 'open') { try { ch.send(wire); return true } catch (e) { return false } }
            return false
          }
          return false   // mock 不发网络，只走本地占位
        }

        /* ---------------- 协议指令处理 ---------------- */
        function apply(command) {
          var r = P.validate(command)
          if (!r.ok) return { ok: false, error: r.error }
          var p = command.payload

          mirrorSend(command)   // 先镜像再执行，控制台看到的时间更接近下发时刻

          if (cfg.player === 'mock') {
            logCommand(command)
            // 占位渲染器用 SVG 身份执行，验证"语义→表现"的映射是否完整
            return applyToMock(command)
          }

          var sent = toUE(command)

          // 口型时间轴需要归零起点：把 Stage 给的起播时刻带上，便于 UE 侧对齐
          if (command.type === 'speak' && p.state === 'start') {
            speakToken += 1
          }
          if (command.type === 'control' && p.action === 'interrupt') {
            speakToken += 1
          }
          emit('state', { kind: 'ue', sent: sent, type: command.type, id: command.id })
          return { ok: true, sent: sent }
        }

        function applyToMock(command) {
          var p = command.payload
          switch (command.type) {
            case 'mood': mockAvatar.setMood(p.name, { keepGesture: !!p.keepGesture }); break
            case 'expression': mockAvatar.setExpression(p.name, p.duration); break
            case 'gesture': mockAvatar.playGesture(p.name, { dur: p.duration }); break
            case 'gaze': mockAvatar.setGaze(p.x, p.y); if (p.headTurn) mockAvatar.lookAt(p.headTurn); break
            case 'speak':
              if (p.state === 'start') {
                mockAvatar.setMood('speaking'); mockAvatar.setSpeaking(true)
                runMockVisemes(p.visemes || [], p.duration, p.text)
              } else {
                mockAvatar.setSpeaking(false); mockAvatar.closeMouth(); mockAvatar.setMood('listening')
                emit('speakEnd', { state: p.state })
              }
              break
            case 'control':
              if (p.action === 'interrupt') {
                mockAvatar.setSpeaking(false); mockAvatar.closeMouth(); mockAvatar.stopGesture(); mockAvatar.setMood('listening')
                emit('speakEnd', { interrupted: true })
              } else if (p.action === 'reset') { mockAvatar.setMood('idle') }
              else if (p.action === 'greet') { mockAvatar.setMood('welcome') }
              break
          }
          return { ok: true, sent: false, mock: true }
        }

        var mockTimer = 0
        function runMockVisemes(visemes, durationMs, text) {
          if (mockTimer) { cancelAnimationFrame(mockTimer); mockTimer = 0 }
          var token = speakToken
          var t0 = performance.now()
          var list = visemes && visemes.length ? visemes : approx(text, durationMs)
          var idx = 0
          var openMap = { aa: 1, E: 0.72, oh: 0.7, ou: 0.5, ih: 0.55, RR: 0.62, CH: 0.5, SS: 0.42, kk: 0.6, DD: 0.45, FF: 0.4, nn: 0.3, TH: 0.45, PP: 0.06, sil: 0.04 }
          function tick() {
            if (token !== speakToken) return
            var now = performance.now() - t0
            while (idx < list.length && list[idx].t0 <= now) {
              var v = list[idx]
              var order = P.VISEME_KEYS
              mockAvatar.pulseViseme((Math.max(0, order.indexOf(v.p)) + 3) * 13, openMap[v.p] == null ? 0.6 : openMap[v.p])
              idx += 1
            }
            if (idx < list.length || (durationMs && now < durationMs)) mockTimer = requestAnimationFrame(tick)
            else mockAvatar.closeMouth()
          }
          mockTimer = requestAnimationFrame(tick)
        }
        function approx(text, durationMs) {
          var chars = Array.from(String(text || ''))
          var n = chars.length || 1
          var per = (durationMs > 0 ? durationMs : n * 190) / n
          return chars.map(function (c, i) { return { p: (P.guessViseme(c)[0] || 'aa'), t0: i * per, t1: (i + 1) * per } })
        }

        /* ---------------- 启动 ---------------- */
        var boot = Promise.resolve()
        if (cfg.autoConnect) {
          if (cfg.player === 'epic') boot = mountEpic()
          else if (cfg.player === 'ws') boot = mountWs()
          else boot = mountMock()
        } else {
          setStatus('idle', '等待接入数字人')
        }

        return boot.then(function () {
          return {
            kind: 'ue-pixelstreaming',
            capabilities: createUeRenderer().capabilities,
            backend: function () { return player },
            apply: apply,
            /** 供像素流握手完成后回挂 DataChannel（如信令由外部接管） */
            attachDataChannel: function (dc) {
              if (!conn) return
              conn.channel = function () { return dc }
              dc.onopen = function () { setStatus('online', '数字人在线'); lastSignalAt = Date.now() }
              dc.onmessage = function (ev) {
                lastSignalAt = Date.now()
                try { emit('state', { kind: 'ue', fromUE: JSON.parse(ev.data) }) } catch (e) {}
              }
            },
            reset: function () { apply(P.cmd.control('reset')) },
            on: function (name, fn) {
              if (!handlers[name]) handlers[name] = []
              handlers[name].push(fn)
              return function off() { handlers[name] = handlers[name].filter(function (f) { return f !== fn }) }
            },
            get status() { return status },
            destroy: function () {
              stopWatchdog()
              if (mirror) { try { mirror.close() } catch (e) {} mirror = null }
              if (mockTimer) cancelAnimationFrame(mockTimer)
              if (mockAvatar) mockAvatar.destroy()
              if (conn && conn.close) try { conn.close() } catch (e) {}
              if (conn && conn.instance) try { conn.instance.destroy && conn.instance.destroy() } catch (e) {}
              container.innerHTML = ''
            },
          }
        })
      },
    }
  }

  global.GuideRenderers = global.GuideRenderers || {}
  global.GuideRenderers.ue = createUeRenderer
})(window)
