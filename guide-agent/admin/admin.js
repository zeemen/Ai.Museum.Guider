/* ==========================================================================
 * 导览员运营后台 · 前端逻辑
 * --------------------------------------------------------------------------
 * 三条主线：
 *   ① 认证闸门：登录 → 校验是否在 guide_admins 白名单内 → 放行或提示
 *   ② 数据加载：一次拉全量消息/事件/知识库，在前端做聚合（展馆日量级完全够）
 *   ③ 八块视图：总览 / 对话记录 / 满意度 / 意图话术 / 转人工 / 知识库 / 管理员 / 系统
 *
 * 权限说明：后台能读到访客数据，靠的是云数据库的行级安全策略（RLS），
 * 不是前端过滤。前端只负责"登录前不发起请求"这一层体验。
 * ========================================================================== */
(function (global) {
  'use strict'

  var cfg = global.GUIDE_CONFIG
  var C = global.GuideCloud

  var $ = function (s, r) { return (r || document).querySelector(s) }
  var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)) }
  var on = function (el, ev, fn) { if (el) el.addEventListener(ev, fn) }

  /* ------------------------------------------------------------------
   * 小工具
   * ------------------------------------------------------------------ */
  function h(tag, attrs, kids) {
    var n = document.createElement(tag)
    /* 容错：第二个参数若直接给了节点/文本，按"子节点"处理而不是属性。
     * 否则 for..in 会遍历到 DOM 元素内部属性，触发奇怪的原生异常。 */
    if (attrs && (attrs.nodeType === 1 || typeof attrs === 'string')) {
      kids = attrs
      attrs = null
    }
    if (attrs) for (var k in attrs) {
      if (k === 'class') n.className = attrs[k]
      else if (k === 'text') n.textContent = attrs[k]
      else if (k === 'html') n.innerHTML = attrs[k]
      else if (k.indexOf('data-') === 0 || k === 'title' || k === 'href') n.setAttribute(k, attrs[k])
      else n[k] = attrs[k]
    }
    if (kids) (Array.isArray(kids) ? kids : [kids]).forEach(function (c) {
      if (c == null) return
      n.appendChild(typeof c === 'string' ? document.createTextNode(c) : c)
    })
    return n
  }
  function clear(el) { while (el && el.firstChild) el.removeChild(el.firstChild) }
  function pad(n) { return (n < 10 ? '0' : '') + n }
  function d2(t) { return t.getFullYear() + '-' + pad(t.getMonth() + 1) + '-' + pad(t.getDate()) }
  function hm(t) { return pad(t.getHours()) + ':' + pad(t.getMinutes()) }
  function ts(v) { return v ? new Date(v) : null }
  function fmt(v) { var t = ts(v); return t ? d2(t) + ' ' + hm(t) : '—' }
  function rel(v) {
    var t = ts(v); if (!t) return '—'
    var s = (Date.now() - t.getTime()) / 1000
    if (s < 60) return '刚刚'
    if (s < 3600) return Math.floor(s / 60) + ' 分钟前'
    if (s < 86400) return Math.floor(s / 3600) + ' 小时前'
    if (s < 86400 * 7) return Math.floor(s / 86400) + ' 天前'
    return d2(t)
  }
  function pct(a, b) { return b ? Math.round(a / b * 1000) / 10 : 0 }
  function n1(x) { return Math.round(x * 10) / 10 }

  var COLORS = {
    faq: '#34c08a', llm: '#58b8f0', escalate: '#e2685f', proactive: '#9b8cf0',
    fallback: '#8d9cb0', script: '#c9924a',
    guide: '#58b8f0', qa: '#34c08a', support: '#e0a03c', human: '#e2685f',
    greet: '#9b8cf0', thanks: '#6fdcb0', bye: '#8d9cb0',
  }

  var SOURCE_LABEL = {
    faq: '知识库直答', llm: '大模型生成', escalate: '转人工', proactive: '主动搭话',
    fallback: '兜底话术', script: '固定话术',
  }
  var INTENT_LABEL = {
    guide: '参观导览', qa: '知识问答', support: '设备支持', human: '转人工',
    greet: '问候', thanks: '致谢', bye: '道别', proactive: '主动搭话',
  }
  var EVENT_LABEL = {
    session_start: '会话开始', proactive: '主动搭话', satisfaction: '满意度评价',
    handoff: '转人工', escalated: '已移交人工', escalate_suggested: '建议转人工',
  }

  /* ------------------------------------------------------------------
   * 状态
   * ------------------------------------------------------------------ */
  var state = {
    session: null,
    meId: null,
    meEmail: '',
    isAdmin: false,
    admins: [],
    faqs: [],
    messages: [],
    events: [],
    rangeDays: 1,
    view: 'overview',
    activeSession: null,
    convQuery: '',
    faqQuery: '',
    editingFaqId: null,
    pendingOtp: null,
  }

  var el = {}

  /* ==================================================================
   * ① 认证
   * ================================================================== */
  function gateMsg(text, kind) {
    var m = $('[data-role="gate-msg"]')
    m.textContent = text || ''
    m.className = 'gate-msg' + (kind ? ' ' + kind : '')
  }
  function claimMsg(text, kind) {
    var m = $('[data-role="claim-msg"]')
    m.textContent = text || ''
    m.className = 'gate-msg' + (kind ? ' ' + kind : '')
  }

  function showGate() {
    $('[data-role="gate"]').hidden = false
    $('[data-role="claim"]').hidden = true
    $('[data-role="shell"]').hidden = true
  }
  function showClaim() {
    $('[data-role="gate"]').hidden = true
    $('[data-role="claim"]').hidden = false
    $('[data-role="shell"]').hidden = true
  }
  function showShell() {
    $('[data-role="gate"]').hidden = true
    $('[data-role="claim"]').hidden = true
    $('[data-role="shell"]').hidden = false
  }

  function boot() {
    el = {
      kpis: $('[data-role="kpis"]'),
      chartDaily: $('[data-role="chart-daily"]'),
      chartSource: $('[data-role="chart-source"]'),
      topQuestions: $('[data-role="top-questions"]'),
      convList: $('[data-role="conv-list"]'),
      convDetail: $('[data-role="conv-detail"]'),
      chartSat: $('[data-role="chart-sat"]'),
      chartSatTrend: $('[data-role="chart-sat-trend"]'),
      satCount: $('[data-role="sat-count"]'),
      satComments: $('[data-role="sat-comments"]'),
      chartIntent: $('[data-role="chart-intent"]'),
      chartLatency: $('[data-role="chart-latency"]'),
      weakIntents: $('[data-role="weak-intents"]'),
      llmQuestions: $('[data-role="llm-questions"]'),
      handoffList: $('[data-role="handoff-list"]'),
      escalateList: $('[data-role="escalate-list"]'),
      faqTable: $('[data-role="faq-table"]'),
      adminTable: $('[data-role="admin-table"]'),
      sysServer: $('[data-role="sys-server"]'),
      sysUe: $('[data-role="sys-ue"]'),
      sysCmds: $('[data-role="sys-cmds"]'),
      cloudState: $('[data-role="cloud-state"]'),
      viewTitle: $('[data-role="view-title"]'),
      viewSub: $('[data-role="view-sub"]'),
    }

    if (!C || !C.available()) {
      showGate()
      gateMsg('云服务 SDK 未能加载（可能是网络问题）。请检查网络后刷新页面。', 'err')
      return
    }

    wireAuth()
    wireNav()
    wireConv()
    wireFaqModal()

    showGate()
    C.getSession().then(function (session) {
      if (!session) { showGate(); return }
      state.session = session
      resolveAccess()
    })

    C.onAuthStateChange(function (event, session) {
      if (event === 'SIGNED_OUT') { state.session = null; showGate() }
      else if (session) { state.session = session }
    })
  }

  function resolveAccess() {
    state.meId = C.userIdOf(state.session) || ''
    state.meEmail = (state.session.user && (state.session.user.email || state.session.user.phone)) || state.meId

    $('[data-role="who"]').textContent = state.meEmail || '已登录'
    claimMsg('')

    C.adminListAdmins().then(function (rows) {
      state.admins = rows || []
      var mine = state.admins.filter(function (a) { return String(a.user_id) === String(state.meId) })
      state.isAdmin = mine.length > 0

      if (state.isAdmin) { enterShell(); return }

      // 没有权限：区分"白名单还是空的（首位管理员可自助认领）"与"你不是管理员"
      showClaim()
      $('[data-role="claim-user"]').textContent = '当前账号：' + (state.meEmail || state.meId)
      if (!state.admins.length) {
        $('[data-role="claim-title"]').textContent = '初始化第一位管理员'
        $('[data-role="claim-sub"]').textContent =
          '这个后台还没有管理员。你当前的账号是第一个登录的账号，可以把自己设为管理员；' +
          '之后就由管理员来添加其他人。'
        $('[data-role="claim-btn"]').hidden = false
      } else {
        $('[data-role="claim-title"]').textContent = '当前账号没有管理权限'
        $('[data-role="claim-sub"]').textContent =
          '访客对话与评价属于受保护数据，只有白名单内的账号能查看。请联系已有管理员把你的账号加入名单。'
        $('[data-role="claim-btn"]').hidden = true
      }
    }).catch(function (e) {
      showClaim()
      $('[data-role="claim-title"]').textContent = '读取管理员名单失败'
      $('[data-role="claim-sub"]').textContent = '云服务返回错误，请稍后重试或检查网络。'
      claimMsg(String(e && e.message || e), 'err')
    })
  }

  function enterShell() {
    showShell()
    $('[data-role="who"]').textContent = state.meEmail + '（管理员）'
    loadAll().then(renderAll)
    renderSystem()
  }

  function wireAuth() {
    /* --- 密码登录 --- */
    on($('[data-role="form-password"]'), 'submit', function (ev) {
      ev.preventDefault()
      var email = $('[data-role="pw-email"]').value.trim()
      var pwd = $('[data-role="pw-password"]').value
      if (!email || !pwd) { gateMsg('请填写邮箱与密码', 'err'); return }
      gateMsg('正在登录…')
      $('[data-role="pw-submit"]').disabled = true
      C.signInWithPassword(email, pwd).then(function (res) {
        $('[data-role="pw-submit"]').disabled = false
        if (res && res.error) { gateMsg('登录失败：' + (res.error.message || '账号或密码不正确'), 'err'); return }
        state.session = res && res.data
        gateMsg('登录成功', 'ok')
        resolveAccess()
      }).catch(function (e) {
        $('[data-role="pw-submit"]').disabled = false
        gateMsg('登录请求异常：' + (e && e.message || e), 'err')
      })
    })

    /* --- 验证码：发送（只在"获取验证码"里发，登录按钮绝不重发） --- */
    on($('[data-role="otp-send"]'), 'click', function () {
      var email = $('[data-role="otp-email"]').value.trim()
      if (!email) { gateMsg('请先填写邮箱', 'err'); return }
      var btn = $('[data-role="otp-send"]')
      btn.disabled = true
      gateMsg('正在发送验证码…')
      C.sendOtp(email).then(function (res) {
        if (res && res.error) {
          btn.disabled = false
          gateMsg('发送失败：' + (res.error.message || '请稍后重试'), 'err')
          return
        }
        var d = (res && res.data) || {}
        state.pendingOtp = {
          email: email,
          verificationId: d.verificationId,
          isExistingUser: d.isExistingUser,
        }
        $('[data-role="otp-pw-wrap"]').hidden = !!d.isExistingUser
        gateMsg('验证码已发送到 ' + email + '，请查收后填写。', 'ok')
        var left = 60
        btn.textContent = left + ' 秒后重发'
        var timer = setInterval(function () {
          left--
          if (left <= 0) { clearInterval(timer); btn.disabled = false; btn.textContent = '获取验证码' }
          else btn.textContent = left + ' 秒后重发'
        }, 1000)
      }).catch(function (e) {
        btn.disabled = false
        gateMsg('发送异常：' + (e && e.message || e), 'err')
      })
    })

    /* --- 验证码：提交 --- */
    on($('[data-role="form-otp"]'), 'submit', function (ev) {
      ev.preventDefault()
      var email = $('[data-role="otp-email"]').value.trim()
      var code = $('[data-role="otp-code"]').value.trim()
      var pwd = $('[data-role="otp-password"]').value
      var p = state.pendingOtp
      if (!p || p.email !== email) { gateMsg('请先点「获取验证码」为当前邮箱发送验证码', 'err'); return }
      if (!code) { gateMsg('请填写验证码', 'err'); return }
      if (p.isExistingUser === false && (!pwd || pwd.length < 8)) {
        gateMsg('首次注册需要设置至少 8 位密码', 'err'); return
      }
      gateMsg('正在校验…')
      $('[data-role="otp-submit"]').disabled = true
      C.verifyOtp({
        email: p.email,
        verificationId: p.verificationId,
        isExistingUser: p.isExistingUser,
        token: code,
        password: p.isExistingUser ? undefined : pwd,
      }).then(function (res) {
        $('[data-role="otp-submit"]').disabled = false
        if (res && res.error) { gateMsg('校验失败：' + (res.error.message || '验证码不正确'), 'err'); return }
        state.pendingOtp = null
        state.session = res && res.data
        gateMsg('登录成功', 'ok')
        resolveAccess()
      }).catch(function (e) {
        $('[data-role="otp-submit"]').disabled = false
        gateMsg('校验异常：' + (e && e.message || e), 'err')
      })
    })

    /* --- 切换登录方式 --- */
    $$('[data-role="login-tabs"] .tab').forEach(function (t) {
      on(t, 'click', function () {
        $$('[data-role="login-tabs"] .tab').forEach(function (x) { x.classList.remove('is-on') })
        t.classList.add('is-on')
        var tab = t.getAttribute('data-tab')
        $('[data-role="form-password"]').hidden = tab !== 'password'
        $('[data-role="form-otp"]').hidden = tab !== 'otp'
        gateMsg('')
      })
    })

    /* --- 认领首位管理员 --- */
    on($('[data-role="claim-btn"]'), 'click', function () {
      var btn = $('[data-role="claim-btn"]')
      btn.disabled = true
      claimMsg('正在写入管理员名单…')
      C.adminClaimSelf(state.meId, state.meEmail || '管理员').then(function () {
        btn.disabled = false
        claimMsg('已设为管理员，正在进入后台…', 'ok')
        resolveAccess()
      }).catch(function (e) {
        btn.disabled = false
        claimMsg('写入失败：' + (e && e.message || e) +
          '（若已有其他管理员，需要由他们添加你）', 'err')
      })
    })

    on($('[data-role="signout"]'), 'click', doSignOut)
    on($('[data-role="signout2"]'), 'click', doSignOut)
  }

  function doSignOut() {
    C.signOut().then(function () {
      state.session = null
      state.isAdmin = false
      state.messages = []
      state.events = []
      state.faqs = []
      showGate()
      gateMsg('已退出登录')
    }).catch(function () { showGate() })
  }

  /* ==================================================================
   * ② 数据加载
   * ================================================================== */
  function loadAll() {
    setCloudState('busy')
    return Promise.all([
      C.adminMessagesAll(3000).catch(function () { return [] }),
      C.adminEventsAll(3000).catch(function () { return [] }),
      C.adminFaqAll().catch(function () { return [] }),
      C.adminListAdmins().catch(function () { return state.admins }),
    ]).then(function (r) {
      state.messages = r[0] || []
      state.events = r[1] || []
      state.faqs = r[2] || []
      state.admins = r[3] || []
      setCloudState('ok')
    }).catch(function () { setCloudState('bad') })
  }

  function setCloudState(kind) {
    var n = el.cloudState
    if (!n) return
    n.className = 'cloud-dot ' + (kind === 'ok' ? 'ok' : kind === 'bad' ? 'bad' : '')
    n.querySelector('em').textContent =
      kind === 'ok' ? '云服务正常' : kind === 'bad' ? '云服务异常' : '读取中…'
  }

  /* ---------------- 派生数据 ---------------- */
  function cutoff() {
    if (!state.rangeDays) return 0
    var t = new Date()
    t.setHours(0, 0, 0, 0)
    return t.getTime() - (state.rangeDays - 1) * 86400000
  }

  function inRange(v) {
    var c = cutoff()
    if (!c) return true
    var t = ts(v)
    return t ? t.getTime() >= c : false
  }

  function filtered() {
    var msgs = state.messages.filter(function (m) { return inRange(m.created_at) })
    var ids = {}
    msgs.forEach(function (m) { ids[m.session_id] = 1 })
    var evs = state.events.filter(function (e) {
      return inRange(e.created_at) && (ids[e.session_id] || state.rangeDays === 0)
    })
    return { msgs: msgs, evs: evs }
  }

  function buildSessions(msgs) {
    var map = {}
    msgs.forEach(function (m) {
      var s = map[m.session_id]
      if (!s) {
        s = map[m.session_id] = {
          id: m.session_id, msgs: [], userTurns: 0, agentTurns: 0,
          first: m.created_at, last: m.created_at, intents: {}, sources: {},
          latency: [], human: false,
        }
      }
      s.msgs.push(m)
      if (m.role === 'user') s.userTurns++
      else {
        s.agentTurns++
        if (m.intent) s.intents[m.intent] = (s.intents[m.intent] || 0) + 1
        if (m.answer_source) s.sources[m.answer_source] = (s.sources[m.answer_source] || 0) + 1
        if (m.answer_source === 'escalate' || m.intent === 'human') s.human = true
      }
      if (m.latency_ms != null) s.latency.push(m.latency_ms)
      var t = ts(m.created_at)
      if (t) {
        if (t < ts(s.first)) s.first = m.created_at
        if (t > ts(s.last)) s.last = m.created_at
      }
    })
    var list = Object.keys(map).map(function (k) {
      var s = map[k]
      s.msgs.sort(function (a, b) { return (a.turn_index || 0) - (b.turn_index || 0) })
      s.preview = (s.msgs.filter(function (m) { return m.role === 'user' })[0] || {}).content || '（无观众发言）'
      return s
    })
    list.sort(function (a, b) { return ts(b.last) - ts(a.last) })
    return list
  }

  function countBy(rows, fn) {
    var o = {}
    rows.forEach(function (r) {
      var k = fn(r)
      if (k == null || k === '') return
      o[k] = (o[k] || 0) + 1
    })
    return o
  }

  function toSorted(obj) {
    return Object.keys(obj).map(function (k) { return { k: k, v: obj[k] } })
      .sort(function (a, b) { return b.v - a.v })
  }

  function percentile(arr, p) {
    if (!arr.length) return 0
    var a = arr.slice().sort(function (x, y) { return x - y })
    var i = Math.min(a.length - 1, Math.floor(a.length * p))
    return a[i]
  }

  /* ==================================================================
   * ③ 渲染
   * ================================================================== */
  var VIEW_META = {
    overview: ['数据总览', '一眼看清导览员今天干得怎么样'],
    conversations: ['对话记录', '每一次提问、每一句回答都可追溯'],
    satisfaction: ['满意度', '观众打分与留言，是优化话术最直接的依据'],
    intents: ['意图与话术', '知识库缺口在这里暴露，补上就能少走大模型'],
    handoff: ['转人工工单', '导览员答不了的，交给人'],
    faq: ['知识库维护', '改这里，观众端下一次会话就生效'],
    admins: ['管理员', '谁可以查看访客对话与评价'],
    system: ['系统状态', '服务端、TTS 与 UE 数字人通道'],
  }

  function renderAll() {
    var f = filtered()
    var sessions = buildSessions(f.msgs)
    state.sessions = sessions
    state.filteredEvents = f.evs

    var sat = f.evs.filter(function (e) { return e.event_type === 'satisfaction' })
    var handoff = f.evs.filter(function (e) { return e.event_type === 'handoff' || e.event_type === 'escalated' })
    var suggested = f.evs.filter(function (e) { return e.event_type === 'escalate_suggested' })

    /* 把满意度挂回会话，列表里就能直接看到"这场导览观众打了几分" */
    var satBySession = {}
    sat.forEach(function (e) {
      satBySession[e.session_id] = Number(e.payload && e.payload.score) || 0
    })
    sessions.forEach(function (s) { s.satScore = satBySession[s.id] || 0 })

    /* 知识库命中次数来自 faq_hit 事件（访客对知识库表只读，不能回写计数） */
    var faqHits = {}
    f.evs.forEach(function (e) {
      if (e.event_type !== 'faq_hit') return
      var p = e.payload || {}
      var k = p.faq_key || (p.faq_id != null ? String(p.faq_id) : null)
      if (k) faqHits[k] = (faqHits[k] || 0) + 1
    })
    state.faqHits = faqHits

    $('[data-role="badge-sessions"]').textContent = sessions.length
    $('[data-role="badge-handoff"]').textContent = handoff.length

    renderOverview(f, sessions, sat)
    renderConversations(sessions)
    renderSatisfaction(sat)
    renderIntents(f, sessions)
    renderHandoff(handoff, suggested)
    renderFaq()
    renderAdmins()
  }

  /* ---------------- 图表构件 ---------------- */
  function bars(rows, opts) {
    opts = opts || {}
    var wrap = h('div', { class: 'chart' })
    if (!rows.length) {
      wrap.appendChild(h('div', { class: 'empty sm', text: '暂无数据' }))
      return wrap
    }
    var max = Math.max.apply(null, rows.map(function (r) { return r.v })) || 1
    rows.forEach(function (r) {
      var color = r.color || COLORS[r.k] || '#58b8f0'
      wrap.appendChild(h('div', { class: 'bar-row' }, [
        h('div', { class: 'bar-label', text: r.label || r.k, title: r.label || r.k }),
        h('div', { class: 'bar-track' }, h('div', {
          class: 'bar-fill',
          style: 'width:' + Math.max(2, r.v / max * 100) + '%;background:' + color,
        })),
        h('div', { class: 'bar-val', text: (opts.suffix ? r.v + opts.suffix : r.v) +
          (opts.withPct ? '' : '') }),
      ]))
    })
    return wrap
  }

  function columns(points, opts) {
    opts = opts || {}
    var wrap = h('div', { class: 'cols' })
    if (!points.length) return h('div', { class: 'empty sm', text: '暂无数据' })
    var max = Math.max.apply(null, points.map(function (p) { return p.v })) || 1
    points.forEach(function (p) {
      wrap.appendChild(h('div', { class: 'col', title: p.k + '：' + p.v + (opts.unit || '') }, [
        h('div', { class: 'col-v', text: String(p.v) }),
        h('div', {
          class: 'col-bar' + (p.hi ? ' hi' : ''),
          style: 'height:' + Math.max(3, p.v / max * 118) + 'px',
        }),
        h('div', { class: 'col-k', text: p.k }),
      ]))
    })
    return wrap
  }

  function donut(rows, centerLabel) {
    var total = rows.reduce(function (s, r) { return s + r.v }, 0)
    var wrap = h('div', { class: 'donut-wrap' })
    var ring = h('div', { class: 'donut' })
    if (total) {
      var acc = 0
      var stops = rows.map(function (r) {
        var from = acc / total * 360
        acc += r.v
        var to = acc / total * 360
        return (r.color || COLORS[r.k] || '#58b8f0') + ' ' + from + 'deg ' + to + 'deg'
      })
      ring.style.background = 'conic-gradient(' + stops.join(',') + ')'
    } else {
      ring.style.background = 'rgba(255,255,255,.07)'
    }
    ring.appendChild(h('div', { class: 'donut-c' }, [
      h('b', { text: String(total) }),
      h('em', { text: centerLabel || '合计' }),
    ]))
    wrap.appendChild(ring)

    var legend = h('div', { class: 'legend' })
    rows.forEach(function (r) {
      legend.appendChild(h('div', { class: 'legend-row' }, [
        h('i', { style: 'background:' + (r.color || COLORS[r.k] || '#58b8f0') }),
        h('span', { text: r.label || r.k }),
        h('b', { text: r.v + ' 条 · ' + pct(r.v, total) + '%' }),
      ]))
    })
    if (!rows.length) legend.appendChild(h('div', { class: 'empty sm', text: '暂无数据' }))
    wrap.appendChild(legend)
    return wrap
  }

  /* ---------------- 总览 ---------------- */
  function renderOverview(f, sessions, sat) {
    var totalTurns = f.msgs.filter(function (m) { return m.role === 'user' }).length
    var answered = f.msgs.filter(function (m) { return m.role !== 'user' })
    var faqHits = answered.filter(function (m) { return m.answer_source === 'faq' }).length
    var llmHits = answered.filter(function (m) { return m.answer_source === 'llm' }).length
    var esc = answered.filter(function (m) { return m.answer_source === 'escalate' }).length
    var avgScore = sat.length
      ? n1(sat.reduce(function (s, e) { return s + (Number(e.payload && e.payload.score) || 0) }, 0) / sat.length)
      : 0
    var lat = f.msgs.filter(function (m) { return m.latency_ms != null }).map(function (m) { return m.latency_ms })
    var unresolved = answered.filter(function (m) {
      return m.answer_source === 'llm' || m.answer_source === 'fallback'
    }).length

    var kpis = [
      { k: '会话数', v: sessions.length, d: '独立观众 ' + sessions.length + ' 位', accent: true },
      { k: '提问次数', v: totalTurns, d: '平均每场 ' + (sessions.length ? n1(totalTurns / sessions.length) : 0) + ' 轮' },
      { k: '知识库命中率', v: pct(faqHits, answered.length), u: '%', d: faqHits + ' / ' + answered.length + ' 条回答' },
      {
        k: '满意度', v: avgScore || '—', u: avgScore ? '分' : '',
        d: sat.length ? sat.length + ' 人评价' : '暂无评价', accent: true,
      },
      { k: '转人工', v: state.filteredEvents.filter(function (e) { return e.event_type === 'handoff' || e.event_type === 'escalated' }).length, d: esc + ' 次由导览员主动移交' },
      { k: '响应 P50', v: percentile(lat, 0.5), u: 'ms', d: 'P90 ' + percentile(lat, 0.9) + ' ms' },
      { k: '需沉淀问题', v: unresolved, d: '走大模型/兜底，建议补进知识库' },
      {
        k: '主动搭话',
        v: state.filteredEvents.filter(function (e) { return e.event_type === 'proactive' }).length,
        d: '观众沉默时导览员先开口',
      },
    ]

    clear(el.kpis)
    kpis.forEach(function (k) {
      el.kpis.appendChild(h('div', { class: 'kpi' + (k.accent ? ' accent' : '') }, [
        h('div', { class: 'kpi-k', text: k.k }),
        h('div', { class: 'kpi-v' }, [String(k.v), k.u ? h('small', { text: k.u }) : null]),
        h('div', { class: 'kpi-d', text: k.d }),
      ]))
    })

    /* 每日会话量 */
    var byDay = {}
    sessions.forEach(function (s) {
      var d = d2(ts(s.first))
      byDay[d] = (byDay[d] || 0) + 1
    })
    var days = Object.keys(byDay).sort()
    var today = d2(new Date())
    clear(el.chartDaily)
    el.chartDaily.appendChild(columns(days.map(function (d) {
      return { k: d.slice(5), v: byDay[d], hi: d === today }
    }), { unit: ' 场' }))

    /* 应答来源构成 */
    var srcCount = countBy(answered, function (m) { return m.answer_source || 'fallback' })
    clear(el.chartSource)
    el.chartSource.appendChild(donut(toSorted(srcCount).map(function (r) {
      return { k: r.k, label: SOURCE_LABEL[r.k] || r.k, v: r.v }
    }), '条回答'))

    /* 高频问题 */
    var qCount = {}
    f.msgs.filter(function (m) { return m.role === 'user' }).forEach(function (m) {
      var q = String(m.content || '').trim()
      if (!q || q.length > 60) return
      qCount[q] = (qCount[q] || 0) + 1
    })
    var topQ = toSorted(qCount).slice(0, 12)
    clear(el.topQuestions)
    if (!topQ.length) {
      el.topQuestions.appendChild(h('div', { class: 'empty sm', text: '这个时间范围内还没有观众提问' }))
    } else {
      var t = h('table', { class: 'tbl' })
      t.appendChild(h('thead', {}, h('tr', {}, [
        h('th', { text: '观众问的' }), h('th', { text: '次数' }), h('th', { text: '知识库里的对应问答' }),
      ])))
      var tb = h('tbody')
      topQ.forEach(function (r) {
        var hit = lookupFaq(r.k)
        tb.appendChild(h('tr', {}, [
          h('td', { class: 'q', text: r.k }),
          h('td', { class: 'num strong', text: String(r.v) }),
          h('td', hit
            ? h('span', { class: 'tag', text: hit.question })
            : h('span', { class: 'tag', style: 'opacity:.6', text: '未收录，建议新增' })),        ]))
      })
      t.appendChild(tb)
      el.topQuestions.appendChild(h('div', { class: 'tbl-scroll' }, t))
    }
  }

  /* 在知识库里找一条最匹配的（用于"这个问题有没有标准答案"） */
  function lookupFaq(q) {
    var s = String(q)
    var best = null
    ;(state.faqs || []).forEach(function (f) {
      if (f.question === s) { best = f; return }
      var vars = f.variants || []
      for (var i = 0; i < vars.length; i++) {
        if (vars[i] === s) { best = best || f; return }
      }
      if (!best && s.indexOf(f.question.replace(/[？?！!。，,、\s]/g, '').slice(0, 6)) !== -1 &&
        f.question.replace(/[？?！!。，,、\s]/g, '').length >= 4) best = f
    })
    return best
  }

  /* ---------------- 对话记录 ---------------- */
  function renderConversations(sessions) {
    var q = state.convQuery.trim()
    var list = sessions.filter(function (s) {
      if (!q) return true
      if (s.id.indexOf(q) !== -1) return true
      return s.msgs.some(function (m) { return String(m.content || '').indexOf(q) !== -1 })
    })

    clear(el.convList)
    if (!list.length) {
      el.convList.appendChild(h('div', { class: 'empty sm', text: q ? '没有匹配的会话' : '暂无对话记录' }))
      renderConvDetail(null)
      return
    }

    list.forEach(function (s) {
      var btn = h('button', {
        class: 'list-item' + (state.activeSession === s.id ? ' is-on' : ''),
        type: 'button',
      }, [
        h('div', { class: 'li-top' }, [
          h('span', { class: 'li-id', text: s.id.slice(0, 18) }),
          h('span', { class: 'li-time', text: rel(s.last) }),
        ]),
        h('div', { class: 'li-preview', text: s.preview }),
        h('div', { class: 'li-meta' }, [
          h('span', { class: 'tag', text: s.userTurns + ' 轮 · ' + s.agentTurns + ' 答' }),
          s.human ? h('span', { class: 'tag', 'data-src': 'escalate', text: '含转人工' }) : null,
          s.satScore ? h('span', { class: 'tag', text: '评分 ' + s.satScore }) : null,
        ]),
      ])
      on(btn, 'click', function () {
        state.activeSession = s.id
        renderConversations(state.sessions)
      })
      el.convList.appendChild(btn)
    })

    var active = list.filter(function (s) { return s.id === state.activeSession })[0]
    if (!active) { state.activeSession = list[0].id; active = list[0] }
    renderConvDetail(active)
  }

  function renderConvDetail(s) {
    clear(el.convDetail)
    if (!s) {
      el.convDetail.appendChild(h('div', { class: 'empty' }, [
        h('strong', { text: '选择左侧会话查看完整对话' }),
        h('span', { text: '含每轮的意图判定、应答来源、命中依据与响应耗时' }),
      ]))
      return
    }

    var evs = (state.events || []).filter(function (e) { return e.session_id === s.id })
    var satEv = evs.filter(function (e) { return e.event_type === 'satisfaction' })[0]

    el.convDetail.appendChild(h('div', { class: 'detail-head' }, [
      h('h3', { text: s.id }),
      h('div', { class: 'meta' }, [
        h('span', { text: '开始 ' + fmt(s.first) }),
        h('span', { text: '最后活动 ' + fmt(s.last) }),
        h('span', { text: '观众发言 ' + s.userTurns + ' 轮' }),
        satEv ? h('span', { class: 'tag', text: '满意度 ' + (satEv.payload && satEv.payload.score) + ' 分' }) : null,
      ]),
    ]))

    if (satEv && satEv.payload && satEv.payload.comment) {
      el.convDetail.appendChild(h('div', {
        class: 'card', style: 'margin-bottom:16px;padding:14px 16px',
      }, [
        h('div', { class: 'kpi-k', text: '观众留言' }),
        h('div', { style: 'font-size:13px;line-height:1.7;margin-top:6px', text: satEv.payload.comment }),
      ]))
    }

    var wrap = h('div', { class: 'bubble-row' })
    s.msgs.forEach(function (m) {
      var isUser = m.role === 'user'
      var kids = [
        h('div', { class: 'turn-head' }, [
          h('span', { text: isUser ? '观众' : (cfg.agentName || '导览员') }),
          h('span', { text: '#' + (m.turn_index || 0) }),
          h('span', { text: fmt(m.created_at) }),
        ]),
        h('div', { class: 'turn-text' + (isUser ? ' user' : ''), text: String(m.content || '') }),
      ]
      if (!isUser) {
        var meta = []
        if (m.intent) meta.push(h('span', { class: 'tag', 'data-intent': m.intent, text: INTENT_LABEL[m.intent] || m.intent }))
        if (m.answer_source) meta.push(h('span', { class: 'tag', 'data-src': m.answer_source, text: SOURCE_LABEL[m.answer_source] || m.answer_source }))
        if (m.intent_confidence != null) meta.push(h('span', { text: '置信度 ' + m.intent_confidence + '%' }))
        if (m.latency_ms != null) meta.push(h('span', { text: m.latency_ms + ' ms' }))
        if (m.refs && m.refs.length) meta.push(h('span', { text: '依据 ' + m.refs.join('、') }))
        if (meta.length) kids.push(h('div', { class: 'turn-meta' }, meta))
      }
      wrap.appendChild(h('div', { class: 'turn ' + (isUser ? 'user' : 'agent') }, kids))
    })

    var evList = evs.filter(function (e) { return e.event_type !== 'satisfaction' })
    if (evList.length) {
      wrap.appendChild(h('div', { class: 'turn' }, [
        h('div', { class: 'turn-head' }, h('span', { text: '会话事件' })),
        h('div', { class: 'turn-meta' }, evList.map(function (e) {
          return h('span', {
            class: 'tag',
            text: (EVENT_LABEL[e.event_type] || e.event_type) + ' · ' + fmt(e.created_at),
          })
        })),
      ]))
    }

    el.convDetail.appendChild(wrap)
  }

  /* ---------------- 满意度 ---------------- */
  function renderSatisfaction(sat) {
    var dist = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 }
    sat.forEach(function (e) {
      var s = Math.round(Number(e.payload && e.payload.score) || 0)
      if (s >= 1 && s <= 5) dist[s]++
    })
    var total = sat.length
    var avg = total ? n1(sat.reduce(function (a, e) {
      return a + (Number(e.payload && e.payload.score) || 0)
    }, 0) / total) : 0
    var good = dist[5] + dist[4]

    el.satCount.textContent = total
      ? '共 ' + total + ' 条 · 平均 ' + avg + ' 分 · 好评率 ' + pct(good, total) + '%'
      : '暂无评价'

    clear(el.chartSat)
    if (!total) {
      el.chartSat.appendChild(h('div', { class: 'empty sm', text: '还没有观众评分。观众在对话结束后会看到评价入口。' }))
    } else {
      var rows = h('div', { class: 'chart', style: 'gap:13px' })
      ;[5, 4, 3, 2, 1].forEach(function (s) {
        var v = dist[s]
        var color = s >= 4 ? '#34c08a' : s === 3 ? '#e0a03c' : '#e2685f'
        rows.appendChild(h('div', { class: 'stars-row' }, [
          h('div', { class: 'stars-lab', text: '★'.repeat(s) }),
          h('div', { class: 'bar-track' }, h('div', {
            class: 'bar-fill', style: 'width:' + (total ? Math.max(2, v / total * 100) : 0) + '%;background:' + color,
          })),
          h('div', { class: 'bar-val', text: v + ' 人' }),
        ]))
      })
      el.chartSat.appendChild(rows)
      el.chartSat.appendChild(h('div', { class: 'card-note', text:
        '平均分 ' + avg + ' / 5　好评（4~5 星）占 ' + pct(good, total) + '%　差评（1~2 星）' + (dist[1] + dist[2]) + ' 条' }))
    }

    /* 趋势 */
    var byDay = {}
    sat.forEach(function (e) {
      var d = d2(ts(e.created_at))
      if (!byDay[d]) byDay[d] = { sum: 0, n: 0 }
      byDay[d].sum += Number(e.payload && e.payload.score) || 0
      byDay[d].n++
    })
    var days = Object.keys(byDay).sort()
    clear(el.chartSatTrend)
    if (!days.length) {
      el.chartSatTrend.appendChild(h('div', { class: 'empty sm', text: '暂无数据' }))
    } else {
      el.chartSatTrend.appendChild(columns(days.map(function (d) {
        return { k: d.slice(5), v: n1(byDay[d].sum / byDay[d].n) }
      }), { unit: ' 分' }))
      el.chartSatTrend.appendChild(h('div', { class: 'card-note', text: '柱高为当日平均分（满分 5 分）' }))
    }

    /* 留言 */
    clear(el.satComments)
    var withText = sat.filter(function (e) { return e.payload && e.payload.comment })
      .sort(function (a, b) {
        return (Number(a.payload.score) || 0) - (Number(b.payload.score) || 0)
      })
    if (!withText.length) {
      el.satComments.appendChild(h('div', { class: 'empty sm', text: '还没有文字留言' }))
      return
    }
    var t = h('table', { class: 'tbl' })
    t.appendChild(h('thead', {}, h('tr', {}, [
      h('th', { text: '评分' }), h('th', { text: '留言' }), h('th', { text: '会话' }), h('th', { text: '时间' }),
    ])))
    var tb = h('tbody')
    withText.forEach(function (e) {
      var s = Number(e.payload.score) || 0
      tb.appendChild(h('tr', {}, [
        h('td', { class: 'num strong', style: 'color:' + (s >= 4 ? '#6fdcb0' : s === 3 ? '#ecb865' : '#f09089') },
          '★'.repeat(s) + ' ' + s),
        h('td', { class: 'q', text: e.payload.comment }),
        h('td', {}, h('button', {
          class: 'btn-mini', type: 'button', text: '查看对话',
          onclick: function () {
            state.activeSession = e.session_id
            switchView('conversations')
          },
        })),
        h('td', { class: 'num', text: fmt(e.created_at) }),
      ]))
    })
    t.appendChild(tb)
    el.satComments.appendChild(h('div', { class: 'tbl-scroll' }, t))
  }

  /* ---------------- 意图与话术 ---------------- */
  function renderIntents(f, sessions) {
    var agentMsgs = f.msgs.filter(function (m) { return m.role !== 'user' })
    var intentCount = countBy(agentMsgs, function (m) { return m.intent || 'qa' })
    clear(el.chartIntent)
    el.chartIntent.appendChild(bars(toSorted(intentCount).map(function (r) {
      return { k: r.k, label: INTENT_LABEL[r.k] || r.k, v: r.v }
    })))

    var lat = f.msgs.filter(function (m) { return m.latency_ms != null }).map(function (m) { return m.latency_ms })
    clear(el.chartLatency)
    if (!lat.length) {
      el.chartLatency.appendChild(h('div', { class: 'empty sm', text: '暂无耗时数据' }))
    } else {
      var buckets = [
        { k: '< 300ms', v: lat.filter(function (x) { return x < 300 }).length },
        { k: '300–800ms', v: lat.filter(function (x) { return x >= 300 && x < 800 }).length },
        { k: '0.8–1.5s', v: lat.filter(function (x) { return x >= 800 && x < 1500 }).length },
        { k: '1.5–3s', v: lat.filter(function (x) { return x >= 1500 && x < 3000 }).length },
        { k: '> 3s', v: lat.filter(function (x) { return x >= 3000 }).length },
      ]
      el.chartLatency.appendChild(bars(buckets.map(function (b, i) {
        return { k: b.k, label: b.k, v: b.v, color: i <= 1 ? '#34c08a' : i === 2 ? '#e0a03c' : '#e2685f' }
      })))
      el.chartLatency.appendChild(h('div', { class: 'card-note', text:
        'P50 ' + percentile(lat, 0.5) + ' ms　P90 ' + percentile(lat, 0.9) +
        ' ms　最慢 ' + Math.max.apply(null, lat) + ' ms（共 ' + lat.length + ' 次响应）' }))
    }

    /* 低置信度问题 */
    var weak = f.msgs.filter(function (m) {
      return m.role === 'user' && m.turn_index != null && (function () {
        var ans = f.msgs.filter(function (x) {
          return x.session_id === m.session_id && x.role !== 'user' && x.turn_index === m.turn_index
        })[0]
        return ans && ans.intent_confidence != null && ans.intent_confidence < 60
      })()
    })
    clear(el.weakIntents)
    if (!weak.length) {
      el.weakIntents.appendChild(h('div', { class: 'empty sm', text: '没有低置信度的提问 —— 观众的问法都在预期之内。' }))
    } else {
      el.weakIntents.appendChild(questionTable(weak, f, '置信度'))
    }

    /* 走大模型的问题 */
    var llmQs = []
    f.msgs.forEach(function (m) {
      if (m.role !== 'user') return
      var ans = f.msgs.filter(function (x) {
        return x.session_id === m.session_id && x.role !== 'user' && x.turn_index === m.turn_index
      })[0]
      if (ans && (ans.answer_source === 'llm' || ans.answer_source === 'fallback')) {
        llmQs.push({ q: m.content, ans: ans, m: m })
      }
    })
    clear(el.llmQuestions)
    if (!llmQs.length) {
      el.llmQuestions.appendChild(h('div', { class: 'empty sm', text: '所有提问都由知识库直接回答了，没有走大模型兜底。' }))
    } else {
      var t = h('table', { class: 'tbl' })
      t.appendChild(h('thead', {}, h('tr', {}, [
        h('th', { text: '观众提问' }), h('th', { text: '来源' }), h('th', { text: '导览员的回答' }),
        h('th', { text: '时间' }), h('th', { text: '' }),
      ])))
      var tb = h('tbody')
      llmQs.slice(0, 60).forEach(function (r) {
        tb.appendChild(h('tr', {}, [
          h('td', { class: 'q', text: r.q }),
          h('td', {}, h('span', { class: 'tag', 'data-src': r.ans.answer_source, text: SOURCE_LABEL[r.ans.answer_source] })),
          h('td', { text: String(r.ans.content || '').slice(0, 90) + (String(r.ans.content || '').length > 90 ? '…' : '') }),
          h('td', { class: 'num', text: fmt(r.m.created_at) }),
          h('td', {}, h('button', {
            class: 'btn-mini', type: 'button', text: '收录为问答',
            onclick: function () { openFaqModal(null, { question: r.q }) },
          })),
        ]))
      })
      t.appendChild(tb)
      el.llmQuestions.appendChild(h('div', { class: 'tbl-scroll' }, t))
    }
  }

  function questionTable(msgs, f, metaLabel) {
    var t = h('table', { class: 'tbl' })
    t.appendChild(h('thead', {}, h('tr', {}, [
      h('th', { text: '观众提问' }), h('th', { text: '判定意图' }),
      h('th', { text: metaLabel }), h('th', { text: '时间' }), h('th', { text: '' }),
    ])))
    var tb = h('tbody')
    msgs.slice(0, 60).forEach(function (m) {
      var ans = f.msgs.filter(function (x) {
        return x.session_id === m.session_id && x.role !== 'user' && x.turn_index === m.turn_index
      })[0] || {}
      tb.appendChild(h('tr', {}, [
        h('td', { class: 'q', text: m.content }),
        h('td', {}, h('span', { class: 'tag', 'data-intent': ans.intent, text: INTENT_LABEL[ans.intent] || '—' })),
        h('td', { class: 'num', text: ans.intent_confidence != null ? ans.intent_confidence + '%' : '—' }),
        h('td', { class: 'num', text: fmt(m.created_at) }),
        h('td', {}, h('button', {
          class: 'btn-mini', type: 'button', text: '收录为问答',
          onclick: function () { openFaqModal(null, { question: m.content }) },
        })),
      ]))
    })
    t.appendChild(tb)
    return h('div', { class: 'tbl-scroll' }, t)
  }

  /* ---------------- 转人工 ---------------- */
  function renderHandoff(handoff, suggested) {
    clear(el.handoffList)
    if (!handoff.length) {
      el.handoffList.appendChild(h('div', { class: 'empty sm', text: '暂无转人工工单 —— 导览员把所有问题都接住了。' }))
    } else {
      var t = h('table', { class: 'tbl' })
      t.appendChild(h('thead', {}, h('tr', {}, [
        h('th', { text: '时间' }), h('th', { text: '类型' }), h('th', { text: '触发问题' }),
        h('th', { text: '会话' }), h('th', { text: '' }),
      ])))
      var tb = h('tbody')
      handoff.sort(function (a, b) { return ts(b.created_at) - ts(a.created_at) })
      handoff.forEach(function (e) {
        var p = e.payload || {}
        tb.appendChild(h('tr', {}, [
          h('td', { class: 'num', text: fmt(e.created_at) }),
          h('td', {}, h('span', { class: 'tag', 'data-src': 'escalate', text: EVENT_LABEL[e.event_type] || e.event_type })),
          h('td', { class: 'q', text: p.question || p.reason || '（观众主动要求人工）' }),
          h('td', { class: 'num', text: String(e.session_id).slice(0, 14) }),
          h('td', {}, h('button', {
            class: 'btn-mini', type: 'button', text: '查看对话',
            onclick: function () { state.activeSession = e.session_id; switchView('conversations') },
          })),
        ]))
      })
      t.appendChild(tb)
      el.handoffList.appendChild(h('div', { class: 'tbl-scroll' }, t))
    }

    clear(el.escalateList)
    if (!suggested.length) {
      el.escalateList.appendChild(h('div', { class: 'empty sm', text: '没有出现"连续答不上来"的情况。' }))
    } else {
      var t2 = h('table', { class: 'tbl' })
      t2.appendChild(h('thead', {}, h('tr', {}, [
        h('th', { text: '时间' }), h('th', { text: '观众提问' }), h('th', { text: '连续未解决' }),
        h('th', { text: '会话' }),
      ])))
      var tb2 = h('tbody')
      suggested.sort(function (a, b) { return ts(b.created_at) - ts(a.created_at) })
      suggested.forEach(function (e) {
        var p = e.payload || {}
        tb2.appendChild(h('tr', {}, [
          h('td', { class: 'num', text: fmt(e.created_at) }),
          h('td', { class: 'q', text: p.question || '—' }),
          h('td', { class: 'num strong', text: (p.streak || 0) + ' 次' }),
          h('td', { class: 'num', text: String(e.session_id).slice(0, 14) }),
        ]))
      })
      t2.appendChild(tb2)
      el.escalateList.appendChild(h('div', { class: 'tbl-scroll' }, t2))
    }
  }

  /* ---------------- 知识库 ---------------- */
  function renderFaq() {
    var q = state.faqQuery.trim().toLowerCase()
    var rows = (state.faqs || []).filter(function (f) {
      if (!q) return true
      var blob = [f.question, f.answer, (f.variants || []).join(' '), f.category, f.faq_key]
        .join(' ').toLowerCase()
      return blob.indexOf(q) !== -1
    })

    clear(el.faqTable)
    if (!rows.length) {
      el.faqTable.appendChild(h('div', { class: 'empty sm', text: q ? '没有匹配的问答' : '知识库为空' }))
      return
    }

    var t = h('table', { class: 'tbl' })
    t.appendChild(h('thead', {}, h('tr', {}, [
      h('th', { text: '问题' }), h('th', { text: '分类' }), h('th', { text: '意图' }),
      h('th', { text: '变体' }), h('th', { title: '所选时间范围内由真实对话统计的命中次数', text: '近期命中' }),
      h('th', { title: '历史累计（含旧版计数）', text: '累计' }),
      h('th', { text: '状态' }),
      h('th', { text: '排序' }), h('th', { text: '' }),
    ])))
    var tb = h('tbody')
    rows.forEach(function (f) {
      var recent = state.faqHits
        ? (state.faqHits[f.faq_key] || state.faqHits[String(f.id)] || 0)
        : 0
      tb.appendChild(h('tr', {}, [
        h('td', { class: 'q' }, [
          h('div', { text: f.question }),
          h('div', { style: 'color:var(--ink-3);font-size:11.5px;margin-top:4px', text: String(f.answer || '').slice(0, 54) + '…' }),
        ]),
        h('td', { text: f.category || '—' }),
        h('td', {}, h('span', { class: 'tag', 'data-intent': f.intent, text: INTENT_LABEL[f.intent] || f.intent })),
        h('td', { class: 'num', text: String((f.variants || []).length) }),
        h('td', { class: 'num strong', text: String(recent) }),
        h('td', { class: 'num', text: String(f.hit_count || 0) }),
        h('td', {}, h('span', { class: 'pill ' + (f.enabled ? 'on' : 'off'), text: f.enabled ? '启用' : '停用' })),
        h('td', { class: 'num', text: String(f.sort_order == null ? 100 : f.sort_order) }),
        h('td', {}, h('button', {
          class: 'btn-mini', type: 'button', text: '编辑',
          onclick: function () { openFaqModal(f) },
        })),
      ]))
    })
    t.appendChild(tb)
    el.faqTable.appendChild(h('div', { class: 'tbl-scroll' }, t))
    el.faqTable.appendChild(h('div', { class: 'card-note', style: 'margin-top:12px', text:
      '共 ' + rows.length + ' 条（全库 ' + (state.faqs || []).length + ' 条）· 命中次数最高的问答就是观众最常问的' }))
  }

  /* ---------------- 管理员 ---------------- */
  function renderAdmins() {
    clear(el.adminTable)
    var t = h('table', { class: 'tbl' })
    t.appendChild(h('thead', {}, h('tr', {}, [
      h('th', { text: '显示名称' }), h('th', { text: '用户 ID' }), h('th', { text: '角色' }),
      h('th', { text: '加入时间' }), h('th', { text: '' }),
    ])))
    var tb = h('tbody')
    ;(state.admins || []).forEach(function (a) {
      var isMe = String(a.user_id) === String(state.meId)
      tb.appendChild(h('tr', {}, [
        h('td', { class: 'q', text: (a.display_name || '—') + (isMe ? '（我）' : '') }),
        h('td', { class: 'num', text: String(a.user_id) }),
        h('td', {}, h('span', { class: 'tag', text: a.role || 'admin' })),
        h('td', { class: 'num', text: fmt(a.created_at) }),
        h('td', {}, h('button', {
          class: 'btn-mini ' + (isMe ? 'danger' : ''), type: 'button',
          text: isMe ? '移除自己' : '移除',
          onclick: function () { removeAdmin(a) },
        })),
      ]))
    })
    t.appendChild(tb)
    el.adminTable.appendChild(h('div', { class: 'tbl-scroll' }, t))

    var form = h('div', { class: 'modal-row', style: 'margin-top:16px;align-items:end' }, [
      h('label', { style: 'display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--ink-2)' }, [
        '新增管理员（用户 ID）',
        h('input', { id: 'add-admin-id', placeholder: '例如 5f3c… 或登录邮箱' }),
      ]),
      h('label', { style: 'display:flex;flex-direction:column;gap:7px;font-size:12px;color:var(--ink-2)' }, [
        '显示名称',
        h('input', { id: 'add-admin-name', placeholder: '例如 前台 张老师' }),
      ]),
      h('button', {
        class: 'btn-primary sm', type: 'button', text: '加入白名单',
        onclick: function () {
          var id = $('#add-admin-id').value.trim()
          var name = $('#add-admin-name').value.trim()
          if (!id) return
          C.adminClaimSelf(id, name).then(function () {
            return C.adminListAdmins()
          }).then(function (rows) {
            state.admins = rows || []
            renderAdmins()
          }).catch(function (e) {
            alert('添加失败：' + (e && e.message || e))
          })
        },
      }),
    ])
    el.adminTable.appendChild(h('div', { class: 'card-note block', style: 'margin-top:16px;margin-bottom:0',
      text: '把用户的登录 ID 加进白名单，对方即可用同一邮箱登录后台。移除自己会立刻失去后台访问权限。' }))
    el.adminTable.appendChild(form)
  }

  function removeAdmin(a) {
    var isMe = String(a.user_id) === String(state.meId)
    var msg = isMe
      ? '移除自己后你将立刻失去后台访问权限，且无法自助恢复（除非还有别的管理员把你加回来）。确定继续？'
      : '确定把「' + (a.display_name || a.user_id) + '」移出管理员白名单？'
    if (!global.confirm(msg)) return
    C.adminRemove(a.user_id).then(function () {
      return C.adminListAdmins()
    }).then(function (rows) {
      state.admins = rows || []
      state.isAdmin = state.admins.some(function (x) { return String(x.user_id) === String(state.meId) })
      if (!state.isAdmin) { resolveAccess(); return }
      renderAdmins()
    }).catch(function (e) {
      alert('移除失败：' + (e && e.message || e))
    })
  }

  /* ---------------- 系统状态 ---------------- */
  function renderSystem() {
    function get(url) {
      return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json() }).catch(function () { return null })
    }
    get('../api/health').then(function (j) {
      clear(el.sysServer)
      if (!j) {
        el.sysServer.appendChild(h('div', { class: 'empty sm', text: '未能连接服务端（可能是静态托管模式）' }))
        return
      }
      var kv = h('dl', { class: 'kv' })
      var rows = [
        ['应用', j.app || '—'],
        ['运行时长', Math.floor((j.uptimeSec || 0) / 60) + ' 分钟'],
        ['TTS 引擎', j.tts || '—'],
        ['UE 网关模式', j.ueGateway || '—'],
        ['UE 已连客户端', String(j.ueClients == null ? '—' : j.ueClients)],
        ['服务端时间', fmt(j.time)],
      ]
      rows.forEach(function (r) {
        kv.appendChild(h('dt', { text: r[0] }))
        kv.appendChild(h('dd', { text: r[1] }))
      })
      el.sysServer.appendChild(kv)
    })

    get('../api/ue/status').then(function (j) {
      clear(el.sysUe)
      clear(el.sysCmds)
      if (!j || !j.ok) {
        el.sysUe.appendChild(h('div', { class: 'empty sm', text: 'UE 指令网关未启用（服务端以 UE_GATEWAY_MODE=off 启动）' }))
        el.sysCmds.appendChild(h('div', { class: 'empty sm', text: '—' }))
        return
      }
      var s = j.stats || {}
      var kv = h('dl', { class: 'kv' })
      var rows = [
        ['网关模式', j.mode],
        ['收到指令', String(s.received || 0)],
        ['回执数', String(s.acks || 0)],
        ['校验拦截', String(s.errors || 0)],
      ]
      Object.keys(s.byType || {}).forEach(function (t) {
        rows.push(['类型 ' + t, String(s.byType[t])])
      })
      rows.forEach(function (r) {
        kv.appendChild(h('dt', { text: r[0] }))
        kv.appendChild(h('dd', { text: r[1] }))
      })
      el.sysUe.appendChild(kv)
      el.sysUe.appendChild(h('div', { class: 'card-note', style: 'margin-top:12px', text:
        '协议版本 v1 · 握手指令 control/hello · 指令类型 control / mood / expression / gesture / gaze / speak' }))

      var rec = j.recent || []
      if (!rec.length) {
        el.sysCmds.appendChild(h('div', { class: 'empty sm', text: '还没有收到驱动指令。打开观众端与数字人对话即可看到。' }))
        return
      }
      var wrap = h('div', { class: 'cmd-list' })
      rec.forEach(function (m) {
        var p = m.payload || {}
        var summary
        switch (m.type) {
          case 'mood': summary = '表情 → ' + (p.label || p.name); break
          case 'gesture': summary = '动作 → ' + (p.label || p.name) + '（' + (p.animSeq || '未映射') + '）'; break
          case 'gaze': summary = '视线 x=' + Number(p.x || 0).toFixed(2) + ' 转头 ' + (p.headTurn || 0) + '°'; break
          case 'speak': summary = p.state === 'start'
            ? '发声：「' + String(p.text || '').slice(0, 26) + '」音素 ' + ((p.visemes || []).length) + ' 段'
            : '停止发声'; break
          case 'control': summary = '控制 → ' + p.action; break
          default: summary = JSON.stringify(p).slice(0, 70)
        }
        wrap.appendChild(h('div', { class: 'cmd' }, [
          h('span', { class: 't', text: hm(new Date()) }),
          h('span', { class: 'ty', text: m.type || '?' }),
          h('span', { class: 'msg', text: summary }),
        ]))
      })
      el.sysCmds.appendChild(wrap)
    })
  }

  /* ---------------- 知识库编辑弹层 ---------------- */
  function openFaqModal(row, preset) {
    state.editingFaqId = row ? row.id : null
    $('[data-role="faq-modal-title"]').textContent = row ? '编辑问答' : '新增问答'
    $('[data-role="faq-f-question"]').value = row ? row.question : ((preset && preset.question) || '')
    $('[data-role="faq-f-answer"]').value = row ? row.answer : ((preset && preset.answer) || '')
    $('[data-role="faq-f-variants"]').value = row ? (row.variants || []).join('\n') : ''
    $('[data-role="faq-f-category"]').value = row ? (row.category || 'general') : '馆情服务'
    $('[data-role="faq-f-intent"]').value = row ? (row.intent || 'qa') : 'qa'
    $('[data-role="faq-f-sort"]').value = row ? (row.sort_order == null ? 100 : row.sort_order) : 100
    $('[data-role="faq-f-refs"]').value = row ? (row.refs || []).join('\n') : ''
    $('[data-role="faq-f-enabled"]').checked = row ? row.enabled !== false : true
    $('[data-role="faq-delete"]').hidden = !row
    $('[data-role="faq-msg"]').textContent = ''
    $('[data-role="faq-modal"]').hidden = false
    setTimeout(function () { $('[data-role="faq-f-question"]').focus() }, 30)
  }

  function closeFaqModal() {
    $('[data-role="faq-modal"]').hidden = true
    state.editingFaqId = null
  }

  function wireFaqModal() {
    on($('[data-role="faq-cancel"]'), 'click', closeFaqModal)
    on($('[data-role="faq-modal"]'), 'click', function (ev) {
      if (ev.target === $('[data-role="faq-modal"]')) closeFaqModal()
    })
    on(document, 'keydown', function (ev) { if (ev.key === 'Escape') closeFaqModal() })

    on($('[data-role="faq-save"]'), 'click', function () {
      var question = $('[data-role="faq-f-question"]').value.trim()
      var answer = $('[data-role="faq-f-answer"]').value.trim()
      var msg = $('[data-role="faq-msg"]')
      if (!question || !answer) { msg.textContent = '问题和答案都不能为空'; msg.className = 'gate-msg err'; return }

      var lines = function (v) {
        return v.split('\n').map(function (s) { return s.trim() }).filter(Boolean)
      }
      var payload = {
        question: question,
        answer: answer,
        variants: lines($('[data-role="faq-f-variants"]').value),
        category: $('[data-role="faq-f-category"]').value,
        intent: $('[data-role="faq-f-intent"]').value,
        sort_order: Number($('[data-role="faq-f-sort"]').value) || 100,
        refs: lines($('[data-role="faq-f-refs"]').value),
        enabled: $('[data-role="faq-f-enabled"]').checked,
      }
      payload.faq_key = 'faq-admin-' + Date.now().toString(36)

      var btn = $('[data-role="faq-save"]')
      btn.disabled = true
      msg.textContent = '正在保存…'
      msg.className = 'gate-msg'

      var p = state.editingFaqId ? Object.assign({ id: state.editingFaqId }, payload, keepKey()) : payload
      C.adminFaqSave(p).then(function () {
        btn.disabled = false
        msg.textContent = '已保存，观众端下一次会话即生效'
        msg.className = 'gate-msg ok'
        return C.adminFaqAll()
      }).then(function (rows) {
        state.faqs = rows || []
        renderFaq()
        setTimeout(closeFaqModal, 500)
      }).catch(function (e) {
        btn.disabled = false
        msg.textContent = '保存失败：' + (e && e.message || e)
        msg.className = 'gate-msg err'
      })

      function keepKey() {
        var old = (state.faqs || []).filter(function (f) { return f.id === state.editingFaqId })[0]
        return old && old.faq_key ? { faq_key: old.faq_key } : {}
      }
    })

    on($('[data-role="faq-delete"]'), 'click', function () {
      if (!state.editingFaqId) return
      if (!global.confirm('删除这条问答？观众端将不再命中它。')) return
      C.adminFaqDelete(state.editingFaqId).then(function () {
        return C.adminFaqAll()
      }).then(function (rows) {
        state.faqs = rows || []
        renderFaq()
        closeFaqModal()
      }).catch(function (e) {
        var msg = $('[data-role="faq-msg"]')
        msg.textContent = '删除失败：' + (e && e.message || e)
        msg.className = 'gate-msg err'
      })
    })
  }

  /* ---------------- 导航与交互 ---------------- */
  function switchView(name) {
    state.view = name
    $$('.nav-item').forEach(function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-view') === name)
    })
    $$('section.view').forEach(function (s) {
      s.hidden = s.getAttribute('data-view') !== name
    })
    var meta = VIEW_META[name] || ['', '']
    el.viewTitle.textContent = meta[0]
    el.viewSub.textContent = meta[1]
    if (name === 'system') renderSystem()
    if (name === 'conversations' && state.sessions) renderConversations(state.sessions)
  }

  function wireNav() {
    $$('.nav-item').forEach(function (b) {
      on(b, 'click', function () { switchView(b.getAttribute('data-view')) })
    })
    $$('[data-role="range"] .chip').forEach(function (c) {
      on(c, 'click', function () {
        $$('[data-role="range"] .chip').forEach(function (x) { x.classList.remove('is-on') })
        c.classList.add('is-on')
        state.rangeDays = Number(c.getAttribute('data-days'))
        renderAll()
      })
    })
    on($('[data-role="refresh"]'), 'click', function () {
      var b = $('[data-role="refresh"]')
      b.disabled = true
      b.textContent = '读取中…'
      loadAll().then(function () {
        renderAll()
        b.disabled = false
        b.textContent = '刷新'
      })
    })
    on($('[data-role="faq-new"]'), 'click', function () { openFaqModal(null) })
    on($('[data-role="faq-search"]'), 'input', function (ev) {
      state.faqQuery = ev.target.value
      renderFaq()
    })
  }

  function wireConv() {
    on($('[data-role="conv-search"]'), 'input', function (ev) {
      state.convQuery = ev.target.value
      renderConversations(state.sessions || [])
    })
  }

  if (document.readyState === 'loading') on(document, 'DOMContentLoaded', boot)
  else boot()
})(window)
