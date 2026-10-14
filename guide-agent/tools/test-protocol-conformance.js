#!/usr/bin/env node
/* ==========================================================================
 * 驱动协议 v1 一致性验收测试（UE 接入基线）
 * --------------------------------------------------------------------------
 * 以"UE 客户端"的身份连上网关，逐条验证协议语义：
 *   1. control hello   → ack，capabilities 完整（15 viseme / 10 gesture）
 *   2. mood/gesture/gaze → 不回执（仅执行）
 *   3. speak start     → ack playing → ack done（同 id）
 *   4. 同 id 重发       → 忽略，不产生新回执
 *   5. speak 中再 start → 替换，新 id 回 playing
 *   6. interrupt       → ack done + interrupted:true
 *   7. 非法指令         → ack error，error 内容明确
 *   8. 乱序过期 seq     → 静默丢弃
 *   9. 版本不匹配       → ack error
 *
 * 前置：应用服务已启动（PORT=8099 node server/app-server.js）
 * 用法：node tools/test-protocol-conformance.js [ws://127.0.0.1:8099/]
 * ========================================================================== */
'use strict'

var URL_ = process.argv[2] || 'ws://127.0.0.1:8099/'
var PASS = 0, FAIL = 0

function check(name, cond, detail) {
  if (cond) { PASS++; console.log('  ✅ ' + name) }
  else { FAIL++; console.log('  ❌ ' + name + (detail ? ' —— ' + detail : '')) }
}

function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms) }) }

/* 等待满足条件的回执出现；超时返回 null */
function waitFor(ws, desc, pred, timeoutMs) {
  return new Promise(function (res) {
    var buf = []
    function onData(s) { buf.push(s) }
    ws.addEventListener('message', function (ev) { onData(String(ev.data)) })
    var t0 = Date.now()
    ;(function poll() {
      var hit = buf.find(pred)
      if (hit) return res(hit)
      if (Date.now() - t0 > (timeoutMs || 1500)) return res(null)
      setTimeout(poll, 40)
    })()
  })
}

function send(ws, type, id, seq, payload) {
  ws.send(JSON.stringify({ v: 1, proto: 'guide-driver', type: type, id: id,
    ts: Date.now(), seq: seq, payload: payload }))
}
function sendRaw(ws, obj) { ws.send(JSON.stringify(obj)) }

function ackPayload(s) {
  try {
    var m = JSON.parse(s)
    return (m.type === 'ack') ? (m.payload || {}) : null
  } catch (e) { return null }
}

async function main() {
  console.log('连接 ' + URL_)
  var ws = new WebSocket(URL_)
  await new Promise(function (res, rej) {
    ws.onopen = res
    ws.onerror = function (e) { rej(new Error('无法连接指令网关，请先启动应用服务')) }
  })
  console.log('已连接\n== 1. 握手 ==')
  send(ws, 'control', 't1-hello', 0, { action: 'hello', client: 'conformance' })
  var hello = await waitFor(ws, 'hello ack', function (s) {
    var p = ackPayload(s); return p && p.action === 'hello'
  }, 2000)
  check('hello 收到 ack', !!hello)
  if (hello) {
    var hp = ackPayload(hello)
    var cap = hp.capabilities || {}
    check('capabilities.lipSync == arkit', cap.lipSync === 'arkit', JSON.stringify(cap).slice(0, 120))
    check('visemes 列表 15 项', Array.isArray(cap.visemes) && cap.visemes.length === 15)
    check('gestures 列表 10 项', Array.isArray(cap.gestures) && cap.gestures.length === 10)
  }

  console.log('== 2. mood/gesture/gaze 不回执 ==')
  send(ws, 'mood', 't2-mood', 1, { name: 'welcome', label: '迎宾', intensity: 1 })
  send(ws, 'gesture', 't2-ges', 2, { name: 'bow', label: '欠身', animSeq: 'AS_Greet_BowLight', duration: 1500 })
  send(ws, 'gaze', 't2-gaze', 3, { x: 0.3, y: -0.1, headTurn: 12 })
  var noise = await waitFor(ws, 'unexpected ack', function (s) { return ackPayload(s) }, 500)
  check('无回执（执行即确认）', noise === null, noise)

  console.log('== 3. speak start → playing → done ==')
  send(ws, 'speak', 't3-speak', 4, { state: 'start', text: '你好，欢迎来到博物馆',
    duration: 700, visemes: [{ p: 'aa', t0: 0, t1: 300 }, { p: 'ih', t0: 300, t1: 600 }] })
  var playing = await waitFor(ws, 'playing', function (s) {
    var p = ackPayload(s); return p && p.state === 'playing'
  }, 1500)
  check('收到 ack playing', !!playing)
  var done = await waitFor(ws, 'done', function (s) {
    var p = ackPayload(s); return p && p.state === 'done'
  }, 2200)
  check('收到 ack done', !!done)
  check('回执 id 与指令一致', !!done && JSON.parse(done).id === 't3-speak')
  check('done 晚于 playing', !!playing && !!done && done !== playing)

  console.log('== 4. 同 id 重发被忽略 ==')
  var before = (await waitFor(ws, 'quiet', function () { return false }, 400)) === null
  check('通道空闲', before)
  send(ws, 'speak', 't3-speak', 4, { state: 'start', text: '重复', duration: 700 })
  var dup = await waitFor(ws, 'dup ack', function (s) { return ackPayload(s) }, 500)
  check('同 id start 不产生新回执', dup === null, dup)

  console.log('== 5. 说话中再 start → 替换 ==')
  send(ws, 'speak', 't5-a', 5, { state: 'start', text: '第一句', duration: 900 })
  var p5a = await waitFor(ws, 'a playing', function (s) {
    var p = ackPayload(s); return p && p.state === 'playing' && JSON.parse(s).id === 't5-a'
  }, 1200)
  check('第一句 playing', !!p5a)
  send(ws, 'speak', 't5-b', 6, { state: 'start', text: '第二句', duration: 600 })
  var p5b = await waitFor(ws, 'b playing', function (s) {
    var p = ackPayload(s); return p && p.state === 'playing' && JSON.parse(s).id === 't5-b'
  }, 1200)
  check('第二句 playing（替换成功）', !!p5b)

  console.log('== 6. interrupt ==')
  send(ws, 'control', 't6-int', 0, { action: 'interrupt', reason: 'user' })
  var interrupted = await waitFor(ws, 'interrupted', function (s) {
    var p = ackPayload(s); return p && p.state === 'done' && p.interrupted === true
  }, 1200)
  check('interrupt 回 done+interrupted', !!interrupted)

  console.log('== 7. 非法指令 → error 回执 ==')
  sendRaw(ws, { v: 1, proto: 'guide-driver', type: 'mood', id: 't7-bad', ts: Date.now(),
    seq: 7, payload: { name: 'furious' } })
  var err1 = await waitFor(ws, 'unknown mood', function (s) {
    var p = ackPayload(s); return p && p.error && p.error.indexOf('unknown mood') !== -1
  }, 1200)
  check('未知 mood 被拦截且原因明确', !!err1, err1)
  sendRaw(ws, { v: 1, proto: 'guide-driver', type: 'speak', id: 't7-bad2', ts: Date.now(),
    seq: 8, payload: { state: 'rewind' } })
  var err2 = await waitFor(ws, 'bad speak.state', function (s) {
    var p = ackPayload(s); return p && p.error && p.error.indexOf('start|stop|pause') !== -1
  }, 1200)
  check('非法 speak.state 被拦截', !!err2, err2)

  console.log('== 8. 乱序过期 seq 静默丢弃 ==')
  send(ws, 'mood', 't8-stale', 2, { name: 'happy', label: '愉快', intensity: 1 })   /* seq 2 < 当前水位 */
  var stale = await waitFor(ws, 'stale ack', function (s) { return ackPayload(s) }, 500)
  check('过期指令不产生回执', stale === null, stale)

  console.log('== 9. 版本不匹配 ==')
  sendRaw(ws, { v: 99, proto: 'guide-driver', type: 'mood', id: 't9-ver', ts: Date.now(),
    seq: 9, payload: { name: 'happy' } })
  var verr = await waitFor(ws, 'version err', function (s) {
    var p = ackPayload(s); return p && p.error && p.error.indexOf('version') !== -1
  }, 1200)
  check('版本错误被拦截', !!verr, verr)

  ws.close()
  console.log('\n结果：' + PASS + ' 通过，' + FAIL + ' 失败')
  process.exit(FAIL === 0 ? 0 : 1)
}

main().catch(function (e) {
  console.error('❌ ' + e.message)
  process.exit(1)
})
