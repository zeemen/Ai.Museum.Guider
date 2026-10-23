/** Verified bytes -> injected local presenter. Presenter must commit only while isCurrent(). */
import { assertWire, AgentWireError } from '../contract/agent-wire.js';

export class ReviewedAvatarAdapter {
  constructor({ catalogue, presenter, emit, traceId, presenterTimeoutMs = 1000 } = {}) {
    if (!catalogue || typeof catalogue.authorize !== 'function' || typeof catalogue.isAuthorized !== 'function' ||
        typeof catalogue.defaultClipId !== 'function' || !presenter ||
        typeof presenter.present !== 'function' || typeof presenter.stop !== 'function' ||
        typeof emit !== 'function' || typeof traceId !== 'string' || !traceId ||
        !Number.isInteger(presenterTimeoutMs) || presenterTimeoutMs < 1 || presenterTimeoutMs > 10000) {
      throw new AgentWireError('avatar_invalid_configuration');
    }
    this.catalogue = catalogue;
    this.presenter = presenter;
    this.emit = emit;
    this.traceId = traceId;
    this.timeoutMs = presenterTimeoutMs;
    this.lastTurn = 0;
    this.closedTurn = -1;
    this.faulted = false;
    this.generation = 0;
    this.active = null;
    this.receipts = new Map();
    this.closed = false;
    this.closePromise = null;
  }

  async #bounded(call) {
    let timer;
    try {
      return await Promise.race([Promise.resolve().then(call), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new AgentWireError('avatar_presenter_timeout')), this.timeoutMs);
      })]);
    } finally { clearTimeout(timer); }
  }

  apply(command) {
    if (this.closed) throw new AgentWireError('avatar_closed');
    assertWire('avatar-command', command);
    if (command.trace_id !== this.traceId || !command.command_id || command.command_id.length > 200) {
      throw new AgentWireError('avatar_command_mismatch');
    }
    command = structuredClone(command);
    const fingerprint = JSON.stringify(command);
    const prior = this.receipts.get(command.command_id);
    if (prior) {
      if (prior.fingerprint !== fingerprint) throw new AgentWireError('avatar_command_reused');
      return prior.promise;
    }
    if (this.receipts.size >= 1024) throw new AgentWireError('avatar_receipt_capacity');
    const promise = this.#apply(command);
    this.receipts.set(command.command_id, { fingerprint, promise });
    return promise;
  }

  close() {
    if (this.closePromise) return this.closePromise;
    this.closed = true;
    const previous = this.active;
    this.active = null;
    previous?.controller.abort();
    this.closePromise = Promise.resolve().then(async () => {
      try {
        await this.#bounded(() => this.presenter.stop({
          generation: previous?.generation ?? this.generation, turnId: previous?.turnId ?? this.lastTurn }));
      } finally {
        try {
          if (typeof this.presenter.close === 'function') await this.#bounded(() => this.presenter.close());
          else if (typeof this.presenter.destroy === 'function') await this.#bounded(() => this.presenter.destroy());
        } finally { this.receipts.clear(); }
      }
      return { ok: true };
    });
    return this.closePromise;
  }

  async #apply(command) {
    const turnId = command.turn_id;
    if (turnId < this.lastTurn) return { stale: true };
    if (this.faulted && !['stop_speaking', 'reset'].includes(command.action)) throw new AgentWireError('avatar_presenter_faulted');
    if (['stop_speaking', 'reset'].includes(command.action)) {
      const previous = this.active;
      this.active = null;
      this.lastTurn = turnId;
      this.closedTurn = Math.max(this.closedTurn, turnId);
      previous?.controller.abort();
      try {
        await this.#bounded(() => this.presenter.stop({ generation: previous?.generation ?? this.generation, turnId }));
        if (command.action === 'reset') this.faulted = false;
      } catch { this.faulted = true; throw new AgentWireError('avatar_stop_failed'); }
      if (this.closed || turnId !== this.lastTurn || this.active !== null) return { stale: true };
      this.emit({ type: 'avatar.event', source: 'avatar', turnId,
        payload: { action: command.action === 'reset' ? 'reset' : 'stopped', playing: false } });
      return { stopped: true };
    }
    if (turnId <= this.closedTurn) return { stale: true };
    const state = { start_speaking: 'speaking', play_idle: 'idle', play_listening: 'listening', play_clip: null };
    if (!Object.hasOwn(state, command.action)) throw new AgentWireError('avatar_action_not_supported');
    const previous = this.active;
    const active = { generation: ++this.generation, turnId, controller: new AbortController() };
    this.active = active;
    this.lastTurn = turnId;
    previous?.controller.abort();
    const alive = () => this.active === active && !active.controller.signal.aborted;
    const current = () => alive() && (!active.asset || this.catalogue.isAuthorized(active.asset, command));
    try {
      if (previous) await this.#bounded(() => this.presenter.stop({ generation: previous.generation, turnId: previous.turnId }));
      if (!current()) return { cancelled: true };
      const clipId = command.clip_id ?? (state[command.action] && this.catalogue.defaultClipId(state[command.action]));
      const asset = await this.catalogue.authorize(clipId, command);
      if (!alive()) return { cancelled: true };
      active.asset = asset;
      if (!current()) throw new AgentWireError('avatar_review_changed');
      await this.#bounded(() => this.presenter.present({ asset, turnId, generation: active.generation,
        signal: active.controller.signal, isCurrent: current }));
      if (!alive()) return { cancelled: true };
      if (!current()) throw new AgentWireError('avatar_review_changed');
      this.emit({ type: 'avatar.event', source: 'avatar', turnId,
        payload: { action: command.action, clip_id: asset.clipId, playing: true,
          catalogue_revision: asset.revision, content_sha256: asset.sha256 } });
      return { ok: true, clipId: asset.clipId };
    } catch {
      if (!alive()) return { cancelled: true };
      active.controller.abort();
      this.active = null;
      // Stop is generation-scoped: a late cleanup cannot stop a newer presentation.
      try { await this.#bounded(() => this.presenter.stop({ generation: active.generation, turnId })); }
      catch { this.faulted = true; }
      throw new AgentWireError('avatar_asset_or_presenter_failed');
    }
  }
}
