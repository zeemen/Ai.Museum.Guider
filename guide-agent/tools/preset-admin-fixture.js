/* ==========================================================================
 * 后台联调桩：在页面脚本执行前注入，把云服务访问层替换成固定数据。
 * 只替换"读"，不碰认证写入 —— 用来在无真实管理员账号时验证后台渲染链路。
 * ========================================================================== */
;(function () {
  var d = function (days, h, m) {
    var t = new Date()
    t.setDate(t.getDate() - (days || 0))
    t.setHours(h == null ? 10 : h, m == null || 0, 0, 0)
    return t.toISOString()
  }

  var SESSIONS = ['gs_aaaa0001', 'gs_aaaa0002', 'gs_aaaa0003']
  var mi = 0

  function msg(sessionId, turn, role, content, intent, conf, source, refs, lat, when) {
    mi++
    return {
      id: mi, session_id: sessionId, turn_index: turn, role: role, content: content,
      intent: intent, intent_confidence: conf, answer_source: source,
      refs: refs || [], latency_ms: lat, created_at: when,
    }
  }

  var MESSAGES = [
    /* 会话 1：完整导览 + 好评 */
    msg(SESSIONS[0], 0, 'user', '推荐一条参观路线', 'guide', 96, null, [], null, d(0, 10, 2)),
    msg(SESSIONS[0], 1, 'agent', '为您推荐经典路线：一层序厅 → 青铜展厅 → 二层丝路展厅，全程约 90 分钟。',
      'guide', 96, 'faq', ['classic-route'], 240, d(0, 10, 2)),
    msg(SESSIONS[0], 2, 'user', '镇馆之宝是什么', 'qa', 98, null, [], null, d(0, 10, 6)),
    msg(SESSIONS[0], 3, 'agent', '是商代四羊方尊，器身四角各铸一只卷角羊，采用分铸法……',
      'qa', 98, 'faq', ['faq-exh-A12'], 180, d(0, 10, 6)),
    msg(SESSIONS[0], 4, 'user', '有轮椅吗', 'support', 94, null, [], null, d(0, 10, 9)),
    msg(SESSIONS[0], 5, 'agent', '有的，一层服务台可免费借用轮椅，押金 200 元，归还时退回。',
      'support', 94, 'faq', ['svc-locker'], 160, d(0, 10, 9)),

    /* 会话 2：大模型兜底 + 低置信度 + 差评留言 */
    msg(SESSIONS[1], 0, 'user', '方尊背后有什么故事', 'qa', 48, null, [], null, d(0, 11, 30)),
    msg(SESSIONS[1], 1, 'agent', '相传四羊方尊是商代晚期祭祀用器，1938 年在湖南宁乡出土……',
      'qa', 48, 'llm', [], 1420, d(0, 11, 30)),
    msg(SESSIONS[1], 2, 'user', '时间紧只有半小时怎么逛', 'guide', 55, null, [], null, d(0, 11, 33)),
    msg(SESSIONS[1], 3, 'agent', '若只有半小时，建议直奔二层丝路展厅的镇馆展项，再看一层的序厅。',
      'guide', 55, 'llm', [], 1650, d(0, 11, 33)),

    /* 会话 3：连续答不上 → 建议转人工 → 移交 */
    msg(SESSIONS[2], 0, 'user', '能不能帮我把讲解录下来', 'support', 22, null, [], null, d(1, 14, 5)),
    msg(SESSIONS[2], 1, 'agent', '抱歉，这个问题我还答不准，已经记下来请工作人员补充。',
      'support', 22, 'fallback', [], 900, d(1, 14, 5)),
    msg(SESSIONS[2], 2, 'user', '那现场有讲解员吗', 'human', 40, null, [], null, d(1, 14, 6)),
    msg(SESSIONS[2], 3, 'agent', '这就为您转接人工服务台，请稍等。',
      'human', 40, 'escalate', ['svc-info'], 210, d(1, 14, 6)),

    /* 昨天的会话，用于验证时间范围筛选 */
    msg(SESSIONS[2], 4, 'user', '卫生间在哪里', 'qa', 99, null, [], null, d(1, 14, 8)),
    msg(SESSIONS[2], 5, 'agent', '一层东侧与二层西侧各有一处卫生间，均含无障碍设施。',
      'qa', 99, 'faq', ['svc-wc'], 150, d(1, 14, 8)),
  ]

  var EVENTS = [
    { id: 1, session_id: SESSIONS[0], event_type: 'session_start', payload: { renderer: 'svg' }, created_at: d(0, 10, 1) },
    { id: 2, session_id: SESSIONS[0], event_type: 'faq_hit', payload: { faq_key: 'faq-route-classic', faq_id: 3, question: '推荐一条参观路线' }, created_at: d(0, 10, 2) },
    { id: 3, session_id: SESSIONS[0], event_type: 'faq_hit', payload: { faq_key: 'faq-exh-A12', faq_id: 9, question: '镇馆之宝是什么' }, created_at: d(0, 10, 6) },
    { id: 4, session_id: SESSIONS[0], event_type: 'faq_hit', payload: { faq_key: 'faq-locker', faq_id: 21, question: '有轮椅吗' }, created_at: d(0, 10, 9) },
    { id: 5, session_id: SESSIONS[0], event_type: 'satisfaction', payload: { score: 5, comment: '讲得很有趣，孩子听得津津有味！', turn: 3 }, created_at: d(0, 10, 12) },
    { id: 6, session_id: SESSIONS[1], event_type: 'session_start', payload: { renderer: 'svg' }, created_at: d(0, 11, 29) },
    { id: 7, session_id: SESSIONS[1], event_type: 'escalate_suggested', payload: { question: '方尊背后有什么故事', streak: 1 }, created_at: d(0, 11, 31) },
    { id: 8, session_id: SESSIONS[1], event_type: 'satisfaction', payload: { score: 2, comment: '第二个问题答得不太对，希望补一下快速路线。', turn: 2 }, created_at: d(0, 11, 40) },
    { id: 9, session_id: SESSIONS[2], event_type: 'session_start', payload: { renderer: 'svg' }, created_at: d(1, 14, 4) },
    { id: 10, session_id: SESSIONS[2], event_type: 'handoff', payload: { question: '那现场有讲解员吗', reason: 'user' }, created_at: d(1, 14, 6) },
    { id: 11, session_id: SESSIONS[2], event_type: 'proactive', payload: { index: 1, text: '需要我带您看看今天的特展吗？' }, created_at: d(1, 14, 9) },
  ]

  var FAQS = [
    { id: 3, faq_key: 'faq-route-classic', question: '有推荐的参观路线吗', answer: '为您推荐经典路线：一层序厅 → 青铜展厅 → 二层丝路展厅。',
      variants: ['推荐路线', '怎么逛'], category: '参观导览', intent: 'guide', refs: ['导览图'], enabled: true,
      hit_count: 128, sort_order: 10, created_at: d(9), updated_at: d(1) },
    { id: 9, faq_key: 'faq-exh-A12', question: '镇馆之宝是什么', answer: '是商代四羊方尊。',
      variants: ['镇馆之宝'], category: '展品知识', intent: 'qa', refs: [], enabled: true,
      hit_count: 96, sort_order: 20, created_at: d(9), updated_at: d(2) },
    { id: 21, faq_key: 'faq-locker', question: '有轮椅可以借用吗', answer: '一层服务台免费借用。',
      variants: ['轮椅在哪借'], category: '馆情服务', intent: 'support', refs: ['服务台公示'], enabled: true,
      hit_count: 41, sort_order: 30, created_at: d(9), updated_at: d(3) },
    { id: 22, faq_key: 'faq-wc', question: '卫生间在哪里', answer: '一层东侧与二层西侧各有一处。',
      variants: ['洗手间'], category: '馆情服务', intent: 'support', refs: [], enabled: true,
      hit_count: 88, sort_order: 40, created_at: d(9), updated_at: d(4) },
    { id: 30, faq_key: 'faq-night', question: '夜间有开放吗', answer: '暂无夜场。',
      variants: ['晚上开门吗'], category: '馆情服务', intent: 'qa', refs: [], enabled: false,
      hit_count: 3, sort_order: 90, created_at: d(9), updated_at: d(5) },
  ]

  var ADMINS = [
    { id: 1, user_id: 'e2e-admin-1', display_name: '运营 张老师', role: 'admin', created_at: d(30) },
  ]

  var FIX = {
    session: { user: { id: 'e2e-admin-1', email: 'ops@museum.cn' } },
    adminMessagesAll: MESSAGES,
    adminSessionMessages: MESSAGES,
    adminEventsAll: EVENTS,
    adminFaqAll: FAQS,
    adminListAdmins: ADMINS,
    listFaq: FAQS.filter(function (f) { return f.enabled }),
  }

  window.__FIXTURES__ = FIX

  /* 捕获页面的 promise 拒绝与错误，供检查脚本回读（CDP 只报未捕获异常，
   * 渲染链路里的 unhandled rejection 需要这里兜一手才能拿到堆栈） */
  window.__errors = []
  window.addEventListener('error', function (e) {
    window.__errors.push('error: ' + ((e.error && e.error.stack) || e.message))
  })
  window.addEventListener('unhandledrejection', function (e) {
    window.__errors.push('rejection: ' + ((e.reason && e.reason.stack) || e.reason))
  })

  var real = null
  Object.defineProperty(window, 'GuideCloud', {
    configurable: true,
    get: function () { return real },
    set: function (v) {
      real = v
      Object.keys(FIX).forEach(function (k) {
        if (typeof v[k] === 'function') v[k] = function () { return Promise.resolve(FIX[k]) }
      })
      v.getSession = function () { return Promise.resolve(FIX.session) }
      v.onAuthStateChange = function () { return function () {} }
      v.available = function () { return true }
      v.isCloudDown = function () { return false }
      v.userIdOf = function (s) { return s && s.user && s.user.id }
    },
  })
})()
