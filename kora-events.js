// =============================================================================
// ኮራ ስቶክ (Kora Stock v44) — Domain Event Bus & Transactional Outbox (kora-events.js)
// Decouples ERP Core, Commerce Pro & Freight Modules with Zero Circular Coupling
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  const listeners = new Map();
  const MAX_OUTBOX = 300;

  function ensureOutbox() {
    if (!Array.isArray(K.state.outboxEvents)) K.state.outboxEvents = [];
    return K.state.outboxEvents;
  }

  function on(eventName, fn) {
    if (!eventName || typeof fn !== 'function') return () => {};
    if (!listeners.has(eventName)) listeners.set(eventName, new Set());
    listeners.get(eventName).add(fn);
    return () => off(eventName, fn);
  }

  function off(eventName, fn) {
    const set = listeners.get(eventName);
    if (set) {
      set.delete(fn);
      if (set.size === 0) listeners.delete(eventName);
    }
  }

  function emit(eventName, payload = {}, opts = {}) {
    const outbox = ensureOutbox();
    const ev = {
      id: 'evt_' + K.uuid(),
      eventName: String(eventName || 'UNKNOWN'),
      aggregateType: String(opts.aggregateType || 'system'),
      aggregateId: String(opts.aggregateId || ''),
      payload: payload && typeof payload === 'object' ? { ...payload } : {},
      status: 'LOCAL',
      actor: K.curUser?.()?.name || '-',
      createdAt: new Date().toISOString()
    };

    if (opts.persist !== false) {
      outbox.unshift(ev);
      if (outbox.length > MAX_OUTBOX) outbox.length = MAX_OUTBOX;
    }

    if (opts.cloudRpc && K.api?.getToken?.()) {
      const job = K.api.enqueueCloudOp(
        opts.cloudRpc,
        opts.cloudParams || payload,
        opts.postNotifyAction || null,
        opts.label || eventName
      );
      if (job) {
        ev.status = 'QUEUED';
        ev.syncJobId = job.id;
      }
    }

    // Notify exact & wildcard subscribers safely (one failing handler never breaks others)
    const runSet = (set) => {
      if (!set) return;
      set.forEach((fn) => {
        try { fn(ev); }
        catch (err) { K.recordRuntimeError?.(`event:${eventName}`, err?.message || String(err)); }
      });
    };
    runSet(listeners.get(eventName));
    runSet(listeners.get('*'));
    return ev;
  }

  function getOutbox(limit = 50) {
    return ensureOutbox().slice(0, Math.max(1, Number(limit || 50)));
  }

  function getStats() {
    const list = ensureOutbox();
    return {
      total: list.length,
      queued: list.filter((e) => e.status === 'QUEUED').length,
      local: list.filter((e) => e.status === 'LOCAL').length
    };
  }

  const KoraEvents = { on, off, emit, getOutbox, getStats };
  K.events = KoraEvents;
  global.KoraEvents = KoraEvents;
})(window);
