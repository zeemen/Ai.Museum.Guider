/**
 * Cancellation Token —— 打断 / 取消的统一下行通道（B04 Task 016）。
 *
 * 约定：
 *  - 一次 Turn 一个 token；barge-in 或 stop 指令会 cancel 该 token。
 *  - 所有参与方（Mock Agent / Mock TTS / Mock Avatar / Real Gateway）都必须
 *    在关键节点检查 token.cancelled，做到「可中断」。
 *  - token 取消**不抛错**，由各环节自行优雅收口（AI_INTERRUPTED 态）。
 */

let counter = 0;

export class CancellationToken {
  constructor(turnId, label = 'turn') {
    this.id = `CTX-${String(++counter).padStart(4, '0')}`;
    this.turnId = turnId;
    this.label = label;
    this.cancelled = false;
    this.cancelledAt = null;
    this.reason = null;
    this._listeners = new Set();
  }

  cancel(reason = 'barge_in') {
    if (this.cancelled) return false;
    this.cancelled = true;
    this.cancelledAt = Date.now();
    this.reason = reason;
    const listeners = [...this._listeners];
    this._listeners.clear();
    for (const fn of listeners) {
      // One adapter's cleanup failure must not prevent other requests cancelling.
      try { fn(reason); } catch { /* cancellation is a non-throwing signal */ }
    }
    return true;
  }

  onCancel(fn) {
    if (this.cancelled) {
      fn(this.reason);
      return () => {};
    }
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  throwIfCancelled() {
    if (this.cancelled) {
      const err = new Error(`任务已被取消：${this.reason}`);
      err.name = 'CancelledError';
      err.cancelled = true;
      throw err;
    }
  }
}

export class CancellationRegistry {
  constructor() {
    this.tokens = new Map(); // turnId -> token
  }

  issue(turnId, label) {
    this.cancel(turnId, 'superseded'); // 同一 turn 只保留最新 token
    const token = new CancellationToken(turnId, label);
    this.tokens.set(turnId, token);
    return token;
  }

  get(turnId) {
    return this.tokens.get(turnId) ?? null;
  }

  cancel(turnId, reason = 'barge_in') {
    const t = this.tokens.get(turnId);
    return t ? t.cancel(reason) : false;
  }

  cancelAll(reason = 'shutdown') {
    let n = 0;
    for (const t of this.tokens.values()) if (t.cancel(reason)) n += 1;
    return n;
  }
}
