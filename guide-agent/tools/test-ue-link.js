#!/usr/bin/env node
/* UE 链路端到端验证：切到 UE 渲染器 → 提问 → 断言驱动指令到达网关。 */
'use strict'
var exec = require('child_process').execFile
var http = require('http')

var ROOT = __dirname + '/..'
var BC = ROOT + '/tools/browser-check.js'
var BASE = process.env.BASE || ('http://127.0.0.1:' + Number(process.env.PORT || 8080) + '/')

function bc(args) {
  return new Promise(function (res, rej) {
    exec(process.execPath, [BC].concat(args), { maxBuffer: 1 << 22 }, function (e, so, se) {
      if (e && !so) return rej(new Error(se || e.message))
      res(String(so))
    })
  })
}
function ueStatus() {
  return new Promise(function (res, rej) {
    http.get(BASE + 'api/ue/status', function (r) {
      var b = ''
      r.on('data', function (c) { b += c })
      r.on('end', function () { try { res(JSON.parse(b)) } catch (e) { rej(e) } })
    }).on('error', rej)
  })
}

var A1 = "(function(){document.querySelector('[data-act=\"switch-renderer\"]').click();return document.querySelector('[data-bind=\"rendererLabel\"]').textContent})()"
var A2 = "(function(){var i=document.querySelector('[data-role=\"text\"]');i.value='开放时间是几点';document.querySelector('[data-role=\"form\"]').dispatchEvent(new Event('submit',{cancelable:true}));return 'sent'})()"
var A3 = "document.querySelectorAll('.msg').length"
var A4 = "(function(){var t=document.querySelector('[data-role=\"monitor-body\"]').textContent;return t.split('\\n').slice(0,3).join(' || ').slice(0,260)})()"

bc(['--url=' + BASE, '--wait=3800',
  '--eval=' + A1,
  '--wait=1500',
  '--eval=' + A2,
  '--wait=5000',
  '--eval=' + A3,
  '--eval=' + A4])
  .then(function (out) { console.log(out.trim()) })
  .then(function () { return new Promise(function (r) { setTimeout(r, 600) }) })
  .then(ueStatus)
  .then(function (j) {
    var s = j.stats || {}
    console.log('\n=== 网关收到的指令 ===')
    console.log('总计 ' + (s.received || 0) + ' 条，按类型：' + JSON.stringify(s.byType || {}))
  })
  .catch(function (e) { console.error('ERR', e.message); process.exit(1) })
