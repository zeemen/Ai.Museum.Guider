#!/usr/bin/env node
/* ==========================================================================
 * 无头浏览器冒烟检查（零依赖）
 * --------------------------------------------------------------------------
 * 直接驱动本机已有的 Chrome（DevTools Protocol），不装 playwright / puppeteer。
 * 做三件事：
 *   ① 采集 console 报错、未捕获异常、加载失败的资源
 *   ② 按需执行若干段页面内表达式并打印结果
 *   ③ 按需截图
 *
 * 用法：
 *   node tools/browser-check.js --url=http://127.0.0.1:8080/ \
 *        --eval="document.title" --eval="!!window.GuideApp" \
 *        --wait=3500 --shot=/tmp/shot.png
 * ========================================================================== */
'use strict'

var child = require('child_process')
var fs = require('fs')
var os = require('os')
var path = require('path')
var http = require('http')

var CHROME = process.env.CHROME_BIN ||
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'

var argv = process.argv.slice(2)
function many(name) {
  var out = []
  argv.forEach(function (a, i) {
    if (a.indexOf('--' + name + '=') === 0) out.push(a.slice(name.length + 3))
    else if (a === '--' + name && argv[i + 1]) out.push(argv[i + 1])
  })
  return out
}
function one(name, def) { var v = many(name); return v.length ? v[0] : def }

var URL_ = one('url', 'http://127.0.0.1:' + Number(process.env.PORT || 8080) + '/')
var EVALS = many('eval')
var PRESETS = many('preset')     // 注入脚本：在每个页面脚本执行前跑
var WAIT = Number(one('wait', 4000))
var SHOT = one('shot', null)
var PORT = Number(one('port', 9333))
var W = Number(one('w', 1440))
var H = Number(one('h', 900))

var profile = path.join(os.tmpdir(), 'guide-cdp-' + Date.now())

var chrome = child.spawn(CHROME, [
  '--headless=new',
  // 在受限环境（CI / 沙箱）里 Chrome 自己的 seccomp 沙箱起不来，会直接 SIGTRAP 退出。
  // 我们访问的是本机自己的页面，关掉它换取「能跑起来」。
  '--no-sandbox',
  '--disable-setuid-sandbox',
  '--disable-dev-shm-usage',
  '--disable-gpu',
  '--no-first-run',
  '--no-default-browser-check',
  '--disable-extensions',
  '--hide-scrollbars',
  '--mute-audio',
  '--window-size=' + W + ',' + H,
  '--user-data-dir=' + profile,
  '--remote-debugging-port=' + PORT,
  'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] })

var stderr = ''
chrome.stderr.on('data', function (d) { stderr += d })

function get(pathname) {
  return new Promise(function (resolve, reject) {
    var req = http.get({ host: '127.0.0.1', port: PORT, path: pathname }, function (r) {
      var b = ''
      r.on('data', function (c) { b += c })
      r.on('end', function () {
        try { resolve(JSON.parse(b)) } catch (e) { reject(new Error('bad json from ' + pathname)) }
      })
    })
    req.on('error', reject)
  })
}

function waitForDevTools(tries) {
  tries = tries == null ? 60 : tries
  return get('/json/version').catch(function (e) {
    if (!tries) throw e
    return new Promise(function (r) { setTimeout(r, 250) }).then(function () { return waitForDevTools(tries - 1) })
  })
}

function createClient(wsUrl) {
  return new Promise(function (resolve, reject) {
    var ws = new WebSocket(wsUrl)
    var id = 0
    var pending = {}
    var listeners = {}

    ws.onopen = function () {
      resolve({
        send: function (method, params) {
          return new Promise(function (res, rej) {
            var mid = ++id
            pending[mid] = { res: res, rej: rej }
            ws.send(JSON.stringify({ id: mid, method: method, params: params || {} }))
          })
        },
        on: function (ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn) },
        close: function () { try { ws.close() } catch (e) {} },
      })
    }
    ws.onerror = function (e) { reject(new Error('ws error: ' + (e.message || 'unknown'))) }
    ws.onmessage = function (ev) {
      var msg
      try { msg = JSON.parse(ev.data) } catch (e) { return }
      if (msg.id && pending[msg.id]) {
        var p = pending[msg.id]
        delete pending[msg.id]
        if (msg.error) p.rej(new Error(msg.error.message))
        else p.res(msg.result)
        return
      }
      if (msg.method) (listeners[msg.method] || []).forEach(function (f) { f(msg.params) })
    }
  })
}

var problems = []
var consoleNoise = []

function fmtRemote(o) {
  if (!o) return ''
  if (o.type === 'string') return o.value
  if (o.value !== undefined) return JSON.stringify(o.value)
  if (o.description) return o.description
  return o.type || ''
}

/* ---------------- 主流程 ---------------- */
waitForDevTools().then(function () {
  return get('/json/list')
}).then(function (list) {
  var page = (list || []).filter(function (t) { return t.type === 'page' })[0]
  if (!page) throw new Error('找不到可用的页面目标')
  return createClient(page.webSocketDebuggerUrl)
}).then(function (c) {
  c.on('Runtime.consoleAPICalled', function (p) {
    var text = (p.args || []).map(fmtRemote).join(' ')
    if (p.type === 'error') problems.push('console.error: ' + text)
    else if (p.type === 'warning') consoleNoise.push('console.warn: ' + text)
    else consoleNoise.push('console.' + p.type + ': ' + text)
  })
  c.on('Runtime.exceptionThrown', function (p) {
    var d = p.exceptionDetails || {}
    var desc = (d.exception && (d.exception.description || d.exception.value)) || d.text || '未知异常'
    problems.push('未捕获异常: ' + String(desc).split('\n')[0])
  })
  c.on('Log.entryAdded', function (p) {
    var e = p.entry || {}
    if (e.level === 'error') problems.push('日志错误: ' + e.text + (e.url ? ' @ ' + e.url : ''))
  })
  c.on('Network.loadingFailed', function (p) {
    if (p.blockedReason === 'inspector' || p.canceled) return
    problems.push('资源加载失败: ' + (p.errorText || '?') + '  type=' + p.type)
  })

  var steps = []
  steps.push(c.send('Runtime.enable'))
  steps.push(c.send('Log.enable'))
  steps.push(c.send('Page.enable'))
  steps.push(c.send('Network.enable'))
  steps.push(c.send('Emulation.setDeviceMetricsOverride', {
    width: W, height: H, deviceScaleFactor: 1, mobile: false,
  }))

  return Promise.all(steps).then(function () {
    // 预置脚本在页面任何脚本之前执行（用于测试桩，例如替换云服务访问层）
    var inject = Promise.resolve()
    PRESETS.forEach(function (file) {
      inject = inject.then(function () {
        var src = fs.readFileSync(path.resolve(file), 'utf8')
        return c.send('Page.addScriptToEvaluateOnNewDocument', { source: src })
      })
    })
    return inject
  }).then(function () {
    var loaded = new Promise(function (resolve) {
      var done = false
      c.on('Page.loadEventFired', function () { if (!done) { done = true; resolve() } })
      setTimeout(function () { if (!done) { done = true; resolve() } }, WAIT + 6000)
    })
    return c.send('Page.navigate', { url: URL_ }).then(function () { return loaded })
  }).then(function () {
    return new Promise(function (r) { setTimeout(r, WAIT) })
  }).then(function () {
    if (!EVALS.length) return []
    var chain = Promise.resolve()
    var results = []
    EVALS.forEach(function (expr) {
      chain = chain.then(function () {
        return c.send('Runtime.evaluate', {
          expression: '(function(){ try { return ' + expr + ' } catch(e) { return "EVAL_ERROR: " + e.message } })()',
          returnByValue: true,
          awaitPromise: true,
        }).then(function (r) {
          var v = r && r.result && r.result.value
          if (r && r.exceptionDetails) v = 'EVAL_ERROR: ' + (r.exceptionDetails.text || '')
          results.push({ expr: expr, value: v })
        })
      })
    })
    return chain.then(function () { return results })
  }).then(function (results) {
    if (SHOT) {
      return c.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true })
        .then(function (r) {
          fs.writeFileSync(SHOT, Buffer.from(r.data, 'base64'))
          return results
        })
    }
    return results
  }).then(function (results) {
    console.log('=== 检查目标 ' + URL_ + ' ===')
    if (results.length) {
      console.log('\n--- 页面内表达式 ---')
      results.forEach(function (r) {
        console.log('  ' + r.expr + '\n    → ' + JSON.stringify(r.value))
      })
    }
    if (consoleNoise.length) {
      console.log('\n--- console 输出（非错误）---')
      consoleNoise.slice(0, 30).forEach(function (l) { console.log('  ' + l) })
    }
    console.log('\n--- 问题清单 ---')
    if (!problems.length) console.log('  ✅ 没有 console 报错、未捕获异常或资源加载失败')
    else problems.forEach(function (p) { console.log('  ❌ ' + p) })
    if (SHOT) console.log('\n截图已保存：' + SHOT)
    return problems.length
  })
  .then(function (n) { c.close(); return n })
}).then(function (n) {
  chrome.kill()
  try { fs.rmSync(profile, { recursive: true, force: true }) } catch (e) {}
  process.exit(n ? 1 : 0)
}).catch(function (e) {
  console.error('检查脚本自身出错：' + (e && e.message || e))
  if (stderr) console.error(stderr.split('\n').slice(0, 12).join('\n'))
  try { chrome.kill() } catch (x) {}
  process.exit(2)
})
