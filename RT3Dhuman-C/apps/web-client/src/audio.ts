/**
 * Audio Player(§8.1):低延迟播放、真实播放游标、清 buffer。
 * PoC 声源为浏览器本地 TTS(client_tts 模式);正式版替换为服务端
 * 音频流播放器,playhead 语义不变——它是全系统唯一主时钟。
 * 打断本地先行停声(<30ms),不等服务器往返(§4.3)。
 */
import type { SpeechChunkPayload } from '@rt3d/protocol';

interface QueuedSentence extends SpeechChunkPayload {
  generation_id: string;
}

export interface SpeechCallbacks {
  onSentenceStart: (index: number, isFirst: boolean) => void;
  onSentenceEnd: (index: number, isLast: boolean) => void;
  onAllDone: () => void;
}

export class SpeechManager {
  private queue: QueuedSentence[] = [];
  private speaking = false;
  private clockOffset: number | null = null;
  private currentUtterance: SpeechSynthesisUtterance | null = null;
  private voice: SpeechSynthesisVoice | null = null;
  private startedAny = false;
  private fallbackTimers: number[] = [];

  constructor(private callbacks: SpeechCallbacks) {
    const pickVoice = (): void => {
      const voices = speechSynthesis.getVoices();
      this.voice =
        voices.find((v) => v.lang.startsWith('zh') && /Ting|Mei|Xiao|Yu|普通话|国语/i.test(v.name)) ??
        voices.find((v) => v.lang.startsWith('zh')) ??
        null;
    };
    pickVoice();
    speechSynthesis.onvoiceschanged = pickVoice;
  }

  /** 当前播放游标(轮内 PTS);未播报返回 null */
  currentPts(): number | null {
    if (this.clockOffset === null) return null;
    return performance.now() - this.clockOffset;
  }

  isSpeaking(): boolean {
    return this.speaking;
  }

  enqueue(chunk: SpeechChunkPayload, generationId: string): void {
    this.queue.push({ ...chunk, generation_id: generationId });
    this.pump();
  }

  /** 垫话:仅在空闲时播,不进正式队列 */
  speakFiller(text: string): void {
    if (this.speaking || this.queue.length > 0) return;
    const u = new SpeechSynthesisUtterance(text);
    if (this.voice) u.voice = this.voice;
    u.lang = 'zh-CN';
    u.rate = 1.0;
    speechSynthesis.speak(u);
  }

  /** 打断/flush:立即清声卡与队列 */
  stop(): void {
    this.queue = [];
    this.speaking = false;
    this.startedAny = false;
    this.clockOffset = null;
    this.currentUtterance = null;
    for (const t of this.fallbackTimers) clearTimeout(t);
    this.fallbackTimers = [];
    speechSynthesis.cancel();
  }

  private pump(): void {
    if (this.speaking) return;
    const next = this.queue.shift();
    if (!next) return;
    this.speaking = true;

    const u = new SpeechSynthesisUtterance(next.text);
    if (this.voice) u.voice = this.voice;
    u.lang = 'zh-CN';
    u.rate = next.prosody?.rate ?? 1.0;
    u.pitch = next.prosody?.pitch ?? 1.0;
    this.currentUtterance = u;
    let started = false;

    const handleStart = (): void => {
      if (started) return;
      started = true;
      // 本句起播:游标对齐到该句 PTS(声卡游标=主时钟)
      this.clockOffset = performance.now() - next.pts_ms;
      const isFirst = !this.startedAny;
      this.startedAny = true;
      this.callbacks.onSentenceStart(next.sentence_index, isFirst);
    };
    const handleEnd = (): void => {
      if (this.currentUtterance !== u) return; // 已被打断
      this.speaking = false;
      this.callbacks.onSentenceEnd(next.sentence_index, next.is_last);
      if (next.is_last && this.queue.length === 0) {
        this.clockOffset = null;
        this.startedAny = false;
        this.callbacks.onAllDone();
      } else {
        this.pump();
      }
    };

    u.onstart = handleStart;
    u.onend = handleEnd;
    u.onerror = () => {
      if (this.currentUtterance !== u) return;
      if (!started) {
        // 合成失败 → 哑剧时序:按估算时长走完本句(字幕/口型/动作不受影响)
        handleStart();
        const endTimer = window.setTimeout(() => handleEnd(), next.est_duration_ms);
        this.fallbackTimers.push(endTimer);
        return;
      }
      handleEnd();
    };

    // 哑剧降级:本地 TTS 不可用(无声卡/无中文音色/被策略拦截)时,
    // 按估算时长驱动游标——字幕+口型+动作照常,不允许整机僵死
    const fallbackStart = window.setTimeout(() => {
      if (this.currentUtterance !== u || started) return;
      u.onstart = null;
      u.onend = null;
      u.onerror = null;
      speechSynthesis.cancel();
      handleStart();
      const endTimer = window.setTimeout(() => handleEnd(), next.est_duration_ms);
      this.fallbackTimers.push(endTimer);
    }, 800);
    this.fallbackTimers.push(fallbackStart);

    speechSynthesis.speak(u);
  }
}

/** 拾音(按住说话 PTT,规避 PoC 无 AEC 的自听问题;现场由麦阵+硬件 AEC 承担) */
export class MicManager {
  private recognition: SpeechRecognition | null = null;
  active = false;

  constructor(
    private onPartial: (text: string) => void,
    private onFinal: (text: string) => void,
  ) {}

  get supported(): boolean {
    return 'webkitSpeechRecognition' in window || 'SpeechRecognition' in window;
  }

  start(): void {
    if (!this.supported || this.active) return;
    const Ctor =
      (window as unknown as { SpeechRecognition?: typeof SpeechRecognition }).SpeechRecognition ??
      (window as unknown as { webkitSpeechRecognition: typeof SpeechRecognition }).webkitSpeechRecognition;
    const rec = new Ctor();
    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (ev: SpeechRecognitionEvent) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const r = ev.results[i];
        if (r.isFinal) this.onFinal(r[0].transcript.trim());
        else interim += r[0].transcript;
      }
      if (interim) this.onPartial(interim.trim());
    };
    rec.onend = () => {
      this.active = false;
    };
    this.recognition = rec;
    this.active = true;
    rec.start();
  }

  stop(): void {
    this.recognition?.stop();
    this.active = false;
  }
}
