import { describe, expect, test } from 'vitest';
import { normalizeForTts, splitSentences, StreamingSplitter } from '../src/speech/sentenceSplitter.js';
import { estimateVisemeTimeline, finalToViseme, pinyinToVisemes } from '../src/speech/ttsAdapter.js';
import { bakeFaceFrames } from '../src/perform/faceDriver.js';
import { CONFIG } from '../src/config.js';

describe('sentence splitter (流式分句)', () => {
  test('first sentence ≤20 chars', () => {
    const s = splitSentences('这件展品来自商代晚期。您看它腹部的纹饰,非常精美。');
    expect(s[0].length).toBeLessThanOrEqual(CONFIG.firstSentenceMaxChars);
    expect(s.length).toBeGreaterThanOrEqual(2);
  });

  test('streaming splitter emits sentences incrementally', () => {
    const sp = new StreamingSplitter();
    const out: string[] = [];
    out.push(...sp.push('这件展品来自商'));
    expect(out.length).toBe(0);
    out.push(...sp.push('代晚期。您看'));
    expect(out.length).toBe(1);
    out.push(...sp.push('它腹部的纹饰。'));
    out.push(...sp.flush());
    expect(out.join('')).toContain('纹饰');
  });

  test('normalizeForTts strips markdown', () => {
    expect(normalizeForTts('**四羊方尊**是[镇馆之宝]')).toBe('四羊方尊是镇馆之宝');
  });
});

describe('viseme mapping (12类中文归类)', () => {
  test.each([
    ['ma', 'BPM', 'A'],
    ['bo', 'BPM', 'O'],
    ['fu', 'FV', 'U'],
    ['de', 'DTNL', 'E'],
    ['ge', 'GKH', 'E'],
    ['zhi', 'ZH', 'I'],
    ['shu', 'ZH', 'U'],
  ] as const)('pinyin %s → initial %s + final %s', (py, initial, final) => {
    const r = pinyinToVisemes(py);
    expect(r.initial).toBe(initial);
    expect(r.final).toBe(final);
  });

  test('zero-initial pinyin (an) maps to vowel class', () => {
    const r = pinyinToVisemes('an');
    expect(r.initial).toBeNull();
    expect(r.final).toBe('A');
  });

  test('ü maps to V class', () => {
    expect(finalToViseme('ü')).toBe('V');
  });
});

describe('viseme timeline estimation', () => {
  test('duration scales with text length and ends with SIL', () => {
    const short = estimateVisemeTimeline('你好', 1.0);
    const long = estimateVisemeTimeline('欢迎来到华博文明博物馆参观', 1.0);
    expect(long.duration_ms).toBeGreaterThan(short.duration_ms);
    expect(short.visemes[short.visemes.length - 1].viseme).toBe('SIL');
  });

  test('timeline is monotonic', () => {
    const { visemes } = estimateVisemeTimeline('四羊方尊,商代晚期。', 1.0);
    for (let i = 1; i < visemes.length; i++) {
      expect(visemes[i].start_ms).toBeGreaterThanOrEqual(visemes[i - 1].start_ms);
    }
  });
});

describe('face driver (FaceFrame 烘焙)', () => {
  test('bakes ~30fps frames with monotonic pts and bounded weights', () => {
    const { visemes, duration_ms } = estimateVisemeTimeline('欢迎来到博物馆', 1.0);
    const frames = bakeFaceFrames(visemes, 1000);
    const expected = Math.floor(duration_ms / (1000 / CONFIG.faceFrameFps));
    expect(frames.length).toBeGreaterThanOrEqual(expected - 2);
    expect(frames[0].pts_ms).toBeGreaterThanOrEqual(1000);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i].pts_ms).toBeGreaterThan(frames[i - 1].pts_ms);
    }
    for (const f of frames) {
      for (const v of Object.values(f.bs)) {
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }
    }
  });

  test('speaking frames open the jaw at some point', () => {
    const { visemes } = estimateVisemeTimeline('啊啊啊', 1.0);
    const frames = bakeFaceFrames(visemes, 0);
    const maxJaw = Math.max(...frames.map((f) => f.bs.jawOpen ?? 0));
    expect(maxJaw).toBeGreaterThan(0.4);
  });
});
