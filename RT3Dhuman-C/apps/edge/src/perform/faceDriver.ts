/**
 * Face Driver(§2.2):Viseme 时间轴 → 归一化 FaceFrame(52BS)帧序列。
 * 卡通档生产路径(R3);写实档换 A2F 输出同构帧,协议不变。
 * 平滑:相邻 Viseme 60–100ms 余弦插值;与 mouthSmile 共存 ×0.8 衰减(表情层在渲染端叠加)。
 */
import {
  type BSWeights,
  type FaceFramePayload,
  type VisemeEvent,
  VISEME_SMOOTHING,
  VISEME_TO_BS,
} from '@rt3d/protocol';
import { CONFIG } from '../config.js';

function lerpWeights(a: BSWeights, b: BSWeights, t: number): BSWeights {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof BSWeights>;
  const out: BSWeights = {};
  for (const k of keys) {
    const va = a[k] ?? 0;
    const vb = b[k] ?? 0;
    const v = va + (vb - va) * t;
    if (v > 0.001) out[k] = Number(v.toFixed(3));
  }
  return out;
}

/** 余弦缓动 */
function cosineEase(t: number): number {
  return (1 - Math.cos(Math.PI * Math.min(1, Math.max(0, t)))) / 2;
}

function visemeAt(visemes: VisemeEvent[], t: number): { cur: VisemeEvent | null; next: VisemeEvent | null } {
  let cur: VisemeEvent | null = null;
  let next: VisemeEvent | null = null;
  for (const v of visemes) {
    if (t >= v.start_ms && t < v.end_ms) cur = v;
    else if (v.start_ms > t) {
      next = v;
      break;
    }
  }
  return { cur, next };
}

function weightsOf(v: VisemeEvent | null): BSWeights {
  if (!v) return VISEME_TO_BS.SIL;
  const base = VISEME_TO_BS[v.viseme];
  const energy = v.energy ?? 1;
  const [lo, hi] = VISEME_SMOOTHING.jaw_energy_scale;
  const jawScale = lo + (hi - lo) * energy;
  if (base.jawOpen === undefined) return base;
  return { ...base, jawOpen: Number((base.jawOpen * jawScale).toFixed(3)) };
}

/**
 * 将一句话的 Viseme 时间轴烘焙为帧序列。
 * @param basePts 本句在整轮时间轴上的起始 PTS
 */
export function bakeFaceFrames(visemes: VisemeEvent[], basePts: number): FaceFramePayload[] {
  if (visemes.length === 0) return [];
  const frameMs = 1000 / CONFIG.faceFrameFps;
  const endMs = visemes[visemes.length - 1].end_ms;
  const frames: FaceFramePayload[] = [];
  const transition = VISEME_SMOOTHING.transition_ms;

  for (let t = 0; t <= endMs; t += frameMs) {
    const { cur, next } = visemeAt(visemes, t);
    let bs = weightsOf(cur);
    // 邻近下一音素时向其余弦过渡
    if (cur && next && next.start_ms - t < transition) {
      const progress = cosineEase(1 - (next.start_ms - t) / transition);
      bs = lerpWeights(bs, weightsOf(next), progress * 0.5);
    }
    frames.push({ pts_ms: Math.round(basePts + t), bs });
  }
  return frames;
}
