/* ==========================================================================
 * 极简 WebSocket 服务端（RFC 6455），零依赖
 * --------------------------------------------------------------------------
 * 只用 Node 内置模块实现，避免展厅部署时被 npm 安装卡住 ——
 * 展厅现场往往没有外网，能 `node ue-gateway.js` 直接跑起来比什么都重要。
 *
 * 支持：文本帧、close、ping/pong、分片续帧。不支持：扩展、压缩、二进制分片上限内的常规场景。
 * ========================================================================== */
'use strict'

var crypto = require('crypto')
var EventEmitter = require('events')

var GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'

function acceptKey(key) {
  return crypto.createHash('sha1').update(key + GUID).digest('base64')
}

function createServer(options) {
  options = options || {}
  var emitter = new EventEmitter()
  var sockets = new Set()

  var server = require('http').createServer()

  // 普通 HTTP 请求交给使用方处理；没人处理就 404。
  // 使用方在处理完时调用第三个参数 mark()，否则这里补一个 404。
  server.on('request', function (req, res) {
    var handled = false
    emitter.emit('request', req, res, function mark() { handled = true })
    if (!handled && !res.headersSent) { res.writeHead(404); res.end('not found') }
  })

  server.on('upgrade', function (req, socket) {
    var key = req.headers['sec-websocket-key']
    if (!key) { socket.destroy(); return }

    var headers = [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      'Sec-WebSocket-Accept: ' + acceptKey(key),
      '\r\n',
    ]
    socket.write(headers.join('\r\n'))
    socket.setNoDelay(true)

    var client = new Client(socket, req)
    sockets.add(client)
    emitter.emit('connection', client, req)

    socket.on('close', function () { sockets.delete(client); emitter.emit('disconnect', client) })
    socket.on('error', function () { sockets.delete(client) })
    socket.on('data', function (chunk) { client.push(chunk) })
  })

  function broadcast(text) {
    sockets.forEach(function (c) { c.send(text) })
  }

  return {
    server: server,
    sockets: sockets,
    broadcast: broadcast,
    on: emitter.on.bind(emitter),
    listen: function (port, host, cb) { return server.listen(port, host, cb) },
    close: function () {
      sockets.forEach(function (c) { try { c.close() } catch (e) {} })
      try { server.close() } catch (e) {}
    },
  }
}

/* ------------------------------------------------------------------ */
function Client(socket, req) {
  this.socket = socket
  this.req = req
  this.buffer = Buffer.alloc(0)
  this.fragments = []
  this.fragmentOp = 0
  this.handlers = { message: [], close: [] }
  this.alive = true

  var self = this
  socket.on('close', function () { self.alive = false; self.__emit('close') })
}

Client.prototype.on = function (name, fn) {
  if (this.handlers[name]) this.handlers[name].push(fn)
  return this
}
Client.prototype.__emit = function (name, arg) {
  var l = this.handlers[name] || []
  for (var i = 0; i < l.length; i++) { try { l[i](arg) } catch (e) {} }
}

Client.prototype.push = function (chunk) {
  this.buffer = Buffer.concat([this.buffer, chunk])
  this.__parse()
}

Client.prototype.__parse = function () {
  while (true) {
    var buf = this.buffer
    if (buf.length < 2) return
    var b0 = buf[0], b1 = buf[1]
    var fin = (b0 & 0x80) !== 0
    var opcode = b0 & 0x0f
    var masked = (b1 & 0x80) !== 0
    var len = b1 & 0x7f
    var offset = 2

    if (len === 126) {
      if (buf.length < 4) return
      len = buf.readUInt16BE(2); offset = 4
    } else if (len === 127) {
      if (buf.length < 10) return
      var hi = buf.readUInt32BE(2), lo = buf.readUInt32BE(6)
      len = hi * 4294967296 + lo; offset = 10
    }

    var maskKey = null
    if (masked) {
      if (buf.length < offset + 4) return
      maskKey = buf.slice(offset, offset + 4); offset += 4
    }
    if (buf.length < offset + len) return

    var payload = Buffer.from(buf.slice(offset, offset + len))
    if (maskKey) {
      for (var i = 0; i < payload.length; i++) payload[i] ^= maskKey[i % 4]
    }
    this.buffer = buf.slice(offset + len)

    if (opcode === 0x8) { this.close(); return }                        // close
    if (opcode === 0x9) { this.__sendFrame(0xA, payload); continue }     // ping → pong
    if (opcode === 0xA) { this.alive = true; continue }                  // pong
    if (opcode === 0x1 || opcode === 0x2) {                             // text / binary
      if (!fin) { this.fragments = [payload]; this.fragmentOp = opcode; continue }
      this.__deliver(opcode, payload)
      continue
    }
    if (opcode === 0x0) {                                               // continuation
      this.fragments.push(payload)
      if (fin) {
        var full = Buffer.concat(this.fragments)
        var op = this.fragmentOp
        this.fragments = []
        this.__deliver(op, full)
      }
      continue
    }
    // 未知 opcode：忽略
  }
}

Client.prototype.__deliver = function (opcode, payload) {
  if (opcode !== 0x1) return
  var text = payload.toString('utf8')
  var self = this
  // 支持以换行分隔的多条消息
  text.split('\n').forEach(function (line) {
    line = line.trim()
    if (!line) return
    self.__emit('message', line)
  })
}

Client.prototype.__sendFrame = function (opcode, payload, fin) {
  if (!this.socket.writable) return false
  var len = payload.length
  var header
  if (len < 126) {
    header = Buffer.alloc(2)
    header[1] = len
  } else if (len < 65536) {
    header = Buffer.alloc(4)
    header[1] = 126
    header.writeUInt16BE(len, 2)
  } else {
    header = Buffer.alloc(10)
    header[1] = 127
    header.writeUInt32BE(Math.floor(len / 4294967296), 2)
    header.writeUInt32BE(len % 4294967296, 6)
  }
  header[0] = (fin === false ? 0x00 : 0x80) | opcode
  try {
    this.socket.write(Buffer.concat([header, payload]))
    return true
  } catch (e) { return false }
}

Client.prototype.send = function (text) {
  var data = Buffer.isBuffer(text) ? text : Buffer.from(String(text), 'utf8')
  var MAX = 60000
  if (data.length <= MAX) return this.__sendFrame(0x1, data, true)

  // 分片：首帧 opcode=0x1 fin=0，中间帧 opcode=0x0 fin=0，末帧 opcode=0x0 fin=1
  var first = true
  for (var i = 0; i < data.length; i += MAX) {
    var chunk = data.slice(i, i + MAX)
    var isLast = i + MAX >= data.length
    this.__sendFrame(first ? 0x1 : 0x0, chunk, isLast)
    first = false
  }
  return true
}

Client.prototype.close = function (code) {
  var buf = Buffer.alloc(2)
  buf.writeUInt16BE(code == null ? 1000 : code, 0)
  this.__sendFrame(0x8, buf, true)
  try { this.socket.end() } catch (e) {}
}

module.exports = { createServer: createServer, acceptKey: acceptKey }
