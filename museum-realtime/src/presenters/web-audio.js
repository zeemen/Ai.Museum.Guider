/** Browser PCM output with generation ownership, bounded scheduling and expiring playback lease. */
export class WebAudioPlayer {
  constructor({ contextFactory = () => new AudioContext(), clock = () => performance.now(), onStopped = () => {} } = {}) {
    this.contextFactory = contextFactory; this.clock = clock; this.context = null;
    this.onStopped = onStopped; this.stops = new Map();
    this.active = null; this.closedGeneration = -1; this.destroyed = false;
  }
  get ready() { return !this.destroyed && this.context?.state === 'running'; }
  async enable() {
    if (this.destroyed) throw new Error('audio_closed');
    this.context ??= this.contextFactory();
    if (typeof this.context.getOutputTimestamp !== 'function') throw new Error('audio_output_clock_unavailable');
    await this.context.resume();
    if (!this.ready) throw new Error('audio_not_enabled');
  }
  _outputTime() { return this.context.getOutputTimestamp().contextTime; }
  _current(active) { return this.ready && this.active === active && this.clock() < active.expires; }
  async _wait(active, predicate) {
    while (true) {
      if (!this._current(active)) throw new Error('audio_cancelled');
      if (predicate()) return;
      await new Promise(r => setTimeout(r, 4));
    }
  }
  async write({ generation, turnId, index, bytes, leaseMs }) {
    if (!this.ready || !(bytes instanceof Uint8Array) || !bytes.length || bytes.length > 96000 || bytes.length % 2 ||
        !Number.isSafeInteger(generation) || generation < 1 || !Number.isSafeInteger(turnId) || turnId < 1 ||
        !Number.isInteger(index) || index < 0 || !Number.isInteger(leaseMs) || leaseMs < 100 || leaseMs > 2000) throw new Error('audio_invalid_chunk');
    if (this.stops.size) throw new Error('audio_stop_pending');
    if (generation <= this.closedGeneration) throw new Error('audio_stale');
    let active = this.active;
    if (!active) {
      if (index !== 0) throw new Error('audio_out_of_order');
      active = { generation, turnId, index: 0, expires: this.clock() + leaseMs, sources: new Set(), end: this.context.currentTime, busy: false, bytes: 0 };
      this.active = active;
      active.timer = setInterval(() => { if (!this._current(active)) void this.stop({ generation }).catch(() => {}); },20);
    }
    if (active.generation !== generation || active.turnId !== turnId || active.index !== index || active.busy || !this._current(active)) throw new Error('audio_out_of_order');
    active.bytes += bytes.length; if (active.bytes > 2880000) { await this.stop({generation}); throw new Error('audio_limit'); }
    active.busy = true; active.expires = this.clock() + leaseMs;
    try {
      const buffer = this.context.createBuffer(1,bytes.length / 2,24000); const channel = buffer.getChannelData(0);
      const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
      for (let i=0;i<channel.length;i++) channel[i] = view.getInt16(i*2,true)/32768;
      const source = this.context.createBufferSource(); source.buffer = buffer; source.connect(this.context.destination);
      const start = Math.max(active.end,this.context.currentTime + 0.015); active.end = start + channel.length/24000;
      active.sources.add(source); source.onended = () => { active.sources.delete(source); source.disconnect(); };
      source.start(start);
      await this._wait(active,()=>this._outputTime() >= start);
      active.index++; return { played:true };
    } catch (error) { await this.stop({generation}).catch(()=>{}); throw error; }
    finally { active.busy = false; }
  }
  probe({ generation, turnId, leaseMs }) {
    const active = this.active;
    if (active?.generation === generation && active.turnId === turnId && this._current(active)) {
      active.expires = this.clock() + leaseMs;
      return { ready:this.ready, state:'playing' };
    }
    return { ready:this.ready, state:'stopped' };
  }
  async drain({generation}) {
    const active=this.active;
    if (!active || active.generation!==generation) throw new Error('audio_stale');
    await this._wait(active,()=>!active.sources.size && this._outputTime()>=active.end);
    return { drained:true };
  }
  stop({generation}) {
    const previous=this.stops.get(generation);
    if(previous && !previous.failed)return previous.promise;
    const active=this.active;
    if(active && active.generation!==generation)return Promise.resolve({stale:true});
    this.closedGeneration=Math.max(this.closedGeneration,generation);
    if(!active && !previous)return Promise.resolve({stopped:true});
    const record=previous ?? {cutoff:this.context.currentTime,turnId:active?.turnId,generation};
    if(active){
      clearInterval(active.timer);this.active=null;
      for(const source of active.sources){try{source.stop();}catch{}source.disconnect();}active.sources.clear();
    }
    record.failed=false;
    record.promise=(async()=>{
      const deadline=this.clock()+600;
      while(this._outputTime()<record.cutoff){
        if(!this.ready || this.clock()>=deadline)throw new Error('audio_stop_unconfirmed');
        await new Promise(r=>setTimeout(r,4));
      }
      this.stops.delete(generation);this.onStopped({turnId:record.turnId,generation});return {stopped:true};
    })().catch(error=>{record.failed=true;throw error;});
    this.stops.set(generation,record);
    record.promise.then(()=>this.stops.delete(generation),()=>{});
    return record.promise;
  }

  destroy() {
    this.destroyed=true;const active=this.active;this.active=null;
    if(active){clearInterval(active.timer);for(const s of active.sources){try{s.stop();}catch{}s.disconnect();}active.sources.clear();}
    void this.context?.close().catch(()=>{});
  }
}
