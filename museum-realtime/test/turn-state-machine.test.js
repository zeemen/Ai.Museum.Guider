import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TurnStateMachine,
  STATES,
  TRANSITIONS,
  W1_PROJECTION,
  W1_ENABLED_PROJECTIONS,
  assertTransitionTableConsistent,
} from '../src/turn/turn-state-machine.js';

test('迁移表自洽：状态合法、目标可解析、W1 投影齐全', () => {
  const problems = assertTransitionTableConsistent();
  assert.deepEqual(problems, [], `迁移表问题：\n${problems.join('\n')}`);
});

test('终态模型为 12 态，W1 粗投影为 5 态', () => {
  assert.equal(STATES.length, 12);
  assert.equal(W1_ENABLED_PROJECTIONS.length, 5);
  const projections = new Set(STATES.map((s) => W1_PROJECTION[s]));
  assert.deepEqual([...projections].sort(), [...W1_ENABLED_PROJECTIONS].sort());
});

test('合法链路：IDLE → 监听 → 说完 → 思考 → 说话 → 收口', () => {
  const sm = new TurnStateMachine({ sessionId: 'S-T', now: () => 0 });
  const path = [
    ['activate', 'NO_SPEECH', 'LISTENING'],
    ['voice_start', 'USER_STARTING', 'LISTENING'],
    ['speech_continue', 'USER_SPEAKING', 'LISTENING'],
    ['silence', 'USER_PAUSING', 'LISTENING'],
    ['voice_resume', 'USER_SPEAKING', 'LISTENING'],
    ['eot', 'USER_FINISHED', 'THINKING'],
    ['agent_request', 'AI_THINKING', 'THINKING'],
    ['first_audio', 'AI_SPEAKING', 'SPEAKING'],
    ['segment_end', 'AI_SPEAKING', 'SPEAKING'],
    ['turn_complete', 'NO_SPEECH', 'LISTENING'],
  ];
  for (const [event, expectState, expectProjection] of path) {
    const r = sm.send(event);
    assert.equal(r.ok, true, `事件 ${event} 应合法（当前 ${r.from}）`);
    assert.equal(sm.state, expectState);
    assert.equal(sm.projection, expectProjection);
  }
});

test('打断链路：AI_SPEAKING --barge_in--> USER_BARGE_IN --> AI_INTERRUPTED --> NO_SPEECH', () => {
  const sm = new TurnStateMachine({ now: () => 0 });
  sm.send('activate');
  sm.send('voice_start');
  sm.send('speech_continue');
  sm.send('eot');
  sm.send('agent_request');
  sm.send('first_audio');
  assert.equal(sm.state, 'AI_SPEAKING');

  assert.equal(sm.send('barge_in').to, 'USER_BARGE_IN');
  assert.equal(sm.projection, 'INTERRUPTED');
  assert.equal(sm.send('cancel_ack').to, 'AI_INTERRUPTED');
  assert.equal(sm.send('turn_closed').to, 'NO_SPEECH');
  assert.equal(sm.projection, 'LISTENING');
});

test('非法迁移被拒绝且不改变状态', () => {
  const sm = new TurnStateMachine({ now: () => 0 });
  const before = sm.state;
  const r = sm.send('first_audio'); // IDLE 不允许 first_audio
  assert.equal(r.ok, false);
  assert.equal(r.to, null);
  assert.match(r.reason, /非法迁移/);
  assert.equal(sm.state, before);
});

test('AI 说话中不能被再次 eot（必须走 barge_in）', () => {
  const sm = new TurnStateMachine({ now: () => 0 });
  sm.send('activate');
  sm.send('voice_start');
  sm.send('eot');
  sm.send('agent_request');
  sm.send('first_audio');
  const r = sm.send('eot');
  assert.equal(r.ok, false);
});

test('每次迁移产出一条 turn.state_changed 事件，且携带粗投影', () => {
  const seen = [];
  const sm = new TurnStateMachine({ now: () => 1000, onEvent: (e) => seen.push(e) });
  sm.send('activate');
  sm.send('voice_start');
  sm.send('speech_continue');
  assert.equal(seen.length, 3);
  assert.equal(seen[0].type, 'turn.state_changed');
  assert.equal(seen[0].source, 'system');
  assert.equal(seen[0].payload.projection, 'LISTENING');
  assert.equal(seen[0].turn_id, 0, '激活属系统级事件（turn_id 0）');
  assert.equal(seen[1].payload.reason, 'voice_start');
  assert.equal(seen[1].turn_id, 1);

  // seq 是「同一 turn 内」单调递增（不同 turn 各自独立计数）
  const sameTurn = seen.filter((e) => e.turn_id === 1).map((e) => e.seq);
  assert.ok(sameTurn.length >= 2, '同一 turn 应有多条事件');
  for (let i = 1; i < sameTurn.length; i += 1) {
    assert.ok(sameTurn[i] > sameTurn[i - 1], `seq 非单调：${sameTurn}`);
  }
});

test('turn_id 在新一轮用户开口时自增', () => {
  const sm = new TurnStateMachine({ now: () => 0 });
  assert.equal(sm.turnId, 0);
  sm.send('activate');
  sm.send('voice_start');
  assert.equal(sm.turnId, 1);

  sm.send('speech_continue');
  sm.send('eot');
  sm.send('agent_request');
  sm.send('first_audio');
  sm.send('turn_complete');
  assert.equal(sm.turnId, 1);

  sm.send('voice_start');
  assert.equal(sm.turnId, 2);
});

test('机位/视线/情绪等状态语义未泄漏进状态机（只做状态，不做内容）', () => {
  // 状态机的每个状态都必须有粗投影，且粗投影集合封闭
  for (const s of STATES) {
    assert.ok(W1_ENABLED_PROJECTIONS.includes(W1_PROJECTION[s]), `${s} 投影越界`);
  }
  // TRANSITIONS 的事件名不得出现形象实现术语（防止路线回退）
  const forbidden = ['ue5', 'metahuman', 'a2f', 'bone', 'rig'];
  for (const table of Object.values(TRANSITIONS)) {
    for (const ev of Object.keys(table)) {
      assert.ok(!forbidden.some((f) => ev.toLowerCase().includes(f)), `事件名含禁用术语：${ev}`);
    }
  }
});
