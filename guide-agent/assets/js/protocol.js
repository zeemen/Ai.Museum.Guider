/* ==========================================================================
 * 展馆智能导览员 · 数字人驱动协议 v1（Driver Protocol）
 * --------------------------------------------------------------------------
 * 设计目标：把"对话大脑"与"数字人表现层"彻底解耦。
 *   - 大脑只产出语义指令（切表情、做动作、念这段并给口型时间轴）
 *   - 表现层负责把语义翻译成自己的实现（SVG 几何插值 / MetaHuman blendshape）
 *   - 换引擎 = 换一个渲染器实现，大脑与协议版本都不动
 *
 * 传输层可选（协议本身与传输无关）：
 *   WebSocket（UE 本机/局域网网关）、WebRTC DataChannel（像素流内置通道）、
 *   HTTP 中转（后端代发）、Local（同页 SVG 渲染器，零传输）。
 *
 * 所有指令共用一个信封 envelope，便于版本协商、去重与 ack 追踪。
 * ========================================================================== */
(function (global) {
  'use strict'

  var PROTOCOL_VERSION = 1
  var PROTOCOL_NAME = 'guide-driver'

  /* ------------------------------------------------------------------
   * 一、口型集合：采用 Oculus OVR LipSync 15 音素（行业事实标准）
   * MetaHuman 与主流云 TTS（火山/腾讯/阿里/讯飞）都能落到这一套上，
   * 避免"每家 TTS 一套音素表、UE 侧要写 N 个适配器"的坑。
   * ---------------------------------------------------------------- */
  var VISEMES = {
    sil: { cn: '静音',     zh: '静音/停顿' },
    PP:  { cn: '双唇闭',   zh: 'b p m（双唇闭合爆破）' },
    FF:  { cn: '唇齿擦',   zh: 'f（上齿咬下唇）' },
    TH:  { cn: '齿间音',   zh: 'th（齿间，中文罕见）' },
    DD:  { cn: '舌尖齿龈', zh: 'd t n l（舌尖抵上齿龈）' },
    kk:  { cn: '舌根软腭', zh: 'g k h（舌根抬起）' },
    CH:  { cn: '舌面翘',   zh: 'j q x zh ch sh（舌面贴近硬腭）' },
    SS:  { cn: '齿龈擦',   zh: 'z c s（舌尖近齿、齿缝出气）' },
    nn:  { cn: '鼻音',     zh: 'n ng（韵尾鼻音，唇略开）' },
    RR:  { cn: '卷舌',     zh: 'r er（卷舌元音）' },
    aa:  { cn: '开口元音', zh: 'a ai ao an ang（最大开口）' },
    E:   { cn: '半开元音', zh: 'e ei en eng（半开）' },
    ih:  { cn: '闭前元音', zh: 'i y（展唇，开口小）' },
    oh:  { cn: '圆唇半开', zh: 'o ong（圆唇）' },
    ou:  { cn: '圆唇闭',   zh: 'u ü w（撮唇前突）' },
  }
  var VISEME_KEYS = Object.keys(VISEMES)

  /* SVG 渲染器的降级映射：15 音素 → 6 个几何口型 */
  var VISEME_TO_SVG = {
    sil: 'M', PP: 'M', FF: 'I', TH: 'I', DD: 'I', kk: 'E', CH: 'I',
    SS: 'I', nn: 'I', RR: 'E', aa: 'A', E: 'E', ih: 'I', oh: 'O', ou: 'U',
  }

  /* ------------------------------------------------------------------
   * 二、MetaHuman 映射：OVR viseme → ARKit 52 blendshape 权重
   * UE 侧 Control Rig / Live Link Face 用的就是这套 ARKit 命名。
   * 权重为 0~1，多个 blendShape 会叠加；sil 为全零（交由下颌归位）。
   * ---------------------------------------------------------------- */
  var VISEME_TO_ARKIT = {
    sil: { jawOpen: 0.00, mouthClose: 0.10, mouthPress_L: 0.05, mouthPress_R: 0.05 },
    PP:  { jawOpen: 0.02, mouthClose: 0.85, mouthPress_L: 0.55, mouthPress_R: 0.55 },
    FF:  { jawOpen: 0.18, mouthFunnel: 0.35, mouthLowerDown_L: 0.25, mouthLowerDown_R: 0.25, mouthUpperUp_L: 0.30, mouthUpperUp_R: 0.30 },
    TH:  { jawOpen: 0.28, tongueOut: 0.35, mouthStretch_L: 0.20, mouthStretch_R: 0.20 },
    DD:  { jawOpen: 0.22, mouthShrugLower: 0.30, mouthStretch_L: 0.12, mouthStretch_R: 0.12 },
    kk:  { jawOpen: 0.40, mouthShrugUpper: 0.25, mouthFunnel: 0.12 },
    CH:  { jawOpen: 0.16, mouthPucker: 0.40, mouthFunnel: 0.22 },
    SS:  { jawOpen: 0.12, mouthSmile_L: 0.18, mouthSmile_R: 0.18, mouthStretch_L: 0.22, mouthStretch_R: 0.22 },
    nn:  { jawOpen: 0.08, mouthClose: 0.35, mouthRollLower: 0.15 },
    RR:  { jawOpen: 0.24, mouthPucker: 0.35, mouthFunnel: 0.18, tongueOut: 0.10 },
    aa:  { jawOpen: 0.85, mouthLowerDown_L: 0.45, mouthLowerDown_R: 0.45 },
    E:   { jawOpen: 0.45, mouthStretch_L: 0.30, mouthStretch_R: 0.30, mouthLowerDown_L: 0.20, mouthLowerDown_R: 0.20 },
    ih:  { jawOpen: 0.18, mouthSmile_L: 0.42, mouthSmile_R: 0.42, mouthStretch_L: 0.18, mouthStretch_R: 0.18 },
    oh:  { jawOpen: 0.55, mouthFunnel: 0.60, mouthPucker: 0.25 },
    ou:  { jawOpen: 0.20, mouthPucker: 0.80, mouthFunnel: 0.30, cheekPuff: 0.10 },
  }

  /* ------------------------------------------------------------------
   * 三、语义情绪包（大脑最常下发的"高层指令"）
   * 一个 mood 同时决定表情、姿态、视线、可能附带动作；
   * 渲染器各自查表：SVG 用 svgExpr/svgGesture，UE 用 arkitExpr/animSeq。
   * ---------------------------------------------------------------- */
  var MOODS = {
    idle:      { label: '待机',     svgExpr: 'neutral',   svgGesture: null,      arkitExpr: 'neutral_idle',    gaze: [0, 0] },
    welcome:   { label: '迎宾',     svgExpr: 'welcoming', svgGesture: 'bow',     arkitExpr: 'greeting_warm',   gaze: [0, 0.05] },
    listening: { label: '聆听',     svgExpr: 'listen',    svgGesture: null,      arkitExpr: 'attentive',       gaze: [0.05, 0] },
    thinking:  { label: '思考',     svgExpr: 'thinking',  svgGesture: 'think',   arkitExpr: 'thinking',        gaze: [-0.55, -0.5] },
    speaking:  { label: '讲解',     svgExpr: 'speaking',  svgGesture: null,      arkitExpr: 'talking_open',    gaze: [0, 0] },
    happy:     { label: '愉快',     svgExpr: 'happy',     svgGesture: 'nod',     arkitExpr: 'smile_bright',    gaze: [0, 0] },
    curious:   { label: '好奇',     svgExpr: 'curious',   svgGesture: 'tilt',    arkitExpr: 'curious_brow',    gaze: [0.2, -0.1] },
    concerned: { label: '关切',     svgExpr: 'concerned', svgGesture: null,      arkitExpr: 'concerned',       gaze: [-0.1, 0.25] },
    guide:     { label: '引路',     svgExpr: 'welcome',   svgGesture: 'present', arkitExpr: 'presenting',      gaze: [-0.5, -0.15] },
    farewell:  { label: '告别',     svgExpr: 'happy',     svgGesture: 'wave',    arkitExpr: 'smile_wave',      gaze: [0, 0] },
  }

  /* 表情强度由 ARKit 组合曲线承载，这里给每个语义表情一组基准权重 */
  var ARKIT_EXPRESSIONS = {
    neutral_idle:   { browInnerUp: 0.05, eyeBlink_L: 0.05, eyeBlink_R: 0.05, mouthSmile_L: 0.10, mouthSmile_R: 0.10 },
    greeting_warm:  { browInnerUp: 0.30, browOuterUp_L: 0.35, browOuterUp_R: 0.35, cheekSquint_L: 0.25, cheekSquint_R: 0.25, mouthSmile_L: 0.65, mouthSmile_R: 0.65 },
    attentive:      { browInnerUp: 0.18, eyeWide_L: 0.15, eyeWide_R: 0.15, mouthSmile_L: 0.22, mouthSmile_R: 0.22 },
    thinking:       { browDown_L: 0.25, browDown_R: 0.30, browInnerUp: 0.40, eyeSquint_L: 0.20, eyeSquint_R: 0.20, mouthPucker: 0.15, eyeLookUp_L: 0.30, eyeLookUp_R: 0.30 },
    talking_open:   { browOuterUp_L: 0.18, browOuterUp_R: 0.18, mouthSmile_L: 0.18, mouthSmile_R: 0.18 },
    smile_bright:   { cheekSquint_L: 0.45, cheekSquint_R: 0.45, mouthSmile_L: 0.85, mouthSmile_R: 0.85, eyeSquint_L: 0.35, eyeSquint_R: 0.35 },
    curious_brow:   { browOuterUp_L: 0.55, browOuterUp_R: 0.55, browInnerUp: 0.10, eyeWide_L: 0.20, eyeWide_R: 0.20, mouthSmile_L: 0.15, mouthSmile_R: 0.22 },
    concerned:      { browInnerUp: 0.55, browDown_L: 0.20, browDown_R: 0.20, mouthFrown_L: 0.30, mouthFrown_R: 0.30 },
    presenting:     { browOuterUp_L: 0.30, browOuterUp_R: 0.30, cheekSquint_L: 0.20, cheekSquint_R: 0.20, mouthSmile_L: 0.50, mouthSmile_R: 0.50 },
    smile_wave:     { cheekSquint_L: 0.40, cheekSquint_R: 0.40, mouthSmile_L: 0.80, mouthSmile_R: 0.80 },
  }

  /* ------------------------------------------------------------------
   * 四、动作集：语义动作名 → UE 侧 Animation Sequence / Montage 名
   * UE 侧只需按 animSeq 建同名资源并在 DataTable 里登记即可。
   * ---------------------------------------------------------------- */
  var GESTURES = {
    nod:     { label: '点头',     dur: 1150, animSeq: 'AS_Greet_Nod' },
    shake:   { label: '摇头',     dur: 1150, animSeq: 'AS_Deny_Shake' },
    tilt:    { label: '歪头',     dur: 1000, animSeq: 'AS_Idle_TiltHead' },
    bow:     { label: '欠身',     dur: 1500, animSeq: 'AS_Greet_BowLight' },
    wave:    { label: '招手',     dur: 1900, animSeq: 'AS_Greet_Wave' },
    present: { label: '引导手势', dur: 1700, animSeq: 'AS_Guide_PresentLeft' },
    think:   { label: '托腮思考', dur: 2400, animSeq: 'AS_Idle_HandToChin' },
    listen:  { label: '前倾聆听', dur: 900,  animSeq: 'AS_Idle_LeanIn' },
    point:   { label: '指向',     dur: 1500, animSeq: 'AS_Guide_PointAhead' },
    shrug:   { label: '摊手',     dur: 1200, animSeq: 'AS_Idle_Shrug' },
  }

  /* ------------------------------------------------------------------
   * 五、指令构造器
   * 所有指令统一信封：{ v, type, id, ts, seq, payload }
   *   v      协议版本，UE 侧启动时做一次协商
   *   id     指令唯一 ID，用于 ack 与去重
   *   seq    会话内单调递增序号，乱序到达时按 seq 丢弃过期指令
   * ---------------------------------------------------------------- */
  var _counter = 0
  function nextId() {
    _counter = (_counter + 1) % 1e6
    return 'c' + Date.now().toString(36) + '-' + _counter.toString(36)
  }

  function envelope(type, payload, seq) {
    return {
      v: PROTOCOL_VERSION,
      proto: PROTOCOL_NAME,
      type: type,
      id: nextId(),
      ts: Date.now(),
      seq: typeof seq === 'number' ? seq : 0,
      payload: payload || {},
    }
  }

  var cmd = {
    /* 控制类：会话生命周期 */
    control: function (action, extra, seq) {
      return envelope('control', Object.assign({ action: action }, extra || {}), seq)
    },
    /* 情绪包：高层语义，一次搞定表情+姿态+视线 */
    mood: function (name, opts, seq) {
      var m = MOODS[name] || MOODS.idle
      return envelope('mood', Object.assign({
        name: name in MOODS ? name : 'idle',
        label: m.label,
        intensity: 1,
        duration: 520,
        arkit: ARKIT_EXPRESSIONS[m.arkitExpr] || null,
      }, opts || {}), seq)
    },
    /* 表情：细粒度，可单独下发 */
    expression: function (name, opts, seq) {
      return envelope('expression', Object.assign({
        name: name,
        intensity: 1,
        duration: 520,
      }, opts || {}), seq)
    },
    /* 动作：语义动作名 */
    gesture: function (name, opts, seq) {
      var g = GESTURES[name]
      return envelope('gesture', Object.assign({
        name: g ? name : 'nod',
        label: g ? g.label : name,
        animSeq: g ? g.animSeq : null,
        duration: g ? g.dur : 1200,
        blendIn: 180,
        blendOut: 260,
      }, opts || {}), seq)
    },
    /* 视线 */
    gaze: function (x, y, headTurn, seq) {
      return envelope('gaze', {
        x: clamp(x, -1, 1),
        y: clamp(y, -1, 1),
        headTurn: clamp(headTurn == null ? 0 : headTurn, -30, 30),
      }, seq)
    },
    /* 说话：text + 音频 + 音素时间轴，三选一即可（有 visemes 最准） */
    speak: function (opts, seq) {
      return envelope('speak', {
        state: opts.state || 'start',
        text: opts.text || '',
        audioUrl: opts.audioUrl || null,
        duration: opts.duration || 0,
        voice: opts.voice || null,
        visemes: opts.visemes || null,   // [{ p:'aa', t0:120, t1:200 }, ...] 毫秒
      }, seq)
    },
    /* 打断：让 UE 立刻停止当前语音与动作，回到聆听 */
    interrupt: function (reason, seq) {
      return envelope('control', { action: 'interrupt', reason: reason || 'user' }, seq)
    },
    /* 待机：进入主动搭话前的空闲态 */
    standby: function (afterMs, seq) {
      return envelope('control', { action: 'standby', afterMs: afterMs || 0 }, seq)
    },
    /* 开场 */
    greet: function (opts, seq) {
      return envelope('control', Object.assign({ action: 'greet' }, opts || {}), seq)
    },
    /* 转人工时让数字人做出对应表现 */
    escalate: function (reason, seq) {
      return envelope('mood', { name: 'concerned', label: '关切', intensity: 1, reason: reason || 'handoff' }, seq)
    },
  }

  /* ------------------------------------------------------------------
   * 六、校验：UE 网关与前端共用，防止半截指令把数字人搞崩
   * ---------------------------------------------------------------- */
  var REQUIRED = {
    control: ['action'],
    mood: ['name'],
    expression: ['name'],
    gesture: ['name'],
    gaze: ['x', 'y'],
    speak: ['state'],
    debug: ['action'],
  }
  function validate(msg) {
    if (!msg || typeof msg !== 'object') return { ok: false, error: 'not an object' }
    if (msg.proto !== PROTOCOL_NAME) return { ok: false, error: 'unknown protocol: ' + msg.proto }
    var major = Math.floor(Number(msg.v) || 0)
    if (major !== PROTOCOL_VERSION) return { ok: false, error: 'protocol version mismatch: ' + msg.v }
    if (!REQUIRED[msg.type]) return { ok: false, error: 'unknown type: ' + msg.type }
    var p = msg.payload
    if (!p || typeof p !== 'object') return { ok: false, error: 'missing payload' }
    for (var i = 0; i < REQUIRED[msg.type].length; i++) {
      var k = REQUIRED[msg.type][i]
      if (p[k] === undefined || p[k] === null) return { ok: false, error: 'payload.' + k + ' required for ' + msg.type }
    }
    if (msg.type === 'speak' && ['start', 'stop', 'pause'].indexOf(p.state) === -1) {
      return { ok: false, error: 'speak.state must be start|stop|pause' }
    }
    if (msg.type === 'gesture' && !GESTURES[p.name]) {
      return { ok: false, error: 'unknown gesture: ' + p.name }
    }
    if (msg.type === 'mood' && !MOODS[p.name]) {
      return { ok: false, error: 'unknown mood: ' + p.name }
    }
    return { ok: true }
  }

  /* ------------------------------------------------------------------
   * 七、中文拼音 → viseme 启发式（仅用于浏览器 TTS 降级路径）
   * 云端 TTS 会给精确音素，这条路径只在没接 TTS 时兜底。
   * ---------------------------------------------------------------- */
  var CN_INITIAL = {
    b: 'PP', p: 'PP', m: 'PP', f: 'FF',
    d: 'DD', t: 'DD', n: 'DD', l: 'DD',
    g: 'kk', k: 'kk', h: 'kk',
    j: 'CH', q: 'CH', x: 'CH', z: 'SS', c: 'SS', s: 'SS',
    r: 'RR', y: 'ih', w: 'ou',
  }
  var CN_FINAL_HEAD = { a: 'aa', o: 'oh', e: 'E', i: 'ih', u: 'ou', v: 'ou' }

  function guessViseme(text) {
    var out = []
    var chars = Array.from(String(text || ''))
    for (var i = 0; i < chars.length; i++) {
      var ch = chars[i]
      if (/[，。！？、；：,.!?;:\s—…「」（）()"'“”‘’]/.test(ch)) { out.push('sil'); continue }
      var code = ch.codePointAt(0)
      var seg = (code % 23) // 无拼音库时按码位稳定散列，保证同一句话口型可复现
      var keys = VISEME_KEYS.filter(function (k) { return k !== 'sil' && k !== 'TH' })
      out.push(keys[seg % keys.length])
    }
    return out
  }

  function clamp(v, a, b) { v = Number(v) || 0; return v < a ? a : v > b ? b : v }

  /* ------------------------------------------------------------------
   * 八、与 CJS 调试脚本共用（Node 侧 mock 网关直接 require 本文件）
   * ---------------------------------------------------------------- */
  var API = {
    PROTOCOL_VERSION: PROTOCOL_VERSION,
    PROTOCOL_NAME: PROTOCOL_NAME,
    VISEMES: VISEMES,
    VISEME_KEYS: VISEME_KEYS,
    VISEME_TO_SVG: VISEME_TO_SVG,
    VISEME_TO_ARKIT: VISEME_TO_ARKIT,
    ARKIT_EXPRESSIONS: ARKIT_EXPRESSIONS,
    MOODS: MOODS,
    GESTURES: GESTURES,
    cmd: cmd,
    validate: validate,
    guessViseme: guessViseme,
    envelope: envelope,
  }

  global.GuideProtocol = API
  if (typeof module !== 'undefined' && module.exports) module.exports = API
})(typeof window !== 'undefined' ? window : globalThis)
