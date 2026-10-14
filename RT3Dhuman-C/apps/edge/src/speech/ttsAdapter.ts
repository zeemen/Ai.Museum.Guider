/**
 * TTS 适配层(§2.2 Speech Service):模型本地/云端可替换。
 * PoC 默认 MockTts:不产真实音频,只产 Viseme 时间轴 + 估算时长,
 * 由终端用本地合成兜底发声;正式部署替换为 CosyVoice/商用流式 TTS,
 * 输出音频分块 + 音素时间戳,接口不变。
 */
import type { EmotionId, VisemeClass, VisemeEvent } from '@rt3d/protocol';
import { pinyin } from 'pinyin-pro';
import { CONFIG } from '../config.js';

export interface TtsRequest {
  text: string;
  emotion: EmotionId;
}

export interface TtsResult {
  mode: 'client_tts' | 'audio_b64';
  est_duration_ms: number;
  visemes: VisemeEvent[];
  audio_b64?: string;
  prosody: { rate: number; pitch: number };
}

export interface TtsAdapter {
  synthesize(req: TtsRequest): Promise<TtsResult>;
}

/** 六情感声学参数表(TTS 管线规范精简版) */
export const EMOTION_PROSODY: Record<EmotionId, { rate: number; pitch: number }> = {
  neutral: { rate: 1.0, pitch: 1.0 },
  happy: { rate: 1.06, pitch: 1.1 },
  curious: { rate: 1.02, pitch: 1.06 },
  thinking: { rate: 0.94, pitch: 0.98 },
  sorry: { rate: 0.92, pitch: 0.95 },
  welcome: { rate: 1.0, pitch: 1.08 },
};

const INITIALS: Array<[string, VisemeClass]> = [
  ['zh', 'ZH'], ['ch', 'ZH'], ['sh', 'ZH'],
  ['b', 'BPM'], ['p', 'BPM'], ['m', 'BPM'],
  ['f', 'FV'],
  ['d', 'DTNL'], ['t', 'DTNL'], ['n', 'DTNL'], ['l', 'DTNL'],
  ['g', 'GKH'], ['k', 'GKH'], ['h', 'GKH'],
  ['j', 'ZH'], ['q', 'ZH'], ['x', 'ZH'],
  ['r', 'ZH'], ['z', 'ZH'], ['c', 'ZH'], ['s', 'ZH'],
];

/** 韵母主导的 12 类归类(技术说明 V1.0 §3) */
export function finalToViseme(final: string): VisemeClass {
  if (final.includes('ü') || final.includes('v')) return 'V';
  if (final.includes('a')) return 'A';
  if (final.includes('o')) return 'O';
  if (final.includes('e')) return 'E';
  if (final.includes('u')) return 'U';
  if (final.includes('i')) return 'I';
  return 'E';
}

export function pinyinToVisemes(py: string): { initial: VisemeClass | null; final: VisemeClass } {
  const p = py.toLowerCase();
  for (const [prefix, viseme] of INITIALS) {
    if (p.startsWith(prefix)) {
      return { initial: viseme, final: finalToViseme(p.slice(prefix.length) || 'e') };
    }
  }
  // 零声母(a/o/e/y/w 开头)
  const stripped = p.replace(/^[yw]/, 'i');
  return { initial: null, final: finalToViseme(stripped) };
}

const PAUSE_CHARS = /[,。!?、;::,.!?;\s]/;

/** 由文本估算 Viseme 时间轴(真实 TTS 返回精确音素时间戳后本函数弃用) */
export function estimateVisemeTimeline(text: string, rate: number): { visemes: VisemeEvent[]; duration_ms: number } {
  const charMs = 1000 / (CONFIG.mockTtsCharsPerSec * rate);
  const visemes: VisemeEvent[] = [];
  let t = 0;
  const pys = pinyin(text, { toneType: 'none', type: 'array', nonZh: 'consecutive' });
  const chars = [...text];
  // pinyin-pro 的数组与字符可能不完全对齐;按拼音数组驱动,非中文段按停顿/字母处理
  for (let i = 0; i < pys.length; i++) {
    const py = pys[i];
    const isPause = PAUSE_CHARS.test(py) || PAUSE_CHARS.test(chars[Math.min(i, chars.length - 1)] ?? '');
    if (isPause) {
      visemes.push({ viseme: 'SIL', start_ms: t, end_ms: t + charMs * 0.6 });
      t += charMs * 0.6;
      continue;
    }
    if (!/^[a-zü]+$/i.test(py)) {
      // 数字/英文等:粗略按 E 口型
      visemes.push({ viseme: 'E', start_ms: t, end_ms: t + charMs, energy: 0.5 });
      t += charMs;
      continue;
    }
    const { initial, final } = pinyinToVisemes(py);
    if (initial) {
      const initMs = charMs * 0.3;
      visemes.push({ viseme: initial, start_ms: t, end_ms: t + initMs, energy: 0.6 });
      visemes.push({ viseme: final, start_ms: t + initMs, end_ms: t + charMs, energy: 0.9 });
    } else {
      visemes.push({ viseme: final, start_ms: t, end_ms: t + charMs, energy: 0.9 });
    }
    t += charMs;
  }
  // 句尾归位
  visemes.push({ viseme: 'SIL', start_ms: t, end_ms: t + 120 });
  t += 120;
  return { visemes, duration_ms: Math.round(t) };
}

export class MockTts implements TtsAdapter {
  async synthesize(req: TtsRequest): Promise<TtsResult> {
    const prosody = EMOTION_PROSODY[req.emotion] ?? EMOTION_PROSODY.neutral;
    const { visemes, duration_ms } = estimateVisemeTimeline(req.text, prosody.rate);
    return { mode: 'client_tts', est_duration_ms: duration_ms, visemes, prosody };
  }
}

/** 工厂:后续接 CosyVoice/商用 TTS 时按环境变量切换 */
export function createTts(): TtsAdapter {
  return new MockTts();
}
