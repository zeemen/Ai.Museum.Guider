/**
 * 标准事件六类(§9.2):输入/识别/编排/输出/控制/运维。
 * 本文件定义各事件 payload 类型;事件名即 Envelope.type。
 */
import type { ActionId, AnswerMode, DialogState, EmotionSpec, IntentId, NetMode } from './enums.js';
import type { FaceFramePayload } from './viseme.js';

// ---------- 输入(客户端→服务端) ----------

export interface SessionStartPayload {
  client: 'web-poc' | 'unity' | 'ue5';
  /** 终端能力声明:client_tts=浏览器本地合成;server_audio=接收服务端音频 */
  audio_mode: 'client_tts' | 'server_audio';
  lang: 'zh' | 'en';
}

export interface PresencePayload {
  status: 'enter' | 'leave';
  /** 交互区距离(米),空间门控用 */
  distance_m?: number;
}

export interface TouchInputPayload {
  kind: 'text' | 'quick_button';
  text: string;
}

// ---------- 识别 ----------

export interface AsrPartialPayload {
  text: string;
  /** 客户端侧识别时由客户端上报;服务端 ASR 时由服务端下发 */
  confidence?: number;
}
export interface AsrFinalPayload extends AsrPartialPayload {
  /** asr.final 墙钟,SLO 测量锚点(R2) */
  final_ts_ms: number;
}

// ---------- 编排(服务端→客户端 or 内部) ----------

export interface IntentResolvedPayload {
  intent: IntentId;
  entity_ids: string[];
  fastlane_hit: boolean;
}

export interface AnswerPlanPayload {
  answer_mode: AnswerMode;
  speech_text: string;
  knowledge_refs: string[];
  emotion: EmotionSpec;
  suggested_next?: string;
  interruptible: boolean;
}

// ---------- 输出 ----------

export interface SpeechChunkPayload {
  /** 分句序号 */
  sentence_index: number;
  text: string;
  /** client_tts:客户端本地合成;audio_b64 仅 PoC 调试(生产禁 Base64,§9.3) */
  mode: 'client_tts' | 'audio_b64';
  audio_b64?: string;
  /** 预计时长,客户端排程与垫话判定用 */
  est_duration_ms: number;
  /** 本句相对本轮 T0 的起始 PTS */
  pts_ms: number;
  is_last: boolean;
  /** TTS 声学参数(六情绪声学表) */
  prosody?: { rate: number; pitch: number };
}

export type FaceFrameEvent = FaceFramePayload;

/** 按句批量下发的口型帧(PoC 控制面 JSON;正式走媒体面二进制逐帧) */
export interface FaceFrameBatchPayload {
  sentence_index: number;
  frames: FaceFramePayload[];
}

/** 客户端播报进度回执:服务端以此驱动状态机与 T5 打点 */
export interface SpeechProgressPayload {
  sentence_index: number;
  event: 'started' | 'ended';
  /** 首句 started 时的墙钟,用于 T5(声卡首播)打点 */
  ts_ms: number;
  /** ended 且为整轮最后一句时置 true,驱动状态机回 LISTENING */
  is_last?: boolean;
}

export interface EmotionSetPayload extends EmotionSpec {}

export interface ActionCmdPayload {
  action: ActionId;
  /** 语义锚点:相对本轮 T0 的触发时刻 */
  anchor_pts_ms: number;
  /** 指向目标(屏幕/展区),渲染端做视线与 IK */
  target?: string;
  hold_ms?: number;
}

export interface SceneCmdPayload {
  /** 白名单工具产生的场景指令 */
  cmd: 'show_map' | 'highlight_zone' | 'show_exhibit_card' | 'show_route' | 'play_media' | 'show_schedule' | 'staff_called' | 'clear';
  args: Record<string, unknown>;
  /** 工具调用 id,客户端执行后回 tool.result 带回 */
  tool_call_id?: string;
}

export interface SubtitleChunkPayload {
  text: string;
  sentence_index: number;
  is_last: boolean;
}

export interface FillerPlayPayload {
  /** 垫话层级 L1 微/L2 短语/L3 整句/L4 兜底 */
  level: 1 | 2 | 3 | 4;
  text: string;
}

// ---------- 控制 ----------

export interface StateChangedPayload {
  from: DialogState;
  to: DialogState;
  reason: string;
}

export interface InterruptPayload {
  source: 'acoustic' | 'semantic' | 'touch' | 'spatial';
  /** 命中的高优先打断词(语义门控 R6) */
  hot_word?: string;
}

export interface FlushPayload {
  /** 失效代次:客户端必须丢弃该代次全部残留数据 */
  invalidated_generation_id: string;
}

export interface ToolRequestPayload {
  tool_call_id: string;
  name: string;
  args: Record<string, unknown>;
}
export interface ToolResultPayload {
  tool_call_id: string;
  ok: boolean;
  error?: string;
}

// ---------- 运维 ----------

export interface DegradedChangedPayload {
  net_mode: NetMode;
  detail: string;
}

export interface MetricSamplePayload {
  turn_id: string;
  /** 延迟瀑布 T0–T5(§13) */
  waterfall: Partial<Record<'t0_capture' | 't1_asr_final' | 't2_retrieval' | 't3_llm_first' | 't4_tts_first' | 't5_first_audio', number>>;
  answer_mode?: AnswerMode;
  intent?: IntentId;
}

export interface ErrorPayload {
  code: string;
  message: string;
}

/** 事件名 → payload 类型速查(编译期约束用) */
export interface EventMap {
  'session.start': SessionStartPayload;
  'presence.changed': PresencePayload;
  'touch.input': TouchInputPayload;
  'asr.partial': AsrPartialPayload;
  'asr.final': AsrFinalPayload;
  'intent.resolved': IntentResolvedPayload;
  'answer.plan': AnswerPlanPayload;
  'speech.chunk': SpeechChunkPayload;
  'speech.progress': SpeechProgressPayload;
  'face.frame': FaceFramePayload;
  'face.frames': FaceFrameBatchPayload;
  'emotion.set': EmotionSetPayload;
  'action.cmd': ActionCmdPayload;
  'scene.cmd': SceneCmdPayload;
  'subtitle.chunk': SubtitleChunkPayload;
  'filler.play': FillerPlayPayload;
  'state.changed': StateChangedPayload;
  interrupt: InterruptPayload;
  flush: FlushPayload;
  'tool.request': ToolRequestPayload;
  'tool.result': ToolResultPayload;
  'degraded.changed': DegradedChangedPayload;
  'metric.sample': MetricSamplePayload;
  error: ErrorPayload;
  heartbeat: { ts: number };
}
