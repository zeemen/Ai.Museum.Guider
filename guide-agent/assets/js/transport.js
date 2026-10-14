/* ==========================================================================
 * 展馆智能导览员 · 驱动指令传输层
 * --------------------------------------------------------------------------
 * 协议与传输解耦。同一个"下发指令"动作，可以走四条通道：
 *   local      同页 SVG 渲染器，不经过网络（零延迟，公网默认）
 *   ws         WebSocket → UE 侧指令网关（展厅终端/局域网，最常用）
 *   datachannel 复用像素流 WebRTC 的 DataChannel（不需要额外端口）
 *   http       POST 到后端，由后端转发给 UE（跨网段、需要鉴权时用）
 *
 * 统一行为：断线自动重连 + 指令队列（重连期间不丢指令）+ 心跳保活。
 * ========================================================================== */
(function (global) {
  'use strict'

  var DEFAULTS = {
    kind: 'local',
    url: '',
    reconnectMin: 800,
    reconnectMax: 8000,
    heartbeatMs: 15000,
    queueLimit: 200,
    // 连续重连失败上限，0 = 一直试。镜像/可选通道应设个上限，
    // 否则平台不支持 WebSocket 时每个访客都会无休止地打服务器。
    maxAttempts: 0,
  }

  function createTransport(options) {
    var o = Object.assign({}, DEFAULTS, options || {})
    var handlers = { message: [], open: [], close: [], error: [], state: [] }
    var queue = []
    var sock = null
    var channel = null
    var state = 'idle'
    var attempt = 0
    var heartbeat = 0
    var closedByUser = false

    function emit(name, arg) {
      var list = handlers[name] || []
      for (var i = 0; i < list.length; i++) {
        try { list[i](arg) } catch (e) { /* 单个回调异常不影响其他订阅者 */ }
      }
    }
    function setState(s) {
      if (state === s) return
      state = s
      emit('state', s)
    }

    /* ---------------- local：同页渲染器，同步派发 ---------------- */
    var localSink = null
    function bindLocal(fn) { localSink = fn }

    /* ---------------- WebSocket ---------------- */
    function wsConnect() {
      setState('connecting')
      var ws
      try { ws = new WebSocket(o.url) } catch (err) {
        emit('error', err); scheduleReconnect(); return
      }
      sock = ws
      ws.onopen = function () {
        attempt = 0
        setState('open')
        emit('open', { kind: 'ws' })
        flushQueue()
        startHeartbeat()
      }
      ws.onmessage = function (ev) {
        var msg = safeParse(ev.data)
        if (msg) emit('message', msg)
      }
      ws.onerror = function (ev) { emit('error', ev) }
      ws.onclose = function () {
        stopHeartbeat()
        setState('closed')
        emit('close', { kind: 'ws' })
        if (!closedByUser) scheduleReconnect()
      }
    }
    function scheduleReconnect() {
      attempt += 1
      if (o.maxAttempts && attempt > o.maxAttempts) {
        setState('giveup')   // 放弃重连：调用方据此知道这条通道暂时不可用
        emit('error', new Error('reconnect attempts exhausted (' + o.maxAttempts + ')'))
        return
      }
      var delay = Math.min(o.reconnectMax, o.reconnectMin * Math.pow(1.6, attempt - 1))
      global.setTimeout(function () {
        if (!closedByUser && state !== 'open') wsConnect()
      }, delay)
    }
    function startHeartbeat() {
      stopHeartbeat()
      if (!o.heartbeatMs) return
      heartbeat = global.setInterval(function () {
        send({ proto: 'guide-driver', type: 'ping', v: 1, ts: Date.now(), payload: {} })
      }, o.heartbeatMs)
    }
    function stopHeartbeat() {
      if (heartbeat) { global.clearInterval(heartbeat); heartbeat = 0 }
    }

    /* ---------------- WebRTC DataChannel（像素流复用） ---------------- */
    function attachDataChannel(dc) {
      channel = dc
      dc.onopen = function () { setState('open'); emit('open', { kind: 'datachannel' }); flushQueue() }
      dc.onmessage = function (ev) {
        var msg = safeParse(ev.data)
        if (msg) emit('message', msg)
      }
      dc.onclose = function () { setState('closed'); emit('close', { kind: 'datachannel' }) }
      dc.onerror = function (ev) { emit('error', ev) }
      if (dc.readyState === 'open') { setState('open'); flushQueue() }
      return function detach() { try { dc.close() } catch (e) {} channel = null }
    }

    /* ---------------- HTTP 中转 ---------------- */
    function httpSend(msg) {
      return fetch(o.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
        keepalive: true,
      }).catch(function (err) { emit('error', err) })
    }

    function flushQueue() {
      while (queue.length) {
        var m = queue.shift()
        rawSend(m)
      }
    }

    function rawSend(msg) {
      if (o.kind === 'local') {
        if (localSink) localSink(msg)
        return true
      }
      if (o.kind === 'ws') {
        if (sock && sock.readyState === 1) { sock.send(JSON.stringify(msg)); return true }
        return false
      }
      if (o.kind === 'datachannel') {
        if (channel && channel.readyState === 'open') { channel.send(JSON.stringify(msg)); return true }
        return false
      }
      if (o.kind === 'http') { httpSend(msg); return true }
      return false
    }

    function safeParse(data) {
      if (typeof data !== 'string') return null
      try { return JSON.parse(data) } catch (e) { return null }
    }

    return {
      kind: o.kind,
      get state() { return state },

      connect: function () {
        closedByUser = false
        if (o.kind === 'ws' && o.url) wsConnect()
        else if (o.kind === 'local' || o.kind === 'http') setState('open')
        else if (o.kind === 'datachannel') setState('connecting') // 等像素流握手后 attach
        return Promise.resolve(state)
      },

      /** 下发一条协议指令；未连接时进队列，连上后按序补发 */
      send: function (msg) {
        if (state !== 'open' && o.kind !== 'local' && o.kind !== 'http') {
          if (queue.length < o.queueLimit) queue.push(msg)
          return false
        }
        return rawSend(msg)
      },

      attachDataChannel: attachDataChannel,
      bindLocal: bindLocal,

      on: function (name, fn) {
        if (!handlers[name]) handlers[name] = []
        handlers[name].push(fn)
        return function off() {
          handlers[name] = handlers[name].filter(function (f) { return f !== fn })
        }
      },

      close: function () {
        closedByUser = true
        stopHeartbeat()
        try { if (sock) sock.close() } catch (e) {}
        try { if (channel) channel.close() } catch (e) {}
        sock = null; channel = null
        setState('closed')
      },
    }
  }

  global.GuideTransport = { create: createTransport }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create: createTransport }
})(typeof window !== 'undefined' ? window : globalThis)
