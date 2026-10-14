/* ==========================================================================
 * 展馆智能导览员 · 云服务访问层
 * --------------------------------------------------------------------------
 * 统一封装四件事，业务代码不直接碰 SDK：
 *   1. 数据库：FAQ 知识库、消息流水、会话事件、管理员白名单
 *   2. 大模型：keyword→模型的免密钥调用（仅流式）
 *   3. 认证：管理后台登录、会话状态
 *   4. 降级：云服务不可达时，知识库走内置种子，保证展厅不停机
 *
 * 安全约定：前端只持有 publishableKey（无权限，仅标识应用），
 * 服务端按 Origin 精确校验；访客无需登录即可写消息（RLS 只允许 INSERT）。
 * ========================================================================== */
(function (global) {
  'use strict'

  var cfg = global.GUIDE_CONFIG
  var client = null
  var modelCache = null
  var faqCache = null
  var cloudDown = false

  function getClient() {
    if (client) return client
    var SDK = global.WorkBuddyCloud
    if (!SDK || typeof SDK.createWorkBuddyCloud !== 'function') return null
    client = SDK.createWorkBuddyCloud({
      endpoint: cfg.endpoint,
      oauthRelayBaseUrl: cfg.oauthRelayBaseUrl,
      publishableKey: cfg.publishableKey,
    })
    return client
  }

  function unwrap(res) {
    if (!res) return null
    if (res.error) throw res.error
    return res.data
  }

  /* 会话里的用户标识字段在不同版本可能叫 id / userId，统一取一次 */
  function userIdOf(session) {
    var u = session && (session.user || session.userInfo)
    if (!u) return null
    return u.id || u.userId || u.user_id || u.uid || null
  }

  /* ------------------------------------------------------------------
   * 知识库
   * ------------------------------------------------------------------ */
  var SEED_FAQ = null   // 云端不可达时用的兜底种子（由 app.js 注入）
  function useSeed(faqs) { SEED_FAQ = faqs || null }

  function listFaq(force) {
    if (faqCache && !force) return Promise.resolve(faqCache)
    var c = getClient()
    if (!c) return Promise.resolve(SEED_FAQ || [])
    return c.database.from('guide_faq')
      .select('id, faq_key, question, answer, variants, category, intent, refs, sort_order, hit_count, enabled')
      .eq('enabled', true)
      .order('sort_order', { ascending: true })
      .then(function (res) {
        var rows = unwrap(res) || []
        cloudDown = false
        faqCache = rows
        return rows
      })
      .catch(function () {
        cloudDown = true
        return SEED_FAQ || []
      })
  }

  /* 命中计数：不阻塞对话，失败静默。
   * 写成 faq_hit 事件而不是回写 guide_faq.hit_count —— 访客对知识库表只有读权限
   * （RLS 只放行 SELECT），回写计数必然 401；而事件表本来就允许访客追加，
   * 顺带留下了"哪场对话命中了哪条"的轨迹，后台聚合反而更有用。 */
  function bumpFaqHit(id, current, extra) {
    var row = extra || {}
    return recordEvent(row.sessionId || null, 'faq_hit', {
      faq_id: id || null,
      faq_key: row.faqKey || null,
      question: row.question || null,
      score: row.score == null ? null : Math.round(row.score * 1000) / 1000,
    })
  }

  /* ------------------------------------------------------------------
   * 对话流水与事件（访客可写不可读）
   * ------------------------------------------------------------------ */
  function recordMessage(row) {
    var c = getClient()
    if (!c) return Promise.resolve({ queued: true })
    return c.database.from('guide_messages').insert([{
      session_id: row.session_id,
      turn_index: row.turn_index || 0,
      role: row.role,
      content: row.content,
      intent: row.intent || null,
      intent_confidence: row.intent_confidence == null ? null : Math.round(row.intent_confidence * 100),
      answer_source: row.answer_source || null,
      refs: row.refs || [],
      latency_ms: row.latency_ms == null ? null : Math.round(row.latency_ms),
    }]).then(function () { cloudDown = false; return { ok: true } })
      .catch(function (e) { cloudDown = true; return { ok: false, error: String(e && e.message || e) } })
  }

  function recordEvent(sessionId, eventType, payload) {
    var c = getClient()
    if (!c) return Promise.resolve({ queued: true })
    return c.database.from('guide_events').insert([{
      session_id: sessionId,
      event_type: eventType,
      payload: payload || {},
    }]).then(function () { return { ok: true } })
      .catch(function (e) { return { ok: false, error: String(e && e.message || e) } })
  }

  /* ------------------------------------------------------------------
   * 管理后台查询（依赖 RLS：只有 guide_admins 白名单内的账号能读）
   * ------------------------------------------------------------------ */
  /* 逃生舱：后台需要做数据透视时直接拿查询构造器。
   * 只有管理员能读到行 —— 权限由 RLS 保证，不在前端做过滤（前端过滤不是权限）。 */
  function from(table) { return getClient().database.from(table) }

  function adminListSessions(limit) {
    return getClient().database.from('guide_messages')
      .select('session_id, turn_index, role, content, intent, intent_confidence, answer_source, latency_ms, created_at')
      .order('created_at', { ascending: false })
      .limit(limit || 400)
      .then(unwrap)
  }

  /* 一次拉全量消息（导览员日量级不大，后台在前端做聚合足够；
   * 展厅若放量到十万级再换成服务端聚合视图）。 */
  function adminMessagesAll(limit) {
    return getClient().database.from('guide_messages')
      .select('id, session_id, turn_index, role, content, intent, intent_confidence, answer_source, refs, latency_ms, created_at')
      .order('created_at', { ascending: false })
      .limit(limit || 2000)
      .then(unwrap)
  }

  function adminEventsAll(limit) {
    return getClient().database.from('guide_events')
      .select('id, session_id, event_type, payload, created_at')
      .order('created_at', { ascending: false })
      .limit(limit || 2000)
      .then(unwrap)
  }

  function adminSessionMessages(sessionId) {
    return getClient().database.from('guide_messages')
      .select('*').eq('session_id', sessionId)
      .order('turn_index', { ascending: true })
      .then(unwrap)
  }

  function adminEvents(limit) {
    return getClient().database.from('guide_events')
      .select('*').order('created_at', { ascending: false }).limit(limit || 500)
      .then(unwrap)
  }

  function adminFaqAll() {
    return getClient().database.from('guide_faq')
      .select('*').order('sort_order', { ascending: true })
      .then(unwrap)
  }

  function adminFaqSave(row) {
    var payload = {
      faq_key: row.faq_key, question: row.question, answer: row.answer,
      variants: row.variants || [], category: row.category || 'general',
      intent: row.intent || 'qa', refs: row.refs || [],
      enabled: row.enabled !== false, sort_order: row.sort_order || 100,
      updated_at: new Date().toISOString(),
    }
    if (row.id) {
      return getClient().database.from('guide_faq').update(payload).eq('id', row.id).then(unwrap)
    }
    return getClient().database.from('guide_faq').insert([payload]).then(unwrap)
  }

  function adminFaqDelete(id) {
    return getClient().database.from('guide_faq').delete().eq('id', id).then(unwrap)
  }

  function adminListAdmins() {
    return getClient().database.from('guide_admins').select('*').order('created_at', { ascending: true }).then(unwrap)
  }

  function adminClaimSelf(userId, displayName) {
    // 首个用户可自助成为管理员；之后该策略只允许既有管理员新增
    return getClient().database.from('guide_admins')
      .insert([{ user_id: userId, display_name: displayName || '管理员', role: 'admin' }])
      .then(unwrap)
  }

  function adminRemove(userId) {
    return getClient().database.from('guide_admins').delete().eq('user_id', userId).then(unwrap)
  }

  /* ------------------------------------------------------------------
   * 大模型（免密钥，仅支持流式）
   * ------------------------------------------------------------------ */
  function pickModel() {
    if (modelCache) return Promise.resolve(modelCache)
    var c = getClient()
    if (!c) return Promise.reject(new Error('cloud client unavailable'))
    return c.llm.models.list().then(function (models) {
      var list = models || []
      var m = list.find(function (x) { return x.disabled !== true })
      modelCache = m || null
      return modelCache
    })
  }

  /**
   * 流式对话。onDelta 逐段回调，返回完整文本。
   * 注意：messages[0] 必须是 system，SDK 不会自动补。
   */
  function llmStream(opts) {
    var c = getClient()
    if (!c) return Promise.reject(new Error('cloud client unavailable'))
    var messages = opts.messages || []
    if (!messages.length || messages[0].role !== 'system') {
      messages = [{ role: 'system', content: 'You are a helpful assistant. Be concise and helpful.' }].concat(messages)
    }
    var signal = opts.signal
    var full = ''

    function body(model) {
      var req = {
        model: model.id,
        messages: messages,
        stream: true,
        temperature: opts.temperature == null ? 0.6 : opts.temperature,
        stream_options: { include_usage: true },
      }
      if (opts.maxTokens) req.max_tokens = opts.maxTokens
      if (typeof opts.conversationId === 'string' && opts.conversationId) req.conversationId = opts.conversationId
      var iter = c.llm.chat.completions.create(req)
      return (async function () {
        for await (var chunk of iter) {
          if (signal && signal.aborted) break
          var delta = chunk && chunk.choices && chunk.choices[0] && chunk.choices[0].delta
          if (delta && delta.content) {
            full += delta.content
            if (opts.onDelta) opts.onDelta(delta.content, full)
          }
        }
        return full
      })()
    }

    return pickModel().then(function (model) {
      if (!model) throw new Error('no model available')
      return body(model)
    })
  }

  /* ------------------------------------------------------------------
   * 认证
   * ------------------------------------------------------------------ */
  function getSession() {
    var c = getClient()
    if (!c) return Promise.resolve(null)
    return c.auth.getSession().then(function (res) {
      if (res && res.error) return null
      return (res && res.data) || null
    }).catch(function () { return null })
  }
  function signInWithPassword(email, password) {
    return getClient().auth.signInWithPassword({ email: email, password: password })
  }
  function signUpWithOtp(email, password, verificationToken) {
    return getClient().auth.signUp({ email: email, password: password, verificationToken: verificationToken })
  }
  function sendOtp(email) { return getClient().auth.sendOtp({ email: email }) }
  function verifyOtp(args) { return getClient().auth.verifyOtp(args) }
  function signOut() { return getClient().auth.signOut() }
  function onAuthStateChange(cb) { return getClient().auth.onAuthStateChange(cb) }

  global.GuideCloud = {
    available: function () { return !!getClient() },
    isCloudDown: function () { return cloudDown },
    userIdOf: userIdOf,
    useSeed: useSeed,
    from: from,
    listFaq: listFaq,
    bumpFaqHit: bumpFaqHit,
    recordMessage: recordMessage,
    recordEvent: recordEvent,
    adminListSessions: adminListSessions,
    adminMessagesAll: adminMessagesAll,
    adminEventsAll: adminEventsAll,
    adminSessionMessages: adminSessionMessages,
    adminEvents: adminEvents,
    adminFaqAll: adminFaqAll,
    adminFaqSave: adminFaqSave,
    adminFaqDelete: adminFaqDelete,
    adminListAdmins: adminListAdmins,
    adminClaimSelf: adminClaimSelf,
    adminRemove: adminRemove,
    llmStream: llmStream,
    pickModel: pickModel,
    getSession: getSession,
    signInWithPassword: signInWithPassword,
    signUpWithOtp: signUpWithOtp,
    sendOtp: sendOtp,
    verifyOtp: verifyOtp,
    signOut: signOut,
    onAuthStateChange: onAuthStateChange,
  }
})(window)
