/* ==========================================================================
 * 展馆智能导览员 · 数字人舞台（Stage）
 * --------------------------------------------------------------------------
 * 职责：
 *   1. 渲染器选型与热切换（svg ⇄ ue-pixelstreaming），业务层只跟 Stage 说话
 *   2. 把业务语义（切情绪/做动作/说这段话）编译成《驱动协议 v1》指令并下发
 *   3. 音频归属仲裁：UE 自己播音就让 UE 播，否则由浏览器播，绝不双声
 *   4. 说话生命周期：say() 返回 Promise，说完了才 resolve，便于编排多轮
 *
 * 业务层拿到的 API 全是"人话"，看不到协议、传输、渲染器的存在。
 * ========================================================================== */
(function (global) {
  'use strict'

  var P = global.GuideProtocol

  function createStage(options) {
    var o = Object.assign({
      container: null,
      renderer: 'auto',        // 'auto' | 'svg' | 'ue-pixelstreaming'
      svg: {},
      ue: {},
      // 默认音色与语速，供浏览器 TTS 降级路径使用
      voice: { rate: 1.0, pitch: 1.06, perCharMs: 195 },
      // 无外部音频时的兜底：'tts' 浏览器合成 | 'silent' 只动口型
      audioFallback: 'tts',
    }, options || {})

    var handlers = { status: [], speakEnd: [], rendererChange: [] }
    var instance = null
    var kind = null
    var seq = 0
    var speaking = false
    var audioEl = null
    var speaker = null
    var currentSpeak = null

    function emit(name, arg) {
      var l = handlers[name] || []
      for (var i = 0; i < l.length; i++) { try { l[i](arg) } catch (e) {} }
    }

    /* ---------------- 渲染器装载 ---------------- */
    function mountRenderer(which) {
      var factory
      if (which === 'ue-pixelstreaming') factory = global.GuideRenderers.ue
      else factory = global.GuideRenderers.svg
      var renderer = factory()
      kind = renderer.kind
      return Promise.resolve(renderer.mount(o.container, which === 'ue-pixelstreaming' ? o.ue : o.svg))
        .then(function (inst) {
          instance = inst
          if (inst.on) {
            inst.on('state', function (s) { emit('status', s) })
            inst.on('speakEnd', function (s) { onRendererSpeakEnd(s) })
          }
          emit('rendererChange', { kind: kind, label: renderer.label, capabilities: inst.capabilities })
          emit('status', { kind: kind, status: 'mounted' })
          return inst
        })
        .catch(function (err) {
          emit('status', { kind: kind, status: 'error', error: String(err) })
          // UE 装载失败必须能降级，否则展厅大屏会白屏
          if (which === 'ue-pixelstreaming') {
            o.ue.player = 'mock'
            return mountRenderer('ue-pixelstreaming').then(function () {
              emit('status', { kind: kind, status: 'degraded', reason: String(err) })
              return instance
            })
          }
          throw err
        })
    }

    /* ---------------- 音频 ---------------- */
    function stopAudio() {
      if (audioEl) {
        try { audioEl.pause() } catch (e) {}
        audioEl = null
      }
      if (speaker) { try { speaker.cancel() } catch (e) {} speaker = null }
    }

    /**
     * 说话的统一实现。三条音频路径：
     *   ① 渲染器自播（UE 像素流）：只下发时间轴，音频随视频流回来
     *   ② 有 audioUrl：浏览器播音频，时间轴以音频起播时刻为原点
     *   ③ 都没有：浏览器 TTS 合成（或静音动口型）
     * 返回 Promise，在语音播完（或被 interrupt）后 resolve。
     */
    function say(opts) {
      opts = opts || {}
      var text = String(opts.text || '')
      if (!text) return Promise.resolve({ empty: true })

      interrupt({ silent: true })   // 新一句话开始前，先收掉上一句

      var caps = instance && instance.capabilities || {}
      var visemes = opts.visemes || null
      var duration = opts.duration || estimateDuration(text, visemes)
      var useUeAudio = !!caps.streamsAudio
      var useUrlAudio = !useUeAudio && !!opts.audioUrl
      var useTts = !useUeAudio && !useUrlAudio && o.audioFallback === 'tts'

      speaking = true
      emit('status', { speaking: true, text: text })

      var resolveFn, rejectFn
      var done = new Promise(function (res, rej) { resolveFn = res; rejectFn = rej })
      var token = { text: text, at: Date.now(), resolve: resolveFn, reject: rejectFn, interrupted: false }
      currentSpeak = token

      function finish(reason) {
        if (currentSpeak !== token) return
        speaking = false
        currentSpeak = null
        dispatch(P.cmd.speak({ state: 'stop', text: text }))
        emit('speakEnd', { text: text, reason: reason, durationMs: Date.now() - token.at })
        emit('status', { speaking: false })
        token.resolve({ reason: reason, durationMs: Date.now() - token.at })
      }
      token.finish = finish

      if (useUrlAudio) {
        audioEl = new Audio(opts.audioUrl)
        audioEl.crossOrigin = 'anonymous'
        audioEl.onended = function () { finish('ended') }
        audioEl.onerror = function () { finish('audio-error') }
        audioEl.play().catch(function () {
          // 浏览器自动播放策略拦截：先下发时间轴，等用户首次交互后再补播
          emit('status', { warning: 'autoplay-blocked' })
          scheduleFallbackFinish(duration, finish)
        })
        dispatchSpeakStart(text, visemes, duration, performance.now(), opts.voice)
        return done
      }

      if (useUeAudio) {
        // UE 端播放，浏览器只负责把时间轴送过去
        dispatchSpeakStart(text, visemes, duration, performance.now(), opts.voice)
        if (opts.waitForUe !== false) {
          // 等 UE 回 speakEnd；同时挂一个 duration + 余量的兜底计时，防止 UE 不回包卡死编排
          scheduleFallbackFinish(duration + 1200, finish)
        } else {
          token.resolve({ reason: 'dispatched' })
          currentSpeak = null
          speaking = false
        }
        return done
      }

      if (useTts && global.GuideSpeech && global.GuideSpeech.ttsSupported) {
        speaker = global.GuideSpeech.createSpeaker({
          perCharMs: (opts.voice && opts.voice.perCharMs) || o.voice.perCharMs,
          onStart: function () {
            dispatchSpeakStart(text, visemes, duration, performance.now(), opts.voice)
          },
          onEnd: function () { finish('tts-ended') },
          onError: function () { finish('tts-error') },
        })
        speaker.speak(text, Object.assign({}, o.voice, opts.voice || {}))
        scheduleFallbackFinish(duration + 2500, finish)
        return done
      }

      // 静音模式：只驱动口型，按估算时长走完
      dispatchSpeakStart(text, visemes, duration, performance.now(), opts.voice)
      scheduleFallbackFinish(duration, finish)
      return done
    }

    function scheduleFallbackFinish(ms, finish) {
      var token = currentSpeak
      global.setTimeout(function () {
        if (currentSpeak === token) finish('timeout')
      }, Math.max(600, ms | 0))
    }

    function estimateDuration(text, visemes) {
      if (visemes && visemes.length) {
        return visemes[visemes.length - 1].t1 + 120
      }
      var n = Array.from(String(text).replace(/\s/g, '')).length
      return Math.round(n * o.voice.perCharMs + 260)
    }

    function dispatchSpeakStart(text, visemes, duration, startedAt, voice) {
      var c = P.cmd.speak({
        state: 'start',
        text: text,
        audioUrl: null,
        duration: duration,
        voice: voice || o.voice,
        visemes: visemes,
      }, nextSeq())
      c.payload.__startedAt = startedAt   // 渲染器用它对齐口型原点
      dispatch(c)
    }

    function onRendererSpeakEnd(info) {
      // UE 主动回报播放结束
      if (currentSpeak && (info.interrupted || info.state === 'stop')) {
        if (currentSpeak.finish) currentSpeak.finish(info.interrupted ? 'interrupted' : 'renderer-ended')
      }
    }

    /* ---------------- 对外语义 API ---------------- */
    function nextSeq() { seq += 1; return seq }

    function dispatch(command) {
      if (!instance) return { ok: false, error: 'renderer not mounted' }
      return instance.apply(command)
    }

    function setMood(name, extra) {
      return dispatch(P.cmd.mood(name, extra, nextSeq()))
    }
    function setExpression(name, extra) {
      return dispatch(P.cmd.expression(name, extra, nextSeq()))
    }
    function playGesture(name, extra) {
      return dispatch(P.cmd.gesture(name, extra, nextSeq()))
    }
    function lookAt(x, y, headTurn) {
      return dispatch(P.cmd.gaze(x, y, headTurn, nextSeq()))
    }
    function reset() {
      interrupt({ silent: true })
      return dispatch(P.cmd.control('reset', null, nextSeq()))
    }
    function greet(extra) {
      return dispatch(P.cmd.greet(extra, nextSeq()))
    }
    function interrupt(opts) {
      var token = currentSpeak
      stopAudio()
      if (!(opts && opts.silent)) {
        dispatch(P.cmd.interrupt('user', nextSeq()))
      }
      if (token && currentSpeak === token) {
        currentSpeak = null
        speaking = false
        emit('speakEnd', { text: token.text, reason: 'interrupted' })
        token.resolve({ reason: 'interrupted' })
      }
    }
    function standby() {
      return dispatch(P.cmd.standby(0, nextSeq()))
    }

    /* ---------------- 渲染器热切换 ---------------- */
    function setRenderer(which) {
      if (which === kind) return Promise.resolve(instance)
      var old = instance
      var prevKind = kind
      interrupt({ silent: true })
      if (old && old.destroy) { try { old.destroy() } catch (e) {} }
      instance = null
      return mountRenderer(which).then(function (inst) {
        setMood('welcome', { duration: 400 })
        emit('rendererChange', { kind: kind, from: prevKind, switched: true, capabilities: inst.capabilities })
        return inst
      })
    }

    /* ---------------- 启动：auto 模式先上 SVG 保可用，再尝试升级 UE ----------------
     * 升级条件刻意收得很紧：只有配了真实像素流（官方前端库，或给了信令地址的原生
     * WebRTC）才切。player='mock' 是给展厅联调看的驱动指令监视器，不是给观众看的
     * 形象 —— 公网访客看到占位块会以为导览员坏了，所以绝不自动切过去。 */
    function boot() {
      if (!o.container) return Promise.reject(new Error('stage: container required'))
      if (o.renderer === 'auto') {
        return mountRenderer('svg').then(function () {
          var ueCfg = o.ue || {}
          var upgradeable = ueCfg.player === 'epic' ||
            (ueCfg.player === 'ws' && !!ueCfg.signalingUrl)
          if (!upgradeable) return instance
          return setRenderer('ue-pixelstreaming')
        })
      }
      return mountRenderer(o.renderer).then(function () { return instance })
    }

    return {
      boot: boot,
      get rendererKind() { return kind },
      get capabilities() { return (instance && instance.capabilities) || {} },
      get speaking() { return speaking },
      get status() { return instance && instance.status },

      setMood: setMood,
      setExpression: setExpression,
      playGesture: playGesture,
      lookAt: lookAt,
      say: say,
      interrupt: interrupt,
      reset: reset,
      greet: greet,
      standby: standby,
      setRenderer: setRenderer,
      dispatch: dispatch,

      on: function (name, fn) {
        if (!handlers[name]) handlers[name] = []
        handlers[name].push(fn)
        return function off() { handlers[name] = handlers[name].filter(function (f) { return f !== fn }) }
      },

      destroy: function () {
        interrupt({ silent: true })
        if (instance && instance.destroy) instance.destroy()
        instance = null
      },
    }
  }

  global.GuideStage = { create: createStage }
})(window)
