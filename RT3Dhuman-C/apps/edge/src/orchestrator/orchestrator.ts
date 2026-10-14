/**
 * 对话编排器(§2.2 Dialog Orchestrator + §4 会话/轮次/打断)。
 * 每个 WS 连接一个实例。核心纪律:
 * - 六步在线检索顺序:安全短路→FAQ快道→实体直连→混合检索→受约束生成→输出审核
 * - 打断为原子操作(§4.3),generation_id 代次失效
 * - THINKING 态垫话调度,禁止发呆 >1s
 * - LLM 永远不逐帧控制角色,只产语义与情绪
 */
import { randomUUID } from 'node:crypto';
import {
  type AnswerMode,
  type DialogState,
  type EmotionId,
  type Envelope,
  type IntentId,
  type SceneCmdPayload,
  createEnvelopeFactory,
} from '@rt3d/protocol';
import { CONFIG } from '../config.js';
import type { Exhibit, KnowledgeBase, ServicePoint } from '../knowledge/loader.js';
import { matchEntity, matchFastlane, type Retriever, type ScoredChunk } from '../knowledge/retrieval.js';
import { planRoute } from '../knowledge/routeEngine.js';
import type { LlmAdapter } from '../llm/llmAdapter.js';
import type { MetricsStore, TurnTrace } from '../metrics/metrics.js';
import { bakeFaceFrames } from '../perform/faceDriver.js';
import { TurnDirector } from '../perform/performanceDirector.js';
import { normalizeForTts, splitSentences, StreamingSplitter } from '../speech/sentenceSplitter.js';
import type { TtsAdapter } from '../speech/ttsAdapter.js';
import { ToolGateway } from '../tools/toolGateway.js';
import { routeIntent } from './intentRouter.js';

export interface OrchestratorDeps {
  kb: KnowledgeBase;
  retriever: Retriever;
  tts: TtsAdapter;
  llm: LlmAdapter;
  metrics: MetricsStore;
  send: (env: Envelope) => void;
}

interface TurnContext {
  turn_id: string;
  generation_id: string;
  trace_id: string;
  abort: AbortController;
  make: ReturnType<typeof createEnvelopeFactory>;
  trace: TurnTrace;
  fillerTimers: NodeJS.Timeout[];
  completionTimer?: NodeJS.Timeout;
  firstChunkSent: boolean;
  ptsCursor: number;
}

const SHORT_FEEDBACK = new Set(['嗯', '啊', '哦', '对', '好', '好的', '嗯嗯', '是', '对的', 'ok', 'OK']);
const INTER_SENTENCE_GAP_MS = 180;
const SPEAK_END_FALLBACK_MS = 3000;

export class Orchestrator {
  readonly sessionId = `sess-${randomUUID().slice(0, 8)}`;
  private state: DialogState = 'BOOT';
  private turnCounter = 0;
  private genCounter = 0;
  private turn: TurnContext | null = null;
  private tools: ToolGateway;
  /** 实体栈(指代消解,栈深≤3,§5.2) */
  private entityStack: string[] = [];
  private present = false;
  private closed = false;

  constructor(private deps: OrchestratorDeps) {
    this.tools = new ToolGateway(deps.kb);
  }

  // ---------- 基础设施 ----------

  private sessionMake(type: string, payload: unknown): Envelope {
    const make = createEnvelopeFactory({
      session_id: this.sessionId,
      turn_id: this.turn?.turn_id ?? 'turn-0',
      generation_id: this.turn?.generation_id ?? `gen-${this.genCounter}`,
      trace_id: this.turn?.trace_id ?? '',
    });
    return make(type, payload);
  }

  private emit(type: string, payload: unknown, pts_ms = 0): void {
    if (this.closed) return;
    if (this.turn) {
      this.deps.send(this.turn.make(type, payload, pts_ms));
    } else {
      this.deps.send(this.sessionMake(type, payload));
    }
  }

  private setState(to: DialogState, reason: string): void {
    if (this.state === to) return;
    const from = this.state;
    this.state = to;
    this.emit('state.changed', { from, to, reason });
  }

  getState(): DialogState {
    return this.state;
  }

  // ---------- 会话入口 ----------

  handleEvent(env: Envelope): void {
    const payload = env.payload as Record<string, unknown>;
    switch (env.type) {
      case 'session.start':
        this.setState('IDLE', 'session started');
        break;
      case 'presence.changed':
        if (payload.status === 'enter') this.onPresenceEnter();
        else this.onPresenceLeave();
        break;
      case 'asr.partial':
        this.onAsrPartial(String(payload.text ?? ''));
        break;
      case 'asr.final':
        this.onQuery(String(payload.text ?? ''), Date.now());
        break;
      case 'touch.input':
        this.onQuery(String(payload.text ?? ''), Date.now());
        break;
      case 'interrupt':
        this.interrupt(String(payload.source ?? 'acoustic'));
        break;
      case 'speech.progress':
        this.onSpeechProgress(payload);
        break;
      case 'tool.result':
        this.tools.onToolResult(String(payload.tool_call_id ?? ''), Boolean(payload.ok));
        break;
      case 'heartbeat':
        this.emit('heartbeat', { ts: Date.now() });
        break;
      default:
        break;
    }
  }

  dispose(): void {
    this.closed = true;
    this.cancelTurn('connection closed');
  }

  // ---------- 存在与状态 ----------

  private onPresenceEnter(): void {
    this.present = true;
    if (['GREETING', 'LISTENING', 'THINKING', 'SPEAKING_QA'].includes(this.state)) return;
    this.setState('GREETING', 'visitor entered interaction zone');
    const greeting = pick(this.deps.kb.persona.greetings);
    void this.runScriptedTurn(greeting, 'welcome', 'pregen', 'greeting_chitchat', [
      { cmd: 'show_map', args: {} },
    ]);
  }

  private onPresenceLeave(): void {
    this.present = false;
    this.cancelTurn('visitor left');
    this.entityStack = [];
    this.setState('FAREWELL', 'visitor left interaction zone');
    void this.runScriptedTurn(pick(this.deps.kb.persona.farewells), 'happy', 'pregen', 'greeting_chitchat', [
      { cmd: 'clear', args: {} },
    ]).then(() => {
      // 离开即清 context 回待机(§1.3 旅程第七步)
      if (!this.present) this.setState('IDLE', 'farewell finished, context cleared');
    });
  }

  private onSpeechProgress(payload: Record<string, unknown>): void {
    if (!this.turn) return;
    if (payload.event === 'started' && payload.sentence_index === 0) {
      // T5:声卡首播(SLO 测量锚点,R2)
      if (this.turn.trace.t5_first_audio === undefined) {
        this.turn.trace.t5_first_audio = Number(payload.ts_ms) || Date.now();
      }
    }
    if (payload.event === 'ended' && payload.is_last === true) {
      this.finishSpeaking('client reported speech end');
    }
  }

  private finishSpeaking(reason: string): void {
    if (this.turn?.completionTimer) clearTimeout(this.turn.completionTimer);
    if (this.state === 'SPEAKING_QA' || this.state === 'ACTING') {
      this.setState('LISTENING', reason);
    }
  }

  // ---------- 打断(§4.3 原子操作) ----------

  private onAsrPartial(text: string): void {
    if (this.state !== 'SPEAKING_QA' && this.state !== 'THINKING') return;
    // 语义门控:高优先打断词 partial 命中即触发(R6)
    if (this.deps.kb.persona.hot_interrupt_words.some((w) => text.includes(w))) {
      this.interrupt('semantic', text);
    }
  }

  interrupt(source: string, hotWord?: string): void {
    if (!['SPEAKING_QA', 'THINKING', 'ACTING', 'TOUR'].includes(this.state)) return;
    const turn = this.turn;
    if (!turn) return;
    // 语义门控:极短反馈不构成强打断——由 onQuery 侧过滤,这里 acoustic 源直接生效
    const invalidated = turn.generation_id;
    turn.abort.abort();
    for (const t of turn.fillerTimers) clearTimeout(t);
    if (turn.completionTimer) clearTimeout(turn.completionTimer);
    turn.trace.interrupted = true;
    this.genCounter++;
    this.turn = null;
    this.setState('INTERRUPTED', `interrupt by ${source}${hotWord ? `:${hotWord}` : ''}`);
    // flush:客户端清声卡 buffer/口型队列/动作队列,旧代次数据一律丢弃
    this.emit('flush', { invalidated_generation_id: invalidated });
    this.setState('LISTENING', 'ready after interrupt');
  }

  private cancelTurn(reason: string): void {
    if (!this.turn) return;
    const invalidated = this.turn.generation_id;
    this.turn.abort.abort();
    for (const t of this.turn.fillerTimers) clearTimeout(t);
    if (this.turn.completionTimer) clearTimeout(this.turn.completionTimer);
    this.genCounter++;
    this.turn = null;
    this.emit('flush', { invalidated_generation_id: invalidated });
  }

  // ---------- 轮次主流程 ----------

  private onQuery(raw: string, finalTs: number): void {
    const query = raw.trim();
    if (query.length === 0) return;
    // 语义门控:播报中收到极短反馈词 → 视为附和,不打断不开新轮(R6)
    if ((this.state === 'SPEAKING_QA' || this.state === 'ACTING') && SHORT_FEEDBACK.has(query)) return;
    // 播报/思考中来了真实新问题:等价打断 + 新轮
    if (this.turn) this.cancelTurn('barge-in with new query');
    void this.startTurn(query, finalTs);
  }

  private newTurn(query: string | undefined, finalTs: number | undefined): TurnContext {
    this.turnCounter++;
    this.genCounter++;
    const turn_id = `turn-${String(this.turnCounter).padStart(3, '0')}`;
    const generation_id = `gen-${this.turnCounter}-${this.genCounter}`;
    const trace_id = `tr-${randomUUID().slice(0, 12)}`;
    const trace = this.deps.metrics.begin({
      turn_id,
      session_id: this.sessionId,
      trace_id,
      query,
      t1_asr_final: finalTs,
    });
    const ctx: TurnContext = {
      turn_id,
      generation_id,
      trace_id,
      abort: new AbortController(),
      make: createEnvelopeFactory({ session_id: this.sessionId, turn_id, generation_id, trace_id }),
      trace,
      fillerTimers: [],
      firstChunkSent: false,
      ptsCursor: 0,
    };
    this.turn = ctx;
    return ctx;
  }

  private scheduleFillers(ctx: TurnContext): void {
    const { fillers } = this.deps.kb.persona;
    const schedule = (delay: number, level: 1 | 2 | 4, texts: string[]): void => {
      const timer = setTimeout(() => {
        if (this.turn === ctx && !ctx.firstChunkSent) {
          this.emit('filler.play', { level, text: pick(texts) });
        }
      }, delay);
      ctx.fillerTimers.push(timer);
    };
    schedule(CONFIG.fillerL1DelayMs, 1, fillers.l1);
    schedule(CONFIG.fillerL2DelayMs, 2, fillers.l2);
    schedule(CONFIG.fillerL4DelayMs, 4, fillers.l4);
  }

  private async startTurn(query: string, finalTs: number): Promise<void> {
    const ctx = this.newTurn(query, finalTs);
    this.setState('THINKING', `query: ${query.slice(0, 30)}`);
    this.scheduleFillers(ctx);

    try {
      // ① 安全越界短路
      if (this.deps.kb.persona.sensitive_words.some((w) => query.includes(w))) {
        await this.answerWithText(ctx, pick(this.deps.kb.persona.refuse_templates), 'sorry', 'refuse', 'out_of_scope', []);
        return;
      }

      // ② FAQ 预生成快道(≥阈值短路秒播)
      const fast = matchFastlane(query, this.deps.kb.faqs, CONFIG.fastlaneThreshold);
      ctx.trace.t2_retrieval = Date.now();
      if (fast) {
        const scenes: SceneCmdPayload[] = [];
        if (fast.faq.scene) {
          const validated = this.tools.validate({ name: fast.faq.scene.cmd === 'highlight_zone' ? 'highlight_zone' : fast.faq.scene.cmd === 'show_exhibit_card' ? 'show_exhibit_card' : 'show_museum_map', args: fast.faq.scene.args });
          if (validated) scenes.push(validated.scene);
        }
        await this.answerWithText(ctx, fast.faq.a, 'happy', 'pregen', 'service_facility', fast.faq.refs, scenes);
        return;
      }

      // ③ 意图路由(九类专属通道,查询理解无 LLM)
      const routed = routeIntent(query, this.deps.kb);
      // 指代消解:无实体但含指代词 → 实体栈栈顶
      let entity: Exhibit | null = routed.entityId
        ? (this.deps.kb.exhibits.find((e) => e.id === routed.entityId) ?? null)
        : null;
      if (!entity && /[它这那][个件座尊只]?/.test(query) && this.entityStack.length > 0) {
        entity = this.deps.kb.exhibits.find((e) => e.id === this.entityStack[this.entityStack.length - 1]) ?? null;
      }
      this.emit('intent.resolved', { intent: routed.intent, entity_ids: entity ? [entity.id] : [], fastlane_hit: false });

      switch (routed.intent) {
        case 'greeting_chitchat':
          await this.handleChitchat(ctx, query);
          return;
        case 'human_service':
          await this.handleHumanService(ctx);
          return;
        case 'route_plan': {
          const { route, speech } = planRoute(query, this.deps.kb);
          const validated = this.tools.validate({ name: 'show_route', args: { route_id: route.id } });
          await this.answerWithText(ctx, speech, 'happy', 'route', 'route_plan', [route.id], validated ? [validated.scene] : []);
          return;
        }
        case 'media_control':
          await this.handleMediaControl(ctx, query);
          return;
        case 'service_facility':
          await this.handleService(ctx, query);
          return;
        case 'overview': {
          const kb = this.deps.kb;
          const speech = `${kb.museum.overview}我建议从第一展厅的四羊方尊看起,需要我为您规划一条路线吗?`;
          const validated = this.tools.validate({ name: 'show_museum_map', args: {} });
          await this.answerWithText(ctx, speech, 'welcome', 'rag', 'overview', ['museum#overview'], validated ? [validated.scene] : []);
          return;
        }
        case 'related_story':
        case 'exhibit_fact':
          await this.handleExhibit(ctx, query, routed.intent, entity);
          return;
      }
    } catch (err) {
      if (ctx.abort.signal.aborted) return;
      // 编排异常:降级话术,绝不静默僵死
      this.emit('error', { code: 'ORCH_FAIL', message: String(err) });
      await this.answerWithText(ctx, pick(this.deps.kb.persona.fillers.l4), 'sorry', 'refuse', 'out_of_scope', []).catch(() => {});
    }
  }

  // ---------- 各意图处理 ----------

  private async handleChitchat(ctx: TurnContext, query: string): Promise<void> {
    const p = this.deps.kb.persona;
    let text: string;
    let emotion: EmotionId = 'happy';
    if (/你是谁|你叫什么|介绍一下你/.test(query)) {
      text = `我是${p.persona.name},${p.persona.role}。馆里的展品、路线和服务设施都可以问我!`;
    } else if (/再见|拜拜/.test(query)) {
      text = pick(p.farewells);
    } else if (/谢谢/.test(query)) {
      text = '不客气,能帮到您我很开心!还想了解哪件展品吗?';
    } else {
      text = pick(p.greetings);
      emotion = 'welcome';
    }
    await this.answerWithText(ctx, text, emotion, 'pregen', 'greeting_chitchat', []);
  }

  private async handleHumanService(ctx: TurnContext): Promise<void> {
    const validated = this.tools.validate({ name: 'call_staff', args: {} });
    if (!validated) {
      await this.answerWithText(ctx, '呼叫服务暂时不可用,请直接前往序厅东侧服务台。', 'sorry', 'refuse', 'human_service', []);
      return;
    }
    // 工具 ACK 后才播报"已通知"(禁止假执行,§5.3)
    this.emit('tool.request', { tool_call_id: validated.tool_call_id, name: 'call_staff', args: {} });
    this.emit('scene.cmd', validated.scene);
    const ok = await this.tools.waitAck(validated.tool_call_id);
    if (ctx.abort.signal.aborted) return;
    const text = ok
      ? this.deps.kb.persona.human_service.reply
      : '呼叫没有成功,请您移步序厅东侧服务台,工作人员会帮助您。';
    await this.answerWithText(ctx, text, ok ? 'neutral' : 'sorry', 'route', 'human_service', []);
  }

  private async handleMediaControl(ctx: TurnContext, query: string): Promise<void> {
    if (/地图/.test(query)) {
      const validated = this.tools.validate({ name: 'show_museum_map', args: {} });
      await this.answerWithText(ctx, '好的,全馆地图已经显示在大屏上了。', 'neutral', 'route', 'media_control', [], validated ? [validated.scene] : []);
      return;
    }
    if (/播放|视频|光影/.test(query)) {
      const validated = this.tools.validate({ name: 'play_media', args: { media_id: 'media-silkroad-teaser' } });
      if (validated) {
        await this.answerWithText(ctx, '好的,为您播放丝路光影秀的预告片段。', 'happy', 'route', 'media_control', ['exh-D01'], [validated.scene]);
        return;
      }
    }
    const validated = this.tools.validate({ name: 'clear_screen', args: {} });
    await this.answerWithText(ctx, '好的,大屏已经归位。', 'neutral', 'route', 'media_control', [], validated ? [validated.scene] : []);
  }

  private async handleService(ctx: TurnContext, query: string): Promise<void> {
    // 结构化服务表取值(事实锚定规则④:服务信息不走生成)
    const service = this.matchService(query);
    if (service) {
      const validated = this.tools.validate({ name: 'highlight_zone', args: { service_id: service.id } });
      const floorWord = service.floor === 1 ? '一层' : '二层';
      await this.answerWithText(
        ctx,
        `${service.name}在${floorWord},${service.note}。位置已经在大屏地图上标出来了。`,
        'neutral',
        'rag',
        'service_facility',
        [service.id],
        validated ? [validated.scene] : [],
      );
      return;
    }
    await this.handleRag(ctx, query, 'service_facility');
  }

  private matchService(query: string): ServicePoint | null {
    const typeRules: Array<{ keywords: string[]; type: string }> = [
      { keywords: ['卫生间', '洗手间', '厕所'], type: 'restroom' },
      { keywords: ['寄存', '存包'], type: 'locker' },
      { keywords: ['轮椅', '婴儿车', '服务台', '人工咨询'], type: 'info_desk' },
      { keywords: ['母婴', '哺乳'], type: 'baby_room' },
      { keywords: ['饮水', '喝水', '接水'], type: 'water' },
      { keywords: ['休息'], type: 'rest_area' },
      { keywords: ['电梯', '无障碍'], type: 'elevator' },
      { keywords: ['商店', '文创', '纪念品'], type: 'shop' },
    ];
    for (const rule of typeRules) {
      if (rule.keywords.some((k) => query.includes(k))) {
        const found = this.deps.kb.services.find((s) => s.type === rule.type);
        if (found) return found;
      }
    }
    return null;
  }

  private async handleExhibit(ctx: TurnContext, query: string, intent: IntentId, entity: Exhibit | null): Promise<void> {
    if (entity) {
      this.pushEntity(entity.id);
      const card = this.tools.validate({ name: 'show_exhibit_card', args: { exhibit_id: entity.id } });
      if (intent === 'related_story' && entity.story) {
        await this.answerWithText(ctx, entity.story, 'curious', 'rag', intent, [`${entity.id}#story`], card ? [card.scene] : []);
        return;
      }
      const suggest = entity.story ? '想听听它背后的故事吗?' : '';
      await this.answerWithText(ctx, `${entity.detail}${suggest}`, 'happy', 'rag', intent, [`${entity.id}#detail`], card ? [card.scene] : []);
      return;
    }
    await this.handleRag(ctx, query, intent);
  }

  /** ④ 混合检索 → ⑤ 受约束生成(或检索直答降级) → ⑥ 输出审核 */
  private async handleRag(ctx: TurnContext, query: string, intent: IntentId): Promise<void> {
    const chunks = this.deps.retriever.retrieve(query, CONFIG.retrievalTopK, CONFIG.rerankKeep);
    ctx.trace.t2_retrieval = Date.now();

    // 空检索/低置信强制降级:宁可拒答不硬猜(事实锚定规则②)
    if (chunks.length === 0 || chunks[0].confidence < CONFIG.retrievalMinScore) {
      if (query.length <= 4) {
        const text = this.deps.kb.persona.clarify_templates[1] ?? '您是想问路线、展品,还是服务设施呢?';
        await this.answerWithText(ctx, text, 'curious', 'clarify', intent, []);
      } else {
        await this.answerWithText(ctx, pick(this.deps.kb.persona.no_answer_templates), 'sorry', 'refuse', intent, []);
      }
      return;
    }

    const refs = chunks.map((c) => c.id);
    const scenes = this.scenesForChunks(chunks);

    if (this.deps.llm.available) {
      try {
        await this.answerWithLlm(ctx, query, chunks, intent, refs, scenes);
        return;
      } catch {
        if (ctx.abort.signal.aborted) return;
        // 云端异常 → 边缘检索直答兜底(D3 降级链)
      }
    }
    const top = chunks[0];
    const text = top.source === 'faq' ? top.text : `根据馆里的资料,${top.text}`;
    await this.answerWithText(ctx, text, 'neutral', 'rag', intent, refs, scenes);
  }

  private scenesForChunks(chunks: ScoredChunk[]): SceneCmdPayload[] {
    const top = chunks[0];
    if (!top) return [];
    const exhibitId = top.id.split('#')[0];
    if (top.source === 'exhibit') {
      const validated = this.tools.validate({ name: 'show_exhibit_card', args: { exhibit_id: exhibitId } });
      if (validated) {
        const ex = this.deps.kb.exhibits.find((e) => e.id === exhibitId);
        if (ex) this.pushEntity(ex.id);
        return [validated.scene];
      }
    }
    if (top.source === 'service') {
      const validated = this.tools.validate({ name: 'highlight_zone', args: { service_id: exhibitId } });
      if (validated) return [validated.scene];
    }
    return [];
  }

  private pushEntity(id: string): void {
    const next = [...this.entityStack.filter((e) => e !== id), id];
    this.entityStack = next.slice(-3);
  }

  // ---------- 说话管线(全流式) ----------

  private async answerWithLlm(
    ctx: TurnContext,
    query: string,
    chunks: ScoredChunk[],
    intent: IntentId,
    refs: string[],
    scenes: SceneCmdPayload[],
  ): Promise<void> {
    const { stream, emotion } = this.deps.llm.generate(query, chunks, ctx.abort.signal);
    const splitter = new StreamingSplitter();
    const sentences: string[] = [];
    let director: TurnDirector | null = null;
    let emotionId: EmotionId = 'neutral';
    let announced = false;

    const speakOne = async (s: string, isLast: boolean): Promise<void> => {
      if (!announced) {
        emotionId = await Promise.race([emotion, delay(300).then(() => 'neutral' as EmotionId)]);
        ctx.trace.t3_llm_first = ctx.trace.t3_llm_first ?? Date.now();
        this.announcePlan(ctx, 'rag', intent, refs, emotionId, scenes);
        director = new TurnDirector(emotionId);
        announced = true;
      }
      await this.speakSentence(ctx, s, sentences.length, emotionId, director!, isLast);
      sentences.push(s);
    };

    let pending: string | null = null;
    for await (const delta of stream) {
      if (ctx.abort.signal.aborted) return;
      for (const s of splitter.push(delta)) {
        if (pending !== null) await speakOne(pending, false);
        pending = s;
      }
    }
    for (const s of splitter.flush()) {
      if (pending !== null) await speakOne(pending, false);
      pending = s;
    }
    if (pending !== null) await speakOne(pending, true);
    this.armCompletion(ctx);
  }

  private async runScriptedTurn(
    text: string,
    emotion: EmotionId,
    mode: AnswerMode,
    intent: IntentId,
    scenes: SceneCmdPayload[],
  ): Promise<void> {
    const ctx = this.newTurn(undefined, undefined);
    await this.answerWithText(ctx, text, emotion, mode, intent, [], scenes);
  }

  private async answerWithText(
    ctx: TurnContext,
    text: string,
    emotion: EmotionId,
    mode: AnswerMode,
    intent: IntentId,
    refs: string[],
    scenes: SceneCmdPayload[] = [],
  ): Promise<void> {
    const sentences = splitSentences(normalizeForTts(text));
    if (sentences.length === 0) return;
    this.announcePlan(ctx, mode, intent, refs, emotion, scenes, text);
    const director = new TurnDirector(emotion);
    for (let i = 0; i < sentences.length; i++) {
      if (ctx.abort.signal.aborted) return;
      await this.speakSentence(ctx, sentences[i], i, emotion, director, i === sentences.length - 1);
    }
    this.armCompletion(ctx);
  }

  private announcePlan(
    ctx: TurnContext,
    mode: AnswerMode,
    intent: IntentId,
    refs: string[],
    emotion: EmotionId,
    scenes: SceneCmdPayload[],
    fullText?: string,
  ): void {
    ctx.trace.answer_mode = mode;
    ctx.trace.intent = intent;
    this.emit('answer.plan', {
      answer_mode: mode,
      speech_text: fullText ?? '',
      knowledge_refs: refs,
      emotion: { id: emotion, intensity: 0.6, fade_ms: 300 },
      interruptible: true,
    });
    this.emit('emotion.set', { id: emotion, intensity: 0.6, fade_ms: 300 });
    for (const scene of scenes) this.emit('scene.cmd', scene);
    this.setState('SPEAKING_QA', 'answer ready');
  }

  private async speakSentence(
    ctx: TurnContext,
    text: string,
    index: number,
    emotion: EmotionId,
    director: TurnDirector,
    isLast: boolean,
  ): Promise<void> {
    const tts = await this.deps.tts.synthesize({ text, emotion });
    if (ctx.abort.signal.aborted) return;
    if (!ctx.firstChunkSent) {
      ctx.firstChunkSent = true;
      ctx.trace.t4_tts_first = Date.now();
      for (const t of ctx.fillerTimers) clearTimeout(t);
    }
    const pts = ctx.ptsCursor;
    this.emit(
      'speech.chunk',
      {
        sentence_index: index,
        text,
        mode: tts.mode,
        audio_b64: tts.audio_b64,
        est_duration_ms: tts.est_duration_ms,
        pts_ms: pts,
        is_last: isLast,
        prosody: tts.prosody,
      },
      pts,
    );
    this.emit('subtitle.chunk', { text, sentence_index: index, is_last: isLast }, pts);
    this.emit('face.frames', { sentence_index: index, frames: bakeFaceFrames(tts.visemes, pts) }, pts);
    for (const action of director.onSentence({ text, pts_ms: pts, duration_ms: tts.est_duration_ms })) {
      this.emit('action.cmd', action, action.anchor_pts_ms);
    }
    ctx.ptsCursor = pts + tts.est_duration_ms + INTER_SENTENCE_GAP_MS;
  }

  /** 兜底完成定时器:客户端回执丢失也不允许状态卡死 */
  private armCompletion(ctx: TurnContext): void {
    ctx.completionTimer = setTimeout(() => {
      if (this.turn === ctx) this.finishSpeaking('speech end fallback timer');
    }, ctx.ptsCursor + SPEAK_END_FALLBACK_MS);
    this.emit('metric.sample', {
      turn_id: ctx.turn_id,
      waterfall: {
        t1_asr_final: ctx.trace.t1_asr_final,
        t2_retrieval: ctx.trace.t2_retrieval,
        t3_llm_first: ctx.trace.t3_llm_first,
        t4_tts_first: ctx.trace.t4_tts_first,
      },
      answer_mode: ctx.trace.answer_mode,
      intent: ctx.trace.intent,
    });
  }
}

function pick<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function delay(ms: number): Promise<void> {
  return new Promise((res) => setTimeout(res, ms));
}
