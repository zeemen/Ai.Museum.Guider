import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { isValid } from '../src/contract/validate.js';
import { createEnvelope, SeqAllocator } from '../src/contract/envelope.js';
import { ConversationSkeleton } from '../src/runtime/skeleton.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const load = (name) => JSON.parse(readFileSync(path.join(ROOT, 'contracts', name), 'utf8'));

const envelopeSchema = load('event-envelope.schema.json');
const turnStateSchema = load('turn-state.schema.json');
const speechSegmentSchema = load('speech-segment.schema.json');
const agentRequestSchema = load('agent-request.schema.json');
const agentResponseSchema = load('agent-response.schema.json');
const avatarCommandSchema = load('avatar-command.schema.json');
const interactionPlanSchema = load('interaction-plan.schema.json');

test('全部契约文件都是合法 JSON 且带 $id / title', () => {
  for (const name of [
    'event-envelope.schema.json',
    'turn-state.schema.json',
    'speech-segment.schema.json',
    'agent-request.schema.json',
    'agent-response.schema.json',
    'avatar-command.schema.json',
    'interaction-plan.schema.json',
  ]) {
    const s = load(name);
    assert.ok(s.$id, `${name} 缺 $id`);
    assert.ok(s.title, `${name} 缺 title`);
  }
});

test('Event Envelope：合法信封通过校验', () => {
  const e = createEnvelope({
    type: 'turn.state_changed',
    source: 'system',
    sessionId: 'SES-1',
    traceId: 'TRC-1',
    turnId: 1,
    seq: 0,
    ts: 1700000000000,
    payload: { state: 'NO_SPEECH' },
  });
  const r = isValid(e, envelopeSchema);
  assert.deepEqual(r.errors, []);
  assert.match(e.event_id, /^EVT-[0-9a-f]{8}-[0-9]{4}$/);
});

test('Event Envelope：缺字段 / 类型格式错 / 多余字段 均被拒绝', () => {
  const base = createEnvelope({
    type: 'asr.final',
    source: 'asr',
    sessionId: 'S',
    traceId: 'T',
    turnId: 1,
    seq: 1,
    payload: {},
  });

  const noSeq = { ...base };
  delete noSeq.seq;
  assert.equal(isValid(noSeq, envelopeSchema).valid, false);

  assert.equal(isValid({ ...base, type: 'NotANamespacedType' }, envelopeSchema).valid, false);
  assert.equal(isValid({ ...base, source: 'ue5' }, envelopeSchema).valid, false);
  assert.equal(isValid({ ...base, extra: 1 }, envelopeSchema).valid, false);
  assert.equal(isValid({ ...base, turn_id: -1 }, envelopeSchema).valid, false);
});

test('Turn State 载荷契约：12 态 + 5 投影枚举封闭', () => {
  const ok = { state: 'AI_SPEAKING', projection: 'SPEAKING', turn_id: 2, since_ms: 1234, reason: 'first_audio' };
  assert.deepEqual(isValid(ok, turnStateSchema).errors, []);
  assert.equal(isValid({ ...ok, state: 'UE_ANIMATING' }, turnStateSchema).valid, false);
  assert.equal(isValid({ ...ok, projection: 'RENDERING' }, turnStateSchema).valid, false);
});

test('Speech Segment 契约：2D 语义字段（clip_id / gaze_variant / emotion_tag）', () => {
  const seg = {
    segment_id: 'SEG-01',
    turn_id: 1,
    text: '主要是因为它表面的釉。',
    priority: 'answer',
    clip_id: 'present_right',
    gaze_variant: 'look_right',
    emotion_tag: 'neutral',
    streaming: true,
    est_duration_ms: 2400,
  };
  assert.deepEqual(isValid(seg, speechSegmentSchema).errors, []);
  // 3D 遗留字段不得出现
  assert.equal(isValid({ ...seg, gesture: 'point_right' }, speechSegmentSchema).valid, false);
  assert.equal(isValid({ ...seg, gaze_target: 'SCREEN_02' }, speechSegmentSchema).valid, false);
});

test('Agent Request 契约：缺 context / mode 非法均被拒绝', () => {
  const req = {
    request_id: 'REQ-1',
    trace_id: 'TRC-1',
    turn_id: 1,
    session_id: 'SES-1',
    query: { text: '这是什么？', is_final: true, language: 'zh-CN' },
    context: { space_id: 'SPACE-A', current_exhibit_id: 'EX-1', visitor_type: 'general', history_turns: 0 },
    mode: 'respond',
    budget_ms: { first_audio_target_ms: 1200, total_target_ms: 30000 },
  };
  assert.deepEqual(isValid(req, agentRequestSchema).errors, []);
  assert.equal(isValid({ ...req, mode: 'chat' }, agentRequestSchema).valid, false);
  const noCtx = { ...req };
  delete noCtx.context;
  assert.equal(isValid(noCtx, agentRequestSchema).valid, false);
});

test('Agent Response 契约：avatar_plan 必填四字段；status=unknown 合法（宁可不答）', () => {
  const res = {
    request_id: 'REQ-1',
    trace_id: 'TRC-1',
    turn_id: 1,
    status: 'ok',
    skill: 'ExplainExhibit',
    intent: 'explain_why',
    evidence_refs: ['EV-0001'],
    speech_plan: {
      segments: [{ segment_id: 'SEG-01' }],
      streaming: true,
      speed: 1.0,
      pause_profile: 'natural',
    },
    avatar_plan: {
      clip_id: 'present_right',
      emotion_tag: 'friendly',
      gaze_variant: 'look_right',
      camera_direction: 'three_quarter_right',
    },
    ui_plan: { layout: 'EXHIBIT_DETAIL', media_id: null, show_subtitle: true },
  };
  assert.deepEqual(isValid(res, agentResponseSchema).errors, []);

  assert.deepEqual(
    isValid({ ...res, status: 'unknown' }, agentResponseSchema).errors,
    []
  );

  const badAvatar = { ...res, avatar_plan: { clip_id: 'x', emotion_tag: 'friendly' } };
  assert.equal(isValid(badAvatar, agentResponseSchema).valid, false);

  // 旧 3D 字段不得出现在 avatar_plan
  const legacy = {
    ...res,
    avatar_plan: { gesture: 'point_right', emotion: 'friendly', gaze_target: 'S2' },
  };
  assert.equal(isValid(legacy, agentResponseSchema).valid, false);
});

test('Avatar Command 契约：动作枚举封闭，视线/机位枚举封闭', () => {
  const cmd = {
    command_id: 'CMD-1',
    trace_id: 'TRC-1',
    turn_id: 1,
    action: 'start_speaking',
    clip_id: 'welcome_open',
    emotion_tag: 'friendly',
    gaze_variant: 'look_visitor',
    camera_direction: 'front',
    audio_segment_id: 'SEG-01',
    fade_ms: 120,
  };
  assert.deepEqual(isValid(cmd, avatarCommandSchema).errors, []);
  assert.equal(isValid({ ...cmd, action: 'play_bone_anim' }, avatarCommandSchema).valid, false);
  assert.equal(isValid({ ...cmd, gaze_variant: 'stare_at_S2' }, avatarCommandSchema).valid, false);
});

test('Interaction Plan 契约：directions/视线一致性与时间轴', () => {
  const plan = {
    interaction_id: 'INT-001',
    trace_id: 'TRC-1',
    turn_id: 1,
    turn: { mode: 'respond', barge_in: true, expected_duration_s: 18 },
    speech: {
      segments: [{ segment_id: 'SEG-01' }],
      speed: 0.98,
      pause_profile: 'natural',
    },
    avatar: {
      emotion_tag: 'friendly',
      gaze_variant: 'look_visitor',
      camera_direction: 'three_quarter_right',
      clips: [{ clip_id: 'present_right', at_ms: 800, duration_ms: 1600 }],
    },
    ui: { subtitle: true, media: [] },
    timing: [{ at_ms: 800, action: 'gesture_start', deictic_side: 'right' }],
  };
  assert.deepEqual(isValid(plan, interactionPlanSchema).errors, []);
  assert.equal(
    isValid({ ...plan, timing: [{ at_ms: 0, action: 'x', deictic_side: 'west' }] }, interactionPlanSchema)
      .valid,
    false
  );
});

test('集成：Conversation Skeleton 产出的每一条 Envelope 都通过 Envelope 契约', async () => {
  const sk = new ConversationSkeleton({
    sessionId: 'SES-CONTRACT',
    agentDelayMs: 0,
    ttsFirstAudioMs: 0,
    ttsTimeScale: 0.001,
    sleep: async () => {},
  });
  await sk.handleUtterance({ partials: ['你'], final: '你好' });
  assert.ok(sk.events.length > 5, '应产生多条事件');
  for (const e of sk.events) {
    const r = isValid(e, envelopeSchema);
    assert.deepEqual(r.errors, [], `事件 ${e.type} 不合契约：${r.errors.join('; ')}`);
  }
  // seq 在同一 turn 内唯一且递增
  const byTurn = new Map();
  for (const e of sk.events) {
    if (!byTurn.has(e.turn_id)) byTurn.set(e.turn_id, []);
    byTurn.get(e.turn_id).push(e.seq);
  }
  for (const [turn, seqs] of byTurn) {
    const sorted = [...seqs].sort((a, b) => a - b);
    assert.deepEqual(seqs, sorted, `turn ${turn} 的 seq 非单调递增`);
    assert.equal(new Set(seqs).size, seqs.length, `turn ${turn} 的 seq 有重复`);
  }
});

test('SeqAllocator：每个 turn 独立计数', () => {
  const a = new SeqAllocator();
  assert.equal(a.next(1), 0);
  assert.equal(a.next(1), 1);
  assert.equal(a.next(2), 0);
  assert.equal(a.next(1), 2);
});
