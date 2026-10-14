/** 渲染终端装配:网络/数字人/音频/联动屏/状态化 UI */
import type {
  ActionCmdPayload,
  DialogState,
  FaceFrameBatchPayload,
  FillerPlayPayload,
  SceneCmdPayload,
  SpeechChunkPayload,
  StateChangedPayload,
  SubtitleChunkPayload,
} from '@rt3d/protocol';
import { Avatar } from './avatar.js';
import { MicManager, SpeechManager } from './audio.js';
import { EdgeClient } from './net.js';
import { LinkedScreen } from './panels.js';
import { StateUi, TurnSubtitle } from './ui.js';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const avatar = new Avatar(canvas);
const linked = new LinkedScreen();
const subtitle = new TurnSubtitle();
const client = new EdgeClient();

const latencyChip = document.getElementById('latency-chip')!;
const waveEl = document.getElementById('wave')!;

let lastQuerySentAt: number | null = null;
/** 待触发动作(按语义锚点消费) */
let pendingActions: Array<ActionCmdPayload & { arrivedAt: number }> = [];

function askByText(text: string): void {
  if (!text) return;
  if (speech.isSpeaking()) sendInterrupt('touch');
  lastQuerySentAt = performance.now();
  client.send('touch.input', { kind: 'text', text });
  subtitle.showUserQuery(text);
}

function sendInterrupt(source: string): void {
  speech.stop(); // 终端本地先行停声(<30ms)
  subtitle.markInterrupted();
  client.send('interrupt', { source });
}

const stateUi = new StateUi({ ask: askByText, interrupt: () => sendInterrupt('touch') });

const speech = new SpeechManager({
  onSentenceStart: (index, isFirst) => {
    client.send('speech.progress', { sentence_index: index, event: 'started', ts_ms: Date.now() });
    if (isFirst && lastQuerySentAt !== null) {
      latencyChip.textContent = `首音 ${Math.round(performance.now() - lastQuerySentAt)} ms`;
      lastQuerySentAt = null;
    }
    subtitle.setCurrent(index);
  },
  onSentenceEnd: (index, isLast) => {
    client.send('speech.progress', { sentence_index: index, event: 'ended', ts_ms: Date.now(), is_last: isLast });
  },
  onAllDone: () => {
    avatar.setPlayhead(null);
    subtitle.scheduleClear(2600);
  },
});

const mic = new MicManager(
  (partial) => {
    client.send('asr.partial', { text: partial });
    if (!speech.isSpeaking()) subtitle.showListening(partial);
  },
  (final) => {
    lastQuerySentAt = performance.now();
    client.send('asr.final', { text: final, final_ts_ms: Date.now() });
    subtitle.showUserQuery(final);
  },
);

// ---------- 服务端事件 ----------

client.on('_connected', () => stateUi.setConnected(true));
client.on('_disconnected', () => stateUi.setConnected(false));

client.on('state.changed', (env) => {
  const p = env.payload as StateChangedPayload;
  stateUi.update(p.to as DialogState);
});

client.on('answer.plan', () => {
  subtitle.reset();
});

client.on('speech.chunk', (env) => {
  speech.enqueue(env.payload as SpeechChunkPayload, env.generation_id);
});

client.on('subtitle.chunk', (env) => {
  const p = env.payload as SubtitleChunkPayload;
  subtitle.addSentence(p.sentence_index, p.text);
});

client.on('face.frames', (env) => {
  avatar.pushFrames((env.payload as FaceFrameBatchPayload).frames);
});

client.on('emotion.set', (env) => {
  const p = env.payload as { id: never; intensity: number };
  avatar.setEmotion(p.id, p.intensity);
});

client.on('action.cmd', (env) => {
  pendingActions.push({ ...(env.payload as ActionCmdPayload), arrivedAt: performance.now() });
});

client.on('scene.cmd', (env) => {
  const p = env.payload as SceneCmdPayload;
  switch (p.cmd) {
    case 'show_map':
      linked.showMapOnly();
      break;
    case 'highlight_zone':
      linked.highlightZone(p.args as { zone_id?: string; service_id?: string });
      break;
    case 'show_exhibit_card':
      linked.showExhibitCard(String(p.args.exhibit_id));
      break;
    case 'show_route':
      linked.showRoute(String(p.args.route_id));
      break;
    case 'play_media':
      linked.showMedia();
      break;
    case 'show_schedule':
      linked.showSchedule();
      break;
    case 'staff_called':
      linked.staffToast();
      break;
    case 'clear':
      linked.clearAll();
      break;
  }
  // 场景指令执行回执(工具 ACK,§5.3)
  if (p.tool_call_id) client.send('tool.result', { tool_call_id: p.tool_call_id, ok: true });
});

client.on('filler.play', (env) => {
  const p = env.payload as FillerPlayPayload;
  subtitle.showFiller(p.text);
  speech.speakFiller(p.text);
});

client.on('flush', () => {
  // 打断:本地立即停声+清口型/动作队列,未播句灰显作废
  speech.stop();
  avatar.flush();
  pendingActions = [];
  subtitle.markInterrupted();
});

// ---------- 帧循环:播放游标驱动口型与动作锚点 ----------

function tick(): void {
  requestAnimationFrame(tick);
  const pts = speech.currentPts();
  avatar.setPlayhead(pts);
  if (pts !== null) {
    const due = pendingActions.filter((a) => a.anchor_pts_ms <= pts);
    for (const a of due) avatar.playAction(a);
    pendingActions = pendingActions.filter((a) => a.anchor_pts_ms > pts);
  } else {
    // 未起播时丢弃超时动作(打断后残留)
    pendingActions = pendingActions.filter((a) => performance.now() - a.arrivedAt < 8000);
  }
}
tick();

// ---------- 双模态入口(语音为主,触屏冗余) ----------

document.getElementById('btn-enter')!.addEventListener('click', () => {
  client.send('presence.changed', { status: 'enter', distance_m: 1.2 });
});
document.getElementById('btn-leave')!.addEventListener('click', () => {
  client.send('presence.changed', { status: 'leave' });
});
document.getElementById('btn-stop')!.addEventListener('click', () => sendInterrupt('touch'));

const micBtn = document.getElementById('btn-mic')!;
const startMic = (): void => {
  if (!mic.supported) {
    stateUi.showNotice('当前浏览器不支持语音识别,请使用 Chrome,或用下方文字输入。');
    return;
  }
  if (speech.isSpeaking()) sendInterrupt('acoustic');
  micBtn.classList.add('recording');
  micBtn.textContent = '🎤 松开结束';
  waveEl.classList.add('on');
  mic.start();
};
const stopMic = (): void => {
  micBtn.classList.remove('recording');
  micBtn.textContent = '🎤 按住说话';
  waveEl.classList.remove('on');
  mic.stop();
};
micBtn.addEventListener('mousedown', startMic);
micBtn.addEventListener('mouseup', stopMic);
micBtn.addEventListener('mouseleave', stopMic);
micBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startMic(); });
micBtn.addEventListener('touchend', stopMic);

const textInput = document.getElementById('text-input') as HTMLInputElement;
textInput.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  askByText(textInput.value.trim());
  textInput.value = '';
});

// 心跳
setInterval(() => client.send('heartbeat', { ts: Date.now() }), 5000);

// ---------- 启动 ----------

void linked.load().then(() => {
  // 示范提问 chips:高频 FAQ TOP3(T2-③)
  stateUi.demoQuestions = (linked.data?.faqs ?? []).slice(0, 3).map((f) => f.q);
  stateUi.update('IDLE');
});
client.connect();
