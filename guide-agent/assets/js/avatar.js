/* ==========================================================================
 * 展馆智能导览员 · 数字人形象引擎（纯 SVG 实时驱动，无外部依赖）
 * 表情 / 口型 / 视线 / 呼吸 / 眨眼 / 手势 全部逐帧插值，保证"像真人"的连续感。
 * ========================================================================== */
(function (global) {
  'use strict'

  const NS = 'http://www.w3.org/2000/svg'

  /* ---------------- 表情参数表：每个表情是一组可插值的数值 ---------------- */
  const EXPR = {
    neutral:   { browY: 0,   browTilt: 0.10, browCurve: 0.40, lidDrop: 0.00, squint: 0.00, mouthCurve: 0.14, mouthW: 1.00, blush: 0.10, headTilt: 0,   lean: 0 },
    welcoming: { browY: -4,  browTilt: 0.25, browCurve: 0.80, lidDrop: 0.00, squint: 0.22, mouthCurve: 0.74, mouthW: 1.10, blush: 0.30, headTilt: 1.5, lean: 0.4 },
    happy:     { browY: -3,  browTilt: 0.45, browCurve: 0.66, lidDrop: 0.00, squint: 0.58, mouthCurve: 0.92, mouthW: 1.14, blush: 0.36, headTilt: 1.0, lean: 0.3 },
    speaking:  { browY: -1,  browTilt: 0.20, browCurve: 0.56, lidDrop: 0.00, squint: 0.16, mouthCurve: 0.38, mouthW: 1.04, blush: 0.17, headTilt: 0.4, lean: 0.2 },
    thinking:  { browY: 3,   browTilt: -1.05, browCurve: 0.10, lidDrop: 0.26, squint: 0.04, mouthCurve: -0.12, mouthW: 0.86, blush: 0.04, headTilt: 7.0, lean: -0.4 },
    concerned: { browY: -1,  browTilt: 1.15, browCurve: -0.55, lidDrop: 0.10, squint: 0.02, mouthCurve: -0.48, mouthW: 0.92, blush: 0.06, headTilt: -1.5, lean: 0.6 },
    curious:   { browY: -5,  browTilt: 0.15, browCurve: 0.95, lidDrop: 0.00, squint: 0.14, mouthCurve: 0.28, mouthW: 0.90, blush: 0.20, headTilt: 3.5, lean: 0.5 },
    listen:    { browY: -2,  browTilt: 0.15, browCurve: 0.62, lidDrop: 0.00, squint: 0.10, mouthCurve: 0.22, mouthW: 0.96, blush: 0.16, headTilt: 1.2, lean: 0.8 },
  }

  /* 口型：中文近似 6 态。rx/ry 影响开口形状，jaw 影响下巴张开幅度 */
  const VISEME = {
    A: { rx: 1.06, ry: 1.12, jaw: 1.00 },
    E: { rx: 0.96, ry: 0.74, jaw: 0.62 },
    I: { rx: 0.78, ry: 0.74, jaw: 0.50 },
    O: { rx: 0.74, ry: 1.06, jaw: 0.76 },
    U: { rx: 0.60, ry: 0.92, jaw: 0.42 },
    M: { rx: 1.00, ry: 0.16, jaw: 0.05 },
  }
  const VISEME_ORDER = ['A', 'E', 'I', 'O', 'U']

  const lerp = (a, b, t) => a + (b - a) * t
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v)
  const easeOut = (t) => 1 - Math.pow(1 - t, 3)
  const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)

  function el(tag, attrs) {
    const n = document.createElementNS(NS, tag)
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k])
    return n
  }

  /* ------------------------------------------------------------------ */
  function create(container, options) {
    const opt = Object.assign({ width: 400, height: 620, quality: 'high' }, options || {})

    const svg = el('svg', {
      viewBox: '0 0 400 620',
      width: opt.width,
      height: opt.height,
      preserveAspectRatio: 'xMidYMid meet',
      class: 'dh-svg',
      xmlns: NS,
      'aria-label': '数字人导览员',
    })
    svg.innerHTML = markup()
    container.innerHTML = ''
    container.appendChild(svg)

    const $ = (id) => svg.querySelector('#' + id)
    const nodes = {
      stage: $('dh-stage'),
      halo: $('dh-halo'),
      shadow: $('dh-shadow'),
      torso: $('dh-torso'),
      chest: $('dh-chest'),
      armL: $('dh-arm-l'),
      armR: $('dh-arm-r'),
      head: $('dh-head'),
      face: $('dh-face'),
      hairBack: $('dh-hair-back'),
      hairFront: $('dh-hair-front'),
      eyeL: $('dh-eye-l-inner'),
      eyeR: $('dh-eye-r-inner'),
      irisL: $('dh-iris-l'),
      irisR: $('dh-iris-r'),
      browL: $('dh-brow-l'),
      browR: $('dh-brow-r'),
      mouthGroup: $('dh-mouth'),
      mouthOuter: $('dh-mouth-outer'),
      mouthClipPath: $('dh-mouth-clip-path'),
      mouthInner: $('dh-mouth-inner'),
      teeth: $('dh-teeth'),
      blushL: $('dh-blush-l'),
      blushR: $('dh-blush-r'),
      badge: $('dh-badge'),
    }

    /* ---------------- 状态 ---------------- */
    const state = {
      t: 0,
      raf: 0,
      last: 0,
      expr: 'neutral',
      exprFrom: EXPR.neutral,
      exprTo: EXPR.neutral,
      exprT: 1,
      exprDur: 520,
      gesture: null,
      speaking: false,
      mouthOpen: 0,
      mouthTarget: 0,
      viseme: 'A',
      visemeTarget: 'A',
      visemeRx: 1,
      visemeRy: 1,
      visemeJaw: 0.5,
      blink: 0,
      blinkAt: 1.6,
      blinkDur: 0.14,
      blinking: false,
      gazeX: 0,
      gazeY: 0,
      gazeTargetX: 0,
      gazeTargetY: 0,
      headTurn: 0,
      headTurnTarget: 0,
      energy: 0.35,
      destroyed: false,
    }
    const params = Object.assign({}, EXPR.neutral)

    /* ---------------- 表情 ---------------- */
    function setExpression(name, dur) {
      if (!EXPR[name]) name = 'neutral'
      if (name === state.expr) return
      state.exprFrom = Object.assign({}, params)
      state.exprTo = EXPR[name]
      state.exprT = 0
      state.exprDur = dur || 520
      state.expr = name
    }

    /* ---------------- 手势 ---------------- */
    const GESTURES = {
      nod:      { dur: 1150 },
      shake:    { dur: 1150 },
      tilt:     { dur: 1000 },
      bow:      { dur: 1500 },
      wave:     { dur: 1900 },
      present:  { dur: 1700 },
      think:    { dur: 2400 },
      listen:   { dur: 900 },
      point:    { dur: 1500 },
      shrug:    { dur: 1200 },
    }
    function playGesture(name, opts) {
      if (!GESTURES[name]) return
      const dur = (opts && opts.dur) || GESTURES[name].dur
      state.gesture = { name, t: 0, dur, kind: (opts && opts.kind) || null }
    }
    function stopGesture() { state.gesture = null }

    /* ---------------- 说话 / 口型 ---------------- */
    function setSpeaking(on) {
      state.speaking = !!on
      if (!on) { state.mouthTarget = 0; state.energy = 0.35 }
      else state.energy = 1
    }
    /** 由语音层逐字推进口型：seed 相同则口型序列可复现 */
    function pulseViseme(seed, strength) {
      const s = Math.abs(Math.round(seed)) || 1
      const v = VISEME_ORDER[(s * 7 + (s >> 3)) % VISEME_ORDER.length]
      const open = (0.35 + ((s * 31) % 100) / 100 * 0.65) * (strength == null ? 1 : strength)
      state.viseme = v
      state.mouthTarget = clamp(open, 0.12, 1)
    }
    function closeMouth() { state.viseme = 'M'; state.mouthTarget = 0 }

    /* ---------------- 视线 ---------------- */
    function setGaze(x, y) {
      state.gazeTargetX = clamp(x, -1, 1)
      state.gazeTargetY = clamp(y, -1, 1)
    }
    function lookAt(deg) { state.headTurnTarget = clamp(deg, -22, 22) }

    /* ---------------- 表情包快捷语义 ---------------- */
    const MOODS = {
      idle:       { expr: 'neutral',   gesture: null,       gaze: [0, 0] },
      welcome:    { expr: 'welcoming', gesture: 'bow',      gaze: [0, 0.05] },
      listening:  { expr: 'listen',    gesture: null,       gaze: [0.05, 0] },
      thinking:   { expr: 'thinking',  gesture: 'think',    gaze: [-0.55, -0.5] },
      speaking:   { expr: 'speaking',  gesture: null,       gaze: [0, 0] },
      happy:      { expr: 'happy',     gesture: 'nod',      gaze: [0, 0] },
      curious:    { expr: 'curious',   gesture: 'tilt',     gaze: [0.2, -0.1] },
      concerned:  { expr: 'concerned', gesture: null,       gaze: [-0.1, 0.25] },
      guide:      { expr: 'welcome',   gesture: 'present',  gaze: [-0.5, -0.15] },
      farewell:   { expr: 'happy',     gesture: 'wave',     gaze: [0, 0] },
    }
    function setMood(name, opts) {
      const m = MOODS[name] || MOODS.idle
      setExpression(m.expr)
      if (m.gesture) playGesture(m.gesture)
      else if (state.gesture && !(opts && opts.keepGesture)) stopGesture()
      setGaze(m.gaze[0], m.gaze[1])
    }

    /* ---------------- 主循环 ---------------- */
    function frame(now) {
      if (state.destroyed) return
      const dt = Math.min(48, now - (state.last || now)) / 1000
      state.last = now
      state.t += dt

      // 表情插值
      if (state.exprT < 1) {
        state.exprT = Math.min(1, state.exprT + (dt * 1000) / state.exprDur)
        const k = easeInOut(state.exprT)
        for (const key in state.exprTo) params[key] = lerp(state.exprFrom[key], state.exprTo[key], k)
      }

      // 口型插值（攻击快、释放快，保证视觉贴合语音节奏）
      const openK = state.mouthTarget > state.mouthOpen ? 0.42 : 0.30
      state.mouthOpen += (state.mouthTarget - state.mouthOpen) * Math.min(1, openK * dt * 60 / 8 + 0.18)
      const vs = VISEME[state.viseme] || VISEME.A
      state.visemeRx = lerp(state.visemeRx, vs.rx, 0.28)
      state.visemeRy = lerp(state.visemeRy, vs.ry, 0.28)
      state.visemeJaw = lerp(state.visemeJaw, vs.jaw, 0.24)

      // 视线缓动
      state.gazeX = lerp(state.gazeX, state.gazeTargetX, 0.08)
      state.gazeY = lerp(state.gazeY, state.gazeTargetY, 0.08)
      state.headTurn = lerp(state.headTurn, state.headTurnTarget, 0.06)

      // 眨眼调度
      if (!state.blinking) {
        state.blinkAt -= dt
        if (state.blinkAt <= 0) {
          state.blinking = true
          state.blinkT = 0
          state.blinkAt = 2.2 + Math.random() * 3.4
        }
      } else {
        state.blinkT += dt
        if (state.blinkT >= state.blinkDur) { state.blinking = false; state.blink = 0 }
      }
      if (state.blinking) {
        const p = state.blinkT / state.blinkDur
        state.blink = Math.sin(Math.PI * p)
      }
      // 说话时眨眼变少，更贴近真人
      if (state.speaking) state.blinkAt = Math.max(state.blinkAt, 1.1)

      render()
      state.raf = requestAnimationFrame(frame)
    }

    /* ---------------- 渲染 ---------------- */
    function render() {
      const t = state.t
      const breath = Math.sin(t * 1.65)
      const sway = Math.sin(t * 0.62)
      const micro = Math.sin(t * 2.7) * 0.5 + Math.sin(t * 4.1) * 0.5

      /* 手势时间线 */
      let gRot = 0, gTilt = 0, gY = 0, gScaleY = 1, armR = 0, armL = 0, gLean = 0
      if (state.gesture) {
        const g = state.gesture
        g.t += 1 / 60
        const p = clamp(g.t / (g.dur / 1000), 0, 1)
        const arc = Math.sin(Math.PI * p)
        switch (g.name) {
          case 'nod':
            gY = arc * 9 * Math.cos(p * Math.PI * 3.6)
            gRot = arc * 2.5 * Math.cos(p * Math.PI * 3.6)
            break
          case 'shake':
            gRot = arc * 6 * Math.sin(p * Math.PI * 5)
            break
          case 'tilt':
            gRot = arc * 9
            break
          case 'bow':
            gY = arc * 13
            gScaleY = 1 - arc * 0.022
            gLean = arc * 1.6
            break
          case 'wave':
            armR = -52 - arc * 12 + Math.sin(p * Math.PI * 8) * 13 * arc
            gRot = arc * 3
            break
          case 'present':
            armR = -30 * arc
            armL = -8 * arc
            gRot = -arc * 3
            gTilt = arc * 2
            break
          case 'think':
            armR = -104 * arc
            gRot = arc * 7
            gTilt = arc * 4
            break
          case 'listen':
            gLean = arc * 1.2
            gY = -arc * 2
            break
          case 'point':
            armR = -44 * arc
            gRot = -arc * 4
            break
          case 'shrug':
            armR = -16 * arc; armL = 16 * arc
            break
        }
        if (p >= 1) state.gesture = null
      }

      /* 躯干：呼吸 + 姿态前倾 */
      const chestY = breath * 2.0 + state.mouthOpen * 0.8 + gY * 0.18
      nodes.chest.setAttribute('transform', `translate(0 ${chestY.toFixed(2)})`)
      nodes.torso.setAttribute('transform',
        `translate(0 ${gLean.toFixed(2)}) scale(1 ${(1 + breath * 0.006 + gLean * 0.001).toFixed(4)})`)
      nodes.torso.setAttribute('transform-origin', '200 620')

      /* 头部：朝向 + 摆动 + 手势叠加 */
      const headRot = sway * 1.6 + micro * 0.35 + gRot + (params.headTilt || 0) * 0.35 + state.headTurn * 0.75
      const headY = breath * 1.1 + gY
      const headX = state.headTurn * 1.35
      nodes.head.setAttribute('transform',
        `translate(200 300) translate(${headX.toFixed(2)} ${headY.toFixed(2)}) ` +
        `rotate(${headRot.toFixed(2)}) scale(${(1 - Math.abs(state.headTurn) * 0.0016).toFixed(5)} ${gScaleY.toFixed(5)}) translate(-200 -300)`)

      /* 手臂 */
      nodes.armL.setAttribute('transform', `rotate(${armL.toFixed(2)} 138 356)`)
      nodes.armR.setAttribute('transform', `rotate(${armR.toFixed(2)} 262 356)`)

      /* 眼睛：开合 = 基础睁开 × (1 - 眨眼) × (1 - 半闭) */
      const baseOpen = 1 - params.lidDrop * 0.42 - params.squint * 0.30
      const k = clamp(baseOpen * (1 - state.blink * 0.965), 0.03, 1)
      const eyeSquash = k.toFixed(3)
      nodes.eyeL.setAttribute('transform', `translate(172 197) scale(1 ${eyeSquash}) translate(-172 -197)`)
      nodes.eyeR.setAttribute('transform', `translate(228 197) scale(1 ${eyeSquash}) translate(-228 -197)`)

      /* 瞳孔视线 */
      const gx = state.gazeX * 5.2
      const gy = state.gazeY * 3.4 + state.headTurn * 0.06
      nodes.irisL.setAttribute('transform', `translate(${gx.toFixed(2)} ${gy.toFixed(2)})`)
      nodes.irisR.setAttribute('transform', `translate(${gx.toFixed(2)} ${gy.toFixed(2)})`)

      /* 眉毛 */
      nodes.browL.setAttribute('d', browPath(172, -1, params))
      nodes.browR.setAttribute('d', browPath(228, 1, params))

      /* 腮红 */
      const bl = clamp(params.blush + (state.speaking ? 0.05 : 0), 0, 0.6).toFixed(3)
      nodes.blushL.setAttribute('opacity', bl)
      nodes.blushR.setAttribute('opacity', bl)

      /* 嘴：外轮廓 + 内口腔 + 牙齿 */
      const open = state.mouthOpen
      const jaw = open * state.visemeJaw
      const cx = 200
      const cy = 248 + jaw * 3.6
      const hw = 15.5 * params.mouthW
      const up = 4.2 + params.mouthCurve * 3.4 + open * 1.2
      const dn = 6.4 + params.mouthCurve * 4.2 + open * 2.4
      const outer = `M ${(cx - hw).toFixed(2)} ${cy.toFixed(2)} ` +
        `Q ${cx} ${(cy - up).toFixed(2)} ${(cx + hw).toFixed(2)} ${cy.toFixed(2)} ` +
        `Q ${cx} ${(cy + dn).toFixed(2)} ${(cx - hw).toFixed(2)} ${cy.toFixed(2)} Z`
      nodes.mouthOuter.setAttribute('d', outer)
      nodes.mouthClipPath.setAttribute('d', outer)

      const irx = clamp(hw * 0.70 * state.visemeRx, 0.5, 30)
      const iry = clamp(open * 12.5 * state.visemeRy + 0.4, 0.4, 26)
      nodes.mouthInner.setAttribute('rx', irx.toFixed(2))
      nodes.mouthInner.setAttribute('ry', iry.toFixed(2))
      nodes.mouthInner.setAttribute('cx', cx)
      nodes.mouthInner.setAttribute('cy', (cy + 1.2).toFixed(2))
      nodes.mouthInner.setAttribute('opacity', clamp(open * 2.4, 0, 1).toFixed(3))

      const teethH = clamp((iry - 3.6) * 0.62, 0, 6.2) * clamp(open * 3, 0, 1)
      nodes.teeth.setAttribute('width', (irx * 1.62).toFixed(2))
      nodes.teeth.setAttribute('height', teethH.toFixed(2))
      nodes.teeth.setAttribute('x', (cx - irx * 0.81).toFixed(2))
      nodes.teeth.setAttribute('y', (cy + 1.2 - iry + 0.6).toFixed(2))
      nodes.teeth.setAttribute('opacity', (teethH > 0.8 ? 0.92 : 0).toFixed(2))

      /* 呼吸光晕 */
      nodes.halo.setAttribute('opacity', (0.35 + breath * 0.05 + (state.speaking ? 0.10 : 0)).toFixed(3))
    }

    /* 眉毛路径：browY 高低、browCurve 弧度、browTilt 眉尾倾斜 */
    function browPath(cx, dir, p) {
      const w = 15.5
      const y = 168 + p.browY
      const thick = 4.2
      const tilt = (p.browTilt || 0) * 2.6 * dir
      const curve = (p.browCurve || 0.4) * 4.6
      const x0 = cx - w * dir, x1 = cx + w * dir
      const cxm = cx
      const y0 = y + tilt // 眉头
      const y1 = y - tilt // 眉尾
      const ctrlY = Math.min(y0, y1) - curve
      return `M ${x0.toFixed(2)} ${y0.toFixed(2)} Q ${cxm.toFixed(2)} ${ctrlY.toFixed(2)} ${x1.toFixed(2)} ${y1.toFixed(2)} ` +
             `L ${x1.toFixed(2)} ${(y1 + thick).toFixed(2)} Q ${cxm.toFixed(2)} ${(ctrlY + thick * 1.15).toFixed(2)} ` +
             `${x0.toFixed(2)} ${(y0 + thick).toFixed(2)} Z`
    }

    /* ---------------- SVG 静态骨架 ---------------- */
    function markup() {
      return `
<defs>
  <linearGradient id="dh-skin-g" x1="0" y1="0" x2="0.3" y2="1">
    <stop offset="0%" stop-color="#ffe4d1"/>
    <stop offset="55%" stop-color="#fbd3bc"/>
    <stop offset="100%" stop-color="#f2c1a6"/>
  </linearGradient>
  <linearGradient id="dh-hair-g" x1="0.2" y1="0" x2="0.8" y2="1">
    <stop offset="0%" stop-color="#3d4a5c"/>
    <stop offset="60%" stop-color="#2b3646"/>
    <stop offset="100%" stop-color="#1d2634"/>
  </linearGradient>
  <linearGradient id="dh-coat-g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#2f5f7e"/>
    <stop offset="100%" stop-color="#22485f"/>
  </linearGradient>
  <linearGradient id="dh-shirt-g" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0%" stop-color="#ffffff"/>
    <stop offset="100%" stop-color="#e8eef3"/>
  </linearGradient>
  <linearGradient id="dh-scarf-g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0%" stop-color="#f6ae62"/>
    <stop offset="100%" stop-color="#e8873a"/>
  </linearGradient>
  <radialGradient id="dh-halo-g" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0%" stop-color="#8fc6e0" stop-opacity="0.55"/>
    <stop offset="65%" stop-color="#a9d6ea" stop-opacity="0.16"/>
    <stop offset="100%" stop-color="#ffffff" stop-opacity="0"/>
  </radialGradient>
  <radialGradient id="dh-shadow-g" cx="0.5" cy="0.5" r="0.5">
    <stop offset="0%" stop-color="#4b6478" stop-opacity="0.22"/>
    <stop offset="100%" stop-color="#4b6478" stop-opacity="0"/>
  </radialGradient>
  <filter id="dh-soft" x="-30%" y="-30%" width="160%" height="160%">
    <feGaussianBlur stdDeviation="5"/>
  </filter>
  <clipPath id="dh-eye-l-clip"><path d="M 155 197 Q 172 179 189 197 Q 172 212 155 197 Z"/></clipPath>
  <clipPath id="dh-eye-r-clip"><path d="M 211 197 Q 228 179 245 197 Q 228 212 211 197 Z"/></clipPath>
  <clipPath id="dh-mouth-clip"><path id="dh-mouth-clip-path" d="M 185 248 Q 200 244 215 248 Q 200 254 185 248 Z"/></clipPath>
</defs>

<g id="dh-stage">
  <!-- 舞台光 -->
  <ellipse id="dh-halo" cx="200" cy="300" rx="196" ry="252" fill="url(#dh-halo-g)" opacity="0.35"/>
  <ellipse id="dh-shadow" cx="200" cy="596" rx="126" ry="20" fill="url(#dh-shadow-g)"/>

  <!-- 躯干 -->
  <g id="dh-torso" transform-origin="200 620">
    <path d="M 96 620 C 96 500 132 424 200 424 C 268 424 304 500 304 620 Z" fill="url(#dh-coat-g)"/>
    <path d="M 160 424 L 200 520 L 240 424 C 226 418 174 418 160 424 Z" fill="url(#dh-shirt-g)" opacity="0.95"/>
    <path d="M 200 520 L 176 600 L 200 620 L 224 600 Z" fill="#1c3c50" opacity="0.85"/>
    <path d="M 152 430 C 172 468 180 496 200 512 C 220 496 228 468 248 430 L 236 424 C 220 456 214 476 200 490 C 186 476 180 456 164 424 Z"
          fill="url(#dh-scarf-g)"/>
    <circle id="dh-badge" cx="252" cy="500" r="11" fill="#f2b25c" opacity="0.95"/>
    <circle cx="252" cy="500" r="6.4" fill="#22485f" opacity="0.55"/>

    <!-- 手臂 -->
    <g id="dh-arm-l">
      <path d="M 136 356 C 106 372 92 432 96 512 C 98 546 110 566 124 574 C 136 580 146 570 142 556 C 132 522 128 462 146 418 Z"
            fill="url(#dh-coat-g)"/>
      <ellipse cx="118" cy="576" rx="17" ry="13" fill="url(#dh-skin-g)"/>
    </g>
    <g id="dh-arm-r">
      <path d="M 264 356 C 294 372 308 432 304 512 C 302 546 290 566 276 574 C 264 580 254 570 258 556 C 268 522 272 462 254 418 Z"
            fill="url(#dh-coat-g)"/>
      <ellipse cx="282" cy="576" rx="17" ry="13" fill="url(#dh-skin-g)"/>
    </g>

    <g id="dh-chest">
      <!-- 颈部 -->
      <path d="M 176 300 L 176 338 C 176 356 186 368 200 368 C 214 368 224 356 224 338 L 224 300 Z" fill="#eec1a5"/>
      <path d="M 176 322 C 186 340 214 340 224 322 L 224 338 C 224 356 214 368 200 368 C 186 368 176 356 176 338 Z"
            fill="#dba98c" opacity="0.55"/>

      <!-- 头部 -->
      <g id="dh-head" transform-origin="200 300">
        <!-- 后发 -->
        <path id="dh-hair-back"
              d="M 200 96 C 268 96 296 146 296 208 C 296 262 284 300 268 316 L 132 316 C 116 300 104 262 104 208 C 104 146 132 96 200 96 Z"
              fill="url(#dh-hair-g)"/>
        <!-- 耳 -->
        <ellipse cx="130" cy="206" rx="12" ry="18" fill="#f4c8ad"/>
        <ellipse cx="270" cy="206" rx="12" ry="18" fill="#f4c8ad"/>
        <!-- 脸 -->
        <path id="dh-face"
              d="M 200 110 C 246 110 272 142 272 192 C 272 232 258 262 234 282 C 222 292 211 298 200 298
                 C 189 298 178 292 166 282 C 142 262 128 232 128 192 C 128 142 154 110 200 110 Z"
              fill="url(#dh-skin-g)"/>
        <!-- 腮红 -->
        <ellipse id="dh-blush-l" cx="154" cy="230" rx="17" ry="9.5" fill="#f1937c" opacity="0.15" filter="url(#dh-soft)"/>
        <ellipse id="dh-blush-r" cx="246" cy="230" rx="17" ry="9.5" fill="#f1937c" opacity="0.15" filter="url(#dh-soft)"/>

        <!-- 眼睛 -->
        <g>
          <path d="M 153 196 Q 172 176 191 196 Q 172 214 153 196 Z" fill="#ffffff"/>
          <g id="dh-eye-l-inner" transform-origin="172 197">
            <path d="M 153 196 Q 172 176 191 196 Q 172 214 153 196 Z" fill="#ffffff"/>
            <g clip-path="url(#dh-eye-l-clip)">
              <circle cx="172" cy="197" r="12.4" fill="#7a5238" opacity="0.22"/>
              <g id="dh-iris-l">
                <circle cx="172" cy="197" r="9.6" fill="#5a3a26"/>
                <circle cx="172" cy="197" r="6.6" fill="#2f231c"/>
                <circle cx="168.6" cy="193.2" r="3.0" fill="#ffffff" opacity="0.94"/>
                <circle cx="175.4" cy="200.4" r="1.5" fill="#ffffff" opacity="0.45"/>
              </g>
            </g>
            <path d="M 153 196 Q 172 176 191 196" fill="none" stroke="#3a2a22" stroke-width="3.4" stroke-linecap="round"/>
          </g>
          <path d="M 209 196 Q 228 176 247 196 Q 228 214 209 196 Z" fill="#ffffff"/>
          <g id="dh-eye-r-inner" transform-origin="228 197">
            <path d="M 209 196 Q 228 176 247 196 Q 228 214 209 196 Z" fill="#ffffff"/>
            <g clip-path="url(#dh-eye-r-clip)">
              <circle cx="228" cy="197" r="12.4" fill="#7a5238" opacity="0.22"/>
              <g id="dh-iris-r">
                <circle cx="228" cy="197" r="9.6" fill="#5a3a26"/>
                <circle cx="228" cy="197" r="6.6" fill="#2f231c"/>
                <circle cx="224.6" cy="193.2" r="3.0" fill="#ffffff" opacity="0.94"/>
                <circle cx="231.4" cy="200.4" r="1.5" fill="#ffffff" opacity="0.45"/>
              </g>
            </g>
            <path d="M 209 196 Q 228 176 247 196" fill="none" stroke="#3a2a22" stroke-width="3.4" stroke-linecap="round"/>
          </g>
        </g>

        <!-- 眉毛 -->
        <path id="dh-brow-l" d="" fill="#3b4a5c"/>
        <path id="dh-brow-r" d="" fill="#3b4a5c"/>

        <!-- 鼻 -->
        <path d="M 199 216 C 194 224 194 230 200 231 C 205 231 206 228 205 225" fill="none"
              stroke="#e0a98c" stroke-width="2.6" stroke-linecap="round"/>

        <!-- 嘴 -->
        <g id="dh-mouth">
          <path id="dh-mouth-outer" d="" fill="#d9766e"/>
          <g clip-path="url(#dh-mouth-clip)">
            <ellipse id="dh-mouth-inner" cx="200" cy="249" rx="10" ry="6" fill="#7a3540"/>
            <rect id="dh-teeth" x="192" y="244" width="16" height="0" rx="2" fill="#fffdf8"/>
          </g>
          <path id="dh-mouth-line" d="" fill="none" stroke="#c4625c" stroke-width="1.2" opacity="0.5"/>
        </g>

        <!-- 前发 -->
        <path id="dh-hair-front"
              d="M 200 100 C 252 100 282 132 286 176 C 274 152 262 142 250 146 C 244 128 226 120 206 126
                 C 190 132 178 146 168 164 C 152 152 138 150 128 158 C 124 136 142 102 200 100 Z"
              fill="url(#dh-hair-g)"/>
        <path d="M 128 158 C 140 176 148 214 146 252 C 138 244 130 226 126 206 C 122 186 122 170 128 158 Z"
              fill="url(#dh-hair-g)"/>
        <path d="M 272 158 C 262 176 254 214 256 252 C 264 244 270 226 274 206 C 278 186 278 170 272 158 Z"
              fill="url(#dh-hair-g)"/>
      </g>
    </g>
  </g>
</g>`
    }

    /* ---------------- 指针联动（观众看向哪，她就看向哪） ---------------- */
    function attachPointer(target) {
      const node = target || global
      const onMove = (e) => {
        const point = e.touches ? e.touches[0] : e
        if (!point) return
        const r = svg.getBoundingClientRect()
        if (!r.width) return
        const x = (point.clientX - r.left) / r.width
        const y = (point.clientY - r.top) / r.height
        if (x < -0.4 || x > 1.4 || y < -0.4 || y > 1.4) return
        setGaze((x - 0.5) * 2.1, (y - 0.52) * 2.0)
        lookAt((x - 0.5) * 26)
      }
      node.addEventListener('mousemove', onMove, { passive: true })
      node.addEventListener('touchmove', onMove, { passive: true })
      return () => {
        node.removeEventListener('mousemove', onMove)
        node.removeEventListener('touchmove', onMove)
      }
    }

    /* 随机微动作：让待机状态不像雕塑 */
    let idleTimer = 0
    function idleLoop() {
      idleTimer = global.setTimeout(() => {
        if (state.destroyed) return
        if (!state.speaking && !state.gesture) {
          const pool = ['tilt', 'nod', 'look']
          const pick = pool[Math.floor(Math.random() * pool.length)]
          if (pick === 'look') { lookAt((Math.random() - 0.5) * 14); setGaze((Math.random() - 0.5) * 0.8, (Math.random() - 0.5) * 0.4) }
          else playGesture(pick, { dur: 1400 })
          if (Math.random() < 0.45) setExpression(['neutral', 'curious', 'welcoming'][Math.floor(Math.random() * 3)])
        }
        idleLoop()
      }, 4200 + Math.random() * 5200)
    }

    render()
    state.last = 0
    state.raf = requestAnimationFrame(frame)
    idleLoop()

    return {
      svg,
      setExpression,
      setMood,
      playGesture,
      stopGesture,
      setSpeaking,
      pulseViseme,
      closeMouth,
      setGaze,
      lookAt,
      attachPointer,
      get expression() { return state.expr },
      destroy() {
        state.destroyed = true
        cancelAnimationFrame(state.raf)
        clearTimeout(idleTimer)
      },
    }
  }

  global.GuideAvatar = { create, EXPR, VISEME }
})(window)
