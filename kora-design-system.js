// =============================================================================
// ኮራ ስቶክ (Kora Stock v36) — Native Design System, Accessibility, History Stack,
// Swipe-Exit & UX Resilience Layer (kora-design-system.js)
// • 100% Native to [data-theme="dark"|"light"] & window.Kora (Zero Theme Clashes)
// • Completes missing KoraGrid selection/action CSS (.kg-sel, .kg-pdf-bar, .kg-adj)
// • WCAG 2.2 AA Contrast, Focus Rings, Tabular Numerals & Safe-Area Touch Targets
// • Real Android Back-Button History Stack + Mobile Swipe-Right to Exit Focus Mode
// • Non-blocking Network Loader, Offline Banner, Empty States & Skeletons (KoraUX)
// =============================================================================
(function (global) {
  'use strict';

  function getK() { return global.Kora || null; }
  function L(am, en) {
    const K = getK();
    return K ? K.L(am, en) : am;
  }
  function escHtml(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  const UX_SVG = {
    emptyBox: '<svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>',
    alert: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>',
    wifiOff: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M2 8.82a15 15 0 0 1 4.17-2.65"/><path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>',
    back: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>',
    retry: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>'
  };

  // ---------------------------------------------------------------------------
  // 1. Native Kora v2.0 Design System & Missing Grid CSS (Zero !important Wars)
  // ---------------------------------------------------------------------------
  function injectDesignSystemCss() {
    let st = document.getElementById('koraDesignSystemCss');
    if (!st) {
      st = document.createElement('style');
      st.id = 'koraDesignSystemCss';
      document.head.appendChild(st);
    }

    st.textContent = `
      /* WCAG 2.2 AA Contrast Refinements (Respects data-theme="dark" & "light") */
      :root {
        --ks-skel-a: #131d2f;
        --ks-skel-b: #1f2e47;
        --ks-focus: 0 0 0 2px var(--bg), 0 0 0 4px var(--teal);
      }
      [data-theme="light"] {
        --muted: #475569;
        --ks-skel-a: #e2e8f0;
        --ks-skel-b: #f1f5f9;
      }

      /* Tabular numerals & Accessible Focus Rings */
      .kpi-val, .t-kpi-val, .b-dot, .mono, td.num, .pill, .badge-cnt, .nav-badge {
        font-variant-numeric: tabular-nums;
      }
      button:focus-visible, a:focus-visible, input:focus-visible,
      select:focus-visible, textarea:focus-visible {
        outline: none;
        box-shadow: var(--ks-focus);
      }

      /* Comfortable Mobile Touch Targets (40-44px without breaking 1-screen Tally) */
      .icon-btn { min-width: 38px; min-height: 38px; }
      .icon-btn.sm { min-width: 34px; min-height: 34px; }
      .subtab { min-height: 36px; display: inline-flex; align-items: center; }
      .drawer-item { min-height: 44px; }
      .btn { min-height: 40px; }
      .btn.sm { min-height: 34px; }
      .inp, .sel { min-height: 40px; }
      .inp.sm, .sel.sm { min-height: 36px; }
      .nav-btn { min-height: 50px; }
      .kg-fbtn, .kg-stab, .kg-mitem { min-height: 38px; }
      .kg-resizer { width: 18px; right: -7px; }

      /* Missing KoraGrid CSS Classes (Fixes invisible row selection & action bar!) */
      tr.kg-adj td:not(.kg-rn) { background: rgba(14, 165, 233, 0.14); }
      tr.kg-sel td:not(.kg-rn) {
        background: rgba(20, 184, 166, 0.22) !important;
        box-shadow: inset 0 1px 0 var(--teal), inset 0 -1px 0 var(--teal);
      }
      tr.kg-sel td.kg-rn {
        background: var(--teal) !important;
        color: #042f2e !important;
        font-weight: 900;
      }
      td.kg-edit-cell {
        cursor: text;
        background-image: linear-gradient(135deg, transparent 88%, rgba(20,184,166,0.45) 88%);
      }
      .kg-pdf-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 8px 10px; flex-shrink: 0;
        background: var(--surface-elev); border-top: 1.5px solid var(--teal);
        color: var(--text);
      }

      /* Tablet / Desktop Responsive Container Scaling */
      @media (min-width: 820px) {
        .shell { max-width: 1020px; }
        .bottom-nav { max-width: 560px; }
      }

      /* Swipe-Right Exit Visual Indicator */
      #ksSwipePill {
        position: fixed; left: 0; top: 50%; transform: translate(-110%, -50%);
        z-index: 960; pointer-events: none; height: 42px; padding: 0 14px 0 10px;
        border-radius: 0 21px 21px 0; background: var(--teal); color: var(--btn-teal-clr);
        font-size: 12px; font-weight: 900; display: flex; align-items: center; gap: 6px;
        box-shadow: 0 8px 24px var(--shadow); opacity: 0; transition: opacity 0.14s ease;
      }

      /* Top Async Network Progress Bar */
      @keyframes ksTopProg { 0% { transform: translateX(-100%); } 100% { transform: translateX(300%); } }
      @keyframes ksShimmer { 0% { background-position: -220% 0; } 100% { background-position: 220% 0; } }
      #ksTopLoader {
        position: fixed; top: 0; left: 0; right: 0; height: 3px; z-index: 995;
        pointer-events: none; opacity: 0; transition: opacity 0.18s ease;
        background: rgba(20, 184, 166, 0.18); overflow: hidden;
      }
      #ksTopLoader.active { opacity: 1; }
      #ksTopLoader::after {
        content: ''; display: block; width: 35%; height: 100%;
        background: var(--teal); animation: ksTopProg 1.05s infinite ease-in-out;
      }

      /* Skeletons, Empty State & Offline/Error Banners */
      .ks-skel {
        border-radius: 9px;
        background: linear-gradient(90deg, var(--ks-skel-a) 25%, var(--ks-skel-b) 50%, var(--ks-skel-a) 75%);
        background-size: 220% 100%; animation: ksShimmer 1.3s infinite linear;
      }
      .ks-empty-box {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        text-align: center; padding: 24px 16px; gap: 6px;
        background: var(--surface); border: 1px dashed var(--border-strong); border-radius: 13px;
      }
      .ks-empty-ico {
        width: 52px; height: 52px; border-radius: 15px;
        background: var(--pill-teal-bg); color: var(--teal);
        display: flex; align-items: center; justify-content: center;
      }
      .ks-err-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 9px 12px; border-radius: 12px; margin-bottom: 6px; flex-shrink: 0;
        background: var(--toast-err-bg); border: 1px solid var(--toast-err-brd); color: var(--toast-err-clr);
        font-size: 11.5px; font-weight: 800;
      }
      .ks-err-banner.offline {
        background: var(--toast-warn-bg); border-color: var(--toast-warn-brd); color: var(--toast-warn-clr);
      }
      .ks-err-left { display: flex; align-items: center; gap: 8px; min-width: 0; flex: 1; }

      @media (prefers-reduced-motion: reduce) {
        *, *::before, *::after { animation-duration: 0.01ms !important; transition-duration: 0.01ms !important; }
      }
    `;
  }

  // ---------------------------------------------------------------------------
  // 2. Real Android Back-Button History Stack (Fixes PWA Exit Bug!)
  // ---------------------------------------------------------------------------
  function installHistoryBackStack() {
    const K = getK();
    if (!K || !K.ui || global._ksHistoryHooked) return;
    global._ksHistoryHooked = true;

    const pushLayer = (layer) => {
      try { window.history.pushState({ koraLayer: layer }, ''); } catch {}
    };

    const wrap = (obj, key, layer) => {
      if (!obj || typeof obj[key] !== 'function') return;
      const orig = obj[key].bind(obj);
      obj[key] = function () {
        const res = orig.apply(this, arguments);
        pushLayer(layer);
        return res;
      };
    };

    wrap(K.ui, 'openModal', 'modal');
    wrap(K.ui, 'openPicker', 'picker');
    wrap(K.ui, 'verifyPin', 'pin');
    wrap(K.ui, 'openDrawer', 'drawer');
    if (global.KoraGrid) wrap(global.KoraGrid, 'open', 'grid');

    const origSwitch = K.ui.switchMainTab.bind(K.ui);
    K.ui.switchMainTab = function (tab) {
      const prev = K.state.activeMainTab;
      const res = origSwitch(tab);
      if (tab === 'tally' && prev !== 'tally') pushLayer('tally');
      return res;
    };

    window.addEventListener('popstate', () => {
      if (K.state.activeMainTab === 'tally' &&
          !document.getElementById('mainModal')?.classList.contains('open') &&
          !document.getElementById('pinModal')?.classList.contains('open') &&
          !global.KoraGrid?.isOpen()) {
        K.ui.exitTallyFocus();
      }
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Mobile Swipe-Right to Exit Focus Mode (Tally & Live Grid)
  // ---------------------------------------------------------------------------
  function installSwipeExit() {
    if (global._ksSwipeExitDone) return;
    global._ksSwipeExitDone = true;

    let pill = document.getElementById('ksSwipePill');
    if (!pill) {
      pill = document.createElement('div');
      pill.id = 'ksSwipePill';
      pill.innerHTML = `${UX_SVG.back}<span>${escHtml(L('ተመለስ', 'Back'))}</span>`;
      document.body.appendChild(pill);
    }

    let active = false, sx = 0, sy = 0, lastDx = 0;

    function canSwipe(target, x) {
      const K = getK();
      if (!K || !K.state.loggedIn) return false;
      if (document.querySelector('.modal-bg.open')) return false;
      if (target?.closest?.('#koraSgTrack, .kg-resizer, .sig-pad, input, select, textarea, .chip-row, .kg-fmtbar, .kg-tabs')) return false;

      if (global.KoraGrid?.isOpen()) {
        const wrap = document.querySelector('.kg-wrap');
        return x <= 48 || !wrap || wrap.scrollLeft <= 2;
      }
      return K.state.activeMainTab === 'tally';
    }

    document.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) { active = false; return; }
      const t = e.touches[0];
      if (!canSwipe(e.target, t.clientX)) { active = false; return; }
      active = true; sx = t.clientX; sy = t.clientY; lastDx = 0;
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (!active || e.touches.length !== 1) return;
      const t = e.touches[0], dx = t.clientX - sx, dy = Math.abs(t.clientY - sy);
      if (dx < 10 || dy > 65 || dy > dx * 0.72) {
        if (dy > 45 && dx < 28) active = false;
        pill.style.opacity = '0'; pill.style.transform = 'translate(-110%, -50%)'; lastDx = 0;
        return;
      }
      lastDx = dx;
      const pct = Math.min(1, dx / 84);
      pill.style.opacity = String(pct);
      pill.style.transform = `translate(${Math.round(-110 + pct * 110)}%, -50%)`;
    }, { passive: true });

    const done = () => {
      if (!active) return;
      active = false;
      pill.style.opacity = '0'; pill.style.transform = 'translate(-110%, -50%)';
      if (lastDx >= 78) {
        const K = getK();
        K?.vib(16);
        if (global.KoraGrid?.isOpen()) global.KoraGrid.close();
        else if (K?.state.activeMainTab === 'tally') K.ui?.exitTallyFocus();
      }
      lastDx = 0;
    };
    document.addEventListener('touchend', done, { passive: true });
    document.addEventListener('touchcancel', done, { passive: true });
  }

  // ---------------------------------------------------------------------------
  // 4. Network Loader, Offline Resilience Banner & UX Helpers (No Heavy Observer!)
  // ---------------------------------------------------------------------------
  let inflight = 0;
  function installNetworkUX() {
    if (global._ksNetUxDone || typeof global.fetch !== 'function') return;
    global._ksNetUxDone = true;

    let bar = document.getElementById('ksTopLoader');
    if (!bar) {
      bar = document.createElement('div');
      bar.id = 'ksTopLoader';
      document.body.appendChild(bar);
    }

    const origFetch = global.fetch.bind(global);
    global.fetch = function () {
      inflight++;
      bar.classList.add('active');
      return origFetch.apply(global, arguments)
        .then((res) => {
          if (res && res.status >= 500) {
            showError({
              message: L('የአገልጋይ ግንኙነት ችግር ተከስቷል። ደግመው ይሞክሩ።', 'Server connection error. Please retry.'),
              onRetry: () => getK()?.ui?.renderAll()
            });
          }
          return res;
        })
        .catch((err) => {
          if (!navigator.onLine) syncOfflineBanner();
          throw err;
        })
        .finally(() => {
          inflight = Math.max(0, inflight - 1);
          if (inflight === 0) bar.classList.remove('active');
        });
    };
  }

  function syncOfflineBanner() {
    const shell = document.getElementById('appShell');
    const viewRoot = document.getElementById('viewRoot');
    if (!shell || !viewRoot) return;
    const old = document.getElementById('ksOfflineBanner');
    if (navigator.onLine) { if (old) old.remove(); return; }
    if (old) return;
    const el = document.createElement('div');
    el.id = 'ksOfflineBanner';
    el.className = 'ks-err-banner offline';
    el.setAttribute('role', 'status');
    el.innerHTML = `<div class="ks-err-left">${UX_SVG.wifiOff}<span>${escHtml(L('ኦፍላይን ሁኔታ — መረጃዎች ስልኩ ላይ ተቀምጠው ሲመለስ ይላካሉ።', 'Offline mode — changes are saved locally.'))}</span></div>`;
    shell.insertBefore(el, viewRoot);
  }

  function showError({ message, onRetry } = {}) {
    const shell = document.getElementById('appShell');
    const viewRoot = document.getElementById('viewRoot');
    if (!shell || !viewRoot) return;
    document.getElementById('ksInlineErr')?.remove();
    const el = document.createElement('div');
    el.id = 'ksInlineErr';
    el.className = 'ks-err-banner';
    el.setAttribute('role', 'alert');
    el.innerHTML = `
      <div class="ks-err-left">${UX_SVG.alert}<span>${escHtml(message || L('ችግር ተከስቷል', 'Something went wrong'))}</span></div>
      <div style="display:flex;gap:5px;">
        ${typeof onRetry === 'function' ? `<button type="button" class="btn muted sm" data-ks-retry="1">${UX_SVG.retry}</button>` : ''}
        <button type="button" class="btn muted sm" data-ks-close="1">✕</button>
      </div>`;
    el.querySelector('[data-ks-close]')?.addEventListener('click', () => el.remove());
    el.querySelector('[data-ks-retry]')?.addEventListener('click', () => { el.remove(); onRetry(); });
    shell.insertBefore(el, viewRoot);
  }

  function boot() {
    injectDesignSystemCss();
    installHistoryBackStack();
    installSwipeExit();
    installNetworkUX();
    syncOfflineBanner();
    if (!global._ksOnlineHooked) {
      global._ksOnlineHooked = true;
      window.addEventListener('online', syncOfflineBanner);
      window.addEventListener('offline', syncOfflineBanner);
    }
  }

  global.KoraUX = {
    showError,
    clearError: () => document.getElementById('ksInlineErr')?.remove(),
    emptyHtml: (title, desc = '') => `
      <div class="ks-empty-box">
        <div class="ks-empty-ico">${UX_SVG.emptyBox}</div>
        <b>${escHtml(title || L('ምንም መረጃ የለም', 'No records found'))}</b>
        ${desc ? `<div class="muted-sm">${escHtml(desc)}</div>` : ''}
      </div>`,
    skeletonHtml: (rows = 3) => `
      <div style="display:flex;flex-direction:column;gap:8px;">
        ${Array.from({ length: rows }, () => `<div class="card"><div class="ks-skel" style="height:15px;width:48%;"></div><div class="ks-skel" style="height:12px;width:78%;"></div></div>`).join('')}
      </div>`
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})(window);
