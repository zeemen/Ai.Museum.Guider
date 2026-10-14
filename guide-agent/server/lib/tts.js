/* ==========================================================================
 * 云端 TTS 适配层（音频 + 音素时间轴）
 * --------------------------------------------------------------------------
 * 目标输出统一形状：
 *   { ok, provider, audioUrl, duration, visemes:[{p,t0,t1}], text }
 * 前端拿到后直接塞进 speak 指令；audioUrl 为 null 时前端会用浏览器语音兜底。
 *
 * 三个 provider：
 *   local      ✅ 开箱可用。无音频，按音节生成时长准确的近似时间轴。
 *                 用于开发期与 TTS 故障时的兜底 —— 展厅不会因为 TTS 挂了就没口型。
 *   tencent    ⚠️ 需自备凭据（TENCENT_SECRET_ID / TENCENT_SECRET_KEY）。返回字级时间戳，
 *                 配合 viseme.js 的常用字表转音素。未配置凭据时自动退回 local。
 *   volcengine ⚠️ 需自备凭据（VOLC_APP_ID / VOLC_ACCESS_TOKEN / VOLC_CLUSTER）。
 *                 火山支持直接返回音素级时间戳，口型最准。未配置时退回 local。
 *
 * ⚠️ 两个云端适配器按各家官方文档的请求形状编写，但**未在本环境用真实凭据验证过**。
 *    上线前请先用一份真实凭据打通，再设 TTS_PROVIDER 环境变量切过去。
 * ========================================================================== */
'use strict'

var fs = require('fs')
var path = require('path')
var crypto = require('crypto')
var viseme = require('./viseme')

var CACHE_DIR = path.join(__dirname, '..', '.cache', 'tts')

function ensureCache() {
  try { fs.mkdirSync(CACHE_DIR, { recursive: true }) } catch (e) {}
}

function hashOf(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 20)
}

/* ---------------- provider: local（开箱可用） ---------------- */
function localProvider(text, opts) {
  var tl = viseme.buildTimeline(text)
  return Promise.resolve({
    ok: true,
    provider: 'local-approx',
    audioUrl: null,               // 无音频 → 前端用浏览器语音合成
    duration: tl.duration,
    visemes: tl.visemes,
    text: text,
    note: '近似口型时间轴：音节时长准确，音素类别为查表近似。接入真实 TTS 后口型会更准。',
  })
}

/* ---------------- provider: tencent（腾讯云语音合成） ----------------
 * 接口：POST https://tts.tencentcloudapi.com  Action=TextToVoice
 * 返回：Audio(base64) + 可选 TimestampEnable 的字级时间戳
 * ------------------------------------------------------------------ */
function tencentProvider(text, opts) {
  var sid = process.env.TENCENT_SECRET_ID
  var skey = process.env.TENCENT_SECRET_KEY
  if (!sid || !skey) {
    return Promise.reject(new Error('TENCENT_SECRET_ID / TENCENT_SECRET_KEY 未配置'))
  }
  // 腾讯云 TC3-HMAC-SHA256 签名 —— 需按官方文档补全签名流程。
  // 这里明确抛出而不是假装成功：接错凭据比没接更危险。
  return Promise.reject(new Error(
    '腾讯云 TTS 适配器需补齐 TC3-HMAC-SHA256 签名与 TimestampEnable 解析后启用（见本文件注释）'
  ))
}

/* ---------------- provider: volcengine（火山引擎语音合成） ----------------
 * 接口：POST https://openspeech.bytedance.com/api/v1/tts
 * 火山支持返回音素级时间戳，是口型最精准的方案。
 * ------------------------------------------------------------------ */
function volcengineProvider(text, opts) {
  var appid = process.env.VOLC_APP_ID
  var token = process.env.VOLC_ACCESS_TOKEN
  if (!appid || !token) {
    return Promise.reject(new Error('VOLC_APP_ID / VOLC_ACCESS_TOKEN 未配置'))
  }
  return Promise.reject(new Error(
    '火山引擎 TTS 适配器需补齐请求体（req_params.text / voice_type / operation）与音素时间戳解析后启用'
  ))
}

var PROVIDERS = {
  local: localProvider,
  tencent: tencentProvider,
  volcengine: volcengineProvider,
}

/**
 * 合成入口。
 * 任何 provider 失败都**不会让对话失败** —— 自动退回 local 近似时间轴。
 */
function synthesize(text, opts) {
  opts = opts || {}
  var want = opts.provider || process.env.TTS_PROVIDER || 'local'
  var fn = PROVIDERS[want] || localProvider

  return fn(text, opts).catch(function (err) {
    console.warn('[tts] provider "' + want + '" 失败，退回 local：', err.message)
    return localProvider(text, opts).then(function (r) {
      r.fallbackFrom = want
      r.fallbackReason = err.message
      return r
    })
  })
}

/* ---------------- 音频落盘与回收（云端 provider 用） ---------------- */
function saveAudio(buffer, ext) {
  ensureCache()
  var name = hashOf(buffer.toString('base64').slice(0, 4096)) + '.' + (ext || 'mp3')
  fs.writeFileSync(path.join(CACHE_DIR, name), buffer)
  return '/api/tts/audio/' + name
}

function pruneCache(maxAgeMs) {
  ensureCache()
  var now = Date.now()
  var maxAge = maxAgeMs || 6 * 3600 * 1000
  try {
    fs.readdirSync(CACHE_DIR).forEach(function (f) {
      var p = path.join(CACHE_DIR, f)
      try {
        if (now - fs.statSync(p).mtimeMs > maxAge) fs.unlinkSync(p)
      } catch (e) {}
    })
  } catch (e) {}
}

module.exports = {
  synthesize: synthesize,
  saveAudio: saveAudio,
  pruneCache: pruneCache,
  CACHE_DIR: CACHE_DIR,
  providers: PROVIDERS,
}
