import test from 'node:test';
import assert from 'node:assert/strict';

import { ConversationSkeleton } from '../src/runtime/skeleton.js';

/** 快速骨架：毫秒级真实定时器，保证 Barge-in 的时序可观测 */
function quickSkeleton(extra = {}) {
  return new ConversationSkeleton({
    sessionId: 'SES-TEST',
    agentDelayMs: 1,
    ttsFirstAudioMs: 1,
    ttsTimeScale: 0.003,
    ...extra,
  });
}

test('R0 · Turn 1：完整一轮对话跑通（听 → 答 → 收口）', async () => {
  const sk = quickSkeleton();
  const types = [];
  sk.on((e) => types.push(e.type));

  const res = await sk.handleUtterance({ partials: ['你'], final: '你好', stepMs: 1 });

  assert.equal(res.interrupted, false);
  assert.equal(sk.state, 'NO_SPEECH');
  assert.equal(sk.projection, 'LISTENING');
  assert.equal(sk.turnId, 1);

  // 关键事件齐全且顺序正确
  for (const t of ['asr.partial', 'asr.final', 'agent.request', 'agent.response', 'avatar.event', 'tts.segment']) {
    assert.ok(types.includes(t), `缺少事件类型 ${t}`);
  }
  assert.ok(
    types.indexOf('asr.final') < types.indexOf('agent.request'),
    'ASR final 必须早于 Agent 请求'
  );
  assert.ok(
    types.indexOf('agent.request') < types.indexOf('tts.segment'),
    'Agent 请求必须早于 TTS 首段'
  );

  // 状态轨迹：至少经历 监听 → 思考 → 说话
  const states = sk.events.filter((e) => e.type === 'turn.state_changed').map((e) => e.payload.state);
  assert.deepEqual(states, [
    'NO_SPEECH',
    'USER_STARTING',
    'USER_SPEAKING',
    'USER_PAUSING',
    'USER_FINISHED',
    'AI_THINKING',
    'AI_SPEAKING',
    'NO_SPEECH',
  ]);
});

/** 等到「第二段语音」出现——说明 AI 已进入 SPEAKING 且在流式输出 */
function waitSecondSegment(sk) {
  return new Promise((resolve) => {
    const off = sk.on((e) => {
      if (e.type === 'tts.segment' && !e.payload.is_first) {
        off();
        resolve(e.turn_id);
      }
    });
  });
}

test('R0 · 打断：AI 说话中被打断，立即停止并回到 Listening', async () => {
  const sk = quickSkeleton();
  const p = sk.handleUtterance({ partials: ['为什么'], final: '为什么它是绿色的？', stepMs: 1 });

  await waitSecondSegment(sk);

  assert.equal(sk.state, 'AI_SPEAKING');
  assert.equal(sk.projection, 'SPEAKING');

  const r = await sk.interrupt('user_barge_in');
  assert.equal(r.ok, true);
  assert.equal(sk.state, 'AI_INTERRUPTED');
  assert.equal(sk.projection, 'INTERRUPTED');
  assert.ok(typeof r.latencyMs === 'number');
  assert.ok(r.latencyMs < 400, `打断时延 ${r.latencyMs}ms 应低于 400ms 预算`);

  const res = await p;
  assert.equal(res.interrupted, true, '被打断的轮次必须报告 interrupted=true');

  // 回到监听
  const back = sk.resumeListening();
  assert.equal(back.to, 'NO_SPEECH');
  assert.equal(sk.projection, 'LISTENING');
});

test('R0 · 打断时延被记入指标报告', async () => {
  const sk = quickSkeleton();
  const p = sk.handleUtterance({ partials: [], final: '介绍一下这件展品', stepMs: 1 });
  const turnId = await waitSecondSegment(sk);
  await sk.interrupt();
  await p;

  const rep = sk.report();
  const t = rep.turns.find((x) => x.turn_id === turnId);
  assert.ok(t, `应存在 Turn ${turnId} 记录`);
  assert.equal(t.aborted, true);
  assert.ok(t.barge_in_ms !== null && t.barge_in_ms >= 0);
  assert.equal(rep.gates.barge_in_pass, true);
});

test('R0 · 非说话态不允许打断', async () => {
  const sk = quickSkeleton();
  await sk.handleUtterance({ partials: [], final: '你好', stepMs: 1 });
  assert.equal(sk.state, 'NO_SPEECH');
  const r = await sk.interrupt();
  assert.equal(r.ok, false);
  assert.equal(r.latencyMs, null);
});

test('R0 · 时延报告包含 TTFMA 且 W1 Gate 判定可用', async () => {
  const sk = quickSkeleton();
  await sk.handleUtterance({ partials: [], final: '你好', stepMs: 1 });
  await sk.handleUtterance({ partials: [], final: '这是什么？', stepMs: 1 });

  const rep = sk.report();
  assert.equal(rep.turn_count, 2);
  assert.ok(rep.ttfma.p50 !== null);
  assert.ok(rep.ttfma.p95 !== null);
  assert.ok(rep.ttfma.samples.every((v) => v >= 0));
  assert.equal(typeof rep.gates.ttfma_p95_pass, 'boolean');

  // 里程碑 T0–T7 至少覆盖 T0/T1/T4/T5/T7
  for (const id of ['T0', 'T1', 'T4', 'T5', 'T7']) {
    assert.ok(rep.turns[0].marks[id] !== undefined, `缺少里程碑 ${id}`);
  }
});

test('R0 · Avatar 只消费 W1 五态粗投影', async () => {
  const sk = quickSkeleton();
  await sk.handleUtterance({ partials: [], final: '你好', stepMs: 1 });
  const projections = sk.events
    .filter((e) => e.type === 'turn.state_changed')
    .map((e) => e.payload.projection);
  const allowed = new Set(['IDLE', 'LISTENING', 'THINKING', 'SPEAKING', 'INTERRUPTED']);
  for (const p of projections) assert.ok(allowed.has(p), `粗投影越界：${p}`);
});
