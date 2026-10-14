import { describe, expect, test } from 'vitest';
import { createEnvelopeFactory, parseEnvelope } from '../src/envelope.js';
import { VISEME_CLASSES, VISEME_TO_BS, ARKIT_BS, EMOTIONS, EMOTION_TO_BS } from '../src/index.js';

describe('envelope factory', () => {
  test('stamps ids and increments seq per stream', () => {
    const make = createEnvelopeFactory({
      session_id: 's1',
      turn_id: 't1',
      generation_id: 'g1',
      trace_id: 'tr1',
    });
    const a = make('speech.chunk', { x: 1 }, 100);
    const b = make('face.frames', { y: 2 }, 200);
    expect(a.seq).toBe(0);
    expect(b.seq).toBe(1);
    expect(a.generation_id).toBe('g1');
    expect(b.pts_ms).toBe(200);
    expect(a.schema_version).toBe('1.0');
  });
});

describe('parseEnvelope (边界校验:不信任外部数据)', () => {
  test('rejects non-json', () => {
    expect(parseEnvelope('not json')).toBeNull();
  });
  test('rejects missing type/session', () => {
    expect(parseEnvelope('{"payload":{}}')).toBeNull();
    expect(parseEnvelope('{"type":"x"}')).toBeNull();
  });
  test('tolerates missing optional fields with defaults', () => {
    const env = parseEnvelope('{"type":"session.start","session_id":"s1"}');
    expect(env?.type).toBe('session.start');
    expect(env?.seq).toBe(0);
    expect(env?.payload).toEqual({});
  });
});

describe('viseme/emotion 映射资产完整性', () => {
  test('every viseme class has a BS mapping', () => {
    for (const v of VISEME_CLASSES) {
      expect(VISEME_TO_BS[v]).toBeDefined();
    }
  });
  test('all mapped channels are valid ARKit names with weights in [0,1]', () => {
    const valid = new Set<string>(ARKIT_BS);
    for (const weights of [...Object.values(VISEME_TO_BS), ...Object.values(EMOTION_TO_BS)]) {
      for (const [name, w] of Object.entries(weights)) {
        expect(valid.has(name)).toBe(true);
        expect(w).toBeGreaterThanOrEqual(0);
        expect(w).toBeLessThanOrEqual(1);
      }
    }
  });
  test('exactly 6 emotions (R5), all with expression mapping', () => {
    expect(EMOTIONS.length).toBe(6);
    for (const e of EMOTIONS) expect(EMOTION_TO_BS[e]).toBeDefined();
  });
});
