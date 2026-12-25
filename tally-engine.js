import { APP_CONFIG, TAB_REGISTRY } from '../config/tabs.config.js';

const DRAFT_STORAGE_KEY = 'wh_tally_draft_v1';

export class TallyEngine {
  constructor({ warehouseId, userRole, onCommitRpc, onWarehouseRefresh, onStateChange }) {
    this.warehouseId = warehouseId;
    this.canTally = APP_CONFIG.TALLY_ALLOWED_ROLES.includes(userRole);
    this.onCommitRpc = onCommitRpc;
    this.onWarehouseRefresh = onWarehouseRefresh;
    this.onStateChange = onStateChange || (() => {});

    this.activeTab = 'warehouse';
    this.isTallyOpen = false;
    this.isCommitting = false;
    this.voiceEnabled = APP_CONFIG.FLAGS.ENABLE_VOICE_DEFAULT;
    this.draft = this.loadDraft();

    this.boundPopState = this.handlePopState.bind(this);
    window.addEventListener('popstate', this.boundPopState);
  }

  renderBottomNav(containerEl, onTabChanged) {
    const visibleTabs = TAB_REGISTRY.filter((t) => t.enabled());
    containerEl.innerHTML = visibleTabs
      .map(
        (t) => `
        <button class="nav-tab ${t.id === this.activeTab ? 'is-active' : ''}"
                data-tab="${t.id}" type="button" aria-label="${t.label}">
          ${t.icon}
          <span>${t.label}</span>
        </button>`
      )
      .join('');

    containerEl.onclick = (e) => {
      const btn = e.target.closest('[data-tab]');
      if (!btn || this.isTallyOpen) return;
      this.switchTab(btn.dataset.tab);
      if (typeof onTabChanged === 'function') onTabChanged(btn.dataset.tab);
    };
  }

  switchTab(tabId) {
    if (this.activeTab === tabId) return;
    this.activeTab = tabId;

    document.querySelectorAll('[data-view]').forEach((el) => {
      el.hidden = el.dataset.view !== tabId;
    });
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.tab === tabId);
    });
  }

  getDraftCount() {
    return this.draft ? Object.keys(this.draft.counts).length : 0;
  }

  openTally(focusItemId = null) {
    if (!this.canTally || this.isTallyOpen) return;

    if (!this.draft) {
      this.draft = {
        session_id: this.generateUUID(),
        warehouse_id: this.warehouseId,
        started_at: new Date().toISOString(),
        counts: {},
      };
      this.saveDraft();
    }

    this.isTallyOpen = true;
    document.body.classList.add('focus-mode');
    document.getElementById('tally-overlay')?.classList.add('is-open');
    history.pushState({ layer: 'tally' }, '', '#warehouse/tally');

    this.onStateChange();

    if (focusItemId) {
      requestAnimationFrame(() => {
        document
          .getElementById(`tally-row-${focusItemId}`)
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
    }
  }

  requestExitTally() {
    if (!this.isTallyOpen) return;
    this.closeTallyUI();
    if (history.state?.layer === 'tally') {
      history.back();
    }
  }

  handlePopState() {
    if (this.isTallyOpen) {
      this.closeTallyUI();
    }
  }

  closeTallyUI() {
    this.isTallyOpen = false;
    document.body.classList.remove('focus-mode');
    document.getElementById('tally-overlay')?.classList.remove('is-open');
    this.onStateChange();
  }

  adjustCount(itemId, systemQty, delta) {
    if (!this.draft) return 0;
    const prev = this.draft.counts[itemId]?.counted_qty ?? 0;
    const next = Math.max(0, prev + delta);
    return this.setCount(itemId, systemQty, next, delta >= 10 ? 25 : 10);
  }

  setCount(itemId, systemQty, absoluteValue, hapticMs = 10) {
    if (!this.draft) return 0;
    const next = Math.max(0, Number.isFinite(absoluteValue) ? absoluteValue : 0);

    this.draft.counts[itemId] = {
      system_qty: systemQty,
      counted_qty: next,
      updated_at: Date.now(),
    };

    this.saveDraft();
    if (hapticMs > 0) this.triggerHaptic(hapticMs);
    if (this.voiceEnabled) this.speakNumber(next);
    this.onStateChange();
    return next;
  }

  toggleVoice() {
    this.voiceEnabled = !this.voiceEnabled;
    this.triggerHaptic(15);
    return this.voiceEnabled;
  }

  triggerHaptic(ms) {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(ms);
    }
  }

  speakNumber(num) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(String(num));
    utter.rate = 1.2;
    window.speechSynthesis.speak(utter);
  }

  async commitTally(notes = '') {
    if (this.isCommitting || !this.draft) {
      return { ok: false, reason: 'busy_or_empty' };
    }

    const itemsPayload = Object.entries(this.draft.counts).map(([item_id, v]) => ({
      item_id,
      counted_qty: v.counted_qty,
    }));

    if (itemsPayload.length === 0) {
      return { ok: false, reason: 'no_items_counted' };
    }

    this.isCommitting = true;
    try {
      const result = await this.onCommitRpc({
        p_session_id: this.draft.session_id,
        p_warehouse_id: this.draft.warehouse_id,
        p_started_at: this.draft.started_at,
        p_items: itemsPayload,
        p_notes: notes || null,
      });

      this.clearDraft();
      this.closeTallyUI();
      if (typeof this.onWarehouseRefresh === 'function') {
        await this.onWarehouseRefresh();
      }
      return { ok: true, data: result };
    } catch (err) {
      return { ok: false, error: err.message || 'NETWORK_ERROR' };
    } finally {
      this.isCommitting = false;
    }
  }

  loadDraft() {
    try {
      const raw = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed.warehouse_id === this.warehouseId ? parsed : null;
    } catch {
      return null;
    }
  }

  saveDraft() {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(this.draft));
    } catch {}
  }

  clearDraft() {
    this.draft = null;
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    this.onStateChange();
  }

  generateUUID() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
      const r = (Math.random() * 16) | 0;
      const v = c === 'x' ? r : (r & 0x3) | 0x8;
      return v.toString(16);
    });
  }

  destroy() {
    window.removeEventListener('popstate', this.boundPopState);
  }
}
