/* ==========================================================================
 * 展馆智能导览员 · 对话大脑
 * --------------------------------------------------------------------------
 * 一次问答的完整链路（顺序即优先级）：
 *   0. 显式转人工识别  →  命中即转，不再绕
 *   1. 意图识别         →  导览 / 问答 / 技术支持
 *   2. FAQ 知识库检索   →  整问 + 近义变体 + 字符二元组相似度
 *   3. 大模型兜底       →  知识库没有的，带知识库上下文让模型答
 *   4. 连续无解升级     →  达阈值主动建议转人工，并记录工单事件
 *
 * 产出不是一段文字，而是一份"回复编排单"（reply plan）：
 *   { text, intent, source, mood, gestures, quickReplies, escalate, visemes... }
 * 舞台按这份编排单驱动数字人，所以"说什么"和"怎么表现"在这里一起决定。
 * ========================================================================== */
(function (global) {
  'use strict'

  var cfg = global.GUIDE_CONFIG
  var D = cfg.dialogue

  /* ---------------- 意图词典 ---------------- */
  var INTENT_HINTS = {
    guide: {
      label: '参观导览',
      words: ['路线', '怎么逛', '怎么走', '推荐', '参观顺序', '带我去', '带我们', '多久', '多长时间', '时间不够',
        '只有半', '半小时', '精华', '怎么去', '几楼', '楼层', '二层', '一层', '地图', '导览图', '先去哪', '先看',
        '顺序', '逛一', '参观', '看看展', '重点', '必看', '值得看', '亲子', '带孩子', '导览', '讲解一下'],
    },
    support: {
      label: '设备支持',
      words: ['没声音', '听不清', '声音小', '音量', '麦克风', '听不到', '识别不了', '没反应', '没回应', '屏幕',
        '黑屏', '卡住', '死机', '触摸', '不灵', '重启', '重置', '坏了', '故障', '怎么用', '怎么操作', '使用说明',
        '怎么跟你说话', '听不懂', '慢', '卡顿', '连不上'],
    },
    qa: {
      label: '知识问答',
      words: ['是什么', '为什么', '多少', '几点', '哪里', '在哪', '怎么买', '多少钱', '开放', '时间', '门票',
        '预约', '寄存', '卫生间', '洗手间', '餐厅', '商店', '拍照', '轮椅', '母婴', '饮水', '介绍', '讲讲',
        '故事', '来历', '年代', '什么材质', '有什么', '镇馆', '文物', '藏品'],
    },
  }

  var ESCALATE_WORDS = ['转人工', '找人工', '要人工', '人工服务', '找工作人员', '找个人', '叫个人', '叫工作人员',
    '叫服务员', '找真人', '投诉', '找经理', '找负责人', '服务台', '有人吗', '来人']

  var GREET_WORDS = ['你好', '您好', 'hi', 'hello', '早上好', '下午好', '在吗', '哈喽', '嗨']
  var THANKS_WORDS = ['谢谢', '多谢', '感谢', '辛苦', 'thanks', 'thank you']
  var BYE_WORDS = ['再见', '拜拜', '走了', '不用了', '不需要了', 'bye', '结束']

  /* ---------------- 文本工具 ---------------- */
  function normalize(s) {
    return String(s || '')
      .toLowerCase()
      .replace(/[\s\u3000]+/g, '')
      .replace(/[，。！？、；：,.!?;:~…—\-"'“”‘’（）()【】\[\]《》]/g, '')
  }
  function containsAny(text, words) {
    var n = normalize(text)
    for (var i = 0; i < words.length; i++) {
      if (n.indexOf(normalize(words[i])) !== -1) return words[i]
    }
    return null
  }

  /* ---------------- 意图识别 ---------------- */
  function classify(text) {
    if (containsAny(text, ESCALATE_WORDS)) return { intent: 'human', confidence: 0.99, hit: '显式转人工' }
    if (containsAny(text, GREET_WORDS) && normalize(text).length <= 8) return { intent: 'greet', confidence: 0.95, hit: '问候' }
    if (containsAny(text, THANKS_WORDS) && normalize(text).length <= 12) return { intent: 'thanks', confidence: 0.9, hit: '致谢' }
    if (containsAny(text, BYE_WORDS) && normalize(text).length <= 12) return { intent: 'bye', confidence: 0.9, hit: '道别' }

    var scores = { guide: 0, support: 0, qa: 0 }
    var hits = { guide: [], support: [], qa: [] }
    Object.keys(INTENT_HINTS).forEach(function (k) {
      INTENT_HINTS[k].words.forEach(function (w) {
        if (normalize(text).indexOf(normalize(w)) !== -1) {
          scores[k] += Math.min(3, w.length) * 0.6 + 0.6
          hits[k].push(w)
        }
      })
    })
    var best = 'qa', bestScore = 0, total = 0
    Object.keys(scores).forEach(function (k) { total += scores[k]; if (scores[k] > bestScore) { bestScore = scores[k]; best = k } })
    if (bestScore === 0) return { intent: 'qa', confidence: 0.35, hit: null, ambiguous: true }
    var conf = Math.min(0.95, 0.45 + bestScore / (total + 1.6) * 0.55)
    return { intent: best, confidence: conf, hit: hits[best].join('/'), ambiguous: conf < D.intentConfidenceFloor }
  }

  /* ---------------- 同义归一：把观众的口语说法收敛到展馆术语 ----------------
   * 不做归一的话，"几点关门"和"开放时间"永远算不到一起 —— 这类差异靠字符
   * 相似度是补不回来的，必须有一张领域同义表。顺序敏感：长的写法放前面。
   * ---------------------------------------------------------------- */
  var SYN = [
    [/闭馆|关门|几点开|开馆|营业时间|开门|开放时段/g, '开放时间'],
    [/票价|买票|要钱|收费|免费|预约/g, '门票'],
    [/洗手间|厕所|解手|卫生间/g, '卫生间'],
    [/放在哪|放哪|搁哪|存包|放包|行李|背包|寄存/g, '寄存'],
    [/婴儿车|推车|无障碍|轮椅|电梯/g, '轮椅'],
    [/照相|摄影|闪光灯|录像|拍照/g, '拍照'],
    [/餐厅|吃饭|用餐|卖吃的|咖啡|吃东西/g, '餐饮'],
    [/导游|人工讲解|讲解员|讲解服务|讲解/g, '讲解'],
    [/最有名|明星展品|必看|宝贝|镇馆/g, '镇馆之宝'],
    [/四羊方尊|方尊/g, '方尊'],
    [/梅瓶|瓷瓶|瓶子|青花瓷|青花/g, '青花'],
    [/秘色瓷|青瓷|莲花碗|越窑/g, '秘色瓷'],
    [/牵驼俑|骆驼|胡人|三彩|陶俑/g, '牵驼俑'],
    [/鎏金|银壶|萨珊|波斯/g, '银壶'],
    [/环幕|投影|光影秀|沉浸式|数字体验|数字展项/g, '光影秀'],
    [/多长时间|时长|要多久|多久/g, '多久'],
    [/顺序|怎么逛|怎么参观|逛一圈|带我|路线/g, '路线'],
    [/亲子|小孩|孩子|小朋友|带娃|儿童/g, '亲子'],
    [/几楼|二楼|二层|楼上|楼梯|楼层/g, '楼层'],
    [/上去|上楼|怎么上/g, '怎么走'],
    [/背后|来历/g, '故事'],
    [/导览图|地图/g, '地图'],
    [/声音小|听不清|音量/g, '音量'],
    [/听不到|听不见|识别不了|麦克风/g, '麦克风'],
    [/黑屏|卡住|死机|触摸|没反应|屏幕/g, '屏幕故障'],
    [/服务台|客服|投诉|工作人员/g, '人工'],
    [/english|外语|英文/g, '英文'],
    [/哺乳|喂奶|母婴/g, '母婴'],
    [/接水|直饮水|喝水|热水|饮水/g, '饮水'],
    [/纪念品|文创|礼品|商店/g, '商店'],
    [/怎么操作|使用说明|怎么用|怎么跟你说话/g, '使用'],
    [/怎么去|地铁|停车|位置|地址/g, '地址'],
    [/主要展示|展示什么|有什么展览|介绍下|干什么|做什么|干嘛|概览/g, '概览'],
    [/馆里|馆内|贵馆/g, '馆'],
  ]
  // 填充词：剥离后剩下的才是真正的问点
  var FILLER = /那个|这个|哪个|一下|一个|请问|帮我|麻烦|想知道|想了解|是不是|可以吗|怎么样|怎么|什么|多少|嗯|呃|呀|呢|吗|吧|啊|嘛|有|没|的|我|你|您|们|请|是|这|那/g

  function canon(s) {
    var n = normalize(s)
    for (var i = 0; i < SYN.length; i++) n = n.replace(SYN[i][0], SYN[i][1])
    return n.replace(FILLER, '')
  }
  function gramSet(canonStr) {
    var set = {}
    for (var i = 0; i < canonStr.length - 1; i++) set[canonStr.slice(i, i + 2)] = 1
    if (canonStr.length === 1) set[canonStr] = 1
    return set
  }

  /* ---------------- 倒排索引：IDF 加权，让"方尊""秘色瓷"这类罕见词有决定权 ---------------- */
  var _idxCache = null, _idxKey = null

  function buildIndex(faqs) {
    if (_idxKey === faqs && _idxCache) return _idxCache
    var entries = [], df = {}, N = 0
    for (var i = 0; i < faqs.length; i++) {
      var f = faqs[i]
      if (!f || f.enabled === false) continue
      var canonQ = canon(f.question)
      var canonV = (f.variants || []).map(canon)
      var grams = gramSet(canonQ)
      var vg
      for (var v = 0; v < canonV.length; v++) {
        vg = gramSet(canonV[v])
        for (var k in vg) grams[k] = 1
      }
      entries.push({ faq: f, canonQ: canonQ, canonV: canonV, grams: grams })
      N++
      for (var k2 in grams) df[k2] = (df[k2] || 0) + 1
    }
    var idf = {}
    for (var k3 in df) idf[k3] = Math.log((N + 1.5) / (df[k3] + 0.5))
    // 未在语料里出现过的词，稀有度最高 —— 默认权重必须给到上限，
    // 否则"今天天气"这种问句会因为生词被算作"低权重"而把覆盖度抬起来。
    var idfMax = Math.log((N + 1.5) / 0.5)
    _idxKey = faqs
    _idxCache = { entries: entries, idf: idf, idfMax: idfMax, N: N }
    return _idxCache
  }

  /* ---------------- FAQ 检索 ----------------
   * 打分取各路信号最大值，单一规则失效时还有别的兜底：
   *   ① 归一后整问一致          1.00
   *   ② 归一后变体一致          0.96
   *   ③ IDF 加权二元组余弦      0~1
   *   ④ 问句覆盖度（短问句友好） ≤0.86
   *   ⑤ 整句收编某个词条        ≤0.90，按被收编比例给分
   * 最终分再加一点余弦做同分裁决，避免"谁排前面谁赢"。
   * ---------------------------------------------------------------- */
  function retrieve(text, faqs) {
    var n = normalize(text)
    if (!n) return null
    var c = canon(text)
    if (!c) return null
    var idx = buildIndex(faqs)
    var qg = gramSet(c)
    var qw = 0
    for (var k in qg) qw += (idx.idf[k] || idx.idfMax)

    var best = null, bestScore = 0
    for (var i = 0; i < idx.entries.length; i++) {
      var e = idx.entries[i], f = e.faq
      var score = 0, covScore = 0

      if (e.canonQ === c) {
        score = 1.0
      } else {
        for (var v = 0; v < e.canonV.length; v++) {
          if (e.canonV[v] === c) { score = 0.96; break }
        }
        if (score < 0.9) {
          var cands = [e.canonQ]
          for (var cv = 0; cv < e.canonV.length; cv++) cands.push(e.canonV[cv])

          // ① 词条被问句收编："方尊年代" 收编词条 "方尊" —— 罕见词收编是最强信号
          for (var a = 0; a < cands.length; a++) {
            var cd = cands[a]
            if (cd.length >= 2 && c.indexOf(cd) !== -1) {
              score = Math.max(score, Math.min(0.90, 0.56 + 0.30 * (cd.length / Math.max(c.length, cd.length))))
            }
          }
          // ② 问句被词条收编：观众只说半句，词条里有更完整的说法
          for (var a2 = 0; a2 < cands.length; a2++) {
            var cd2 = cands[a2]
            if (c.length >= 3 && cd2.indexOf(c) !== -1) {
              score = Math.max(score, 0.50 + 0.28 * (c.length / Math.max(c.length, cd2.length)))
            }
          }
          // ③ 覆盖度：问句里的高信息量词被这条词条接住了几成，过半才认。
          //    不用余弦，是因为"今天天气"和"今天开到几点"余弦不低 —— 覆盖度能
          //    一眼看出前者三个词只被接住了一个，是在蒙。
          var shared = 0
          for (var k2 in e.grams) {
            if (qg[k2]) shared += (idx.idf[k2] || idx.idfMax)
          }
          covScore = qw > 0 ? shared / qw : 0
          if (covScore >= 0.62) score = Math.max(score, covScore * 0.90)
        }
      }
      if (score < 0.9) score += covScore * 0.06   // 同分裁决：覆盖度高的优先
      if (score > bestScore) { bestScore = score; best = f }
    }
    if (!best || bestScore < 0.42) return null
    return { faq: best, score: bestScore }
  }

  /* ---------------- 表现编排：说什么 → 怎么演 ---------------- */
  function planPerformance(reply) {
    var plan = { mood: 'speaking', gestures: [] }
    if (reply.intent === 'greet') { plan.mood = 'welcome'; plan.gestures = ['bow'] }
    else if (reply.intent === 'bye' || reply.intent === 'thanks') { plan.mood = 'farewell'; plan.gestures = ['wave'] }
    else if (reply.intent === 'human') { plan.mood = 'concerned'; plan.gestures = [] }
    else if (reply.intent === 'guide') { plan.mood = 'guide'; plan.gestures = ['present'] }
    else if (reply.intent === 'support') { plan.mood = 'concerned'; plan.gestures = [] }
    else { plan.mood = 'speaking' }

    // 内容驱动的动作：讲到这些地方，配合手势才像真人
    var t = reply.text || ''
    if (/那边|这边|左侧|右侧|对面|前面|往.*走|方向/.test(t) && plan.gestures.indexOf('present') === -1) plan.gestures.push('present')
    if (/光影秀|环幕|投影|大屏|沙盘/.test(t)) plan.gestures.push('point')
    if (/多久|时间|分钟|半小时/.test(t)) plan.gestures.push('nod')
    if (/不确定|抱歉|没办法|帮不了|建议您/.test(t)) plan.mood = 'concerned'
    return plan
  }

  var FALLBACK_QUICK = ['开放时间', '推荐一条参观路线', '镇馆之宝是什么', '卫生间在哪里']

  function quickRepliesFor(intent, faqs) {
    var want = { guide: '参观导览', qa: '展品知识', support: '设备帮助' }[intent]
    var pool = (faqs || []).filter(function (f) { return f.category === want && f.enabled !== false })
    var picked = pool.slice(0, D.maxRepliesPerTurn).map(function (f) { return f.question })
    if (!picked.length) picked = FALLBACK_QUICK.slice(0, D.maxRepliesPerTurn)
    return picked
  }

  /* ------------------------------------------------------------------ */
  function createDialogue(opts) {
    var o = Object.assign({
      stage: null,
      apiBase: D.apiBase,
      sessionId: null,
      onTurn: null,        // (turn) => void  每轮结束回调，供 UI 渲染
      onState: null,
    }, opts || {})

    var sessionId = o.sessionId || genSessionId()
    var turnIndex = 0
    var unresolvedStreak = 0
    var history = []          // [{role, content}] 供大模型多轮上下文
    var faqs = []
    var faqLoaded = false
    var currentQuery = ''

    function genSessionId() {
      var r = ''
      var pool = 'abcdefghijklmnopqrstuvwxyz0123456789'
      for (var i = 0; i < 24; i++) r += pool[Math.floor(Math.random() * pool.length)]
      return 'gs_' + Date.now().toString(36) + '_' + r
    }

    function ensureFaq() {
      if (faqLoaded) return Promise.resolve(faqs)
      return global.GuideCloud.listFaq().then(function (rows) {
        faqs = rows || []
        faqLoaded = true
        return faqs
      })
    }

    /* ---------------- TTS：拿音频 + 音素时间轴 ---------------- */
    function requestTts(text) {
      if (cfg.tts.provider !== 'cloud') return Promise.resolve(null)
      var url = (cfg.tts.endpoint || '/api/tts')
      var ctrl = new AbortController()
      var timer = setTimeout(function () { ctrl.abort() }, 6000)
      return fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text, sessionId: sessionId, voice: 'guide-female-cn' }),
        signal: ctrl.signal,
      }).then(function (r) {
        clearTimeout(timer)
        if (!r.ok) throw new Error('tts http ' + r.status)
        return r.json()
      }).then(function (j) {
        if (!j || !j.ok) throw new Error('tts failed')
        return {
          audioUrl: j.audioUrl || null,
          visemes: j.visemes || null,
          duration: j.duration || 0,
          provider: j.provider || 'unknown',
        }
      }).catch(function () {
        clearTimeout(timer)
        // 云端 TTS 不可用时静默降级到浏览器语音，不打断对话
        return null
      })
    }

    /* ---------------- 大模型兜底 ---------------- */
    function llmAnswer(text, intent) {
      var kb = faqs.slice(0, 40).map(function (f) { return 'Q: ' + f.question + '\nA: ' + f.answer }).join('\n')
      var sys = [
        '你是' + cfg.museumName + '的智能导览员「' + cfg.agentName + '」。',
        '身份：一位亲切、专业、口语化的真人讲解员，不是客服机器人。',
        '说话要求：中文，2~3 句，总长不超过 120 字，适合朗读；不要使用 Markdown、编号或表情符号。',
        '事实要求：只能依据下方《馆内知识》作答；知识里没有的，坦诚说明并建议观众到序厅东侧服务台咨询，绝不编造展品、时间、价格、人名。',
        '当前观众意图：' + intent + '。',
        '《馆内知识》\n' + kb,
      ].join('\n')

      var msgs = [{ role: 'system', content: sys }]
      var recent = history.slice(-6)
      for (var i = 0; i < recent.length; i++) msgs.push(recent[i])
      msgs.push({ role: 'user', content: text })

      return global.GuideCloud.llmStream({
        messages: msgs,
        temperature: 0.6,
        onDelta: o.onStreamDelta || undefined,
      }).then(function (full) {
        return String(full || '').trim()
      })
    }

    /* ---------------- 转人工 ---------------- */
    function escalate(text, reason) {
      global.GuideCloud.recordEvent(sessionId, 'handoff', {
        reason: reason,
        question: text,
        unresolvedStreak: unresolvedStreak,
      })
      return {
        text: '好的，我马上为您呼叫现场工作人员。服务台在序厅东侧，工作人员通常两分钟内到达。您也可以把问题留在这里，我会一并转达。',
        intent: 'human', source: 'escalate', escalate: true, refs: ['svc-info'], quickReplies: [],
      }
    }

    /* ---------------- 主流程 ---------------- */
    function ask(text, meta) {
      var started = performance.now()
      var clean = String(text || '').trim()
      if (!clean) return Promise.resolve(null)
      meta = meta || {}
      currentQuery = clean
      turnIndex += 1
      var myTurn = turnIndex

      var cls = classify(clean)
      emit('state', { phase: 'classify', intent: cls.intent, confidence: cls.confidence })

      // 0. 显式转人工
      if (cls.intent === 'human') {
        return finish(escalate(clean, 'explicit'), cls, null, started, myTurn)
      }

      return ensureFaq().then(function () {
        // 1. 问候/致谢/道别：不查库，直接寒暄
        if (cls.intent === 'greet') {
          return finish({
            text: '您好，我是' + cfg.museumName + '的智能导览员' + cfg.agentName + '，很高兴为您服务。想先听全馆概览，还是让我为您推荐一条参观路线？',
            intent: 'greet', source: 'script', refs: ['museum.overview'],
            quickReplies: quickRepliesFor('guide', faqs),
          }, cls, null, started, myTurn)
        }
        if (cls.intent === 'thanks') {
          return finish({
            text: '不客气，能帮到您就好。还有想了解的展品或路线，随时叫我。',
            intent: 'thanks', source: 'script', refs: [], quickReplies: quickRepliesFor('qa', faqs),
          }, cls, null, started, myTurn)
        }
        if (cls.intent === 'bye') {
          return finish({
            text: '感谢您的参观，祝您观展愉快。我在序厅随时等您回来。',
            intent: 'bye', source: 'script', refs: [], quickReplies: [],
          }, cls, null, started, myTurn)
        }

        // 2. FAQ 知识库检索
        var hit = retrieve(clean, faqs)
        if (hit) {
          unresolvedStreak = 0
          global.GuideCloud.bumpFaqHit(hit.faq.id, hit.faq.hit_count, {
            sessionId: sessionId,
            faqKey: hit.faq.faq_key,
            question: hit.faq.question,
            score: hit.score,
          })
          return finish({
            text: hit.faq.answer,
            intent: hit.faq.intent || cls.intent,
            source: 'faq',
            score: hit.score,
            refs: hit.faq.refs || [],
            quickReplies: quickRepliesFor(cls.intent, faqs),
          }, cls, hit, started, myTurn)
        }

        // 3. 大模型兜底
        emit('state', { phase: 'llm' })
        return llmAnswer(clean, INTENT_HINTS[cls.intent] ? INTENT_HINTS[cls.intent].label : '知识问答')
          .then(function (ans) {
            if (!ans) return llmFailed(clean, cls, started, myTurn)
            var looksUnresolved = /不知道|无法回答|建议您到|建议咨询|我不太确定|抱歉/.test(ans)
            if (looksUnresolved) unresolvedStreak += 1
            else unresolvedStreak = 0

            var reply = {
              text: ans,
              intent: cls.intent,
              source: 'llm',
              refs: [],
              quickReplies: quickRepliesFor(cls.intent, faqs),
            }
            if (unresolvedStreak >= D.escalateAfterUnresolved) {
              reply.escalateHint = true
              reply.text = ans + ' 如果您愿意，我可以现在就为您呼叫现场工作人员，亲自为您解答。'
              global.GuideCloud.recordEvent(sessionId, 'escalate_suggested', { question: clean, streak: unresolvedStreak })
            }
            return finish(reply, cls, null, started, myTurn)
          })
          .catch(function () { return llmFailed(clean, cls, started, myTurn) })
      })
    }

    function llmFailed(text, cls, started, myTurn) {
      unresolvedStreak += 1
      if (cls.intent === 'support') {
        return finish(escalate(text, 'support_unresolved'), cls, null, started, myTurn)
      }
      var reply = {
        text: '这个问题我暂时答不上来，不想让您久等。我可以马上为您呼叫现场工作人员，也可以换个问题问我。',
        intent: cls.intent, source: 'fallback', refs: [],
        quickReplies: quickRepliesFor(cls.intent, faqs),
        escalateHint: unresolvedStreak >= D.escalateAfterUnresolved,
      }
      return finish(reply, cls, null, started, myTurn)
    }

    function finish(reply, cls, hit, started, myTurn) {
      var latency = performance.now() - started
      var plan = planPerformance(reply)
      reply.mood = plan.mood
      reply.gestures = plan.gestures
      reply.latencyMs = latency
      reply.turnIndex = myTurn

      // 多轮上下文（给模型用，最多保留最近 12 条）
      history.push({ role: 'user', content: currentQuery })
      history.push({ role: 'assistant', content: reply.text })
      if (history.length > 12) history = history.slice(-12)

      // 落库：同一次提问先记用户那句，再记导览员的回答，turn_index 成对
      global.GuideCloud.recordMessage({
        session_id: sessionId, turn_index: myTurn, role: 'user',
        content: currentQuery, intent: cls.intent, intent_confidence: cls.confidence,
      })
      global.GuideCloud.recordMessage({
        session_id: sessionId, turn_index: myTurn, role: 'assistant',
        content: reply.text, intent: cls.intent, intent_confidence: cls.confidence,
        answer_source: reply.source, refs: reply.refs, latency_ms: latency,
      })

      if (o.onTurn) o.onTurn(reply)
      emit('state', { phase: 'done', reply: reply })
      return reply
    }

    function emit(name, arg) { if (o.onState) o.onState(name, arg) }

    /* ---------------- 主动搭话素材 ---------------- */
    function proactiveLine(n) {
      var pool = [
        { text: '您可以在旁边的大屏上看到实时导览地图，需要我帮您规划一条路线吗？', mood: 'curious', gestures: ['tilt'] },
        { text: '提醒一下，二层数字体验区的丝路光影秀整点开演，一场大约十分钟，别错过了。', mood: 'guide', gestures: ['point'] },
        { text: '第一次来吗？常规参观大约一小时，我也可以给您一条半小时的精华路线。', mood: 'welcoming', gestures: ['present'] },
        { text: '第一展厅的四羊方尊是很多观众最想看的一件，需要我讲讲它的来历吗？', mood: 'happy', gestures: ['nod'] },
        { text: '如果声音听不清，屏幕右下角可以调音量；也可以直接打字告诉我。', mood: 'listening', gestures: [] },
      ]
      var i = (n || 0) % pool.length
      var p = pool[i]
      return {
        text: p.text, mood: p.mood, gestures: p.gestures,
        intent: 'proactive', source: 'proactive', refs: [], quickReplies: [],
      }
    }

    function satisfaction(score, comment, turn) {
      return global.GuideCloud.recordEvent(sessionId, 'satisfaction', {
        score: score, comment: comment || '', turn: turn == null ? turnIndex : turn,
      })
    }

    /* ---------------- 对外 ---------------- */
    return {
      get sessionId() { return sessionId },
      get turnIndex() { return turnIndex },
      get faqs() { return faqs },
      ask: ask,
      ensureFaq: ensureFaq,
      proactiveLine: proactiveLine,
      satisfaction: satisfaction,
      requestTts: requestTts,
      classify: classify,
      retrieve: retrieve,
      reset: function () { turnIndex = 0; unresolvedStreak = 0; history = [] },
    }
  }

  global.GuideDialogue = {
    create: createDialogue,
    classify: classify,
    retrieve: retrieve,
    canon: canon,
    normalize: normalize,
    SYN: SYN,
    INTENT_HINTS: INTENT_HINTS,
  }
})(window)
