/**
 * 标准枚举 —— 对应《技术说明书 V2.0》附录 A。
 * 任何模块不得私自扩展枚举值；新增需走协议版本升级(§9.3)。
 */

export const SCHEMA_VERSION = '1.0';

/** 对话状态机：12 态基线 + acting/error 附加态(§4.4) */
export const DIALOG_STATES = [
  'BOOT',
  'IDLE',
  'ATTRACT',
  'GREETING',
  'LISTENING',
  'THINKING',
  'SPEAKING_QA',
  'TOUR',
  'ACTING',
  'INTERRUPTED',
  'FAREWELL',
  'DEGRADED',
  'OFFLINE',
] as const;
export type DialogState = (typeof DIALOG_STATES)[number];

/** 六类情绪(R5)：serious 并入 neutral 用强度表达 */
export const EMOTIONS = ['neutral', 'happy', 'curious', 'thinking', 'sorry', 'welcome'] as const;
export type EmotionId = (typeof EMOTIONS)[number];

export interface EmotionSpec {
  id: EmotionId;
  /** 0..1 强度 */
  intensity: number;
  /** 淡入毫秒 */
  fade_ms?: number;
}

/** answer_mode 与黄金集 Schema 同源(§5.1) */
export const ANSWER_MODES = ['rag', 'pregen', 'refuse', 'route', 'clarify'] as const;
export type AnswerMode = (typeof ANSWER_MODES)[number];

/** 九类意图路由(§1.3) */
export const INTENTS = [
  'greeting_chitchat',
  'exhibit_fact',
  'related_story',
  'service_facility',
  'route_plan',
  'media_control',
  'out_of_scope',
  'human_service',
  'overview',
] as const;
export type IntentId = (typeof INTENTS)[number];

/** 动作库 v1：15 语义动作 + 3 个性小动作(§7.2)，渲染端按 id 播放 */
export const ACTIONS = [
  'idle_breath',
  'listen_lean',
  'nod_affirm',
  'open_palm',
  'point_left',
  'point_right',
  'point_screen',
  'invite_screen',
  'wave_welcome',
  'wave_farewell',
  'think_chin',
  'bow_slight',
  'sorry_hand',
  'emphasize_beat',
  'speech_to_listening',
  // 个性小动作
  'quirk_tilt',
  'quirk_hands_back',
  'quirk_bounce',
] as const;
export type ActionId = (typeof ACTIONS)[number];

/** 网络/降级模式 */
export const NET_MODES = { ONLINE: 0, WEAK: 1, OFFLINE: 2 } as const;
export type NetMode = (typeof NET_MODES)[keyof typeof NET_MODES];

/** 人声状态 */
export type HumanStatus = 'silent' | 'speaking' | 'endpoint';
