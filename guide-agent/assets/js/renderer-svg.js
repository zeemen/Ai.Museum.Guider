/* ==========================================================================
 * 展馆智能导览员 · SVG 渲染器（协议适配层）
 * --------------------------------------------------------------------------
 * 定位：把《驱动协议 v1》的语义指令，翻译成 avatar.js 的几何插值调用。
 * 这一层是"渲染器接口"的参考实现 —— UE 渲染器实现同一套接口即可无缝互换。
 *
 * 渲染器接口（Stage 只认这个）：
 *   kind                      渲染器标识
 *   label                     展示名
 *   capabilities              { dimensional, lipSync, expressions, gestures, gaze, streamsAudio }
 *   mount(container, config)  → Promise<instance>
 * instance:
 *   apply(command)            处理一条协议指令（含 speak 时间轴）
 *   reset()                   复位到待机
 *   destroy()
 *   on('state'|'speakEnd', cb)
 * ========================================================================== */
(function (global) {
  'use strict'

  var P = global.GuideProtocol

  function createSvgRenderer() {
    return {
      kind: 'svg',
      label: 'SVG 形象引擎',
      capabilities: {
        dimensional: false,      // 2D 形象，非真 3D
        lipSync: 'approx',       // 口型为几何近似
        expressions: true,
        gestures: true,
        gaze: true,
        streamsAudio: false,     // 音频由浏览器播放，渲染器不接管
      },

      mount: function (container, config) {
        var cfg = config || {}
        var avatar = global.GuideAvatar.create(container, {
          width: cfg.width || 400,
          height: cfg.height || 620,
        })

        var handlers = { state: [], speakEnd: [] }
        var visemeTimer = 0
        var speakToken = 0
        var detachPointer = null

        function emit(name, arg) {
          var l = handlers[name] || []
          for (var i = 0; i < l.length; i++) { try { l[i](arg) } catch (e) {} }
        }

        /* ---------------- 口型时间轴调度 ----------------
         * 云端 TTS 给的是 [{p:'aa', t0:120, t1:200}] 绝对毫秒时间轴。
         * 这里用单个 RAF 游标推进，避免为每个音素挂几百个 setTimeout。
         * startedAt 由 Stage 给出（音频真正起播时刻），保证音画对齐。
         */
        function startVisemeTimeline(visemes, startedAt, durationMs) {
          stopVisemeTimeline()
          if (!visemes || !visemes.length) return
          var token = speakToken
          var idx = 0
          var t0 = startedAt || performance.now()

          function tick() {
            if (token !== speakToken) return
            var now = performance.now() - t0
            var advanced = false
            while (idx < visemes.length && visemes[idx].t0 <= now) {
              var v = visemes[idx]
              avatar.pulseViseme(visemeSeed(v.p), 1)
              idx += 1
              advanced = true
            }
            if (advanced) {
              var cur = visemes[Math.max(0, idx - 1)]
              if (cur) {
                // 用片段时长决定张嘴幅度：元音越"开"，口型越大
                var openMap = { aa: 1, E: 0.72, oh: 0.7, ou: 0.5, ih: 0.55, RR: 0.62, CH: 0.5, SS: 0.42, kk: 0.6, DD: 0.45, FF: 0.4, nn: 0.3, TH: 0.45, PP: 0.06, sil: 0.04 }
                avatar.pulseViseme(visemeSeed(cur.p), openMap[cur.p] == null ? 0.6 : openMap[cur.p])
              }
            }
            if (idx < visemes.length || (durationMs && now < durationMs)) {
              visemeTimer = requestAnimationFrame(tick)
            } else {
              avatar.closeMouth()
            }
            return
          }
          visemeTimer = requestAnimationFrame(tick)
        }
        function stopVisemeTimeline() {
          if (visemeTimer) { cancelAnimationFrame(visemeTimer); visemeTimer = 0 }
        }

        /* viseme 名 → 稳定数值种子，保证同一音素口型一致 */
        function visemeSeed(p) {
          var order = P.VISEME_KEYS
          var i = order.indexOf(p)
          return (i < 0 ? 7 : i + 3) * 13 + 5
        }

        /* ---------------- 协议指令处理 ---------------- */
        function apply(command) {
          var r = P.validate(command)
          if (!r.ok) return { ok: false, error: r.error }
          var p = command.payload

          switch (command.type) {
            case 'control':
              if (p.action === 'reset' || p.action === 'greet') {
                avatar.setMood('idle', { keepGesture: false })
                if (p.action === 'greet') avatar.setMood('welcome')
                emit('state', { kind: 'svg', action: p.action })
              } else if (p.action === 'interrupt') {
                speakToken += 1
                stopVisemeTimeline()
                avatar.setSpeaking(false)
                avatar.closeMouth()
                avatar.stopGesture()
                avatar.setMood('listening')
                emit('speakEnd', { interrupted: true })
              } else if (p.action === 'standby') {
                avatar.setMood('idle')
              }
              break

            case 'mood':
              avatar.setMood(p.name || 'idle', { keepGesture: !!(p.keepGesture) })
              break

            case 'expression':
              avatar.setExpression(p.name || 'neutral', p.duration)
              break

            case 'gesture':
              avatar.playGesture(p.name, { dur: p.duration })
              break

            case 'gaze':
              avatar.setGaze(p.x, p.y)
              if (p.headTurn) avatar.lookAt(p.headTurn)
              break

            case 'speak':
              if (p.state === 'start') {
                speakToken += 1
                avatar.setMood('speaking')
                avatar.setSpeaking(true)
                if (p.visemes && p.visemes.length) {
                  startVisemeTimeline(p.visemes, p.__startedAt, p.duration)
                } else {
                  // 无音素时间轴：退化为逐字节拍
                  startVisemeTimeline(approxTimeline(p.text, p.duration), p.__startedAt, p.duration)
                }
                // 说话期间偶尔点头/换表情，避免"机器人念稿"
                scheduleSpeakBody(p.duration)
              } else {
                speakToken += 1
                stopVisemeTimeline()
                cancelBodySchedule()
                avatar.setSpeaking(false)
                avatar.closeMouth()
                avatar.setMood('listening')
                emit('speakEnd', { state: p.state })
              }
              break
          }
          return { ok: true }
        }

        /* 无音素时的近似时间轴：按字均分 */
        function approxTimeline(text, durationMs) {
          var chars = Array.from(String(text || ''))
          var n = chars.length || 1
          var per = (durationMs && durationMs > 0 ? durationMs : n * 190) / n
          var out = []
          for (var i = 0; i < chars.length; i++) {
            out.push({ p: P.guessViseme(chars[i])[0] || 'aa', t0: i * per, t1: (i + 1) * per })
          }
          return out
        }

        /* 说话时的身体语言：每隔 3~5 秒给一个小动作或表情微调 */
        var bodyTimer = 0
        function scheduleSpeakBody() {
          cancelBodySchedule()
          bodyTimer = global.setTimeout(function () {
            var pool = [
              function () { avatar.playGesture('nod', { dur: 1000 }) },
              function () { avatar.setExpression('curious') },
              function () { avatar.setExpression('happy') },
            ]
            pool[Math.floor(Math.random() * pool.length)]()
            scheduleSpeakBody()
          }, 3200 + Math.random() * 2200)
        }
        function cancelBodySchedule() {
          if (bodyTimer) { global.clearTimeout(bodyTimer); bodyTimer = 0 }
        }

        /* 观众看向哪，她就看向哪（仅 2D 渲染器需要，UE 由场景相机处理） */
        if (cfg.followPointer !== false) {
          detachPointer = avatar.attachPointer(cfg.pointerTarget || document)
        }

        avatar.setMood('idle')

        return {
          kind: 'svg',
          capabilities: this.capabilities,
          apply: apply,
          reset: function () {
            speakToken += 1
            stopVisemeTimeline(); cancelBodySchedule()
            avatar.setSpeaking(false); avatar.closeMouth(); avatar.stopGesture()
            avatar.setMood('idle')
          },
          on: function (name, fn) {
            if (!handlers[name]) handlers[name] = []
            handlers[name].push(fn)
            return function off() { handlers[name] = handlers[name].filter(function (f) { return f !== fn }) }
          },
          destroy: function () {
            speakToken += 1
            stopVisemeTimeline(); cancelBodySchedule()
            if (detachPointer) detachPointer()
            avatar.destroy()
          },
        }
      },
    }
  }

  global.GuideRenderers = global.GuideRenderers || {}
  global.GuideRenderers.svg = createSvgRenderer
})(window)
