/** 边缘服务配置:一切阈值集中于此,禁止散落魔法数字 */
export const CONFIG = {
  port: Number(process.env.PORT ?? 8080),

  /** 预生成快道相似度短路阈值(§5.2:≥0.85 短路秒播) */
  fastlaneThreshold: 0.85,
  /** 检索融合分数下限:低于则宁可拒答/澄清(事实锚定规则) */
  retrievalMinScore: 0.3,
  /** 混合检索 top_k 与重排保留数 */
  retrievalTopK: 8,
  rerankKeep: 3,

  /** 分句:首句 ≤20 字,后续 8–24 字按标点切(§3.1) */
  firstSentenceMaxChars: 20,
  sentenceMaxChars: 24,

  /** 垫话调度(THINKING 态禁止发呆>1s) */
  fillerL1DelayMs: 900,
  fillerL2DelayMs: 2500,
  fillerL4DelayMs: 6000,

  /** FaceFrame 推送帧率(PoC 30fps;正式 60fps 走二进制面) */
  faceFrameFps: 30,
  /** 客户端 Jitter Buffer 建议值(§3.1 ④) */
  jitterBufferMs: 150,

  /** MockTTS 估算语速:中文字/秒(用于无真实 TTS 时的时间轴) */
  mockTtsCharsPerSec: 4.2,

  /** 会话空闲超时(离开交互区/无输入) */
  sessionIdleTimeoutMs: 120_000,

  /** LLM 适配(OpenAI 兼容;默认 DashScope Qwen) */
  llm: {
    apiKey: process.env.DASHSCOPE_API_KEY ?? process.env.LLM_API_KEY ?? '',
    baseUrl: process.env.LLM_BASE_URL ?? 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: process.env.LLM_MODEL ?? 'qwen-plus',
    timeoutMs: 8000,
    maxTokens: 320,
  },
} as const;
