/* WS 通道冒烟测试：连上主服务的 /，发一条 hello 与一条 speak，验证回执。 */
'use strict'
/* 端口跟随 PORT 环境变量，与服务端默认（8080）保持同一口径 */
var URL_ = process.argv[2] || ('ws://127.0.0.1:' + Number(process.env.PORT || 8080) + '/')
var ws = new WebSocket(URL_)
var got = []
var t0 = Date.now()

ws.onopen = function () {
  console.log('已连接 ' + URL_)
  ws.send(JSON.stringify({
    v: 1, proto: 'guide-driver', type: 'control', id: 'c1', ts: Date.now(), seq: 0,
    payload: { action: 'hello', client: 'smoke-test', capabilities: { audio: true } },
  }))
  ws.send(JSON.stringify({
    v: 1, proto: 'guide-driver', type: 'mood', id: 'm1', ts: Date.now(), seq: 1,
    payload: { name: 'welcome', label: '迎宾', intensity: 1,
      arkit: { mouthSmile_L: 0.65, mouthSmile_R: 0.65, browInnerUp: 0.3 } },
  }))
  ws.send(JSON.stringify({
    v: 1, proto: 'guide-driver', type: 'gesture', id: 'g1', ts: Date.now(), seq: 2,
    payload: { name: 'bow', label: '欠身', animSeq: 'AS_Greet_BowLight', duration: 1500 },
  }))
  ws.send(JSON.stringify({
    v: 1, proto: 'guide-driver', type: 'gaze', id: 'z1', ts: Date.now(), seq: 3,
    payload: { x: 0.3, y: -0.1, headTurn: 12 },
  }))
  ws.send(JSON.stringify({
    v: 1, proto: 'guide-driver', type: 'speak', id: 's1', ts: Date.now(), seq: 4,
    payload: { state: 'start', text: '欢迎来到华博文明博物馆', duration: 800,
      visemes: [{ p: 'aa', t0: 0, t1: 200 }, { p: 'E', t0: 200, t1: 400 }] },
  }))
  // 故意发两条坏指令，验证校验分支（这是协议网关该有的防线）
  ws.send(JSON.stringify({ v: 1, proto: 'guide-driver', type: 'mood', id: 'x0', payload: { name: 'greeting_warm' } }))
  ws.send(JSON.stringify({ v: 1, proto: 'guide-driver', type: 'nonsense', id: 'x1', payload: {} }))
}

ws.onmessage = function (ev) {
  got.push(ev.data)
  console.log('← ' + ev.data)
}

setTimeout(function () {
  ws.close()
  var acks = got.filter(function (s) { return s.indexOf('"type":"ack"') !== -1 }).length
  var playing = got.filter(function (s) { return s.indexOf('"playing"') !== -1 }).length
  var done = got.filter(function (s) { return s.indexOf('"done"') !== -1 }).length
  var errors = got.filter(function (s) { return s.indexOf('"error"') !== -1 }).length
  console.log('\n收到的回执：' + acks + ' 条（playing=' + playing + ' done=' + done + ' 校验拦截=' + errors + '）')
  var pass = playing === 1 && done === 1 && errors === 2 && acks === 5
  console.log(pass ? '✅ 全部符合预期' : '❌ 与预期不符')
  console.log('elapsed=' + (Date.now() - t0) + 'ms')
  process.exit(pass ? 0 : 1)
}, 1800)
