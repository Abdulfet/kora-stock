import { APP_CONFIG } from '../config/tabs.config.js';
import { DataAdapter } from './supabase-adapter.js';
import { TallyEngine } from './tally-engine.js';

const adapter = new DataAdapter();
let warehouseItems = [];
let marketLoaded = false;
let currentTheme = localStorage.getItem('app_theme') || 'auto';

const els = {
  bottomNav: document.getElementById('bottom-nav'),
  whList: document.getElementById('warehouse-list'),
  whSearch: document.getElementById('warehouse-search'),
  btnOpenTally: document.getElementById('btn-open-tally'),
  draftBanner: document.getElementById('draft-banner'),
  migrationTip: document.getElementById('migration-tip'),
  btnDismissTip: document.getElementById('btn-dismiss-tip'),
  tallyList: document.getElementById('tally-list'),
  tallySearch: document.getElementById('tally-search'),
  btnTallyBack: document.getElementById('btn-tally-back'),
  btnTallyVoice: document.getElementById('btn-tally-voice'),
  btnTallySaveDraft: document.getElementById('btn-tally-draft'),
  btnTallyCommit: document.getElementById('btn-tally-commit'),
  marketGrid: document.getElementById('market-grid'),
  marketSearch: document.getElementById('market-search'),
  btnTheme: document.getElementById('btn-theme-toggle'),
  btnBlur: document.getElementById('btn-privacy-blur'),
  toast: document.getElementById('toast'),
};

const engine = new TallyEngine({
  warehouseId: APP_CONFIG.DEFAULT_WAREHOUSE_ID,
  userRole: APP_CONFIG.DEFAULT_USER_ROLE,
  onCommitRpc: (payload) => adapter.commitTallySession(payload),
  onWarehouseRefresh: () => loadWarehouse(),
  onStateChange: () => syncUIState(),
});

function showToast(message) {
  els.toast.textContent = message;
  els.toast.classList.add('is-visible');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => els.toast.classList.remove('is-visible'), 2600);
}

function applyTheme(mode) {
  currentTheme = mode;
  localStorage.setItem('app_theme', mode);
  if (mode === 'auto') {
    document.documentElement.removeAttribute('data-theme');
    els.btnTheme.textContent = '🌗';
  } else if (mode === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    els.btnTheme.textContent = '🌙';
  } else {
    document.documentElement.setAttribute('data-theme', 'light');
    els.btnTheme.textContent = '☀️';
  }
}

els.btnTheme.addEventListener('click', () => {
  const order = ['auto', 'light', 'dark'];
  applyTheme(order[(order.indexOf(currentTheme) + 1) % order.length]);
});

els.btnBlur.addEventListener('click', () => {
  const active = document.body.classList.toggle('privacy-blur');
  els.btnBlur.textContent = active ? '🙈' : '👁️';
});

function initMigrationTooltip() {
  const dismissed = localStorage.getItem('tally_migration_tip_seen');
  if (APP_CONFIG.FLAGS.SHOW_MIGRATION_TOOLTIP && !dismissed && engine.canTally) {
    els.migrationTip.hidden = false;
  }
  els.btnDismissTip.addEventListener('click', () => {
    localStorage.setItem('tally_migration_tip_seen', '1');
    els.migrationTip.hidden = true;
  });
}

async function loadWarehouse() {
  try {
    warehouseItems = await adapter.fetchWarehouseStock(APP_CONFIG.DEFAULT_WAREHOUSE_ID);
    renderWarehouseList(els.whSearch.value);
    if (engine.isTallyOpen) renderTallyList(els.tallySearch.value);
  } catch {
    els.whList.innerHTML = `<div class="card">የመጋዘን መረጃ መጫን አልተቻለም።</div>`;
  }
}

function renderWarehouseList(query = '') {
  const q = query.trim().toLowerCase();
  const filtered = warehouseItems.filter(
    (it) => !q || it.name.toLowerCase().includes(q) || it.category.toLowerCase().includes(q)
  );

  if (filtered.length === 0) {
    els.whList.innerHTML = `<div class="card">የተገኘ ዕቃ የለም።</div>`;
    return;
  }

  let lastCategory = '';
  els.whList.innerHTML = filtered
    .map((it) => {
      const catHeader =
        it.category !== lastCategory
          ? `<div class="category-divider">${it.category}</div>`
          : '';
      lastCategory = it.category;
      return `
        ${catHeader}
        <div class="stock-row" data-item-id="${it.id}">
          <div>
            <div class="item-name">${it.name}</div>
            <div class="item-meta">${it.sku} • ${it.unit}</div>
          </div>
          <div class="qty-pill">${it.quantity}</div>
        </div>`;
    })
    .join('');
}

let pressTimer = null;
els.whList.addEventListener('pointerdown', (e) => {
  const row = e.target.closest('.stock-row');
  if (!row || !engine.canTally) return;
  pressTimer = setTimeout(() => {
    engine.triggerHaptic(20);
    engine.openTally(row.dataset.itemId);
    renderTallyList(els.tallySearch.value);
  }, 480);
});
['pointerup', 'pointerleave', 'pointercancel', 'scroll'].forEach((ev) => {
  els.whList.addEventListener(ev, () => clearTimeout(pressTimer));
});

function renderTallyList(query = '') {
  const q = query.trim().toLowerCase();
  const filtered = warehouseItems.filter(
    (it) => !q || it.name.toLowerCase().includes(q) || it.category.toLowerCase().includes(q)
  );

  els.tallyList.innerHTML = filtered
    .map((it) => {
      const draftRow = engine.draft?.counts[it.id];
      const hasCount = Boolean(draftRow);
      const counted = hasCount ? draftRow.counted_qty : '';
      const variance = hasCount ? draftRow.counted_qty - it.quantity : 0;
      const varSign = variance > 0 ? `+${variance}` : `${variance}`;

      return `
        <div class="tally-card ${hasCount ? 'is-counted' : ''}" id="tally-row-${it.id}" data-id="${it.id}" data-sys="${it.quantity}">
          <div class="tally-top">
            <div class="item-name">${it.name}</div>
            ${hasCount ? `<span class="variance-chip ${variance === 0 ? 'zero' : 'diff'}">${varSign}</span>` : ''}
          </div>
          <div class="tally-stats">
            <span>ሲስተም: <strong>${it.quantity}</strong></span>
            <span>የተቆጠረ:</span>
            <input type="number" min="0" inputmode="numeric" class="tally-count-input"
                   value="${counted}" placeholder="0" aria-label="${it.name}" />
          </div>
          <div class="tally-controls-row">
            <button type="button" class="tally-step-btn" data-delta="-1">-1</button>
            <button type="button" class="tally-step-btn primary" data-delta="1">+1</button>
            <button type="button" class="tally-step-btn bulk" data-delta="10">+10</button>
          </div>
        </div>`;
    })
    .join('');
}

els.tallyList.addEventListener('click', (e) => {
  const btn = e.target.closest('.tally-step-btn');
  if (!btn) return;
  const card = btn.closest('.tally-card');
  engine.adjustCount(card.dataset.id, Number(card.dataset.sys), Number(btn.dataset.delta));
  renderTallyList(els.tallySearch.value);
});

els.tallyList.addEventListener('change', (e) => {
  if (!e.target.classList.contains('tally-count-input')) return;
  const card = e.target.closest('.tally-card');
  engine.setCount(card.dataset.id, Number(card.dataset.sys), Number(e.target.value), 0);
  renderTallyList(els.tallySearch.value);
});

async function loadMarket(search = '') {
  els.marketGrid.innerHTML = `<div class="card">ገበያ በመጫን ላይ...</div>`;
  try {
    const items = await adapter.fetchMarketListings({ search });
    marketLoaded = true;
    if (items.length === 0) {
      els.marketGrid.innerHTML = `<div class="card">በአሁኑ ጊዜ የገበያ ዕቃ አልተገኘም።</div>`;
      return;
    }
    const badgeLabels = { in_stock: 'በክምችት አለ', limited: 'ውስን ክምችት', out_of_stock: 'አልቋል' };
    els.marketGrid.innerHTML = items
      .map(
        (m) => `
        <div class="market-card">
          <div>
            <span class="badge ${m.availability_badge}">${badgeLabels[m.availability_badge] || ''}</span>
            <div class="item-name" style="margin-top:8px;">${m.name}</div>
            <div class="item-meta">${m.category} • ${m.unit}</div>
          </div>
          <div class="price-tag">${Number(m.market_price).toLocaleString()} ብር</div>
        </div>`
      )
      .join('');
  } catch {
    els.marketGrid.innerHTML = `
      <div class="card" style="grid-column: 1 / -1;">
        <div class="item-name">የገበያ መረጃ ለጊዜው አይገኝም</div>
        <div class="item-meta">መጋዘን እና ቆጠራ ያለምንም መስተጓጎል መጠቀም ይችላሉ።</div>
      </div>`;
  }
}

function syncUIState() {
  els.btnOpenTally.hidden = !engine.canTally;
  const draftCount = engine.getDraftCount();
  if (engine.canTally && draftCount > 0) {
    els.draftBanner.hidden = false;
    els.draftBanner.textContent = `⚡ ያልተጠናቀቀ ቆጠራ (${draftCount}/${warehouseItems.length || '—'}) — ቀጥል →`;
  } else {
    els.draftBanner.hidden = true;
  }
}

els.btnOpenTally.addEventListener('click', () => {
  engine.openTally();
  renderTallyList(els.tallySearch.value);
});

els.draftBanner.addEventListener('click', () => {
  engine.openTally();
  renderTallyList(els.tallySearch.value);
});

els.btnTallyBack.addEventListener('click', () => engine.requestExitTally());
els.btnTallySaveDraft.addEventListener('click', () => {
  engine.requestExitTally();
  showToast('ቆጠራው በረቂቅ ተቀምጧል');
});

els.btnTallyVoice.addEventListener('click', () => {
  const on = engine.toggleVoice();
  els.btnTallyVoice.textContent = on ? '🔊' : '🔇';
  showToast(on ? 'የድምፅ ንባብ በርቷል' : 'የድምፅ ንባብ ጠፍቷል');
});

els.btnTallyCommit.addEventListener('click', async () => {
  els.btnTallyCommit.disabled = true;
  els.btnTallyCommit.textContent = 'በመመዝገብ ላይ...';

  const res = await engine.commitTally();
  els.btnTallyCommit.disabled = false;
  els.btnTallyCommit.textContent = '✓ ቆጠራ አጠናቅቅ';

  if (res.ok) {
    showToast(`ቆጠራ ተጠናቀቀ (${res.data.items_counted} ዕቃ)`);
    marketLoaded = false;
  } else if (res.reason === 'no_items_counted') {
    showToast('ቢያንስ አንድ ዕቃ ይቁጠሩ');
  } else {
    showToast('ኔትወርክ የለም — ረቂቁ በደህና ተቀምጧል');
  }
});

els.whSearch.addEventListener('input', (e) => renderWarehouseList(e.target.value));
els.tallySearch.addEventListener('input', (e) => renderTallyList(e.target.value));
els.marketSearch.addEventListener('input', (e) => loadMarket(e.target.value));

applyTheme(currentTheme);
engine.renderBottomNav(els.bottomNav, (tabId) => {
  if (tabId === 'market' && !marketLoaded) loadMarket(els.marketSearch.value);
});
initMigrationTooltip();
loadWarehouse().then(() => syncUIState());

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
