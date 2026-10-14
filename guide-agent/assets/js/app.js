/* ==========================================================================
 * 展馆智能导览员 · 观众端主控
 * --------------------------------------------------------------------------
 * 把「数字人舞台」和「对话大脑」缝合成一个完整的导览员：
 *   观众说话 → 大脑理解 → 编排单（说什么+怎么演）→ 舞台执行（表情/动作/口型）
 * 并负责：主动搭话、满意度评价、渲染器切换、离线降级提示。
 * ========================================================================== */
(function (global) {
  'use strict'

  var cfg = global.GUIDE_CONFIG
  var D = cfg.dialogue

  var $ = function (sel, root) { return (root || document).querySelector(sel) }
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)) }

  var stage = null
  var dialogue = null
  var booted = false

  var el = {
    stageSlot: $('[data-role="stage"]'),
    log: $('[data-role="log"]'),
    quick: $('[data-role="quick"]'),
    form: $('[data-role="form"]'),
    text: $('[data-role="text"]'),
    partial: $('[data-role="partial"]'),
    status: $('[data-role="status"]'),
    connDot: $('[data-role="conn-dot"]'),
    speaking: $('[data-role="speaking"]'),
    hint: $('[data-role="hint"]'),
    caps: $('[data-role="capabilities"]'),
    rendererLabel: $('[data-bind="rendererLabel"]'),
    satisfaction: $('[data-role="satisfaction"]'),
    stars: $('[data-role="stars"]'),
    satComment: $('[data-role="sat-comment"]'),
    micBtn: $('[data-act="mic"]'),
    monitorBtn: $('[data-act="monitor"]'),
    monitorModal: $('[data-role="monitor-modal"]'),
    monitorBody: $('[data-role="monitor-body"]'),
  }

  var satScore = 0
  var satPrompted = false
  var idleTimer = 0
  var proactiveCount = 0
  var busy = false
  var transcript = []

  /* ============================ 渲染 ============================ */

  function addMessage(role, text, meta) {
    var wrap = document.createElement('div')
    wrap.className = 'msg msg-' + (role === 'user' ? 'user' : 'agent') +
      (meta && meta.intent === 'proactive' ? ' msg-proactive' : '')
    var bubble = document.createElement('div')
    bubble.className = 'bubble'
    bubble.textContent = text
    wrap.appendChild(bubble)

    if (role !== 'user' && meta) {
      var m = document.createElement('div')
      m.className = 'msg-meta'
      if (meta.intent) {
        var it = document.createElement('span')
        it.className = 'tag'
        it.setAttribute('data-intent', meta.intent)
        it.textContent = intentLabel(meta.intent)
        m.appendChild(it)
      }
      if (meta.source) {
        var st = document.createElement('span')
        st.className = 'tag'
        st.setAttribute('data-src', meta.source)
        st.textContent = sourceLabel(meta.source)
        m.appendChild(st)
      }
      if (meta.latencyMs) {
        var lt = document.createElement('span')
        lt.textContent = Math.round(meta.latencyMs) + ' ms'
        m.appendChild(lt)
      }
      if (meta.refs && meta.refs.length) {
        var rf = document.createElement('span')
        rf.textContent = '依据 ' + meta.refs.join('、')
        m.appendChild(rf)
      }
      if (m.childNodes.length) wrap.appendChild(m)
    }

    el.log.appendChild(wrap)
    el.log.scrollTop = el.log.scrollHeight
    transcript.push({ role: role, text: text })
    persistTranscript()
    return wrap
  }

  function intentLabel(i) {
    return ({ guide: '参观导览', qa: '知识问答', support: '设备支持',
      human: '转人工', greet: '问候', thanks: '致谢', bye: '道别', proactive: '主动搭话' })[i] || i
  }
  function sourceLabel(s) {
    return ({ faq: '知识库', llm: '大模型', escalate: '已转人工',
      script: '固定话术', fallback: '兜底', proactive: '主动搭话' })[s] || s
  }

  function showTyping() {
    var w = document.createElement('div')
    w.className = 'msg msg-agent'
    w.setAttribute('data-typing', '1')
    w.innerHTML = '<div class="bubble typing"><span></span><span></span><span></span></div>'
    el.log.appendChild(w)
    el.log.scrollTop = el.log.scrollHeight
    return w
  }
  function hideTyping() {
    $$('[data-typing]', el.log).forEach(function (n) { n.remove() })
  }

  function setQuick(list) {
    el.quick.innerHTML = ''
    ;(list || []).forEach(function (q) {
      var b = document.createElement('button')
      b.className = 'quick-btn'
      b.type = 'button'
      b.textContent = q
      b.addEventListener('click', function () { handleUserText(q, { fromQuick: true }) })
      el.quick.appendChild(b)
    })
  }

  function setStatus(text, tone) {
    if (el.status) el.status.textContent = text
    if (el.connDot) el.connDot.setAttribute('data-state', tone || 'ok')
  }

  function renderCapabilities(caps) {
    if (!el.caps) return
    el.caps.innerHTML = ''
    function chip(label, on, tone) {
      var c = document.createElement('span')
      c.className = 'chip'
      if (tone) c.setAttribute('data-tone', tone)
      c.textContent = label
      el.caps.appendChild(c)
    }
    chip(caps.dimensional ? '真 3D 数字人' : '2D 形象', true, caps.dimensional ? 'on' : 'off')
    chip(caps.lipSync === 'arkit' ? '口型 · 音素级' : '口型 · 近似', true, caps.lipSync === 'arkit' ? 'on' : 'off')
    chip(caps.gestures ? '动作库' : '无动作', caps.gestures, caps.gestures ? 'on' : 'off')
    chip(caps.streamsAudio ? '音频由 UE 播放' : '音频由浏览器播放', true, null)
  }

  /* ============================ 一轮对话 ============================ */

  function handleUserText(text, meta) {
    var clean = String(text || '').trim()
    if (!clean || busy) return
    busy = true
    resetIdle()
    addMessage('user', clean)
    var typing = showTyping()
    setStatus('正在理解您的问题…')

    return dialogue.ask(clean).then(function (reply) {
      hideTyping()
      busy = false
      if (!reply) return null

      addMessage('agent', reply.text, reply)

      // 表现层：先切情绪，再补内容驱动的动作，最后开口
      stage.setMood(reply.mood, { duration: 420 })
      ;(reply.gestures || []).forEach(function (g, i) {
        setTimeout(function () { stage.playGesture(g) }, 260 + i * 420)
      })

      setQuick(reply.quickReplies)
      setStatus(reply.escalate ? '已为您呼叫现场工作人员' : '可以继续问我')

      if (reply.escalate) {
        global.GuideCloud.recordEvent(dialogue.sessionId, 'escalated', { question: clean })
      }

      // 语音：优先云端 TTS（带音素时间轴），失败自动降级浏览器语音
      return dialogue.requestTts(reply.text).then(function (tts) {
        return stage.say({
          text: reply.text,
          audioUrl: tts && tts.audioUrl,
          visemes: tts && tts.visemes,
          duration: tts && tts.duration,
        })
      }).then(function () {
        maybePromptSatisfaction()
        return reply
      })
    }).catch(function (err) {
      hideTyping()
      busy = false
      addMessage('agent', '抱歉，我这边刚刚出了点小状况。您可以再问一次，或者我为您呼叫现场工作人员。',
        { intent: 'support', source: 'fallback' })
      setStatus('刚才那次没能答上来', 'warn')
      return null
    })
  }

  function resetIdle() {
    if (idleTimer) clearTimeout(idleTimer)
    var after = (D.proactiveAfterSec || 45) * 1000
    idleTimer = setTimeout(proactiveTick, after)
  }

  function proactiveTick() {
    if (busy || stage.speaking) { resetIdle(); return }
    if (proactiveCount >= (D.proactiveMaxPerSession || 4)) return
    if (transcript.length === 0) { resetIdle(); return }
    proactiveCount += 1
    var line = dialogue.proactiveLine(proactiveCount - 1)
    var node = addMessage('agent', line.text, { intent: 'proactive', source: 'proactive' })
    node.classList.add('msg-proactive')
    stage.setMood(line.mood)
    ;(line.gestures || []).forEach(function (g) { stage.playGesture(g) })
    global.GuideCloud.recordEvent(dialogue.sessionId, 'proactive', { index: proactiveCount, text: line.text })
    dialogue.requestTts(line.text).then(function (tts) {
      return stage.say({ text: line.text, audioUrl: tts && tts.audioUrl, visemes: tts && tts.visemes, duration: tts && tts.duration })
    }).then(resetIdle)
  }

  /* ============================ 满意度 ============================ */

  function maybePromptSatisfaction() {
    if (satPrompted) return
    var turns = dialogue.turnIndex
    if (turns >= 3) {
      satPrompted = true
      el.satisfaction.hidden = false
      el.log.scrollTop = el.log.scrollHeight
    }
  }

  function bindSatisfaction() {
    $$('button', el.stars).forEach(function (b) {
      b.addEventListener('click', function () {
        satScore = Number(b.getAttribute('data-score'))
        $$('button', el.stars).forEach(function (x) {
          x.setAttribute('data-on', Number(x.getAttribute('data-score')) <= satScore ? '1' : '0')
        })
      })
    })
    $('[data-act="sat-submit"]').addEventListener('click', function () {
      if (!satScore) { setStatus('请先选择 1~5 分', 'warn'); return }
      dialogue.satisfaction(satScore, el.satComment.value).then(function () {
        el.satisfaction.hidden = true
        addMessage('agent', satScore >= 4
          ? '谢谢您的肯定，很高兴这次的讲解帮到了您。祝您观展愉快。'
          : '谢谢您的反馈，我会把意见转达给现场团队改进。祝您观展愉快。',
          { intent: 'thanks', source: 'script' })
        stage.setMood('farewell')
        stage.playGesture('wave')
      })
      resetIdle()
    })
    $('[data-act="sat-skip"]').addEventListener('click', function () {
      el.satisfaction.hidden = true
      resetIdle()
    })
  }

  /* ============================ 语音输入 ============================ */

  function bindVoice() {
    var rec = null
    var listening = false

    el.micBtn.addEventListener('click', function () {
      if (!global.GuideSpeech || !global.GuideSpeech.asrSupported) {
        setStatus('当前浏览器不支持语音识别，请改用键盘输入', 'warn')
        return
      }
      if (listening) { rec && rec.stop(); return }
      resetIdle()
      stage.interrupt()
      stage.setMood('listening')
      rec = global.GuideSpeech.createRecognizer({
        onPartial: function (t) { el.partial.textContent = t ? '识别中：' + t : '' },
        onFinal: function (t) {
          el.partial.textContent = ''
          if (t) handleUserText(t, { fromVoice: true })
        },
        onError: function () {
          el.partial.textContent = ''
          setStatus('没听清，请再说一次，或改用键盘输入', 'warn')
          stage.setMood('concerned')
        },
        onEnd: function () {
          listening = false
          el.micBtn.setAttribute('data-rec', '0')
          el.partial.textContent = ''
        },
      })
      listening = true
      el.micBtn.setAttribute('data-rec', '1')
      setStatus('正在听您说话…')
      rec.start()
    })
  }

  /* ============================ 渲染器切换 ============================ */

  function rendererLabelOf(kind) {
    return kind === 'ue-pixelstreaming' ? 'UE5 数字人' : 'SVG 形象引擎'
  }

  function bindRendererSwitch() {
    $('[data-act="switch-renderer"]').addEventListener('click', function () {
      var next = stage.rendererKind === 'ue-pixelstreaming' ? 'svg' : 'ue-pixelstreaming'
      setStatus('正在切换数字人渲染方式…')
      stage.setRenderer(next).then(function () {
        el.rendererLabel.textContent = rendererLabelOf(stage.rendererKind)
        renderCapabilities(stage.capabilities)
        setStatus('已切换到' + rendererLabelOf(stage.rendererKind))
      }).catch(function () {
        setStatus('切换失败，已保留当前渲染方式', 'warn')
      })
    })
  }

  /* ============================ 指令监视器 ============================ */

  var monitorLog = []
  function bindMonitor() {
    el.monitorBtn.addEventListener('click', function () {
      el.monitorBody.textContent = monitorLog.join('\n') || '（尚未产生指令）'
      el.monitorModal.hidden = false
    })
    $('[data-act="monitor-close"]').addEventListener('click', function () {
      el.monitorModal.hidden = true
    })
    el.monitorModal.addEventListener('click', function (e) {
      if (e.target === el.monitorModal) el.monitorModal.hidden = true
    })
  }

  /* ============================ 会话本地续接 ============================ */

  function persistTranscript() {
    try {
      localStorage.setItem('guide.transcript.' + cfg.appId, JSON.stringify(transcript.slice(-60)))
    } catch (e) { /* 隐私模式下不可用，忽略 */ }
  }
  function restoreTranscript() {
    try {
      var raw = localStorage.getItem('guide.transcript.' + cfg.appId)
      return raw ? JSON.parse(raw) : []
    } catch (e) { return [] }
  }

  /* ============================ 启动 ============================ */

  function boot() {
    if (booted) return
    booted = true

    // 1. 内置知识库兜底先行注入，保证云端不可达时也有答案
    if (global.GUIDE_SEED_FAQ) global.GuideCloud.useSeed(global.GUIDE_SEED_FAQ)

    // 2. 舞台
    stage = global.GuideStage.create({
      container: el.stageSlot,
      renderer: cfg.renderer.mode === 'ue' ? 'ue-pixelstreaming'
        : (cfg.renderer.mode === 'svg' ? 'svg' : 'auto'),
      svg: cfg.renderer.svg,
      ue: cfg.renderer.ue,
    })

    /* 两类状态共用一条通道，注意区分：
     *   舞台级 {kind:'svg'|'ue-pixelstreaming', status:'mounted'|'error'|'degraded'}
     *   UE 连接级 {kind:'ue', status:'connecting'|'online'|'offline'|'mock'|...}
     * 之前只判 kind==='ue'，导致 SVG 装载完成的状态被丢掉，状态栏一直停在“正在准备导览…”。 */
    var UE_STATE = {
      online: ['UE 数字人已就位', 'ok'],
      connecting: ['正在接入 UE 数字人…', 'warn'],
      offline: ['UE 数字人信号中断，已保留对话能力', 'down'],
      error: ['UE 数字人接入失败，已降级', 'warn'],
      mock: ['UE 数字人未接入（本地占位渲染器）', 'warn'],
      degraded: ['UE 数字人降级运行', 'warn'],
    }
    var MOUNT_STATE = {
      mounted: ['数字人已就位', 'ok'],
      error: ['数字人装载失败', 'down'],
      degraded: ['数字人降级运行', 'warn'],
    }

    stage.on('status', function (s) {
      if (!s) return
      if (s.speaking !== undefined) el.speaking.hidden = !s.speaking
      if (!s.status) return
      var m = s.kind === 'ue' ? UE_STATE[s.status] : MOUNT_STATE[s.status]
      if (m) setStatus(m[0], m[1])
    })

    stage.on('rendererChange', function (info) {
      el.rendererLabel.textContent = rendererLabelOf(info.kind)
      renderCapabilities(info.capabilities)
      el.monitorBtn.hidden = info.kind !== 'ue-pixelstreaming'
    })

    stage.boot().then(function () {
      // 3. 对话大脑
      dialogue = global.GuideDialogue.create({
        stage: stage,
        sessionId: null,
        onState: function (name, arg) {
          if (name === 'state' && arg && arg.phase === 'llm') setStatus('知识库没有现成答案，正在为您组织语言…')
          if (name === 'state' && arg && arg.phase === 'classify' && arg.intent === 'human') setStatus('正在为您转接人工…')
        },
      })

      // 4. 把下发到 UE 的指令留档，供联调核对
      var origDispatch = stage.dispatch
      stage.dispatch = function (c) {
        monitorLog.push('[' + new Date(c.ts).toLocaleTimeString('zh-CN') + '] ' + JSON.stringify(c))
        if (monitorLog.length > 300) monitorLog.shift()
        return origDispatch.call(stage, c)
      }

      return dialogue.ensureFaq()
    }).then(function () {
      bindVoice()
      bindSatisfaction()
      bindRendererSwitch()
      bindMonitor()

      el.text && el.text.focus({ preventScroll: true })

      global.GuideCloud.recordEvent(dialogue.sessionId, 'session_start', {
        renderer: stage.rendererKind,
        userAgent: navigator.userAgent.slice(0, 160),
        faqCount: (dialogue.faqs || []).length,
      })

      // 5. 开场：被中断过（刷新续接）就直接进待机，否则打招呼
      var restored = restoreTranscript()
      var greetText = '您好，欢迎来到' + cfg.museumName + '。我是智能导览员' + cfg.agentName +
        '，可以为您推荐参观路线、讲解展品，也能回答馆内的各种问题。想从哪儿开始？'

      if (restored.length) {
        transcript = restored
        restored.forEach(function (t) { addMessage(t.role, t.text) })
        addMessage('agent', '欢迎回来，我们接着刚才继续。需要我重新讲一遍刚才那件展品，还是换个话题？',
          { intent: 'greet', source: 'script' })
        stage.setMood('listening')
        setQuick(dialogue.faqs.filter(function (f) { return f.category === '参观导览' }).slice(0, 3).map(function (f) { return f.question }))
        setStatus('继续为您导览')
      } else {
        addMessage('agent', greetText, { intent: 'greet', source: 'script' })
        stage.setMood('welcome')
        stage.playGesture('bow')
        setQuick(['推荐一条参观路线', '开放时间', '镇馆之宝是什么', '卫生间在哪里'])
        dialogue.requestTts(greetText).then(function (tts) {
          return stage.say({ text: greetText, audioUrl: tts && tts.audioUrl, visemes: tts && tts.visemes, duration: tts && tts.duration })
        }).then(function () { setStatus('可以开始提问了') })
      }

      if (global.GuideCloud.isCloudDown()) {
        setStatus('云端暂不可用，正在使用内置知识库为您服务', 'warn')
      }
      resetIdle()
    }).catch(function (err) {
      setStatus('初始化失败：' + (err && err.message || err), 'down')
    })

    el.form.addEventListener('submit', function (e) {
      e.preventDefault()
      var v = el.text.value
      el.text.value = ''
      handleUserText(v)
    })

    // 观众操作舞台时立刻打断说话，符合"真人被提问会停下来听"的直觉
    el.stageSlot.addEventListener('pointerdown', function () {
      if (stage.speaking) { stage.interrupt(); stage.setMood('listening') }
      resetIdle()
    })

    document.addEventListener('visibilitychange', function () {
      if (document.hidden) { stage.interrupt() }
      else resetIdle()
    })
  }

  global.GuideApp = { boot: boot, get stage() { return stage }, get dialogue() { return dialogue } }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot)
  else boot()
})(window)
