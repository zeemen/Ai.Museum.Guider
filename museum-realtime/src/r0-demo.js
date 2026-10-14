#!/usr/bin/env node
/**
 * R0 端到端演示：Conversation Skeleton。
 *
 * 场景（B03 W1 / B04 Week1 Release R0）：
 *   用户："你好"      → AI listening → AI 开始说话
 *   用户："停一下"    → 数字人立即停止 → 重新 Listening
 *
 * 运行：npm run demo
 */

import { ConversationSkeleton } from './runtime/skeleton.js';

const line = (s = '') => console.log(s);
const banner = (t) => line(`\n${'='.repeat(64)}\n${t}\n${'='.repeat(64)}`);

const sk = new ConversationSkeleton({
  sessionId: 'SES-HALL-A-01',
  agentDelayMs: 80,
  ttsFirstAudioMs: 60,
  ttsTimeScale: 0.08, // 把 est_duration 压缩到 ~100–300ms，便于本机观察
  avatarStopLatencyMs: 25, // 模拟真实播放器收口延迟，用于测 Barge-in 时延
});

const STATE_ICON = {
  IDLE: '⏸',
  NO_SPEECH: '👂',
  USER_STARTING: '🗣',
  USER_SPEAKING: '🗣',
  USER_PAUSING: '…',
  USER_FINISHED: '✅',
  AI_THINKING: '🧠',
  AI_SPEAKING: '🔊',
  USER_BARGE_IN: '✋',
  AI_INTERRUPTED: '⛔',
  RECOVERING: '↩',
  ERROR: '⚠',
};

sk.on((e) => {
  const t = Math.round(performance.now());
  switch (e.type) {
    case 'turn.state_changed':
      line(
        `  [${String(t).padStart(5)}ms] ${STATE_ICON[e.payload.state] ?? '·'}  ` +
          `${e.payload.state.padEnd(14)} (Avatar 粗态: ${e.payload.projection})`
      );
      break;
    case 'asr.partial':
      line(`  [${String(t).padStart(5)}ms] 🎙  ASR partial: "${e.payload.text}"`);
      break;
    case 'asr.final':
      line(`  [${String(t).padStart(5)}ms] 🎙  ASR final  : "${e.payload.text}"`);
      break;
    case 'tts.segment':
      line(
        `  [${String(t).padStart(5)}ms] 🔈 TTS seg ${e.payload.segment_id}: "${e.payload.text}" (${e.payload.duration_ms}ms)`
      );
      break;
    case 'avatar.event':
      line(
        `  [${String(t).padStart(5)}ms] 🧍 Avatar: ${e.payload.action}` +
          (e.payload.clip_id ? ` clip=${e.payload.clip_id}` : '') +
          (e.payload.gaze_variant ? ` gaze=${e.payload.gaze_variant}` : '') +
          (e.payload.interrupted ? ' ⛔INTERRUPTED' : '')
      );
      break;
    default:
      line(`  [${String(t).padStart(5)}ms] ·   ${e.type}`);
  }
});

banner('R0 演示 · Conversation Skeleton（契约先行 / Mock 先行）');
line(`session=${sk.sessionId}  trace=${sk.traceId}`);

// ---------- Turn 1：完整一轮 ----------
banner('Turn 1  用户："你好"');
await sk.handleUtterance({ partials: ['你'], final: '你好', stepMs: 30 });
line(`\n  → Turn 1 结束，当前状态: ${sk.state} / Avatar 粗态: ${sk.projection}`);

// ---------- Turn 2：说到一半被打断 ----------
banner('Turn 2  用户："为什么它是绿色的？"  → 中途"停一下"');
let barged = false;
const off = sk.on(async (e) => {
  if (barged) return;
  if (e.type === 'tts.segment' && e.turn_id === sk.turnId && !e.payload.is_first) {
    barged = true;
    line('\n  ✋ 用户打断：「停一下」');
    const r = await sk.interrupt('user_barge_in');
    line(`  ⛔ AI 已停止，打断时延 = ${r.latencyMs} ms（预算 <400ms：${r.latencyMs < 400 ? 'PASS' : 'FAIL'}）`);
    sk.resumeListening();
    line(`  ↩ 已回到 Listening，当前状态: ${sk.state}`);
  }
});

await sk.handleUtterance({ partials: ['为什么'], final: '为什么它是绿色的？', stepMs: 30 });
off();

// ---------- 报告 ----------
banner('时延报告（Latency Report）');
const rep = sk.report();
for (const t of rep.turns) {
  line(
    `  Turn ${t.turn_id}: TTFMA=${t.ttfma_ms ?? '—'}ms  ` +
      `TurnDetection=${t.turn_detection_ms ?? '—'}ms  Agent=${t.agent_ms ?? '—'}ms  ` +
      `TTS首音=${t.tts_first_audio_ms ?? '—'}ms  BargeIn=${t.barge_in_ms ?? '—'}ms  ` +
      `${t.aborted ? '(已打断)' : ''}`
  );
}
line(
  `\n  TTFMA  P50=${rep.ttfma.p50 ?? '—'}ms  P95=${rep.ttfma.p95 ?? '—'}ms  ` +
    `→ W1 Gate (<2500ms): ${rep.gates.ttfma_p95_pass ? 'PASS ✅' : 'FAIL ❌'}`
);
line(
  `  Barge-in P95=${rep.barge_in.p95 ?? '—'}ms ` +
    `→ W1 Gate (<400ms): ${rep.gates.barge_in_pass ? 'PASS ✅' : 'FAIL ❌'}`
);

line(`\n  共产生 ${sk.events.length} 条 Event Envelope，全部通过合同校验见 test/contract.test.js`);
banner('Demo 结束');
