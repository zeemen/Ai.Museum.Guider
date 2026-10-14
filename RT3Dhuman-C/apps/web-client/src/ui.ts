/**
 * 终端 UI 控制(参照线框图 T1–T9):
 * - 界面即状态机:每个对话状态对应一组 chips/横幅/控制条表达
 * - 字幕句级高亮:已播墨色/当前蓝色/未播灰色/作废划线(T5-②)
 * - 延迟是 UI 的一部分:THINKING 态垫话+"正在查资料…"+等待出口(T4)
 */
import type { DialogState } from '@rt3d/protocol';

// ---------- 句级字幕(T3 双态 + T5 句级高亮) ----------

export class TurnSubtitle {
  private card = document.getElementById('subtitle-card')!;
  private sentences = new Map<number, string>();
  private current = -1;
  private dead = false;
  private hideTimer: number | null = null;

  private show(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
    this.card.classList.add('show');
  }

  /** 新一轮回答开始 */
  reset(): void {
    this.sentences.clear();
    this.current = -1;
    this.dead = false;
  }

  addSentence(index: number, text: string): void {
    if (this.dead) return;
    this.sentences.set(index, text);
    this.render();
  }

  setCurrent(index: number): void {
    if (this.dead) return;
    this.current = index;
    this.render();
  }

  private render(): void {
    this.show();
    const parts: string[] = ['<span class="who">博小知:</span>'];
    const keys = [...this.sentences.keys()].sort((a, b) => a - b);
    for (const i of keys) {
      const cls = this.dead && i >= this.current ? 'dead' : i === this.current ? 'cur' : i > this.current ? 'pending' : '';
      parts.push(`<span class="s ${cls}">${escapeHtml(this.sentences.get(i) ?? '')}</span>`);
    }
    this.card.innerHTML = parts.join('');
    this.card.scrollTop = this.card.scrollHeight;
  }

  /** 打断:未播句灰显作废,短暂保留后清屏(T5-② "它记住了被打断的位置") */
  markInterrupted(): void {
    if (this.sentences.size === 0) {
      this.clear();
      return;
    }
    this.dead = true;
    this.render();
    this.scheduleClear(1600);
  }

  /** 倾听:识别中灰色,已确认墨色(T3-②) */
  showListening(partial: string): void {
    this.show();
    this.card.innerHTML = `<span class="dim">正在聆听…</span><br><span class="user-line">${escapeHtml(partial)}<span class="dim">…</span></span>`;
  }

  showUserQuery(text: string): void {
    this.show();
    this.card.innerHTML = `<span class="user-line"><b>您:</b>${escapeHtml(text)}</span>`;
  }

  /** 思考垫话:诚实但不焦虑,不用进度条(T4-②) */
  showFiller(text: string): void {
    this.show();
    this.card.innerHTML = `<span class="who">博小知:</span><span class="s">${escapeHtml(text)}</span><br><span class="dim">正在查资料…</span>`;
  }

  scheduleClear(delayMs: number): void {
    if (this.hideTimer) clearTimeout(this.hideTimer);
    this.hideTimer = window.setTimeout(() => this.clear(), delayMs);
  }

  clear(): void {
    this.card.classList.remove('show');
    this.card.innerHTML = '';
    this.sentences.clear();
    this.current = -1;
    this.dead = false;
  }
}

// ---------- 状态驱动的 chips / 横幅 / 状态栏 ----------

export interface StateUiActions {
  ask: (text: string) => void;
  interrupt: () => void;
}

export class StateUi {
  private chipsRow = document.getElementById('chips-row')!;
  private notice = document.getElementById('notice')!;
  private stateChip = document.getElementById('state-chip')!;
  private onlineDot = document.getElementById('online-dot')!;
  private onlineText = document.getElementById('online-text')!;
  /** 示范提问(迎宾 T2-③):高频 FAQ TOP3,后台可换 */
  demoQuestions: string[] = [];

  constructor(private actions: StateUiActions) {
    const clock = document.getElementById('clock')!;
    const tickClock = (): void => {
      clock.textContent = new Date().toTimeString().slice(0, 5);
    };
    tickClock();
    setInterval(tickClock, 20_000);
  }

  setConnected(ok: boolean): void {
    this.onlineDot.classList.toggle('off', !ok);
    this.onlineText.textContent = ok ? '在线' : '离线模式';
    if (ok) {
      this.hideNotice();
    } else {
      // T8 降级告知三要素:发生了什么+还能做什么+何时恢复
      this.showNotice('<b>网络有点累</b>,已切换离线模式:触屏提问照常服务,恢复后我会第一时间告诉您。');
    }
  }

  showNotice(html: string): void {
    this.notice.innerHTML = html;
    this.notice.classList.add('show');
  }

  hideNotice(): void {
    this.notice.classList.remove('show');
  }

  /** 界面即状态机:一屏对应一态(T0 原则1) */
  update(state: DialogState): void {
    this.stateChip.textContent = stateLabel(state);
    switch (state) {
      case 'IDLE':
      case 'ATTRACT':
        this.setChips([{ text: '走近我,或点下方直接提问', info: true }]);
        break;
      case 'LISTENING':
        this.setChips(this.demoQuestions.map((q) => ({ text: q, onClick: () => this.actions.ask(q) })));
        break;
      case 'THINKING':
        // T4-③ 等待中的出口:把等待主动权交还用户
        this.setChips([
          { text: '换个问法', onClick: () => this.actions.interrupt() },
          ...this.demoQuestions.slice(0, 2).map((q) => ({ text: q, onClick: () => this.actions.ask(q) })),
        ]);
        break;
      case 'SPEAKING_QA':
      case 'ACTING':
      case 'TOUR':
        this.setChips([
          { text: '随时开口打断我', info: true, on: true },
          { text: '⏹ 停止播报', onClick: () => this.actions.interrupt() },
        ]);
        break;
      case 'FAREWELL':
        this.setChips([{ text: '欢迎再来~', info: true }]);
        break;
      case 'DEGRADED':
      case 'OFFLINE':
        this.setChips(this.demoQuestions.map((q) => ({ text: q, onClick: () => this.actions.ask(q) })));
        break;
      default:
        this.setChips([]);
    }
  }

  private setChips(chips: Array<{ text: string; onClick?: () => void; info?: boolean; on?: boolean }>): void {
    this.chipsRow.innerHTML = '';
    for (const c of chips) {
      const el = document.createElement('span');
      el.className = `chip${c.info ? ' info' : ''}${c.on ? ' on' : ''}`;
      el.textContent = c.text;
      if (c.onClick) el.addEventListener('click', c.onClick);
      this.chipsRow.append(el);
    }
  }
}

const STATE_LABELS: Partial<Record<DialogState, string>> = {
  BOOT: '启动中',
  IDLE: '待机',
  ATTRACT: '待机',
  GREETING: '迎宾',
  LISTENING: '倾听中',
  THINKING: '思考中',
  SPEAKING_QA: '讲解中',
  TOUR: '讲解中',
  ACTING: '操作中',
  INTERRUPTED: '已打断',
  FAREWELL: '送别',
  DEGRADED: '降级',
  OFFLINE: '离线',
};

function stateLabel(s: DialogState): string {
  return STATE_LABELS[s] ?? s;
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]!);
}
