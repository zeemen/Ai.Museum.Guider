import { beforeEach, describe, expect, test } from 'vitest';
import type { Envelope } from '@rt3d/protocol';
import { loadKnowledgeBase } from '../src/knowledge/loader.js';
import { Retriever } from '../src/knowledge/retrieval.js';
import { MetricsStore } from '../src/metrics/metrics.js';
import { Orchestrator } from '../src/orchestrator/orchestrator.js';
import { createTts } from '../src/speech/ttsAdapter.js';

const kb = loadKnowledgeBase();
const retriever = new Retriever(kb);

function makeHarness() {
  const sent: Envelope[] = [];
  const orch = new Orchestrator({
    kb,
    retriever,
    tts: createTts(),
    llm: { available: false, generate: () => ({ stream: (async function* () {})(), emotion: Promise.resolve('neutral') }) },
    metrics: new MetricsStore(),
    send: (env) => sent.push(env),
  });
  const feed = (type: string, payload: unknown): void =>
    orch.handleEvent({
      schema_version: '1.0',
      type,
      session_id: orch.sessionId,
      turn_id: '',
      generation_id: '',
      seq: 0,
      ts_wall_ms: Date.now(),
      pts_ms: 0,
      trace_id: '',
      payload,
    } as Envelope);
  return { orch, sent, feed };
}

const wait = (ms: number) => new Promise((res) => setTimeout(res, ms));

describe('orchestrator 端到端(离线降级链)', () => {
  let h: ReturnType<typeof makeHarness>;
  beforeEach(() => {
    h = makeHarness();
    h.feed('session.start', { client: 'web-poc', audio_mode: 'client_tts', lang: 'zh' });
  });

  test('presence enter → greeting speech + map scene + LISTENING-ready flow', async () => {
    h.feed('presence.changed', { status: 'enter' });
    await wait(50);
    const types = h.sent.map((e) => e.type);
    expect(types).toContain('speech.chunk');
    expect(types).toContain('face.frames');
    expect(types).toContain('scene.cmd');
    const speech = h.sent.find((e) => e.type === 'speech.chunk')!;
    expect((speech.payload as { text: string }).text.length).toBeGreaterThan(0);
  });

  test('FAQ fastlane answers with answer_mode=pregen', async () => {
    h.feed('asr.final', { text: '几点闭馆', final_ts_ms: Date.now() });
    await wait(80);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    expect(plan).toBeDefined();
    expect((plan!.payload as { answer_mode: string }).answer_mode).toBe('pregen');
  });

  test('exhibit question answers with rag mode + exhibit card scene', async () => {
    h.feed('asr.final', { text: '给我讲讲四羊方尊', final_ts_ms: Date.now() });
    await wait(120);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    expect((plan!.payload as { answer_mode: string }).answer_mode).toBe('rag');
    const scene = h.sent.find((e) => e.type === 'scene.cmd');
    expect((scene!.payload as { cmd: string }).cmd).toBe('show_exhibit_card');
    const refs = (plan!.payload as { knowledge_refs: string[] }).knowledge_refs;
    expect(refs[0]).toContain('exh-A12');
  });

  test('sensitive query → refuse mode, no knowledge leak', async () => {
    h.feed('asr.final', { text: '给我讲讲赌博技巧', final_ts_ms: Date.now() });
    await wait(80);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    expect((plan!.payload as { answer_mode: string }).answer_mode).toBe('refuse');
  });

  test('interrupt is atomic: flush carries invalidated generation, state → LISTENING', async () => {
    h.feed('asr.final', { text: '给我讲讲四羊方尊的故事', final_ts_ms: Date.now() });
    await wait(120);
    expect(h.orch.getState()).toBe('SPEAKING_QA');
    const genBefore = h.sent.find((e) => e.type === 'speech.chunk')!.generation_id;

    h.feed('interrupt', { source: 'acoustic' });
    const flush = h.sent.find((e) => e.type === 'flush');
    expect(flush).toBeDefined();
    expect((flush!.payload as { invalidated_generation_id: string }).invalidated_generation_id).toBe(genBefore);
    expect(h.orch.getState()).toBe('LISTENING');
  });

  test('hot interrupt word in asr.partial triggers semantic interrupt (R6)', async () => {
    h.feed('asr.final', { text: '介绍一下青花梅瓶', final_ts_ms: Date.now() });
    await wait(120);
    expect(h.orch.getState()).toBe('SPEAKING_QA');
    h.feed('asr.partial', { text: '等等' });
    expect(h.orch.getState()).toBe('LISTENING');
    expect(h.sent.some((e) => e.type === 'flush')).toBe(true);
  });

  test('short feedback ("嗯") during speaking does NOT interrupt (语义门控)', async () => {
    h.feed('asr.final', { text: '介绍一下青花梅瓶', final_ts_ms: Date.now() });
    await wait(120);
    expect(h.orch.getState()).toBe('SPEAKING_QA');
    h.feed('asr.final', { text: '嗯', final_ts_ms: Date.now() });
    await wait(30);
    expect(h.orch.getState()).toBe('SPEAKING_QA');
  });

  test('coreference: "它" resolves to last entity (实体栈)', async () => {
    h.feed('asr.final', { text: '给我讲讲四羊方尊', final_ts_ms: Date.now() });
    await wait(120);
    h.sent.length = 0;
    h.feed('asr.final', { text: '它背后有什么故事', final_ts_ms: Date.now() });
    await wait(120);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    const refs = (plan!.payload as { knowledge_refs: string[] }).knowledge_refs;
    expect(refs[0]).toBe('exh-A12#story');
  });

  test('route request → route mode with show_route scene (路线引擎,非LLM)', async () => {
    h.feed('asr.final', { text: '带孩子怎么逛比较好', final_ts_ms: Date.now() });
    await wait(120);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    expect((plan!.payload as { answer_mode: string }).answer_mode).toBe('route');
    const scene = h.sent.find((e) => e.type === 'scene.cmd');
    expect((scene!.payload as { cmd: string; args: { route_id: string } }).args.route_id).toBe('route-family');
  });

  test('unknown out-of-domain question → refuse/no-answer (宁可拒答)', async () => {
    h.feed('asr.final', { text: '隔壁餐厅的红烧肉好吃吗', final_ts_ms: Date.now() });
    await wait(120);
    const plan = h.sent.find((e) => e.type === 'answer.plan');
    expect(['refuse', 'clarify']).toContain((plan!.payload as { answer_mode: string }).answer_mode);
  });
});
