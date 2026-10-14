/* ==========================================================================
 * 展馆智能导览员 · 语音层
 *  - TTS：浏览器语音合成 + 逐字口型节拍（把每个汉字映射到 Viseme 并推进数字人）
 *  - ASR：浏览器语音识别（中文），提供中英文实时字幕
 * 浏览器不支持时自动降级为纯文字对话，功能不缺失。
 * ========================================================================== */
(function (global) {
  'use strict'

  const synth = global.speechSynthesis
  const REC = global.SpeechRecognition || global.webkitSpeechRecognition

  function pickVoice() {
    if (!synth) return null
    const list = synth.getVoices() || []
    if (!list.length) return null
    const prefer = [
      /Ting-?Ting/i, /Tingting/i, /Mei-?Jia/i, /Meijia/i, /Sinji/i, /Yaoyao/i,
      /Xiaoxiao/i, /Xiaoyi/i, /Yunxi/i, /Chinese\s*\(Mainland\)/i, /zh[-_]CN/i,
    ]
    for (const re of prefer) {
      const hit = list.find((v) => re.test(v.name) || re.test(v.lang || ''))
      if (hit) return hit
    }
    return list.find((v) => /^zh/i.test(v.lang || '')) || null
  }

  /* 逐字口型节拍器：boundary 事件优先，缺失时按估算字时长均匀推进 */
  function createSpeaker(opts) {
    const o = Object.assign({ onChar: null, onStart: null, onEnd: null, onError: null, perCharMs: 200 }, opts)
    let utter = null
    let timer = 0
    let chars = []
    let cursor = 0
    let stopped = false
    let startedAt = 0

    function charsOf(text) {
      return Array.from(text.replace(/\s+/g, ''))
    }

    function step() {
      if (stopped) return
      if (cursor >= chars.length) return
      const ch = chars[cursor]
      const code = ch.codePointAt(0)
      // 标点与停顿：闭唇一拍，让语流有呼吸感
      if (/[，。！？、；：,.!?;:\u2014\u2018\u2019\u201c\u201d「」（）()]/.test(ch)) {
        if (o.onChar) o.onChar(cursor, ch, 0.06)
      } else {
        if (o.onChar) o.onChar(cursor, ch, 1)
      }
      cursor += 1
      const next = chars[cursor]
      const extra = next && /[，。！？、；：,.!?]/.test(next) ? 1.7 : 1
      timer = global.setTimeout(step, o.perCharMs * extra * (0.82 + ((code % 7) / 7) * 0.36))
    }

    function stopTimer() {
      if (timer) { clearTimeout(timer); timer = 0 }
    }

    return {
      supported: !!synth,
      speak(text, cfg) {
        const clean = String(text || '')
          .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
          .replace(/[*#`_>]/g, '')
          .trim()
        if (!clean) { if (o.onEnd) o.onEnd(); return }
        this.cancel()
        stopped = false
        chars = charsOf(clean)
        cursor = 0
        startedAt = performance.now()

        if (!synth) {
          // 无 TTS：仍按节拍驱动口型，保证哑剧模式可用
          if (o.onStart) o.onStart()
          step()
          const total = chars.length * o.perCharMs
          timer = global.setTimeout(() => { stopTimer(); if (o.onEnd) o.onEnd() }, total)
          return
        }

        utter = new global.SpeechSynthesisUtterance(clean)
        const v = pickVoice()
        if (v) { utter.voice = v; utter.lang = v.lang || 'zh-CN' } else utter.lang = 'zh-CN'
        utter.rate = (cfg && cfg.rate) || 1.0
        utter.pitch = (cfg && cfg.pitch) || 1.06
        utter.volume = (cfg && cfg.volume == null) ? 1 : cfg.volume

        utter.onstart = () => {
          if (o.onStart) o.onStart()
          step()
        }
        utter.onboundary = (ev) => {
          if (typeof ev.charIndex === 'number') {
            // 字边界：把游标拉回真实位置，避免估算漂移
            const spoken = charsOf(clean.slice(0, ev.charIndex)).length
            if (spoken > cursor && spoken <= chars.length) cursor = spoken
          }
        }
        utter.onend = () => {
          stopTimer()
          if (stopped) return
          stopped = true
          if (o.onEnd) o.onEnd({ durationMs: performance.now() - startedAt })
        }
        utter.onerror = (ev) => {
          stopTimer()
          stopped = true
          if (o.onError) o.onError(ev)
          if (o.onEnd) o.onEnd({ error: true })
        }
        try { synth.speak(utter) } catch (err) {
          stopTimer()
          if (o.onError) o.onError(err)
          if (o.onEnd) o.onEnd({ error: true })
        }
      },
      cancel() {
        stopped = true
        stopTimer()
        try { if (synth) synth.cancel() } catch (e) { /* noop */ }
        utter = null
      },
      get speaking() { return !!synth && synth.speaking },
    }
  }

  /* ---------------- 语音识别 ---------------- */
  function createRecognizer(opts) {
    const o = Object.assign({ onPartial: null, onFinal: null, onError: null, onEnd: null }, opts)
    if (!REC) {
      return { supported: false, start() {}, stop() {}, abort() {} }
    }
    let rec = null
    let active = false
    let got = false

    function build() {
      const r = new REC()
      r.lang = 'zh-CN'
      r.continuous = false
      r.interimResults = true
      r.maxAlternatives = 1
      r.onresult = (ev) => {
        let interim = ''
        for (let i = ev.resultIndex; i < ev.results.length; i++) {
          const res = ev.results[i]
          if (res.isFinal) {
            got = true
            const text = (res[0] && res[0].transcript || '').trim()
            if (text && o.onFinal) o.onFinal(text, 0.9)
          } else {
            interim += res[0] && res[0].transcript || ''
          }
        }
        if (interim && o.onPartial) o.onPartial(interim.trim())
      }
      r.onerror = (ev) => {
        active = false
        if (o.onError) o.onError(ev)
      }
      r.onend = () => {
        active = false
        if (o.onEnd) o.onEnd({ got })
      }
      return r
    }

    return {
      supported: true,
      start() {
        if (active) return
        got = false
        try {
          rec = build()
          rec.start()
          active = true
        } catch (err) {
          active = false
          if (o.onError) o.onError(err)
        }
      },
      stop() { try { if (rec) rec.stop() } catch (e) {} },
      abort() { try { if (rec) rec.abort() } catch (e) {} active = false },
      get listening() { return active },
    }
  }

  // 语音列表异步加载：先触发一次，让 pickVoice 尽早拿到中文音色
  if (synth) {
    try { synth.getVoices() } catch (e) {}
    if (typeof synth.addEventListener === 'function') {
      synth.addEventListener('voiceschanged', () => { pickVoice() })
    }
  }

  global.GuideSpeech = { createSpeaker, createRecognizer, pickVoice, ttsSupported: !!synth, asrSupported: !!REC }
})(window)
