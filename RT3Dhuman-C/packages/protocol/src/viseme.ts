/**
 * 12 类中文 Viseme(韵母主导)→ 52 组 ARKit BlendShape 映射(R3, 技术说明 V1.0 §3)。
 * 协议统一为归一化 FaceFrame;写实档由 A2F 生成同构帧,本表恒为全系统故障回退链。
 */

export const VISEME_CLASSES = [
  'SIL', // 静默/闭唇
  'A', //  a/ia/ua 大张口
  'O', //  o/uo/ao 圆唇
  'E', //  e/er 半开展唇
  'I', //  i/yi 扁唇
  'U', //  u/wu 突唇
  'V', //  ü/yu 撮口
  'BPM', // b/p/m 闭唇爆破
  'FV', // f 唇齿
  'DTNL', // d/t/n/l 舌尖
  'GKH', // g/k/h 舌根
  'ZH', // zh/ch/sh/r/z/c/s/j/q/x 齿擦
] as const;
export type VisemeClass = (typeof VISEME_CLASSES)[number];

/** 单个音素时间片(TTS 前端/对齐器输出) */
export interface VisemeEvent {
  viseme: VisemeClass;
  start_ms: number;
  end_ms: number;
  /** 0..1 能量,驱动 jawOpen 缩放 */
  energy?: number;
}

/** ARKit 52 BlendShape 名(渲染端按名寻址;缺失通道忽略即可跨资产档兼容) */
export const ARKIT_BS = [
  'eyeBlinkLeft','eyeLookDownLeft','eyeLookInLeft','eyeLookOutLeft','eyeLookUpLeft','eyeSquintLeft','eyeWideLeft',
  'eyeBlinkRight','eyeLookDownRight','eyeLookInRight','eyeLookOutRight','eyeLookUpRight','eyeSquintRight','eyeWideRight',
  'jawForward','jawLeft','jawRight','jawOpen',
  'mouthClose','mouthFunnel','mouthPucker','mouthLeft','mouthRight',
  'mouthSmileLeft','mouthSmileRight','mouthFrownLeft','mouthFrownRight',
  'mouthDimpleLeft','mouthDimpleRight','mouthStretchLeft','mouthStretchRight',
  'mouthRollLower','mouthRollUpper','mouthShrugLower','mouthShrugUpper',
  'mouthPressLeft','mouthPressRight','mouthLowerDownLeft','mouthLowerDownRight',
  'mouthUpperUpLeft','mouthUpperUpRight',
  'browDownLeft','browDownRight','browInnerUp','browOuterUpLeft','browOuterUpRight',
  'cheekPuff','cheekSquintLeft','cheekSquintRight',
  'noseSneerLeft','noseSneerRight','tongueOut',
] as const;

export type BlendShapeName = (typeof ARKIT_BS)[number];
export type BSWeights = Partial<Record<BlendShapeName, number>>;

/** 12 类 Viseme → 口型通道权重(口型层独占 jaw/mouth 通道组,§7.1) */
export const VISEME_TO_BS: Record<VisemeClass, BSWeights> = {
  SIL: { jawOpen: 0.02, mouthClose: 0.15 },
  A: { jawOpen: 0.85, mouthLowerDownLeft: 0.3, mouthLowerDownRight: 0.3, mouthUpperUpLeft: 0.25, mouthUpperUpRight: 0.25 },
  O: { jawOpen: 0.5, mouthFunnel: 0.7, mouthPucker: 0.35 },
  E: { jawOpen: 0.4, mouthStretchLeft: 0.3, mouthStretchRight: 0.3 },
  I: { jawOpen: 0.18, mouthSmileLeft: 0.35, mouthSmileRight: 0.35, mouthStretchLeft: 0.4, mouthStretchRight: 0.4 },
  U: { jawOpen: 0.22, mouthPucker: 0.8, mouthFunnel: 0.4 },
  V: { jawOpen: 0.15, mouthPucker: 0.9, mouthFunnel: 0.25 },
  BPM: { jawOpen: 0.04, mouthClose: 0.9, mouthPressLeft: 0.5, mouthPressRight: 0.5 },
  FV: { jawOpen: 0.12, mouthLowerDownLeft: 0.2, mouthLowerDownRight: 0.2, mouthRollLower: 0.6 },
  DTNL: { jawOpen: 0.25, mouthStretchLeft: 0.15, mouthStretchRight: 0.15 },
  GKH: { jawOpen: 0.35 },
  ZH: { jawOpen: 0.15, mouthFunnel: 0.3, mouthStretchLeft: 0.2, mouthStretchRight: 0.2 },
};

/** 平滑规则(技术说明 V1.0 §3):60–100ms 余弦插值;与 mouthSmile 混合 ×0.8 衰减 */
export const VISEME_SMOOTHING = {
  transition_ms: 80,
  smile_coexist_decay: 0.8,
  /** jawOpen 按音素能量缩放范围 */
  jaw_energy_scale: [0.6, 1.0] as const,
};

/** FaceFrame:媒体面高频帧(PoC 走 JSON,生产走二进制) */
export interface FaceFramePayload {
  /** 相对本轮 T0 的显示时戳 */
  pts_ms: number;
  /** 52BS 稀疏权重,未列通道视为 0 */
  bs: BSWeights;
}

/** 六情绪 → 表情层通道(不占用口型独占通道;渲染端做通道 Mask 融合) */
export const EMOTION_TO_BS: Record<string, BSWeights> = {
  neutral: {},
  happy: { mouthSmileLeft: 0.55, mouthSmileRight: 0.55, cheekSquintLeft: 0.3, cheekSquintRight: 0.3, eyeSquintLeft: 0.2, eyeSquintRight: 0.2 },
  curious: { browInnerUp: 0.5, browOuterUpLeft: 0.4, browOuterUpRight: 0.4, eyeWideLeft: 0.3, eyeWideRight: 0.3 },
  thinking: { browDownLeft: 0.3, browDownRight: 0.3, browInnerUp: 0.25, eyeLookUpLeft: 0.2, eyeLookUpRight: 0.2 },
  sorry: { browInnerUp: 0.6, mouthFrownLeft: 0.3, mouthFrownRight: 0.3, browDownLeft: 0.1, browDownRight: 0.1 },
  welcome: { mouthSmileLeft: 0.65, mouthSmileRight: 0.65, browOuterUpLeft: 0.25, browOuterUpRight: 0.25, eyeWideLeft: 0.15, eyeWideRight: 0.15 },
};
