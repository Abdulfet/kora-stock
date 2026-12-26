// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0 — v36) — Warehouse, Tally & Transport 2.0 (kora-ops.js)
// Covers:
// • Fast Entry (OUT/IN/Transfer, Multi-Unit Support, Safe Drag Basket, Stock Guard)
// • Full Ledger CRUD (Void/Restore, Edit + Chain Recalc, Hard Delete, Bin Card, Share)
// • Rack Map & Smart Multi-Format QR Scanner + Branch-Configured Alerts
// • Industrial Tally (Smart Focus Capsule, Hard-Stop, Per-Carrier Debounce, Voice)
// • Transport 2.0 (OSRM Real Road Routing + Alternatives, Clean Markers, Pin Picker,
//   Digital Signature Delivery Confirmation, Trip Costs, Gate Pass & Fleet)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;
  if (!K.mod) K.mod = {};

  // Transient operational state (cleared cleanly on logout via clearDrafts)
  let entryMode = 'OUT'; // 'OUT' | 'IN' | 'TRANSFER'
  let entryPageLimit = 60;
  let lastEntryQuery = '';
  let entryBasket = [];
  let transferBasket = [];
  let transferDest = '';
  let entryForm = {
    branch: '', docNo: '', party: '', ref: '', driver: '', plate: '',
    fiscal: '', po: '', license: '', receiver: '', kg: '', note: '', photoData: '', customFields: {}
  };
  let activeRackKey = ''; // 'branch|code' (prevents Rack A collision across branches)
  let bulkMapMode = false;
  let bulkMapSlots = {};
  let activeBinSlots = [];

  let tallyPaused = false;
  let lastTapMs = 0;
  let workerLastTap = [0, 0, 0, 0];
  let ppSide = 0;
  let qrStream = null;
  let qrLoopId = null;

  // Transport 2.0 & Map State
  let leafletMap = null;
  let pickerMap = null;
  let leafletLoading = null;
  let routeLayerGroup = null;
  let selectedOrderId = null;
  let cachedRoutes = [];
  let selectedRouteIdx = 0;
  let routeReqSeq = 0;
  let pickerCoords = { lat: 8.9974, lng: 38.7892 };
  let podPhotoDraft = '';

  const DISPATCH_STAGES = [
    { k: 'open',       am: 'ክፍት',         en: 'Open',       cls: 'amber' },
    { k: 'assigned',   am: 'ሹፌር ተመድቧል',  en: 'Assigned',   cls: 'primary' },
    { k: 'loading',    am: 'በመጫን ላይ',     en: 'Loading',    cls: 'teal' },
    { k: 'in_transit', am: 'በጉዞ ላይ',      en: 'In Transit', cls: 'teal' },
    { k: 'arrived',    am: 'ደርሷል',        en: 'Arrived',    cls: 'emerald' },
    { k: 'delivered',  am: 'ተረክቧል',       en: 'Delivered',  cls: 'emerald' }
  ];

  const PRESET_ZONES = [
    { name: 'ቦሌ',         lat: 8.9974, lng: 38.7892 },
    { name: 'መገናኛ',       lat: 9.0205, lng: 38.8024 },
    { name: 'መርካቶ',       lat: 9.0308, lng: 38.7369 },
    { name: 'ቃሊቲ / አቃቂ',   lat: 8.8950, lng: 38.7710 },
    { name: 'ሳሪስ',        lat: 8.9522, lng: 38.7655 },
    { name: 'ሲኤምሲ',       lat: 9.0227, lng: 38.8520 },
    { name: 'ጀሞ / ለቡ',     lat: 8.9570, lng: 38.7185 },
    { name: 'ፒያሳ',        lat: 9.0331, lng: 38.7501 },
    { name: 'ካዛንቺስ',      lat: 9.0175, lng: 38.7675 },
    { name: 'አዳማ',        lat: 8.5400, lng: 39.2700 }
  ];

  function ensureOpsCss() {
    if (document.getElementById('koraOpsCss')) return;
    const st = document.createElement('style');
    st.id = 'koraOpsCss';
    st.textContent = `
      .kops-pin-wrap { position: relative; width: 0; height: 0; }
      .kops-pin-pill {
        position: absolute; left: 0; bottom: 0; transform: translate(-50%, -7px);
        width: max-content; max-width: 168px; padding: 4px 9px; border-radius: 12px;
        font-size: 11px; font-weight: 800; line-height: 1.2;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
        display: inline-flex; align-items: center; gap: 4px;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.45); pointer-events: auto;
      }
      .kops-pin-pill.wh { background: #0f172a; color: #5eead4; border: 2px solid #14b8a6; }
      .kops-pin-pill.truck { background: #064e3b; color: #ecfdf5; border: 2px solid #10b981; }
      .kops-pin-pill.truck.off { background: #1e293b; color: #cbd5e1; border-color: #64748b; }
      .kops-pin-pill.drop { background: #78350f; color: #fef3c7; border: 2px solid #f59e0b; }
      .kops-pin-dot {
        position: absolute; left: 0; top: 0; transform: translate(-50%, -50%);
        width: 10px; height: 10px; border-radius: 50%;
        background: #14b8a6; border: 2px solid #ffffff;
        box-shadow: 0 0 8px rgba(0, 0, 0, 0.6);
      }
      .kops-pin-dot.drop { background: #f59e0b; }
      .kops-alt-bar { display: flex; gap: 5px; overflow-x: auto; scrollbar-width: none; padding: 2px 0; }
      .kops-alt-bar::-webkit-scrollbar { display: none; }
      .kops-alt-chip {
        height: 30px; padding: 0 10px; border-radius: 15px; flex-shrink: 0;
        border: 1px solid var(--border-strong); background: var(--surface);
        color: var(--text); font-size: 11px; font-weight: 800;
        display: inline-flex; align-items: center; gap: 5px;
      }
      .kops-alt-chip.on { background: var(--seg-teal-bg); border-color: var(--teal); color: var(--teal-ink); }
      .kops-picker-map {
        width: 100%; height: 185px; border-radius: 11px; overflow: hidden;
        border: 1px solid var(--border-strong); margin-top: 6px;
      }
      .kops-steps { display: grid; grid-template-columns: repeat(6, 1fr); gap: 3px; margin: 2px 0; }
      .kops-step-bar { height: 4px; border-radius: 2px; background: var(--border-strong); }
      .kops-step-bar.on { background: var(--teal); }
    `;
    document.head.appendChild(st);
  }

  function getEntryBranch() {
    const me = K.curUser();
    if (me?.branch && me.branch !== 'all') return me.branch;
    return K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
  }

  function resetEntryHeader(br) {
    const branch = br || getEntryBranch();
    entryForm = {
      branch,
      docNo: K.getSuggestedBranchDoc(branch),
      party: '', ref: '', driver: '', plate: '', fiscal: '', po: '',
      license: '', receiver: K.curUser()?.name || '', kg: '', note: '', photoData: '', customFields: {}
    };
  }

  function ensureEntryHeaderBranch() {
    const br = getEntryBranch();
    if (!entryForm.branch || entryForm.branch !== br) {
      resetEntryHeader(br);
    }
    if (!entryForm.docNo) entryForm.docNo = K.getSuggestedBranchDoc(br);
    if (!entryForm.receiver) entryForm.receiver = K.curUser()?.name || '';
  }

  // ---------------------------------------------------------------------------
  // 1. Warehouse Router (Entry, Ledger Preview, Rack Map, Alerts)
  // ---------------------------------------------------------------------------
  function getActiveTallySummary() {
    const t = K.state.tally || {};
    const tks = (t.tickets || []).filter((x) => Array.isArray(x.items) && x.items.length > 0);
    const ticketStrokes = tks.reduce((acc, tk) => acc + tk.items.reduce((s, it) => s + (it.strokes?.length || 0), 0), 0);
    const freeStrokes = (t.free?.strokes || []).length;
    const auditStrokes = (t.audit?.strokes || []).length;
    const totalStrokes = ticketStrokes + freeStrokes + auditStrokes;
    const nLoads = K.mod.trade?.collectNotifications?.()?.loads?.length || 0;
    const badge = tks.length || (totalStrokes > 0 ? totalStrokes : nLoads);
    let totalQty = 0;
    if (tks.length) totalQty = tks.reduce((acc, tk) => acc + tk.items.reduce((s, it) => s + sumStrokes(it.strokes), 0), 0);
    else if (auditStrokes > 0) totalQty = sumStrokes(t.audit.strokes);
    else if (freeStrokes > 0) totalQty = sumStrokes(t.free.strokes);
    return {
      ticketCount: tks.length,
      pendingLoads: nLoads,
      totalStrokes,
      totalQty: K.round4(totalQty),
      hasActiveWork: tks.length > 0 || totalStrokes > 0,
      badge
    };
  }

  function buildWarehouseTallyBanner() {
    if (K.state.cfg.counter === false) return '';
    const s = getActiveTallySummary();
    if (!s.hasActiveWork) return '';
    const detail = s.ticketCount > 0
      ? K.L(`${s.ticketCount} የጭነት ቲኬት${s.totalQty > 0 ? ` · ${K.fmtNum(s.totalQty)} ተቆጥሯል` : ''}`, `${s.ticketCount} active ticket(s)${s.totalQty > 0 ? ` · ${K.fmtNum(s.totalQty)} counted` : ''}`)
      : K.L(`ያልተጠናቀቀ ቆጠራ (${s.totalStrokes} ሸክም · ${K.fmtNum(s.totalQty)} ፍሬ)`, `In-progress tally (${s.totalStrokes} loads · ${K.fmtNum(s.totalQty)})`);
    return `
      <div class="notif-item" style="border-color:var(--teal);background:var(--seg-teal-bg);cursor:pointer;" onclick="Kora.ui.openTallyFromWarehouse()">
        <div style="display:flex;align-items:center;gap:8px;min-width:0;">
          <span style="color:var(--teal);display:inline-flex;">${K.ico('tally', 'ic-sm')}</span>
          <div style="min-width:0;">
            <b style="color:var(--teal-ink);font-size:12px;">${K.esc(K.L('ቆጠራ በሂደት ላይ', 'Tally In Progress'))}</b>
            <div class="muted-sm">${K.esc(detail)}</div>
          </div>
        </div>
        <span class="btn teal sm" style="pointer-events:none;">${K.esc(K.L('ቀጥል →', 'Resume →'))}</span>
      </div>`;
  }

  function renderWarehouse(sub, root) {
    destroyLeafletMap();
    if (sub === 'tally') {
      if (K.state.cfg.counter !== false) K.ui?.openTallyFromWarehouse?.();
      else renderFastEntry(root);
      return;
    }
    if (sub === 'entry') { renderFastEntry(root); return; }
    if (sub === 'stock') { renderWarehouseStockTab(root); return; }
    if (sub === 'map') { renderRackMap(root); return; }
    renderAlertsTab(root);
  }

  function renderWarehouseStockTab(root) {
    const br = K.state.branchScope;
    const pend = (K.state.purchasesLedger || []).filter((p) => p.status === 'pending' && (br === 'all' || p.branch === br));
    const trf = (K.state.branchTransfers || []).filter((x) => x.status === 'IN_TRANSIT' && (br === 'all' || x.toBranch === br));

    const headerHtml = `
      ${pend.length ? `
        <div class="card" style="border-color:var(--amber);">
          <b style="color:var(--amber);">${K.esc(K.t('pendingInbound'))} (${pend.length})</b>
          ${pend.map((p) => `
            <div class="notif-item warn">
              <div style="min-width:0;"><b>${K.esc(p.itemName)} · ${K.fmtNum(p.qty)} ${K.esc(p.unit)}</b><div class="muted-sm">${K.esc(p.branchDoc || p.purNo)} · ${K.esc(p.supplier)} · ${K.esc(p.branch)}</div></div>
              <button type="button" class="btn emerald sm" onclick="KoraTrade.receivePendingPurchase('${K.escJs(p.id)}')">${K.esc(K.t('receiveNow'))}</button>
            </div>`).join('')}
        </div>` : ''}
      ${trf.length ? `
        <div class="card" style="border-color:var(--primary);">
          <b style="color:var(--primary);">${K.esc(K.t('inTransit'))} (${trf.length})</b>
          ${trf.map((x) => `
            <div class="notif-item cyan">
              <div style="min-width:0;"><b>${K.esc(x.transferNo)} · ${K.esc(x.fromBranch)} ➔ ${K.esc(x.toBranch)}</b><div class="muted-sm">${(x.items || []).map((i) => `${K.esc(i.name)} (${K.fmtNum(i.sentQty)})`).join('፣ ')}</div></div>
              <button type="button" class="btn primary sm" onclick="KoraOps.openReceiveTransferModal('${K.escJs(x.id)}')">${K.esc(K.t('receiveNow'))}</button>
            </div>`).join('')}
        </div>` : ''}
      <div id="whStockInner"></div>`;

    root.innerHTML = headerHtml;
    const inner = document.getElementById('whStockInner');
    if (inner && K.mod.trade) K.mod.trade.renderDashboard('stock', inner);
  }

  // ---------------------------------------------------------------------------
  // 2. Fast Warehouse Entry (OUT / IN / TRANSFER + Multi-Unit + Safe Drag Basket)
  // ---------------------------------------------------------------------------
  function renderFastEntry(root) {
    ensureEntryHeaderBranch();
    const br = getEntryBranch();
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const otherBranches = K.state.branches.filter((b) => b.name !== br);
    if (!transferDest || transferDest === br || !otherBranches.some((b) => b.name === transferDest)) {
      transferDest = otherBranches[0]?.name || br;
    }

    const isTrf = entryMode === 'TRANSFER';
    const isIn = entryMode === 'IN';
    const list = isTrf ? transferBasket : entryBasket;
    const picked = {};
    list.forEach((b) => { picked[String(b.itemId)] = (picked[String(b.itemId)] || 0) + Number(b.qty || 0); });
    const basketTot = K.round4(list.reduce((s, b) => s + Number(b.qty || 0), 0));

    const allCats = Array.from(new Set(K.state.inventory.map((i) => (i.category || '').trim()).filter(Boolean))).sort((a, b) => a.localeCompare(b));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && allCats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const items = K.state.inventory.slice().sort((a, b) => {
      const ca = (a.category || '').localeCompare(b.category || '');
      return ca !== 0 ? ca : K.compareItemsSmart(a.name, b.name, a.category || '');
    }).filter((it) => (activeCat === 'ALL' || (it.category || '').trim() === activeCat) && (!q || `${it.name} ${it.category || ''} ${it.zoneCode || ''} ${it.sku || ''}`.toLowerCase().includes(q)));

    let formHtml = '';
    if (isTrf) {
      formHtml = `
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ከቅርንጫፍ', 'From'))}</label><input class="inp sm" readonly value="${K.esc(br)}"></div>
          <div><label class="lbl">${K.esc(K.L('ወደ ቅርንጫፍ', 'To'))}</label>
            <select class="sel sm" onchange="KoraOps.setTransferDest(this.value)">
              ${otherBranches.map((b) => `<option value="${K.esc(b.name)}" ${transferDest === b.name ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="grid-2">
          <input class="inp sm" value="${K.esc(entryForm.driver)}" placeholder="${K.esc(K.t('driver'))}" oninput="KoraOps.setFormField('driver',this.value)">
          <input class="inp sm mono" value="${K.esc(entryForm.plate)}" placeholder="${K.esc(K.t('plate'))}" oninput="KoraOps.setFormField('plate',this.value)">
        </div>
        <input class="inp sm" value="${K.esc(entryForm.note)}" placeholder="${K.esc(K.t('notePh'))}" oninput="KoraOps.setFormField('note',this.value)">`;
    } else if (isIn) {
      formHtml = `
        <div class="grid-2">
          <input class="inp sm mono" value="${K.esc(entryForm.docNo)}" placeholder="${K.esc(K.t('docNo'))}" oninput="KoraOps.setFormField('docNo',this.value)">
          <input class="inp sm" value="${K.esc(entryForm.party)}" placeholder="${K.esc(K.t('supplier'))}" oninput="KoraOps.setFormField('party',this.value)">
        </div>
        <div class="grid-2">
          <input class="inp sm" value="${K.esc(entryForm.driver)}" placeholder="${K.esc(K.t('driver'))}" oninput="KoraOps.setFormField('driver',this.value)">
          <input class="inp sm mono" value="${K.esc(entryForm.plate)}" placeholder="${K.esc(K.t('plate'))}" oninput="KoraOps.setFormField('plate',this.value)">
        </div>
        ${K.state.cfg.modSupplierForm ? `
          <div class="grid-2">
            <input class="inp sm mono" value="${K.esc(entryForm.fiscal)}" placeholder="${K.esc(K.t('fiscalNo'))}" oninput="KoraOps.setFormField('fiscal',this.value)">
            <input class="inp sm mono" value="${K.esc(entryForm.po)}" placeholder="${K.esc(K.t('poNo'))}" oninput="KoraOps.setFormField('po',this.value)">
          </div>
          <div class="grid-2">
            <input class="inp sm mono" value="${K.esc(entryForm.license)}" placeholder="${K.esc(K.t('licenseNo'))}" oninput="KoraOps.setFormField('license',this.value)">
            <input class="inp sm" value="${K.esc(entryForm.receiver)}" placeholder="${K.esc(K.t('receiverName'))}" oninput="KoraOps.setFormField('receiver',this.value)">
          </div>
          <div class="card-row">
            <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(entryForm.photoData ? K.L('ፎቶ ተያይዟል ✓', 'Photo Attached ✓') : K.L('የደረሰኝ ፎቶ', 'Attach Photo'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraOps.onSupplierPhoto(this)"></label>
            ${entryForm.photoData ? `<button type="button" class="btn ghost sm" onclick="KoraOps.clearSupplierPhoto()">${K.ico('close', 'ic-xs')}</button>` : ''}
          </div>` : ''}`;
    } else {
      const opt = [];
      if (K.state.cfg.showPadField) opt.push(`<input class="inp sm" value="${K.esc(entryForm.ref)}" placeholder="${K.esc(K.t('padNo'))}" oninput="KoraOps.setFormField('ref',this.value)">`);
      if (K.state.cfg.showDriverField) {
        opt.push(`<input class="inp sm" value="${K.esc(entryForm.driver)}" placeholder="${K.esc(K.t('driver'))}" oninput="KoraOps.setFormField('driver',this.value)">`);
        opt.push(`<input class="inp sm mono" value="${K.esc(entryForm.plate)}" placeholder="${K.esc(K.t('plate'))}" oninput="KoraOps.setFormField('plate',this.value)">`);
      }
      if (K.state.cfg.showKgField) opt.push(`<input type="number" class="inp sm mono" value="${K.esc(entryForm.kg)}" placeholder="${K.esc(K.t('weightKg'))}" oninput="KoraOps.setFormField('kg',this.value)">`);
      if (K.state.cfg.showNoteField) opt.push(`<input class="inp sm" value="${K.esc(entryForm.note)}" placeholder="${K.esc(K.t('notePh'))}" oninput="KoraOps.setFormField('note',this.value)">`);
      formHtml = `
        <div class="grid-2">
          <input class="inp sm mono" value="${K.esc(entryForm.docNo)}" placeholder="${K.esc(K.t('docNo'))}" oninput="KoraOps.setFormField('docNo',this.value)">
          <input class="inp sm" value="${K.esc(entryForm.party)}" placeholder="${K.esc(K.t('customer'))}" oninput="KoraOps.setFormField('party',this.value)">
        </div>
        ${opt.length ? `<div class="grid-2">${opt.join('')}</div>` : ''}`;
    }

    const customWhHtml = typeof K.renderCustomFieldsHtml === 'function' ? K.renderCustomFieldsHtml('warehouse', entryForm.customFields || {}, 'wh_cf_') : '';

    root.innerHTML = `
      <div class="seg">
        <button type="button" class="seg-btn ${entryMode === 'OUT' ? 'out' : ''}" onclick="KoraOps.setEntryMode('OUT')">${K.esc(K.t('modeOut'))}</button>
        <button type="button" class="seg-btn ${entryMode === 'IN' ? 'in' : ''}" onclick="KoraOps.setEntryMode('IN')">${K.esc(K.t('modeIn'))}</button>
        ${K.state.cfg.modTransfer && otherBranches.length ? `<button type="button" class="seg-btn ${isTrf ? 'teal' : ''}" onclick="KoraOps.setEntryMode('TRANSFER')">${K.esc(K.t('modeTransfer'))}</button>` : ''}
      </div>

      <div class="card">${formHtml}${customWhHtml}</div>

      ${allCats.length > 1 ? `
        <div class="chip-row" role="tablist" aria-label="${K.esc(K.L('ምድቦች', 'Categories'))}">
          <button type="button" class="f-chip ${activeCat === 'ALL' ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('ALL')">${K.esc(K.L('ሁሉም', 'All'))}</button>
          ${allCats.map((c) => `<button type="button" class="f-chip ${activeCat === c ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('${K.escJs(c)}')">${K.esc(c)}</button>`).join('')}
        </div>` : ''}

      <div class="card-row">
        <span class="muted-sm">${K.esc(br)} · ${items.length} ${K.esc(K.L('ዕቃዎች', 'items'))}</span>
        <button type="button" class="btn muted sm" onclick="KoraAdmin.openItemModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newItem'))}</span></button>
      </div>

      <div class="tile-grid">
        ${(() => {
          if (q !== lastEntryQuery) { lastEntryQuery = q; entryPageLimit = 60; }
          const vis = items.slice(0, entryPageLimit);
          const tilesHtml = vis.map((it) => {
            const bal = K.getItemStock(it, br);
            const resQ = K.getReservedQty(it.id, br);
            const avail = K.getAvailableStock(it, br);
            const isZeroOut = !isIn && avail <= 0;
            return `
              <div class="tile ${picked[String(it.id)] ? 'picked' : ''} ${isZeroOut ? 'dim' : ''}" onclick="KoraOps.openQuickQty('${K.escJs(it.id)}')">
                <div class="card-row" style="flex-wrap:nowrap;">
                  <b style="font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(it.name)}</b>
                  <span class="mono" style="font-size:11.5px;font-weight:900;color:${avail <= 0 ? 'var(--amber)' : 'var(--emerald)'};">${K.fmtNum(bal)}</span>
                </div>
                <div class="card-row muted-sm">
                  <span style="display:inline-flex;align-items:center;gap:3px;">${K.ico('box', 'ic-xs')}<span>${K.esc(it.zoneCode || '-')} · ${K.esc(K.getUnitLabel(it))}${resQ > 0 ? ` · ${K.L('የተያዘ', 'Res')}:${K.fmtNum(resQ)}` : ''}</span></span>
                  <button type="button" class="btn ghost sm" style="height:24px;min-height:24px;padding:0 6px;color:var(--teal);border-color:var(--teal);" onclick="event.stopPropagation();KoraOps.jumpItemToTally('${K.escJs(it.id)}')">${K.ico('tally', 'ic-xs')}</button>
                </div>
              </div>`;
          }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData')) : K.esc(K.t('noData'))}</div>`;
          const moreBtn = items.length > vis.length
            ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraOps.loadMoreEntryItems()">${K.esc(K.L(`ተጨማሪ አሳይ (${vis.length}/${items.length})`, `Load More (${vis.length}/${items.length})`))}</button>`
            : '';
          return tilesHtml + moreBtn;
        })()}
      </div>

      ${list.length ? `
        <div class="card" style="border-color:var(--teal);">
          <div class="card-row">
            <b style="color:var(--teal);">${list.length} · ${K.fmtNum(basketTot)}</b>
            <div style="display:flex;gap:5px;">
              ${!isTrf ? `<button type="button" class="btn muted sm" onclick="KoraOps.sendBasketToTally()">${K.ico('tally', 'ic-xs')}<span>${K.esc(K.t('sendToTally'))}</span></button>` : ''}
              <button type="button" class="btn ${isTrf ? 'teal' : (isIn ? 'emerald' : 'danger')} sm" onclick="KoraOps.submitEntry(this)">
                ${K.esc(isTrf ? K.t('submitTransfer') : (isIn ? K.t('submitIn') : K.t('submitOut')))}
              </button>
            </div>
          </div>
          <div id="koraEntryBasketList" style="display:flex;flex-direction:column;gap:5px;"></div>
        </div>` : ''}`;

    if (list.length) renderBasketRows(list, isIn, isTrf);
  }

  // Uses live DOM row lookup instead of stale inline index (Fixes drag-reorder corruption)
  function renderBasketRows(list, isIn, isTrf) {
    const box = document.getElementById('koraEntryBasketList');
    if (!box) return;
    box.innerHTML = '';
    list.forEach((b, i) => {
      const row = document.createElement('div');
      row.className = 'basket-row';
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:6px;width:100%;">
          <span class="drag-handle">${i + 1}</span>
          <span style="flex:1;min-width:0;font-size:12px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(b.name)} <small class="muted-sm">(${K.esc(b.unit || '')})</small></span>
          <input type="number" min="0.01" step="any" class="inp sm mono b-q-inp" style="width:74px;text-align:center;" value="${b.qty}">
          <button type="button" class="icon-btn sm b-del-btn" style="color:var(--rose);">${K.ico('close', 'ic-xs')}</button>
        </div>
        ${isIn ? `<input class="inp sm b-rem-inp" style="height:28px;font-size:11px;" value="${K.esc(b.remark || '')}" placeholder="${K.esc(K.t('lineRemark'))}">` : ''}`;

      row.querySelector('.drag-handle').addEventListener('pointerdown', (e) => startBasketDrag(row, list, box, e));
      row.querySelector('.b-q-inp').addEventListener('input', (e) => {
        const idx = Array.from(box.children).indexOf(row);
        if (idx >= 0) list[idx].qty = Math.max(0, Number(e.target.value || 0));
      });
      row.querySelector('.b-del-btn').addEventListener('click', () => {
        const idx = Array.from(box.children).indexOf(row);
        if (idx >= 0) { list.splice(idx, 1); K.vib(14); K.ui?.renderView(); }
      });
      const remEl = row.querySelector('.b-rem-inp');
      if (remEl) {
        remEl.addEventListener('input', (e) => {
          const idx = Array.from(box.children).indexOf(row);
          if (idx >= 0) list[idx].remark = e.target.value;
        });
      }
      box.appendChild(row);
    });
  }

  function startBasketDrag(rowEl, list, box, e) {
    if (list.length <= 1) return;
    e.preventDefault();
    let curIdx = Array.from(box.children).indexOf(rowEl);
    rowEl.classList.add('dragging');
    K.vib(20);
    const onMove = (ev) => {
      const rows = Array.from(box.children);
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i].getBoundingClientRect();
        if (ev.clientY >= r.top && ev.clientY <= r.bottom && i !== curIdx) {
          const moved = list.splice(curIdx, 1)[0];
          list.splice(i, 0, moved);
          box.insertBefore(rowEl, i < curIdx ? rows[i] : rows[i].nextSibling);
          curIdx = i;
          Array.from(box.children).forEach((el, k) => {
            const h = el.querySelector('.drag-handle');
            if (h) h.textContent = String(k + 1);
          });
          K.vib(10);
          break;
        }
      }
    };
    const onEnd = () => {
      rowEl.classList.remove('dragging');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }

  function openQuickQty(itemId) {
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it) return;
    const br = getEntryBranch();
    const avail = K.getAvailableStock(it, br);
    const isIn = entryMode === 'IN';
    const hasSub = Number(it.packSize || 1) > 1;
    K.vib(14);
    K.ui?.openModal(it.name, `
      <div class="sub-card">
        <div class="card-row">
          <span class="muted-sm">${K.esc(K.formatLoc(it))}</span>
          <span class="pill teal">${K.esc(K.L('የሚሸጥ', 'Avail'))}: ${K.fmtNum(avail)} ${K.esc(K.getUnitLabel(it))}</span>
        </div>
        ${hasSub ? `
          <div>
            <label class="lbl">${K.esc(K.L('መለኪያ', 'Unit'))}</label>
            <select id="qkUnitMode" class="sel sm">
              <option value="main">${K.esc(K.getUnitLabel(it))} (1)</option>
              <option value="sub">${K.esc(K.getSubUnitLabel(it))} (1/${it.packSize})</option>
            </select>
          </div>` : ''}
        <input id="qkQty" type="number" min="0.01" step="any" inputmode="decimal" class="inp mono" style="height:44px;font-size:19px;text-align:center;" placeholder="${K.esc(K.t('qty'))}" onkeydown="if(event.key==='Enter') KoraOps.confirmQuickQty('${K.escJs(it.id)}')">
        ${isIn ? `<input id="qkRem" class="inp sm" placeholder="${K.esc(K.t('lineRemark'))}">` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.confirmQuickQty('${K.escJs(it.id)}')">${K.esc(K.t('add'))}</button>`);
    setTimeout(() => document.getElementById('qkQty')?.focus(), 40);
  }

  function confirmQuickQty(itemId) {
    const rawQty = K.round4(Math.max(0, Number(document.getElementById('qkQty')?.value || 0)));
    const remark = (document.getElementById('qkRem')?.value || '').trim();
    const uMode = document.getElementById('qkUnitMode')?.value || 'main';
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it || rawQty <= 0) return;

    const ps = Math.max(1, Number(it.packSize || 1));
    const qty = uMode === 'sub' ? K.round4(rawQty / ps) : rawQty;
    const noteSuffix = uMode === 'sub' ? `${K.fmtNum(rawQty)} ${K.getSubUnitLabel(it)}` : '';
    const finalRemark = [noteSuffix, remark].filter(Boolean).join(' · ');

    if (entryMode === 'TRANSFER') {
      const ex = transferBasket.find((x) => K.sameId(x.itemId, itemId));
      if (ex) ex.qty = K.round4(ex.qty + qty);
      else transferBasket.push({ lineKey: 'ln_' + Date.now(), itemId: it.id, name: it.name, unit: K.getUnitLabel(it), qty });
    } else if (entryMode === 'IN' && finalRemark) {
      entryBasket.push({
        lineKey: 'ln_' + Date.now() + '_' + Math.random().toString(36).slice(2, 4),
        itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', qty, remark: finalRemark
      });
    } else {
      const ex = entryBasket.find((x) => K.sameId(x.itemId, itemId) && !x.remark);
      if (ex) ex.qty = K.round4(ex.qty + qty);
      else entryBasket.push({ lineKey: 'ln_' + Date.now(), itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', qty, remark: finalRemark });
    }

    K.vib(16); K.ui?.closeModal(); K.ui?.renderView();
  }

  function submitEntry(btn) {
    if (typeof K.readCustomFields === 'function') {
      entryForm.customFields = K.readCustomFields('warehouse', 'wh_cf_');
    }
    if (entryMode === 'TRANSFER') { submitBranchTransfer(btn); return; }
    if (!entryBasket.length) return;
    if (entryMode === 'IN' && K.state.cfg.modSupplierForm) {
      K.ui?.openModal(`${K.t('modeIn')} · ${K.L('ፊርማ', 'Signature')}`, `
        <div class="sub-card">
          <div class="card-row"><span class="lbl">${K.esc(K.L('የተረካቢ / ሹፌር ፊርማ', 'Receiver / Driver Signature'))}</span><button type="button" class="btn ghost sm" onclick="Kora.ui.clearSig('inSigPad')">${K.esc(K.t('clear'))}</button></div>
          <canvas id="inSigPad" class="sig-pad"></canvas>
        </div>`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn emerald" onclick="KoraOps.finalizeSupplierIn(this)">${K.esc(K.t('submitIn'))}</button>`);
      setTimeout(() => K.ui?.initSigPad('inSigPad'), 60);
      return;
    }
    executeWarehouseMove(entryMode, entryForm, getEntryBranch(), entryBasket, () => {
      entryBasket = [];
      resetEntryHeader(getEntryBranch());
    }, btn);
  }

  function finalizeSupplierIn(btn) {
    const sigId = K.storeAttachment(K.ui?.readSig('inSigPad') || '');
    const photoId = K.storeAttachment(entryForm.photoData || '');
    const br = getEntryBranch();
    const today = K.todayEatIso();
    if (K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const docNo = (entryForm.docNo || '').trim() || K.nextBranchDoc(br);
    const isDup = K.state.warehouseLedger.some((r) => r.status === 'valid' && r.branch === br && r.docNo === docNo);
    if (isDup) { K.ui?.toast(K.L('ይህ የሰነድ ቁጥር ቀድሞ ተመዝግቧል', 'Duplicate document number'), 'err'); return; }

    K.ui?.withBusy(btn, async () => {
      const itemsSnap = [];
      entryBasket.forEach((b, idx) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, b.itemId));
        if (!it || Number(b.qty || 0) <= 0) return;
        if (!it.branchStock) it.branchStock = {};
        const openBal = K.getItemStock(it, br);
        const endBal = K.round4(openBal + Number(b.qty));
        it.branchStock[br] = endBal;
        itemsSnap.push({ itemId: it.id, name: it.name, qty: Number(b.qty), unit: K.getUnitLabel(it), remark: b.remark || '' });
        K.state.warehouseLedger.push({
          id: 'wl_' + K.uuid(), docNo, type: 'IN', status: 'valid', branch: br,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal, inQty: Number(b.qty), outQty: 0, endBal,
          party: entryForm.party || '-', ref: `${entryForm.driver || '-'} / ${entryForm.plate || '-'}`,
          remark: b.remark || '', customFields: entryForm.customFields || {},
          attRef: idx === 0 ? photoId : '', sigRef: idx === 0 ? sigId : '', date: today
        });
      });

      const brObj = K.state.branches.find((x) => x.name === br);
      const dn = K.docNumInt(docNo);
      if (brObj && dn > Number(brObj.seq || 0)) brObj.seq = dn;

      K.state.pendingFinanceDeliveries.unshift({
        id: 'pfd_' + K.uuid(), docNo, supplier: entryForm.party || '-', branch: br,
        fiscalNo: entryForm.fiscal || '', poNo: entryForm.po || '',
        driver: entryForm.driver || '', plate: entryForm.plate || '',
        attRef: photoId, sigRef: sigId, items: itemsSnap, status: 'PENDING_FINANCE', date: today
      });

      const supBrId = K.getBranchIdByName(br);
      const supItems = itemsSnap.filter((x) => K.isUuid(x.itemId)).map((x) => ({
        item_id: x.itemId, qty: x.qty, unit_factor: 1, unit_label: x.unit || '', remark: x.remark || ''
      }));
      if (supBrId && supItems.length) {
        K.api.enqueueCloudOp('rpc_receive_supplier_delivery', {
          p_branch_id: supBrId, p_doc_no: docNo, p_supplier: entryForm.party || '-',
          p_fiscal_no: entryForm.fiscal || '', p_po_no: entryForm.po || '',
          p_driver_name: entryForm.driver || '', p_plate_no: entryForm.plate || '',
          p_receiver_name: K.curUser?.()?.name || '', p_items: supItems
        }, null, `IN: ${docNo}`);
      }
      K.logAudit('SUPPLIER_IN', docNo, `${entryForm.party || '-'} (${itemsSnap.length} items)`);
      entryBasket = [];
      resetEntryHeader(br);
      K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function executeWarehouseMove(dir, hdr, br, lines, onDone, btn) {
    const today = K.todayEatIso();
    if (K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return false; }
    const clean = (lines || []).filter((l) => Number(l.qty || 0) > 0);
    if (!clean.length) return false;

    if (dir === 'OUT') {
      const needMap = {};
      clean.forEach((l) => { needMap[String(l.itemId)] = (needMap[String(l.itemId)] || 0) + Number(l.qty); });
      for (const [id, need] of Object.entries(needMap)) {
        const it = K.state.inventory.find((x) => K.sameId(x.id, id));
        const avail = K.getAvailableStock(it, br);
        if (need > avail + 0.0001) {
          K.ui?.toast(`${K.t('errStock')}: ${it?.name || ''} (${K.fmtNum(avail)})`, 'err');
          return false;
        }
      }
    }

    const docNo = (hdr.docNo || '').trim() || K.nextBranchDoc(br);
    const isDup = K.state.warehouseLedger.some((r) => r.status === 'valid' && r.branch === br && r.docNo === docNo);
    const runCommit = () => {
      const doWrite = async () => {
        clean.forEach((l, idx) => {
          const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
          if (!it) return;
          if (!it.branchStock) it.branchStock = {};
          const openBal = K.getItemStock(it, br);
          const endBal = K.round4(dir === 'IN' ? openBal + Number(l.qty) : Math.max(0, openBal - Number(l.qty)));
          it.branchStock[br] = endBal;
          K.state.warehouseLedger.push({
            id: 'wl_' + K.uuid(), docNo, type: dir, status: 'valid', branch: br,
            itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
            openBal, inQty: dir === 'IN' ? Number(l.qty) : 0, outQty: dir === 'OUT' ? Number(l.qty) : 0, endBal,
            party: hdr.party || '-',
            ref: [hdr.ref, hdr.driver, hdr.plate, hdr.note, l.remark].filter(Boolean).join(' · ') || '-',
            customFields: hdr.customFields || {},
            date: today
          });
        });

        const brObj = K.state.branches.find((x) => x.name === br);
        const dn = K.docNumInt(docNo);
        if (brObj && dn > Number(brObj.seq || 0)) brObj.seq = dn;

        const mvBrId = K.getBranchIdByName(br);
        const mvItems = clean.filter((l) => K.isUuid(l.itemId)).map((l) => ({
          item_id: l.itemId, qty: Number(l.qty || 0), unit: l.unit || '', remark: l.remark || ''
        }));
        if (mvBrId && mvItems.length) {
          K.api.enqueueCloudOp('rpc_warehouse_move', {
            p_dir: dir, p_doc_no: docNo, p_branch_id: mvBrId,
            p_party: hdr.party || '-', p_ref: [hdr.ref, hdr.driver, hdr.plate].filter(Boolean).join(' · ') || '-',
            p_items: mvItems, p_idempotency_key: `wh:${dir}:${docNo}:${Date.now()}`
          }, null, `${dir}: ${docNo}`);
        }
        K.logAudit(`WH_${dir}`, docNo, `${br} · ${clean.length} items`);
        if (onDone) onDone();
        K.saveState(); K.ui?.renderAll(); K.grid?.refresh(); K.ui?.toast(K.t('savedOk'), 'ok');
      };
      if (btn && K.ui?.withBusy) K.ui.withBusy(btn, doWrite);
      else doWrite();
    };

    if (isDup) {
      K.ui?.verifyPin(true, runCommit);
      return true;
    }
    runCommit();
    return true;
  }

  function submitBranchTransfer(btn) {
    const fromBr = getEntryBranch();
    const toBr = transferDest;
    const today = K.todayEatIso();
    if (!toBr || fromBr === toBr || !transferBasket.length) return;
    if (K.isDateLocked(fromBr, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

    for (const b of transferBasket) {
      const it = K.state.inventory.find((x) => K.sameId(x.id, b.itemId));
      const avail = K.getAvailableStock(it, fromBr);
      if (Number(b.qty) > avail + 0.0001) {
        K.ui?.toast(`${K.t('errStock')}: ${it?.name || ''} (${K.fmtNum(avail)})`, 'err');
        return;
      }
    }

    const doTrf = async () => {
      const trNo = K.nextDocSeq('TRF');
      const itemsSnap = [];
      transferBasket.forEach((b, idx) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, b.itemId));
        if (!it) return;
        if (!it.branchStock) it.branchStock = {};
        const openBal = K.getItemStock(it, fromBr);
        const endBal = K.round4(Math.max(0, openBal - Number(b.qty)));
        it.branchStock[fromBr] = endBal;
        itemsSnap.push({ itemId: it.id, name: it.name, unit: K.getUnitLabel(it), sentQty: Number(b.qty), receivedQty: 0 });
        K.state.warehouseLedger.push({
          id: 'wl_' + K.uuid(), docNo: trNo, type: 'OUT', status: 'valid', branch: fromBr,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal, inQty: 0, outQty: Number(b.qty), endBal, party: toBr,
          ref: `${entryForm.driver || '-'} / ${entryForm.plate || '-'}`, reason: 'TRANSFER_OUT', date: today
        });
      });

      K.state.branchTransfers.unshift({
        id: 'trf_' + K.uuid(), transferNo: trNo, fromBranch: fromBr, toBranch: toBr,
        driver: entryForm.driver || '', plate: entryForm.plate || '', note: entryForm.note || '',
        items: itemsSnap, status: 'IN_TRANSIT', date: today
      });
      const fBrId = K.getBranchIdByName(fromBr), tBrId = K.getBranchIdByName(toBr);
      const trfItems = itemsSnap.filter((x) => K.isUuid(x.itemId)).map((x) => ({ item_id: x.itemId, qty: x.sentQty, remark: '' }));
      if (fBrId && tBrId && trfItems.length) {
        K.api.enqueueCloudOp('rpc_transfer_dispatch', {
          p_from_branch_id: fBrId, p_to_branch_id: tBrId,
          p_driver_name: entryForm.driver || '', p_plate_no: entryForm.plate || '',
          p_note: entryForm.note || '', p_items: trfItems
        }, null, `TRF: ${trNo}`);
      }
      K.logAudit('TRANSFER_OUT', trNo, `${fromBr} ➔ ${toBr}`);
      transferBasket = [];
      resetEntryHeader(fromBr);
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    };

    if (btn && K.ui?.withBusy) K.ui.withBusy(btn, doTrf);
    else doTrf();
  }

  function openReceiveTransferModal(trId) {
    const tr = (K.state.branchTransfers || []).find((x) => K.sameId(x.id, trId));
    if (!tr || tr.status !== 'IN_TRANSIT') return;
    K.ui?.openModal(`${K.t('receiveNow')} · ${tr.transferNo}`, `
      <div class="sub-card"><b>${K.esc(tr.fromBranch)} ➔ ${K.esc(tr.toBranch)}</b><div class="muted-sm">${K.esc(tr.driver || '-')} · ${K.esc(tr.plate || '-')}</div></div>
      <div class="sub-card">
        ${(tr.items || []).map((x, idx) => `
          <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
            <div><b>${K.esc(x.name)}</b><div class="muted-sm">${K.esc(K.L('የተላከ', 'Sent'))}: ${K.fmtNum(x.sentQty)}</div></div>
            <input type="number" min="0" max="${x.sentQty}" step="any" class="inp sm mono tr-rec-inp" data-idx="${idx}" style="width:80px;" value="${x.sentQty}">
          </div>`).join('')}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraOps.confirmReceiveTransfer('${K.escJs(tr.id)}',this)">${K.esc(K.t('receiveNow'))}</button>`);
  }

  function confirmReceiveTransfer(trId, btn = null) {
    const run = async () => {
      const tr = (K.state.branchTransfers || []).find((x) => K.sameId(x.id, trId));
      if (!tr || tr.status !== 'IN_TRANSIT') return;
      const today = K.todayEatIso();
      if (K.isDateLocked(tr.toBranch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const vals = Array.from(document.querySelectorAll('.tr-rec-inp')).map((el) => Math.max(0, Number(el.value || 0)));
    let hasDiff = false;

    (tr.items || []).forEach((x, idx) => {
      const rec = Math.min(Number(x.sentQty || 0), vals[idx] ?? Number(x.sentQty || 0));
      x.receivedQty = rec;
      if (rec !== Number(x.sentQty || 0)) hasDiff = true;
      if (rec <= 0) return;
      const it = K.state.inventory.find((z) => K.sameId(z.id, x.itemId));
      if (!it) return;
      if (!it.branchStock) it.branchStock = {};
      const openBal = K.getItemStock(it, tr.toBranch);
      const endBal = K.round4(openBal + rec);
      it.branchStock[tr.toBranch] = endBal;
      K.state.warehouseLedger.push({
        id: 'wl_' + K.uuid(), docNo: tr.transferNo, type: 'IN', status: 'valid', branch: tr.toBranch,
        itemId: it.id, itemName: it.name, unit: x.unit || K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
        openBal, inQty: rec, outQty: 0, endBal, party: tr.fromBranch,
        ref: `${tr.driver || '-'} / ${tr.plate || '-'}`, reason: 'TRANSFER_IN', date: today
      });
    });

      tr.status = 'RECEIVED';
      tr.receivedDate = today;
      K.logAudit('TRANSFER_IN', tr.transferNo, `${tr.toBranch}${hasDiff ? ' (SHORTAGE)' : ''}`);
      K.saveState(); K.ui?.closeModal(); K.ui?.renderAll();
      K.ui?.toast(hasDiff ? K.L('ተረክቧል (ጉድለት ተመዝግቧል)', 'Received with discrepancy') : K.t('savedOk'), hasDiff ? 'warn' : 'ok');
    };
    if (K.ui?.withBusy) K.ui.withBusy(btn, run);
    else run();
  }

  // ---------------------------------------------------------------------------
  // 2B. Ledger Document Void / Edit / Delete, Chain Recalc, Bin Card & Share
  //     (Resolves all 6 KoraGrid P0 integration hooks with strict RBAC & invariants)
  // ---------------------------------------------------------------------------
  function recalcBranchItemChain(itemId, branch) {
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it || !branch) return;
    const rows = (K.state.warehouseLedger || [])
      .filter((r) => r.status === 'valid' && r.branch === branch && K.sameId(r.itemId, itemId))
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')) || String(a.id || '').localeCompare(String(b.id || '')));
    let runEnd = K.getItemStock(it, branch);
    for (let i = rows.length - 1; i >= 0; i--) {
      const r = rows[i];
      r.endBal = K.round4(runEnd);
      r.openBal = K.round4(Math.max(0, runEnd - Number(r.inQty || 0) + Number(r.outQty || 0)));
      runEnd = r.openBal;
    }
  }

  function toggleLedgerDocVoid(docNo, branch, makeVoid) {
    if (!K.isOwner() && !K.hasPerm('editVoid')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const rows = (K.state.warehouseLedger || []).filter((r) => r.docNo === docNo && r.branch === branch);
    if (!rows.length) return;
    if (K.isDateLocked(branch, rows[0].date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

    K.ui?.verifyPin(true, () => {
      const deltaMap = {};
      rows.forEach((r) => {
        if (makeVoid && r.status !== 'valid') return;
        if (!makeVoid && r.status !== 'void') return;
        const k = String(r.itemId);
        const d = makeVoid
          ? (Number(r.outQty || 0) - Number(r.inQty || 0))
          : (Number(r.inQty || 0) - Number(r.outQty || 0));
        deltaMap[k] = K.round4((deltaMap[k] || 0) + d);
      });

      for (const [itId, delta] of Object.entries(deltaMap)) {
        if (delta < 0) {
          const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
          if (it && K.getAvailableStock(it, branch) + delta < -0.0001) {
            K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err');
            return;
          }
        }
      }

      rows.forEach((r) => { r.status = makeVoid ? 'void' : 'valid'; });
      Object.entries(deltaMap).forEach(([itId, delta]) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
        if (!it) return;
        if (!it.branchStock) it.branchStock = {};
        it.branchStock[branch] = K.round4(Math.max(0, K.getItemStock(it, branch) + delta));
        recalcBranchItemChain(it.id, branch);
      });

      K.logAudit(makeVoid ? 'WH_DOC_VOID' : 'WH_DOC_RESTORE', docNo, branch);
      K.saveState(); K.ui?.renderAll(); K.grid?.refresh(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function openEditDocModal(docNo, branch) {
    if (!K.isOwner() && !K.hasPerm('editVoid')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const rows = (K.state.warehouseLedger || []).filter((r) => r.docNo === docNo && r.branch === branch && r.status === 'valid');
    if (!rows.length) return;
    if (K.isDateLocked(branch, rows[0].date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const h = rows[0];

    K.ui?.openModal(`${K.t('edit')} · ${docNo}`, `
      <div class="sub-card">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('party'))}</label><input id="edParty" class="inp sm" value="${K.esc(h.party || '')}"></div>
          <div><label class="lbl">${K.esc(K.L('ቀን', 'Date'))}</label><input id="edDate" type="date" class="inp sm" value="${K.esc(h.date || K.todayEatIso())}"></div>
        </div>
        <label class="lbl">${K.esc(K.t('notePh'))}</label>
        <input id="edRef" class="inp sm" value="${K.esc(h.ref || '')}">
      </div>
      <div class="sub-card">
        ${rows.map((r) => `
          <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
            <b style="font-size:12px;">${K.esc(r.itemName)} <span class="pill ${r.inQty > 0 ? 'emerald' : 'rose'}">${r.inQty > 0 ? K.esc(K.L('ገቢ', 'IN')) : K.esc(K.L('ወጪ', 'OUT'))}</span></b>
            <input type="number" min="0" step="any" class="inp sm mono ed-qty" data-rid="${K.esc(r.id)}" style="width:86px;" value="${r.inQty > 0 ? r.inQty : r.outQty}">
          </div>`).join('')}
      </div>`, `
      <button type="button" class="btn danger" onclick="Kora.ui.closeModal();KoraOps.toggleLedgerDocVoid('${K.escJs(docNo)}','${K.escJs(branch)}',true)">${K.esc(K.t('voidWord'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveEditDoc('${K.escJs(docNo)}','${K.escJs(branch)}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveEditDoc(docNo, branch) {
    if (!K.isOwner() && !K.hasPerm('editVoid')) return;
    const rows = (K.state.warehouseLedger || []).filter((r) => r.docNo === docNo && r.branch === branch && r.status === 'valid');
    if (!rows.length) return;
    const newParty = (document.getElementById('edParty')?.value || '-').trim();
    const newDate = document.getElementById('edDate')?.value || rows[0].date;
    const newRef = (document.getElementById('edRef')?.value || '-').trim();
    if (K.isDateLocked(branch, rows[0].date) || K.isDateLocked(branch, newDate)) {
      K.ui?.toast(K.t('errPeriodLocked'), 'err');
      return;
    }

    const qtyByRid = {};
    document.querySelectorAll('.ed-qty').forEach((el) => {
      qtyByRid[el.dataset.rid] = K.round4(Math.max(0, Number(el.value || 0)));
    });

    const deltaMap = {};
    rows.forEach((r) => {
      const nextQ = qtyByRid[r.id] ?? (r.inQty > 0 ? r.inQty : r.outQty);
      const d = r.inQty > 0 ? (nextQ - Number(r.inQty || 0)) : (Number(r.outQty || 0) - nextQ);
      deltaMap[String(r.itemId)] = K.round4((deltaMap[String(r.itemId)] || 0) + d);
    });

    for (const [itId, delta] of Object.entries(deltaMap)) {
      if (delta < 0) {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
        if (it && K.getAvailableStock(it, branch) + delta < -0.0001) {
          K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err');
          return;
        }
      }
    }

    rows.forEach((r) => {
      const nextQ = qtyByRid[r.id] ?? (r.inQty > 0 ? r.inQty : r.outQty);
      if (r.inQty > 0) r.inQty = nextQ; else r.outQty = nextQ;
      r.party = newParty; r.date = newDate; r.ref = newRef;
    });

    Object.entries(deltaMap).forEach(([itId, delta]) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
      if (!it) return;
      if (!it.branchStock) it.branchStock = {};
      it.branchStock[branch] = K.round4(Math.max(0, K.getItemStock(it, branch) + delta));
      recalcBranchItemChain(it.id, branch);
    });

    K.logAudit('WH_DOC_EDIT', docNo, `${branch} · ${newParty}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.grid?.refresh(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function hardDeleteLedgerDoc(docNo, branch) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const rows = (K.state.warehouseLedger || []).filter((r) => r.docNo === docNo && r.branch === branch);
    if (!rows.length) return;
    if (K.isDateLocked(branch, rows[0].date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

    K.ui?.verifyPin(true, () => {
      const deltaMap = {};
      rows.forEach((r) => {
        if (r.status !== 'valid') return;
        const k = String(r.itemId);
        deltaMap[k] = K.round4((deltaMap[k] || 0) + Number(r.outQty || 0) - Number(r.inQty || 0));
      });
      for (const [itId, delta] of Object.entries(deltaMap)) {
        if (delta < 0) {
          const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
          if (it && K.getAvailableStock(it, branch) + delta < -0.0001) {
            K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err');
            return;
          }
        }
      }
      K.state.warehouseLedger = K.state.warehouseLedger.filter((r) => !(r.docNo === docNo && r.branch === branch));
      Object.entries(deltaMap).forEach(([itId, delta]) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
        if (!it) return;
        if (!it.branchStock) it.branchStock = {};
        it.branchStock[branch] = K.round4(Math.max(0, K.getItemStock(it, branch) + delta));
        recalcBranchItemChain(it.id, branch);
      });
      K.logAudit('WH_DOC_DELETE', docNo, branch);
      K.saveState(); K.ui?.renderAll(); K.grid?.refresh(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function openItemBinCard(itemId) {
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it) return;
    const br = K.state.branchScope;
    const rows = (K.state.warehouseLedger || [])
      .filter((r) => K.sameId(r.itemId, itemId) && (br === 'all' || r.branch === br))
      .slice(-50).reverse();

    K.ui?.openModal(`${K.L('የዕቃ ታሪክ ካርድ', 'Item Bin Card')} · ${it.name}`, `
      <div class="kpi-grid">
        <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('ጠቅላላ ቀሪ', 'On Hand'))}</span><span class="kpi-val sm">${K.fmtNum(K.getItemStock(it, br))} ${K.esc(K.getUnitLabel(it))}</span></div>
        <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('የሚሸጥ', 'Available'))}</span><span class="kpi-val sm">${K.fmtNum(K.getAvailableStock(it, br))}</span></div>
      </div>
      <div class="tbl-wrap" style="max-height:48vh;">
        <table class="tbl">
          <thead><tr><th>${K.esc(K.t('docNo'))}</th><th class="num">+</th><th class="num">−</th><th class="num">${K.esc(K.L('ቀሪ', 'Bal'))}</th><th>${K.esc(K.L('ቀን', 'Date'))}</th></tr></thead>
          <tbody>
            ${rows.map((r) => `
              <tr style="${r.status === 'void' ? 'opacity:0.5;text-decoration:line-through;' : ''}">
                <td><b class="mono">${K.esc(r.docNo)}</b><div class="muted-sm">${K.esc(r.party || '-')}</div></td>
                <td class="num" style="color:var(--emerald);">${r.inQty > 0 ? '+' + K.fmtNum(r.inQty) : ''}</td>
                <td class="num" style="color:var(--rose);">${r.outQty > 0 ? '-' + K.fmtNum(r.outQty) : ''}</td>
                <td class="num"><b>${K.fmtNum(r.endBal)}</b></td>
                <td class="muted-sm">${K.esc(K.fmtDateDisplay(r.date))}</td>
              </tr>`).join('') || `<tr><td colspan="5" style="text-align:center;color:var(--muted);padding:14px;">${K.esc(K.t('noData'))}</td></tr>`}
          </tbody>
        </table>
      </div>`, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  function buildFormattedTextReport(kind, list) {
    const head = `${K.getOrgName()} — ${K.fmtDateDisplay(K.todayEatIso())}\n`;
    if (kind === 'daily') {
      return head + (list || []).map((r, i) =>
        `${i + 1}. ${r.docNo} | ${r.itemName} | ${r.inQty > 0 ? '+' + K.fmtNum(r.inQty) : '-' + K.fmtNum(r.outQty)} ➔ ${K.fmtNum(r.endBal)} (${r.party || '-'})`
      ).join('\n');
    }
    return head + (list || []).map((x, i) =>
      `${i + 1}. ${x.name}: ${K.fmtNum(x.bal)} ${x.unit || ''}`.trim()
    ).join('\n');
  }

  function openTextShareModal(text) {
    K.ui?.openModal(K.L('የጽሑፍ ሪፖርት አጋራ', 'Share Text Report'), `
      <textarea id="koraShareTxtArea" class="txtarea" style="height:200px;">${K.esc(text || '')}</textarea>`, `
      <button type="button" class="btn muted" onclick="KoraOps.copyTextAreaVal()">${K.esc(K.t('copy'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.shareTextAreaVal()">${K.esc(K.t('share'))}</button>`);
  }

  function copyTextAreaVal() {
    const txt = document.getElementById('koraShareTxtArea')?.value || '';
    if (!txt) return;
    navigator.clipboard?.writeText(txt).then(() => K.ui?.toast(K.t('copy') + ' ✓', 'ok')).catch(() => {});
  }

  function shareTextAreaVal() {
    const txt = document.getElementById('koraShareTxtArea')?.value || '';
    if (!txt) return;
    if (navigator.share) { navigator.share({ text: txt }).catch(() => {}); return; }
    copyTextAreaVal();
  }

  // ---------------------------------------------------------------------------
  // 3. Warehouse Rack Map & Smart Multi-Format QR Scanner
  // ---------------------------------------------------------------------------
  function renderRackMap(root) {
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const racks = (K.state.racks || []).filter((r) => br === 'all' || r.branch === br);
    if (!racks.length) {
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--muted);padding:24px;">${K.esc(K.t('noData'))}<div style="margin-top:10px;"><button type="button" class="btn teal sm" onclick="KoraAdmin.openRackModal(null)">+ ${K.esc(K.t('rackMap'))}</button></div></div>`;
      return;
    }

    const rKey = (r) => `${r.branch}|${r.code}`;
    if (!racks.some((r) => rKey(r) === activeRackKey)) activeRackKey = rKey(racks[0]);
    const rk = racks.find((r) => rKey(r) === activeRackKey) || racks[0];
    const cols = Math.max(1, Number(rk.cols || 4));
    const rows = Math.max(1, Number(rk.rows || 4));
    const cells = [];

    for (let r = 1; r <= rows; r++) {
      for (let c = 1; c <= cols; c++) {
        const idx = (r - 1) * cols + c;
        const slotCode = `${rk.code}-${String(idx).padStart(2, '0')}`;
        const key = `${rk.branch}|${slotCode}`;
        const ids = K.state.binSlots[key] || [];
        const items = ids.map((id) => K.state.inventory.find((x) => K.sameId(x.id, id))).filter(Boolean);
        const hl = q && (slotCode.toLowerCase().includes(q) || items.some((it) => it.name.toLowerCase().includes(q)));
        const sel = bulkMapMode && Boolean(bulkMapSlots[key]);
        cells.push(`
          <div class="bin ${items.length ? 'used' : ''} ${hl ? 'hl' : ''} ${sel ? 'sel' : ''}" onclick="KoraOps.onBinClick('${K.escJs(key)}','${K.escJs(slotCode)}')">
            <div class="bin-id">${K.esc(slotCode)}</div>
            <div class="bin-it">${items.length ? items.map((x) => K.esc(x.name)).join(', ') : K.esc(K.L('ባዶ', 'Empty'))}</div>
          </div>`);
      }
    }

    const selCnt = Object.keys(bulkMapSlots).length;
    root.innerHTML = `
      <div class="card-row">
        <div class="chip-row">
          ${racks.map((r) => `<button type="button" class="f-chip ${rKey(r) === activeRackKey ? 'on' : ''}" onclick="KoraOps.selectRack('${K.escJs(rKey(r))}')">${K.esc(r.name)}${br === 'all' ? ` (${K.esc(r.branch)})` : ''}</button>`).join('')}
        </div>
        <div style="display:flex;gap:5px;">
          <button type="button" class="icon-btn sm" onclick="KoraOps.openQrScanner()" title="QR">${K.ico('qr', 'ic-xs')}</button>
          <button type="button" class="icon-btn sm ${bulkMapMode ? 'on' : ''}" onclick="KoraOps.toggleBulkMap()" title="${K.esc(K.L('በጅምላ ምረጥ', 'Bulk Select'))}">${K.ico('check', 'ic-xs')}</button>
          ${bulkMapMode && selCnt ? `<button type="button" class="btn emerald sm" onclick="KoraOps.openBinModal(null,'')">${K.esc(K.L('መድብ', 'Assign'))} (${selCnt})</button>` : ''}
        </div>
      </div>
      <div class="card"><div class="rack-grid" style="grid-template-columns:repeat(${cols},minmax(64px,1fr));">${cells.join('')}</div></div>`;
  }

  function onBinClick(key, code) {
    K.vib(14);
    if (bulkMapMode) {
      if (bulkMapSlots[key]) delete bulkMapSlots[key]; else bulkMapSlots[key] = true;
      K.ui?.renderView();
      return;
    }
    openBinModal(key, code);
  }

  function openBinModal(singleKey, code) {
    activeBinSlots = singleKey ? [singleKey] : Object.keys(bulkMapSlots);
    if (!activeBinSlots.length) return;
    const sorted = K.state.inventory.slice().sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
    const curIds = singleKey ? (K.state.binSlots[singleKey] || []) : [];
    const curItems = curIds.map((id) => K.state.inventory.find((x) => K.sameId(x.id, id))).filter(Boolean);

    K.ui?.openModal(singleKey ? code : `${K.L('ቦታ መድብ', 'Assign Bins')} (${activeBinSlots.length})`, `
      ${singleKey && curItems.length ? `
        <div class="sub-card">
          ${curItems.map((it) => `
            <div class="card-row">
              <b>${K.esc(it.name)}</b>
              <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraOps.removeBinItem('${K.escJs(singleKey)}','${K.escJs(it.id)}')">${K.ico('close', 'ic-xs')}</button>
            </div>`).join('')}
        </div>` : ''}
      <div class="sub-card">
        <select id="selBinIt" class="sel sm">${sorted.map((it) => `<option value="${K.esc(it.id)}">${K.esc(it.name)}</option>`).join('')}</select>
        <label class="chk-row"><input id="chkBinAppend" type="checkbox" checked><span>${K.esc(K.L('ከነባሩ ሳይጠፋ ጨምር', 'Append without clearing'))}</span></label>
      </div>`, `
      ${singleKey ? `<button type="button" class="btn danger" onclick="KoraOps.clearBin('${K.escJs(singleKey)}')">${K.esc(K.t('clear'))}</button>` : `<button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>`}
      <button type="button" class="btn teal" onclick="KoraOps.saveBinAssign()">${K.esc(K.t('save'))}</button>`);
  }

  function saveBinAssign() {
    const itemId = document.getElementById('selBinIt')?.value || '';
    const append = Boolean(document.getElementById('chkBinAppend')?.checked);
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it || !activeBinSlots.length) return;
    activeBinSlots.forEach((key) => {
      const cur = append ? (K.state.binSlots[key] || []).slice() : [];
      if (!cur.some((id) => K.sameId(id, itemId))) cur.push(itemId);
      K.state.binSlots[key] = cur;
      it.zoneCode = key.split('|')[1] || it.zoneCode;
    });
    if (bulkMapMode) { bulkMapMode = false; bulkMapSlots = {}; }
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function removeBinItem(key, itemId) {
    K.state.binSlots[key] = (K.state.binSlots[key] || []).filter((id) => !K.sameId(id, itemId));
    if (!K.state.binSlots[key].length) delete K.state.binSlots[key];
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    const slotCode = key.split('|')[1];
    if (it && it.zoneCode === slotCode) {
      const alt = Object.keys(K.state.binSlots).find((k) => (K.state.binSlots[k] || []).some((id) => K.sameId(id, itemId)));
      it.zoneCode = alt ? (alt.split('|')[1] || '-') : '-';
    }
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
  }

  function clearBin(key) {
    const oldIds = (K.state.binSlots[key] || []).slice();
    delete K.state.binSlots[key];
    const slotCode = key.split('|')[1];
    oldIds.forEach((id) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, id));
      if (it && it.zoneCode === slotCode) it.zoneCode = '-';
    });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  async function openQrScanner() {
    K.ui?.openModal(K.L('QR ኮድ ስካነር', 'QR Code Scanner'), `
      <video id="koraQrVid" class="qr-video" autoplay playsinline muted></video>
      <input id="koraQrManual" class="inp sm mono" placeholder="A-01 / KORA-ITEM|... / GP-101" onkeydown="if(event.key==='Enter') KoraOps.handleQrPayload(this.value)">`, `
      <button type="button" class="btn muted" onclick="KoraOps.stopQrScanner();Kora.ui.closeModal();">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.handleQrPayload(document.getElementById('koraQrManual').value)">${K.esc(K.t('confirm'))}</button>`);

    try {
      qrStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      const vid = document.getElementById('koraQrVid');
      if (vid) vid.srcObject = qrStream;
      if ('BarcodeDetector' in global) {
        const det = new BarcodeDetector({ formats: ['qr_code', 'code_128', 'ean_13'] });
        const scan = async () => {
          if (!qrStream || !vid) return;
          try {
            const codes = await det.detect(vid);
            if (codes.length && codes[0].rawValue) { handleQrPayload(codes[0].rawValue); return; }
          } catch {}
          qrLoopId = setTimeout(scan, 350);
        };
        qrLoopId = setTimeout(scan, 400);
      }
    } catch {
      const v = document.getElementById('koraQrVid');
      if (v) v.style.display = 'none';
    }
  }

  function stopQrScanner() {
    if (qrLoopId) { clearTimeout(qrLoopId); qrLoopId = null; }
    if (qrStream) { qrStream.getTracks().forEach((tr) => tr.stop()); qrStream = null; }
  }

  function handleQrPayload(raw) {
    stopQrScanner();
    const s = String(raw || '').trim();
    if (!s) return;
    K.ui?.closeModal();

    if (s.startsWith('KORA-ITEM|')) {
      const [, itemId, zone] = s.split('|');
      const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
      if (it) { KoraAdmin?.openItemModal(it.id); return; }
      if (zone) raw = zone;
    }
    if (s.startsWith('KORA|')) {
      const [, passNo] = s.split('|');
      const gp = (K.state.gatePasses || []).find((g) => g.passNo === passNo && g.status === 'ISSUED');
      if (gp) { openVerifyGatePassModal(gp.id); return; }
    }
    const up = s.toUpperCase();
    const m = up.match(/^([A-Z0-9]+)-(\d+)$/);
    const normCode = m ? `${m[1]}-${String(parseInt(m[2], 10)).padStart(2, '0')}` : up;
    const rkCode = normCode.split('-')[0];
    const br = getEntryBranch();
    const rk = K.state.racks.find((r) => r.code === rkCode && r.branch === br) || K.state.racks.find((r) => r.code === rkCode) || K.state.racks[0];
    if (rk) {
      activeRackKey = `${rk.branch}|${rk.code}`;
      K.ui?.renderView();
      openBinModal(`${rk.branch}|${normCode}`, normCode);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. Alerts Tab (Branch-Configured lowLimit & criticalLimit)
  // ---------------------------------------------------------------------------
  function renderAlertsTab(root) {
    const br = K.state.branchScope;
    const brObj = K.state.branches.find((b) => b.name === br) || K.state.branches[0];
    const critLim = Number(brObj?.criticalLimit ?? 5);
    const lowLim = Number(brObj?.lowLimit ?? 20);
    const weekStart = K.getWeekStartEat();
    const movedWeek = new Set((K.state.warehouseLedger || []).filter((r) => r.status === 'valid' && r.date >= weekStart && (br === 'all' || r.branch === br)).map((r) => String(r.itemId)));
    const soonIso = K.todayEatIso(60);

    const outList = [], lowList = [], expList = [];
    K.state.inventory.forEach((it) => {
      const qty = K.getAvailableStock(it, br);
      if (qty <= 0) outList.push({ ...it, qty, isNewZero: movedWeek.has(String(it.id)) });
      else if (qty <= lowLim) lowList.push({ ...it, qty, isCrit: qty <= critLim });
      if (K.state.cfg.expiry && it.expiry && it.expiry <= soonIso && qty > 0) expList.push({ ...it, qty });
    });

    root.innerHTML = `
      <div class="card-row">
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          <span class="pill rose">${K.esc(K.t('outOfStock'))}: ${outList.length}</span>
          <span class="pill amber">${K.esc(K.t('lowStock'))}: ${lowList.length}</span>
          ${K.state.cfg.expiry ? `<span class="pill primary">${K.esc(K.t('expiringSoon'))}: ${expList.length}</span>` : ''}
        </div>
        <button type="button" class="btn amber sm" onclick="KoraOps.sendRiskAudit()">${K.ico('alert', 'ic-xs')}<span>${K.esc(K.t('sendRiskAudit'))}</span></button>
      </div>
      ${!outList.length && !lowList.length && !expList.length ? `<div class="card" style="text-align:center;color:var(--emerald);padding:20px;">${K.esc(K.t('allHealthy'))}</div>` : ''}
      ${outList.length ? `<div class="card" style="border-color:var(--rose);"><b style="color:var(--rose);">${K.esc(K.t('outOfStock'))} (${outList.length})</b><div class="cards-grid">${outList.map((i) => `<div class="sub-card"><div class="card-row"><b>${K.esc(i.name)}</b><span class="pill rose">${i.isNewZero ? K.esc(K.L('በዚህ ሳምንት', 'This Week')) : '0'}</span></div><div class="muted-sm">${K.esc(K.formatLoc(i))}</div></div>`).join('')}</div></div>` : ''}
      ${lowList.length ? `<div class="card" style="border-color:var(--amber);"><b style="color:var(--amber);">${K.esc(K.t('lowStock'))} (${lowList.length})</b><div class="cards-grid">${lowList.sort((a, b) => a.qty - b.qty).map((i) => `<div class="sub-card"><div class="card-row"><b>${K.esc(i.name)}</b><span class="pill ${i.isCrit ? 'rose' : 'amber'}">${K.fmtNum(i.qty)} ${K.esc(K.getUnitLabel(i))}</span></div><div class="muted-sm">${K.esc(K.formatLoc(i))}</div></div>`).join('')}</div></div>` : ''}
      ${expList.length ? `<div class="card"><b style="color:var(--primary);">${K.esc(K.t('expiringSoon'))} (${expList.length})</b>${expList.map((i) => `<div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);"><b>${K.esc(i.name)}</b><span class="pill rose">${K.esc(K.fmtDateDisplay(i.expiry))} · ${K.fmtNum(i.qty)}</span></div>`).join('')}</div>` : ''}`;
  }

  async function sendRiskAudit() {
    if (K.api.getToken() && navigator.onLine) {
      const r = await K.api.callNotify({ action: 'send_risk_audit' });
      if (r?.success) { K.ui?.toast(K.L('የስጋት ኦዲት ተልኳል', 'Risk audit sent'), 'ok'); return; }
    }
    const br = K.state.branchScope;
    const brObj = K.state.branches.find((b) => b.name === br) || K.state.branches[0];
    const lowLim = Number(brObj?.lowLimit ?? 20);
    const lows = K.state.inventory.filter((i) => K.getAvailableStock(i, br) <= lowLim);
    const txt = `${K.getOrgName()} — ${K.t('sendRiskAudit')} (${K.fmtDateDisplay(K.todayEatIso())})\n` +
      (lows.map((i, idx) => `${idx + 1}. ${i.name}: ${K.fmtNum(K.getAvailableStock(i, br))} ${K.getUnitLabel(i)}`).join('\n') || K.t('allHealthy'));
    if (navigator.share) { navigator.share({ text: txt }).catch(() => {}); return; }
    navigator.clipboard?.writeText(txt).then(() => K.ui?.toast(K.t('copy') + ' ✓', 'ok')).catch(() => K.ui?.toast(K.t('savedOk')));
  }

  // ---------------------------------------------------------------------------
  // 5. Industrial Tally Engine (Smart Focus Workspace — Zero Danger Zone)
  // ---------------------------------------------------------------------------
  let undoTallyBuf = null;
  let cadenceTimerId = null;
  let stageGlowTimer = null;

  function sumStrokes(arr) { return K.round4((arr || []).reduce((s, x) => s + Number(x.qty || 0), 0)); }

  function sanitizeTickets() {
    const tks = K.state.tally.tickets || [];
    const clean = tks.filter((x) => Array.isArray(x.items) && x.items.length > 0);
    let changed = clean.length !== tks.length;
    K.state.tally.tickets = clean;
    if (!clean.length) {
      if (K.state.tally.activeTicketId) { K.state.tally.activeTicketId = ''; changed = true; }
      if (K.state.activeSubTab.tally === 'tickets') { K.state.activeSubTab.tally = 'free'; changed = true; }
    } else if (!clean.some((x) => K.sameId(x.id, K.state.tally.activeTicketId))) {
      K.state.tally.activeTicketId = clean[0].id;
      changed = true;
    }
    if (changed) K.saveState();
  }

  function getActiveTicket() {
    sanitizeTickets();
    const tks = K.state.tally.tickets || [];
    if (!tks.length) return null;
    return tks.find((x) => K.sameId(x.id, K.state.tally.activeTicketId)) || tks[0];
  }

  function getActiveTicketItem(tk) {
    if (!tk || !tk.items.length) return null;
    const keyOf = (x) => x.lineKey || String(x.itemId);
    let it = tk.items.find((x) => keyOf(x) === String(tk.activeItemKey || tk.activeItemId));
    if (!it) { it = tk.items[0]; tk.activeItemKey = keyOf(it); tk.activeItemId = it.itemId; }
    return it;
  }

  function getAuditBranch() {
    const me = K.curUser();
    if (me?.branch && me.branch !== 'all') return me.branch;
    if (K.state.branchScope !== 'all') return K.state.branchScope;
    const chosen = K.state.tally.audit.branch;
    if (chosen && K.state.branches.some((b) => b.name === chosen)) return chosen;
    return K.state.branches[0]?.name || '';
  }

  function getTallyCtx() {
    sanitizeTickets();
    let sub = K.state.activeSubTab.tally || 'free';
    if (sub === 'tickets' && !(K.state.tally.tickets || []).length) sub = 'free';
    if (sub !== 'tickets' && sub !== 'audit' && sub !== 'free') sub = 'free';
    K.state.activeSubTab.tally = sub;

    if (sub === 'free') {
      const f = K.state.tally.free;
      return { sub, strokes: f.strokes, target: Number(f.target || 0), hardStop: Boolean(f.lockTarget), isAudit: false, dir: 'FREE', enabled: true };
    }
    if (sub === 'audit') {
      const br = getAuditBranch();
      K.state.tally.audit.branch = br;
      const it = K.state.inventory.find((x) => K.sameId(x.id, K.state.tally.audit.itemId)) || K.state.inventory[0];
      if (it) K.state.tally.audit.itemId = it.id;
      return { sub, strokes: K.state.tally.audit.strokes, target: it ? K.getItemStock(it, br) : 0, hardStop: false, isAudit: true, dir: 'AUDIT', enabled: Boolean(it), auditItem: it, auditBranch: br };
    }
    const tk = getActiveTicket();
    const item = getActiveTicketItem(tk);
    if (!tk || !item) return { sub: 'free', strokes: K.state.tally.free.strokes, target: Number(K.state.tally.free.target || 0), hardStop: Boolean(K.state.tally.free.lockTarget), isAudit: false, dir: 'FREE', enabled: true };
    return { sub: 'tickets', strokes: item.strokes, target: Number(item.target || 0), hardStop: tk.dir === 'OUT', isAudit: false, dir: tk.dir, enabled: true, ticket: tk, ticketItem: item };
  }

  function syncTallyTopbar() {
    const bBtn = document.getElementById('btnTallyBackTop');
    const vBtn = document.getElementById('btnTallyVoiceTop');
    const pBtn = document.getElementById('btnTallyPauseTop');
    const cBtn = document.getElementById('btnTallyCfgTop');
    if (bBtn) { const l = K.L('ተመለስ', 'Back'); bBtn.setAttribute('aria-label', l); bBtn.setAttribute('title', l); }
    if (vBtn) {
      const on = Boolean(K.state.tallyCfg.voiceCallout);
      const l = on ? K.L('የድምፅ ቆጠራ አጥፋ', 'Mute Voice') : K.L('የድምፅ ቆጠራ አብራ', 'Enable Voice');
      vBtn.innerHTML = K.ico(on ? 'volOn' : 'volOff', 'ic-sm');
      vBtn.classList.toggle('on', on);
      vBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      vBtn.setAttribute('aria-label', l); vBtn.setAttribute('title', l);
    }
    if (pBtn) {
      const l = tallyPaused ? K.t('resumeBtn') : K.L('ቆጠራ ቆልፍ', 'Pause Tally');
      pBtn.innerHTML = K.ico(tallyPaused ? 'lock' : 'pause', 'ic-sm');
      pBtn.classList.toggle('locked', tallyPaused);
      pBtn.setAttribute('aria-pressed', tallyPaused ? 'true' : 'false');
      pBtn.setAttribute('aria-label', l); pBtn.setAttribute('title', l);
    }
    if (cBtn) {
      const l = K.L('የቆጠራ ቅንብር', 'Tally Settings');
      cBtn.innerHTML = K.ico('settings', 'ic-sm');
      cBtn.setAttribute('aria-label', l); cBtn.setAttribute('title', l);
    }
  }

  function buildBreakdownHtml(strokes, carry) {
    if (!strokes || !strokes.length) return '';
    const order = [], map = new Map();
    strokes.forEach((st) => {
      const q = Number(st.qty || 0);
      if (q <= 0) return;
      if (!map.has(q)) { const rec = { qty: q, count: 0, total: 0, hasOdd: false }; map.set(q, rec); order.push(rec); }
      const rec = map.get(q);
      rec.count++; rec.total = K.round4(rec.total + q);
      if (st.isOdd) rec.hasOdd = true;
    });
    if (!order.length) return '';
    const unit = K.L('ሸ', 'L');
    return `<div class="tally-breakdown">${order.map((g) => {
      const cls = g.qty === carry ? 'cur' : (g.hasOdd ? 'odd' : '');
      return `<span class="tb-chip ${cls}">×${K.fmtNum(g.qty)}: ${g.count}${unit} (${K.fmtNum(g.total)})</span>`;
    }).join('')}</div>`;
  }

  function buildCadenceHtml(strokes) {
    if (!K.state.tallyCfg.showTimer) return '';
    if (!strokes.length) {
      return `<div class="cadence-bar"><span id="koraCadTimer" class="cadence-timer stale">${K.ico('clock', 'ic-xs')}<span>${K.esc(K.L('ገና አልተጀመረም', 'Ready to count'))}</span></span><div class="cadence-pills"></div></div>`;
    }
    const lastTs = strokes[strokes.length - 1].ts || Date.now();
    const diffSec = Math.max(0, Math.floor((Date.now() - lastTs) / 1000));
    const agoTxt = diffSec < 60
      ? K.L(`ከ${diffSec} ሰከንድ በፊት`, `${diffSec}s ago`)
      : (diffSec < 3600 ? K.L(`ከ${Math.floor(diffSec / 60)}ደ ${diffSec % 60}ሰ በፊት`, `${Math.floor(diffSec / 60)}m ${diffSec % 60}s ago`)
        : K.L(`ከ${Math.floor(diffSec / 3600)} ሰዓት በፊት`, `${Math.floor(diffSec / 3600)}h ago`));
    const recent = strokes.slice(-3).reverse();
    const pills = recent.map((st, idx) => {
      const ri = strokes.length - 1 - idx;
      const prev = ri > 0 ? strokes[ri - 1] : null;
      const gap = prev && prev.ts ? ((st.ts - prev.ts) / 1000) : null;
      const gt = gap === null ? '•' : (gap < 10 ? `${gap.toFixed(1)}s` : (gap < 60 ? `${Math.round(gap)}s` : `${Math.floor(gap / 60)}m`));
      return `<span class="c-pill ${gap !== null && gap < 1.3 ? 'fast' : ''}">#${ri + 1} · ${gt}</span>`;
    }).join('');
    return `<div class="cadence-bar"><span id="koraCadTimer" class="cadence-timer ${diffSec <= 4 ? 'fresh' : 'stale'}">${K.ico('clock', 'ic-xs')}<span>${K.esc(agoTxt)}</span></span><div class="cadence-pills">${pills}</div></div>`;
  }

  function startCadenceTicker() {
    if (cadenceTimerId) return;
    cadenceTimerId = setInterval(() => {
      if (!K.state.loggedIn || K.state.activeMainTab !== 'tally') return;
      const el = document.getElementById('koraCadTimer');
      if (!el) return;
      const ctx = getTallyCtx();
      if (!ctx.strokes.length) return;
      const diffSec = Math.max(0, Math.floor((Date.now() - (ctx.strokes[ctx.strokes.length - 1].ts || Date.now())) / 1000));
      el.className = 'cadence-timer ' + (diffSec <= 4 ? 'fresh' : 'stale');
      const txt = diffSec < 60
        ? K.L(`ከ${diffSec} ሰከንድ በፊት`, `${diffSec}s ago`)
        : (diffSec < 3600 ? K.L(`ከ${Math.floor(diffSec / 60)}ደ ${diffSec % 60}ሰ በፊት`, `${Math.floor(diffSec / 60)}m ${diffSec % 60}s ago`)
          : K.L(`ከ${Math.floor(diffSec / 3600)} ሰዓት በፊት`, `${Math.floor(diffSec / 3600)}h ago`));
      el.innerHTML = `${K.ico('clock', 'ic-xs')}<span>${K.esc(txt)}</span>`;
    }, 1000);
  }

  function stopCadenceTicker() {
    if (cadenceTimerId) { clearInterval(cadenceTimerId); cadenceTimerId = null; }
  }

  function renderTally(_sub, root) {
    destroyLeafletMap();
    syncTallyTopbar();
    startCadenceTicker();
    if (K.state.tallyCfg?.voiceCallout && K.state.tallyCfg?.voiceLang !== 'en') {
      K.preloadVoicePack?.(K.state.tallyCfg.voiceGender).catch?.(() => {});
    }

    const ctx = getTallyCtx();
    const sub = ctx.sub;
    const cfg = K.state.tallyCfg;
    const carry = Number(K.state.tally.carry || 5);
    const cnt = sumStrokes(ctx.strokes);
    const loads = ctx.strokes.length;
    const rem = ctx.target > 0 ? K.round4(Math.max(0, ctx.target - cnt)) : null;
    const fullL = rem !== null ? Math.floor(rem / Math.max(1, carry)) : null;
    const oddR = rem !== null ? K.round4(rem % Math.max(1, carry)) : 0;
    const remLoadsCeil = rem !== null ? Math.ceil(rem / Math.max(1, carry)) : null;
    const remLoadsTxt = rem === null ? '∞' : (rem === 0 ? '0' : (oddR === 0 ? K.fmtNum(fullL) : (fullL === 0 ? `+${K.fmtNum(oddR)}` : `${fullL}${K.L('ሸ', 'L')}+${K.fmtNum(oddR)}`)));

    const doneLock = Boolean(ctx.enabled && ctx.hardStop && ctx.target > 0 && cnt >= ctx.target);
    const oddFinish = (!doneLock && !ctx.isAudit && rem !== null && rem > 0 && rem < carry) ? rem : 0;
    const progPct = ctx.target > 0 ? Math.min(100, Math.round((cnt / ctx.target) * 100)) : 0;
    const pendingTkCnt = (K.state.tally.tickets || []).length;
    const pendingTkBadge = pendingTkCnt > 0 ? `<span class="t-cap-tk-pill">${K.ico('truck', 'ic-xs')}<span>${pendingTkCnt}</span></span>` : '';

    let capHtml = '';
    const multBtn = `<button type="button" class="t-cap-mult" onclick="KoraOps.openCarryModal()">×${K.fmtNum(carry)} ▾</button>`;
    if (sub === 'tickets' && ctx.ticket) {
      const tk = ctx.ticket;
      const hasMulti = tk.items.length > 1;
      const dirTag = tk.dir === 'OUT' ? K.L('ወጪ', 'OUT') : K.L('ገቢ', 'IN');
      const dirCls = tk.dir === 'OUT' ? 'dir-out' : 'dir-in';
      const stat = ctx.target > 0 ? `${K.fmtNum(cnt)}/${K.fmtNum(ctx.target)}` : K.fmtNum(cnt);
      capHtml = `
        ${hasMulti ? `<button type="button" class="t-cap-nav" onclick="KoraOps.cycleTicketItem(-1)">◀</button>` : ''}
        <button type="button" class="t-cap-main ${dirCls}" onclick="KoraOps.openCapsuleModal()">
          <span class="t-cap-txt">${K.ico('truck', 'ic-xs')}<span>${K.esc(tk.docNo || K.t('sTickets'))}</span><span style="opacity:0.4;">·</span><span class="muted-sm">${K.esc(dirTag)}</span><span style="opacity:0.4;">·</span><span>${K.esc(ctx.ticketItem?.name || '')}</span></span>
          <span class="t-cap-badges"><span class="t-cap-badge">${K.esc(stat)} ▾</span></span>
        </button>
        ${hasMulti ? `<button type="button" class="t-cap-nav" onclick="KoraOps.cycleTicketItem(1)">▶</button>` : ''}
        ${multBtn}`;
    } else if (sub === 'audit') {
      const itName = ctx.auditItem ? ctx.auditItem.name : K.t('sAudit');
      const sysTag = `${K.esc(ctx.auditBranch)}: ${K.fmtNum(ctx.target)}`;
      capHtml = `
        <button type="button" class="t-cap-main dir-audit" onclick="KoraOps.openCapsuleModal()">
          <span class="t-cap-txt">${K.ico('search', 'ic-xs')}<span>${K.esc(itName)}</span></span>
          <span class="t-cap-badges">${pendingTkBadge}<span class="t-cap-badge">${sysTag} ▾</span></span>
        </button>
        ${multBtn}`;
    } else {
      const f = K.state.tally.free;
      const lbl = (f.label || '').trim() || K.t('sFreeCount');
      const stat = ctx.target > 0 ? `${K.fmtNum(cnt)}/${K.fmtNum(ctx.target)}` : K.fmtNum(cnt);
      capHtml = `
        <button type="button" class="t-cap-main dir-free" onclick="KoraOps.openCapsuleModal()">
          <span class="t-cap-txt">${K.ico('tally', 'ic-xs')}<span>${K.esc(lbl)}</span></span>
          <span class="t-cap-badges">${pendingTkBadge}<span class="t-cap-badge">${K.esc(stat)} ▾</span></span>
        </button>
        ${multBtn}`;
    }

    const commitReady = cnt > 0 && (!ctx.hardStop || ctx.target <= 0 || cnt >= ctx.target);
    const commitBtnHtml = sub === 'tickets'
      ? `${K.ico('check', 'ic-xs')}<span>${K.esc(K.L('ቀጥታ መዝግብ', 'Post Directly'))}</span>`
      : (sub === 'audit'
        ? `${K.ico('zap', 'ic-xs')}<span>${K.esc(K.t('submitAudit'))}</span>`
        : `${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('ወደ መመዝገቢያ', 'Save / Send'))}</span>`);

    let alertHtml = '';
    if (ctx.isAudit && cnt > 0) {
      const d = K.round4(cnt - ctx.target);
      if (d === 0) alertHtml = `<div class="alert-box stop">${K.esc(K.L('ከሲስተም ቀሪ ጋር እኩል ነው', 'Matches system balance'))}</div>`;
      else if (d > 0) alertHtml = `<div class="alert-box over">${K.esc(K.L(`ከሲስተም +${K.fmtNum(d)} ትርፍ አለ`, `Surplus: +${K.fmtNum(d)}`))}</div>`;
      else alertHtml = `<div class="alert-box warn">${K.esc(K.L(`-${K.fmtNum(Math.abs(d))} ጉድለት አለ`, `Shortage: -${K.fmtNum(Math.abs(d))}`))}</div>`;
    } else if (doneLock) {
      alertHtml = `<div class="alert-box stop">${K.esc(K.t('targetReached'))}</div>`;
    } else if (oddFinish > 0) {
      alertHtml = `<div class="alert-box warn clickable" onclick="KoraOps.addStroke(${oddFinish},null)">${K.esc(K.L(`ጎዶሎ፦ ${K.fmtNum(oddFinish)} ፍሬ ብቻ ቀረ — ለመጨረስ ይንኩ`, `Odd: ${K.fmtNum(oddFinish)} left — Tap to finish`))}</div>`;
    } else if (remLoadsCeil !== null && remLoadsCeil > 0 && remLoadsCeil <= 3) {
      alertHtml = `<div class="alert-box warn">${K.esc(K.L(`የመጨረሻ ${remLoadsCeil} ሸክም (${K.fmtNum(rem)} ፍሬ) ብቻ ቀረ`, `Final ${remLoadsCeil} loads (${K.fmtNum(rem)}) left`))}</div>`;
    }

    const breakdownHtml = buildBreakdownHtml(ctx.strokes, carry);
    let visualHtml = '';
    if (cfg.visualMode === 'TALLY5') {
      if (!loads) {
        visualHtml = `<div style="margin:auto;opacity:0.22;text-align:center;"><div class="t-grp" style="transform:scale(1.4);"><div class="t-bar"></div><div class="t-bar"></div><div class="t-bar"></div><div class="t-bar"></div><div class="t-slash"></div></div></div>`;
      } else {
        const skip = loads > 100 ? Math.floor((loads - 1) / 100) * 100 : 0;
        let runQ = sumStrokes(ctx.strokes.slice(0, skip));
        let rowsH = (skip > 0 ? `<div class="batch-summary"><span class="batch-chip">${K.esc(K.L(`የተጠናቀቁ፦ ${skip} ሸክም (${K.fmtNum(runQ)})`, `Completed: ${skip} loads (${K.fmtNum(runQ)})`))}</span></div>` : '') + breakdownHtml;
        const vis = ctx.strokes.slice(skip);
        for (let r = 0; r < vis.length; r += 25) {
          const rc = vis.slice(r, r + 25);
          runQ = K.round4(runQ + sumStrokes(rc));
          let grps = '';
          for (let g = 0; g < 5; g++) {
            const ch = rc.slice(g * 5, g * 5 + 5);
            if (!ch.length) { grps += '<div></div>'; continue; }
            grps += '<div class="t-grp">';
            for (let b = 0; b < Math.min(4, ch.length); b++) grps += `<div class="t-bar ${ch[b].isOdd ? 'odd' : ''}"></div>`;
            if (ch.length === 5) grps += '<div class="t-slash"></div>';
            grps += '</div>';
          }
          rowsH += `<div class="tally-row-5">${grps}<span class="tally-row-tot">${K.fmtNum(runQ)}</span></div>`;
        }
        visualHtml = rowsH;
      }
    } else {
      const compBatches = loads === 0 ? 0 : Math.floor((loads - 1) / 10);
      const compSum = sumStrokes(ctx.strokes.slice(0, compBatches * 10));
      const curSlice = ctx.strokes.slice(compBatches * 10);
      const curSum = sumStrokes(curSlice);
      const dots = Array.from({ length: 10 }, (_, i) => {
        const s = curSlice[i];
        if (!s) return `<div class="b-dot">${i + 1}</div>`;
        const cls = s.worker >= 0 ? `w${s.worker % 4}` : (s.isOdd ? 'odd' : 'filled');
        return `<div class="b-dot ${cls} ${i === curSlice.length - 1 ? 'latest' : ''}">+${K.fmtNum(s.qty)}</div>`;
      }).join('');
      visualHtml = `
        <div class="batch-summary">
          <span class="batch-chip">${K.esc(K.L(`የተጠናቀቁ፦ ${compBatches}×10 (${K.fmtNum(compSum)})`, `Completed: ${compBatches}×10 (${K.fmtNum(compSum)})`))}</span>
          <span class="muted-sm">${K.esc(K.L(`የአሁኑ ዙር፦ ${curSlice.length}/10 (+${K.fmtNum(curSum)})`, `Current: ${curSlice.length}/10 (+${K.fmtNum(curSum)})`))}</span>
        </div>
        ${breakdownHtml}
        <div class="dot-ring">${dots}</div>`;
    }

    const effAdd = oddFinish > 0 ? oddFinish : carry;
    let triggerHtml = '';
    if (doneLock) {
      triggerHtml = `<button type="button" class="tap-btn done-lock" disabled>${K.ico('check', 'ic-sm')}<span>${K.esc(K.t('targetReached'))}</span></button>`;
    } else if (Number(cfg.carriers || 0) >= 2) {
      const n = Math.min(4, Math.max(2, Number(cfg.carriers)));
      const wCounts = [0, 0, 0, 0];
      ctx.strokes.forEach((s) => { if (s.worker >= 0 && s.worker < 4) wCounts[s.worker]++; });
      triggerHtml = `<div class="mc-grid" style="grid-template-columns:repeat(${n},1fr);">
        ${Array.from({ length: n }, (_, i) => `
          <button type="button" class="mc-btn c${i}" onclick="KoraOps.addStroke(null,${i})">
            <span>${K.esc(K.L(`ጫኝ ${i + 1}`, `C${i + 1}`))} (+${K.fmtNum(effAdd)})</span>
            <b class="mono" style="font-size:16px;">${wCounts[i]}</b>
          </button>`).join('')}
      </div>`;
    } else if (cfg.triggerMode === 'PINGPONG') {
      triggerHtml = `<div class="grid-2">
        <button type="button" class="pp-btn ${ppSide === 0 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(0)">◀ ${K.esc(K.L('ግራ', 'Left'))} (+${K.fmtNum(effAdd)})</button>
        <button type="button" class="pp-btn ${ppSide === 1 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(1)">${K.esc(K.L('ቀኝ', 'Right'))} ▶ (+${K.fmtNum(effAdd)})</button>
      </div>`;
    } else if (cfg.triggerMode === 'SWIPE') {
      triggerHtml = `
        <div id="koraSgTrack" class="sg-track ${oddFinish ? 'odd-fin' : ''}">
          <div id="koraSgFill" class="sg-fill"></div>
          <span class="sg-label">${K.esc(oddFinish ? K.L(`ወደ ቀኝ ይግፉ — +${K.fmtNum(effAdd)} ጨርስ`, `Slide — Finish +${K.fmtNum(effAdd)}`) : K.L(`ወደ ቀኝ ይግፉ (+${K.fmtNum(effAdd)})`, `Slide right (+${K.fmtNum(effAdd)})`))}</span>
          <div id="koraSgThumb" class="sg-thumb">❯❯</div>
        </div>`;
    } else {
      triggerHtml = `<button type="button" class="tap-btn ${oddFinish ? 'odd-fin' : ''}" onclick="KoraOps.addStroke()">${K.ico('zap', 'ic-sm')}<span>${K.esc(oddFinish ? `+${K.fmtNum(effAdd)} ${K.L('ጨርስ (ጎዶሎ)', 'Finish (Odd)')}` : `+${K.fmtNum(effAdd)} ${K.L('ቁጠር', 'Count')}`)}</span></button>`;
    }

    root.innerHTML = `
      <div id="koraTallyCapBar" class="t-cap-bar">${capHtml}</div>
      <div class="t-top-actions ${tallyPaused ? 'paused' : ''}">
        <button type="button" class="t-act-btn t-lockable" style="color:var(--rose-ink);" onclick="KoraOps.undoStroke()"><span>${K.ico('undo', 'ic-xs')}<span>${K.esc(K.t('undo'))}</span></span></button>
        <button type="button" class="t-act-btn t-lockable" style="color:var(--amber);" onclick="KoraOps.openTallyNum('odd')"><span>+ ${K.esc(K.t('oddLoad'))}</span></button>
        <button type="button" id="btnKoraClearHold" class="t-act-btn t-lockable">
          <div id="koraClearFill" class="t-hold-fill"></div>
          <span>${K.ico('trash', 'ic-xs')}<span>${K.esc(K.t('clear'))}</span></span>
        </button>
        <button type="button" id="koraTallyCommitBtn" class="t-act-btn commit ${commitReady ? 'ready-done' : ''}" onclick="KoraOps.commitTally(this)"><span>${commitBtnHtml}</span></button>
      </div>
      <div id="koraTallyAlertSlot">${alertHtml}</div>
      <div id="koraTallyStage" class="t-stage ${doneLock ? 'done' : (oddFinish || (remLoadsCeil !== null && remLoadsCeil <= 3) ? 'near' : '')}">
        <div class="t-prog-track"><div id="koraTallyProgFill" class="t-prog-fill" style="width:${progPct}%;"></div></div>
        <div class="t-stats-4">
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(ctx.dir === 'OUT' ? K.L('የተጫነ', 'Loaded') : (ctx.dir === 'IN' ? K.L('የተራገፈ', 'Unloaded') : K.t('counted')))}</span><span id="koraTKpiCnt" class="t-kpi-val c-em">${K.fmtNum(cnt)}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(K.t('loads'))}</span><span id="koraTKpiLoads" class="t-kpi-val c-tl">${loads}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(ctx.isAudit ? K.L('ልዩነት', 'Diff') : K.L('ቀሪ ብዛት', 'Rem. Qty'))}</span><span id="koraTKpiRem" class="t-kpi-val c-am">${ctx.isAudit ? ((cnt - ctx.target >= 0 ? '+' : '') + K.fmtNum(cnt - ctx.target)) : (rem !== null ? K.fmtNum(rem) : '∞')}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(ctx.isAudit ? K.L('ሲስተም', 'System') : K.L('ቀሪ ሸክም', 'Rem. Loads'))}</span><span id="koraTKpiRemL" class="t-kpi-val c-pr">${ctx.isAudit ? K.fmtNum(ctx.target) : remLoadsTxt}</span></div>
        </div>
        <div class="t-stage-body">
          <div id="koraTallyVisual" class="t-visual ${cfg.visualMode === 'TALLY5' ? 'tally-mode' : ''}">${visualHtml}</div>
          <div id="koraTallyCadSlot">${buildCadenceHtml(ctx.strokes)}</div>
          ${tallyPaused ? `<div class="t-pause-mask open">${K.ico('lock', 'ic-lg')}<b style="color:var(--amber);">${K.esc(K.t('pauseTitle'))}</b><span class="muted-sm">${K.esc(K.L(`የመጨረሻ ሸክም ${loads} (${K.fmtNum(cnt)} ፍሬ)`, `Last load ${loads} (${K.fmtNum(cnt)})`))}</span><button type="button" class="btn teal" onclick="KoraOps.togglePause()">${K.ico('play', 'ic-sm')}<span>${K.esc(K.t('resumeBtn'))}</span></button></div>` : ''}
        </div>
      </div>
      <div id="koraTallyTriggerWrap" class="t-trigger-wrap ${tallyPaused ? 'paused' : ''}" data-trig-sig="${doneLock ? 'DONE' : (Number(cfg.carriers || 0) >= 2 ? 'MC' : cfg.triggerMode)}:${oddFinish ? 1 : 0}:${effAdd}">${triggerHtml}</div>`;

    bindClearHold();
    if (cfg.triggerMode === 'SWIPE' && !doneLock && ctx.enabled && Number(cfg.carriers || 0) < 2) {
      bindSwipeGate();
    }
  }

  // 60fps Surgical Tally DOM Patcher (Zero full-view rebuild, zero listener churn on every tap!)
  function patchTallyLiveDOM() {
    const stage = document.getElementById('koraTallyStage');
    const visEl = document.getElementById('koraTallyVisual');
    const trigWrap = document.getElementById('koraTallyTriggerWrap');
    if (!stage || !visEl || !trigWrap) return false;

    const ctx = getTallyCtx();
    const cfg = K.state.tallyCfg;
    const carry = Number(K.state.tally.carry || 5);
    const cnt = sumStrokes(ctx.strokes);
    const loads = ctx.strokes.length;
    const rem = ctx.target > 0 ? K.round4(Math.max(0, ctx.target - cnt)) : null;
    const fullL = rem !== null ? Math.floor(rem / Math.max(1, carry)) : null;
    const oddR = rem !== null ? K.round4(rem % Math.max(1, carry)) : 0;
    const remLoadsCeil = rem !== null ? Math.ceil(rem / Math.max(1, carry)) : null;
    const remLoadsTxt = rem === null ? '∞' : (rem === 0 ? '0' : (oddR === 0 ? K.fmtNum(fullL) : (fullL === 0 ? `+${K.fmtNum(oddR)}` : `${fullL}${K.L('ሸ', 'L')}+${K.fmtNum(oddR)}`)));
    const doneLock = Boolean(ctx.enabled && ctx.hardStop && ctx.target > 0 && cnt >= ctx.target);
    const oddFinish = (!doneLock && !ctx.isAudit && rem !== null && rem > 0 && rem < carry) ? rem : 0;
    const progPct = ctx.target > 0 ? Math.min(100, Math.round((cnt / ctx.target) * 100)) : 0;
    const commitReady = cnt > 0 && (!ctx.hardStop || ctx.target <= 0 || cnt >= ctx.target);
    const effAdd = oddFinish > 0 ? oddFinish : carry;

    const capBadge = document.querySelector('#koraTallyCapBar .t-cap-badge');
    if (capBadge && ctx.sub !== 'audit') {
      const stat = ctx.target > 0 ? `${K.fmtNum(cnt)}/${K.fmtNum(ctx.target)}` : K.fmtNum(cnt);
      capBadge.textContent = `${stat} ▾`;
    }

    document.getElementById('koraTallyCommitBtn')?.classList.toggle('ready-done', commitReady);
    const progFill = document.getElementById('koraTallyProgFill');
    if (progFill) progFill.style.width = `${progPct}%`;
    stage.classList.toggle('done', doneLock);
    stage.classList.toggle('near', !doneLock && Boolean(oddFinish || (remLoadsCeil !== null && remLoadsCeil <= 3)));

    const elCnt = document.getElementById('koraTKpiCnt');
    const elLoads = document.getElementById('koraTKpiLoads');
    const elRem = document.getElementById('koraTKpiRem');
    const elRemL = document.getElementById('koraTKpiRemL');
    if (elCnt) elCnt.textContent = K.fmtNum(cnt);
    if (elLoads) elLoads.textContent = String(loads);
    if (elRem) elRem.textContent = ctx.isAudit ? ((cnt - ctx.target >= 0 ? '+' : '') + K.fmtNum(cnt - ctx.target)) : (rem !== null ? K.fmtNum(rem) : '∞');
    if (elRemL) elRemL.textContent = ctx.isAudit ? K.fmtNum(ctx.target) : remLoadsTxt;

    let alertHtml = '';
    if (ctx.isAudit && cnt > 0) {
      const d = K.round4(cnt - ctx.target);
      if (d === 0) alertHtml = `<div class="alert-box stop">${K.esc(K.L('ከሲስተም ቀሪ ጋር እኩል ነው', 'Matches system balance'))}</div>`;
      else if (d > 0) alertHtml = `<div class="alert-box over">${K.esc(K.L(`ከሲስተም +${K.fmtNum(d)} ትርፍ አለ`, `Surplus: +${K.fmtNum(d)}`))}</div>`;
      else alertHtml = `<div class="alert-box warn">${K.esc(K.L(`-${K.fmtNum(Math.abs(d))} ጉድለት አለ`, `Shortage: -${K.fmtNum(Math.abs(d))}`))}</div>`;
    } else if (doneLock) {
      alertHtml = `<div class="alert-box stop">${K.esc(K.t('targetReached'))}</div>`;
    } else if (oddFinish > 0) {
      alertHtml = `<div class="alert-box warn clickable" onclick="KoraOps.addStroke(${oddFinish},null)">${K.esc(K.L(`ጎዶሎ፦ ${K.fmtNum(oddFinish)} ፍሬ ብቻ ቀረ — ለመጨረስ ይንኩ`, `Odd: ${K.fmtNum(oddFinish)} left — Tap to finish`))}</div>`;
    } else if (remLoadsCeil !== null && remLoadsCeil > 0 && remLoadsCeil <= 3) {
      alertHtml = `<div class="alert-box warn">${K.esc(K.L(`የመጨረሻ ${remLoadsCeil} ሸክም (${K.fmtNum(rem)} ፍሬ) ብቻ ቀረ`, `Final ${remLoadsCeil} loads (${K.fmtNum(rem)}) left`))}</div>`;
    }
    const alertSlot = document.getElementById('koraTallyAlertSlot');
    if (alertSlot) alertSlot.innerHTML = alertHtml;

    const breakdownHtml = buildBreakdownHtml(ctx.strokes, carry);
    if (cfg.visualMode === 'TALLY5') {
      if (!loads) {
        visEl.innerHTML = `<div style="margin:auto;opacity:0.22;text-align:center;"><div class="t-grp" style="transform:scale(1.4);"><div class="t-bar"></div><div class="t-bar"></div><div class="t-bar"></div><div class="t-bar"></div><div class="t-slash"></div></div></div>`;
      } else {
        const skip = loads > 100 ? Math.floor((loads - 1) / 100) * 100 : 0;
        let runQ = sumStrokes(ctx.strokes.slice(0, skip));
        let rowsH = (skip > 0 ? `<div class="batch-summary"><span class="batch-chip">${K.esc(K.L(`የተጠናቀቁ፦ ${skip} ሸክም (${K.fmtNum(runQ)})`, `Completed: ${skip} loads (${K.fmtNum(runQ)})`))}</span></div>` : '') + breakdownHtml;
        const vis = ctx.strokes.slice(skip);
        for (let r = 0; r < vis.length; r += 25) {
          const rc = vis.slice(r, r + 25);
          runQ = K.round4(runQ + sumStrokes(rc));
          let grps = '';
          for (let g = 0; g < 5; g++) {
            const ch = rc.slice(g * 5, g * 5 + 5);
            if (!ch.length) { grps += '<div></div>'; continue; }
            grps += '<div class="t-grp">';
            for (let b = 0; b < Math.min(4, ch.length); b++) grps += `<div class="t-bar ${ch[b].isOdd ? 'odd' : ''}"></div>`;
            if (ch.length === 5) grps += '<div class="t-slash"></div>';
            grps += '</div>';
          }
          rowsH += `<div class="tally-row-5">${grps}<span class="tally-row-tot">${K.fmtNum(runQ)}</span></div>`;
        }
        visEl.innerHTML = rowsH;
      }
    } else {
      const compBatches = loads === 0 ? 0 : Math.floor((loads - 1) / 10);
      const compSum = sumStrokes(ctx.strokes.slice(0, compBatches * 10));
      const curSlice = ctx.strokes.slice(compBatches * 10);
      const curSum = sumStrokes(curSlice);
      const dots = Array.from({ length: 10 }, (_, i) => {
        const s = curSlice[i];
        if (!s) return `<div class="b-dot">${i + 1}</div>`;
        const cls = s.worker >= 0 ? `w${s.worker % 4}` : (s.isOdd ? 'odd' : 'filled');
        return `<div class="b-dot ${cls} ${i === curSlice.length - 1 ? 'latest' : ''}">+${K.fmtNum(s.qty)}</div>`;
      }).join('');
      visEl.innerHTML = `
        <div class="batch-summary">
          <span class="batch-chip">${K.esc(K.L(`የተጠናቀቁ፦ ${compBatches}×10 (${K.fmtNum(compSum)})`, `Completed: ${compBatches}×10 (${K.fmtNum(compSum)})`))}</span>
          <span class="muted-sm">${K.esc(K.L(`የአሁኑ ዙር፦ ${curSlice.length}/10 (+${K.fmtNum(curSum)})`, `Current: ${curSlice.length}/10 (+${K.fmtNum(curSum)})`))}</span>
        </div>
        ${breakdownHtml}
        <div class="dot-ring">${dots}</div>`;
    }

    const cadSlot = document.getElementById('koraTallyCadSlot');
    if (cadSlot) cadSlot.innerHTML = buildCadenceHtml(ctx.strokes);

    const nextSig = `${doneLock ? 'DONE' : (Number(cfg.carriers || 0) >= 2 ? 'MC' : cfg.triggerMode)}:${oddFinish ? 1 : 0}:${effAdd}`;
    if (Number(cfg.carriers || 0) >= 2 && !doneLock && trigWrap.dataset.trigSig === nextSig) {
      const wCounts = [0, 0, 0, 0];
      ctx.strokes.forEach((s) => { if (s.worker >= 0 && s.worker < 4) wCounts[s.worker]++; });
      trigWrap.querySelectorAll('.mc-btn b').forEach((b, i) => { b.textContent = String(wCounts[i] || 0); });
    } else if (trigWrap.dataset.trigSig !== nextSig || cfg.triggerMode === 'PINGPONG') {
      let trigHtml = '';
      if (doneLock) {
        trigHtml = `<button type="button" class="tap-btn done-lock" disabled>${K.ico('check', 'ic-sm')}<span>${K.esc(K.t('targetReached'))}</span></button>`;
      } else if (Number(cfg.carriers || 0) >= 2) {
        const n = Math.min(4, Math.max(2, Number(cfg.carriers)));
        const wCounts = [0, 0, 0, 0];
        ctx.strokes.forEach((s) => { if (s.worker >= 0 && s.worker < 4) wCounts[s.worker]++; });
        trigHtml = `<div class="mc-grid" style="grid-template-columns:repeat(${n},1fr);">${Array.from({ length: n }, (_, i) => `<button type="button" class="mc-btn c${i}" onclick="KoraOps.addStroke(null,${i})"><span>${K.esc(K.L(`ጫኝ ${i + 1}`, `C${i + 1}`))} (+${K.fmtNum(effAdd)})</span><b class="mono" style="font-size:16px;">${wCounts[i]}</b></button>`).join('')}</div>`;
      } else if (cfg.triggerMode === 'PINGPONG') {
        trigHtml = `<div class="grid-2"><button type="button" class="pp-btn ${ppSide === 0 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(0)">◀ ${K.esc(K.L('ግራ', 'Left'))} (+${K.fmtNum(effAdd)})</button><button type="button" class="pp-btn ${ppSide === 1 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(1)">${K.esc(K.L('ቀኝ', 'Right'))} ▶ (+${K.fmtNum(effAdd)})</button></div>`;
      } else if (cfg.triggerMode === 'SWIPE') {
        trigHtml = `<div id="koraSgTrack" class="sg-track ${oddFinish ? 'odd-fin' : ''}"><div id="koraSgFill" class="sg-fill"></div><span class="sg-label">${K.esc(oddFinish ? K.L(`ወደ ቀኝ ይግፉ — +${K.fmtNum(effAdd)} ጨርስ`, `Slide — Finish +${K.fmtNum(effAdd)}`) : K.L(`ወደ ቀኝ ይግፉ (+${K.fmtNum(effAdd)})`, `Slide right (+${K.fmtNum(effAdd)})`))}</span><div id="koraSgThumb" class="sg-thumb">❯❯</div></div>`;
      } else {
        trigHtml = `<button type="button" class="tap-btn ${oddFinish ? 'odd-fin' : ''}" onclick="KoraOps.addStroke()">${K.ico('zap', 'ic-sm')}<span>${K.esc(oddFinish ? `+${K.fmtNum(effAdd)} ${K.L('ጨርስ (ጎዶሎ)', 'Finish (Odd)')}` : `+${K.fmtNum(effAdd)} ${K.L('ቁጠር', 'Count')}`)}</span></button>`;
      }
      trigWrap.dataset.trigSig = nextSig;
      trigWrap.innerHTML = trigHtml;
      if (cfg.triggerMode === 'SWIPE' && !doneLock && ctx.enabled && Number(cfg.carriers || 0) < 2) {
        bindSwipeGate();
      }
    }
    return true;
  }

  function bindClearHold() {
    const btn = document.getElementById('btnKoraClearHold');
    const fill = document.getElementById('koraClearFill');
    if (!btn || !fill) return;
    let timer = null, fired = false;
    const hasData = () => {
      const ctx = getTallyCtx();
      if (ctx.strokes.length > 0) return true;
      if (ctx.sub === 'free') return Boolean((K.state.tally.free.label || '').trim() || Number(K.state.tally.free.target || 0) > 0);
      return false;
    };
    const cancel = (wasUp) => {
      if (timer) { clearTimeout(timer); timer = null; }
      fill.style.transition = 'width 0.14s ease';
      fill.style.width = '0%';
      if (wasUp && !fired && !tallyPaused && hasData()) {
        K.ui?.toast(K.L('ለማጽዳት 1 ሰከንድ ጫን አድርገው ይያዙ', 'Hold 1 second to clear'), 'warn');
      }
    };
    btn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (tallyPaused || !hasData()) return;
      fired = false; K.vib(14);
      fill.style.transition = 'none'; fill.style.width = '0%'; void fill.offsetWidth;
      fill.style.transition = 'width 0.85s linear'; fill.style.width = '100%';
      timer = setTimeout(() => {
        fired = true; timer = null;
        fill.style.transition = 'none'; fill.style.width = '0%';
        clearStrokesUndoable();
      }, 850);
    });
    btn.addEventListener('pointerup', () => cancel(true));
    btn.addEventListener('pointerleave', () => cancel(false));
    btn.addEventListener('pointercancel', () => cancel(false));
  }

  function clearStrokesUndoable() {
    if (tallyPaused) return;
    const ctx = getTallyCtx();
    if (ctx.sub === 'free') {
      undoTallyBuf = { sub: 'free', strokes: ctx.strokes.slice(), label: K.state.tally.free.label || '', target: Number(K.state.tally.free.target || 0) };
      ctx.strokes.length = 0;
      K.state.tally.free.label = '';
      K.state.tally.free.target = 0;
    } else {
      if (!ctx.strokes.length) return;
      undoTallyBuf = { sub: ctx.sub, strokes: ctx.strokes.slice() };
      ctx.strokes.length = 0;
    }
    workerLastTap = [0, 0, 0, 0];
    K.vib([35, 25, 35]); K.saveState(); K.ui?.renderView();
    K.ui?.toast(K.t('clear'), 'warn', () => {
      if (!undoTallyBuf) return;
      const cur = getTallyCtx();
      if (undoTallyBuf.sub === 'free') {
        K.state.tally.free.label = undoTallyBuf.label;
        K.state.tally.free.target = undoTallyBuf.target;
        undoTallyBuf.strokes.forEach((s) => K.state.tally.free.strokes.push(s));
      } else if (cur.sub === undoTallyBuf.sub) {
        undoTallyBuf.strokes.forEach((s) => cur.strokes.push(s));
      }
      undoTallyBuf = null; K.saveState(); K.ui?.renderView();
    });
  }

  function openCapsuleModal() {
    K.vib(14);
    const ctx = getTallyCtx();
    const sub = ctx.sub;
    const tks = K.state.tally.tickets || [];
    const logsCnt = (K.state.tally.logs || []).length;

    const switcher = `
      <div class="seg">
        ${tks.length ? `<button type="button" class="seg-btn ${sub === 'tickets' ? 'teal' : ''}" onclick="KoraOps.switchTallyMode('tickets')">${K.esc(K.L('የጭነት ቲኬት', 'Tickets'))} (${tks.length})</button>` : ''}
        <button type="button" class="seg-btn ${sub === 'free' ? 'in' : ''}" onclick="KoraOps.switchTallyMode('free')">${K.esc(K.t('sFreeCount'))}</button>
        <button type="button" class="seg-btn ${sub === 'audit' ? 'teal' : ''}" onclick="KoraOps.switchTallyMode('audit')">${K.esc(K.L('ስቶክ ማስተካከያ', 'Stock Audit'))}</button>
      </div>`;

    if (sub === 'tickets' && ctx.ticket) {
      const tk = ctx.ticket;
      const tkTabs = tks.length > 1 ? `<div class="chip-row">${tks.map((x, i) => `<button type="button" class="f-chip ${K.sameId(x.id, tk.id) ? 'on' : ''}" onclick="KoraOps.selectTicket('${K.escJs(x.id)}',true)">${K.esc(x.docNo || `${K.t('sTickets')} ${i + 1}`)}</button>`).join('')}</div>` : '';
      const itemPills = tk.items.map((x) => {
        const key = x.lineKey || String(x.itemId);
        const q = sumStrokes(x.strokes);
        const done = x.target > 0 && q >= x.target;
        const act = key === String(tk.activeItemKey || tk.activeItemId);
        return `<button type="button" class="btn sm ${act ? 'teal' : (done ? 'emerald' : 'muted')}" onclick="KoraOps.selectTicketItem('${K.escJs(key)}')">${done ? '✓ ' : ''}${K.esc(x.name)} (${x.target > 0 ? `${K.fmtNum(q)}/${K.fmtNum(x.target)}` : K.fmtNum(q)})</button>`;
      }).join('');

      K.ui?.openModal(K.L('የቆጠራ ዘዴ እና ቲኬት', 'Tally Mode & Ticket'), `
        ${switcher}
        ${tkTabs}
        <div class="sub-card">
          <div class="card-row">
            <button type="button" class="btn sm ${tk.dir === 'OUT' ? 'danger' : 'emerald'}" onclick="KoraOps.toggleTicketDir(true)">${K.esc(tk.dir === 'OUT' ? K.t('modeOut') : K.t('modeIn'))} ⇄</button>
            <button type="button" class="btn danger sm" onclick="KoraOps.delTicket()">${K.ico('trash', 'ic-xs')}<span>${K.esc(K.t('del'))}</span></button>
          </div>
          <div class="grid-2">
            <input class="inp sm mono" value="${K.esc(tk.docNo)}" placeholder="${K.esc(K.t('docNo'))}" oninput="KoraOps.setTicketField('docNo',this.value)">
            <input class="inp sm" value="${K.esc(tk.party)}" placeholder="${K.esc(K.t('party'))}" oninput="KoraOps.setTicketField('party',this.value)">
          </div>
        </div>
        <div class="sub-card">
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${itemPills}
            <button type="button" class="btn ghost sm" style="border-style:dashed;color:var(--amber);border-color:var(--amber);" onclick="KoraOps.openAddTicketItem()">+ ${K.esc(K.t('addTicketItem'))}</button>
          </div>
        </div>
        ${logsCnt ? `<button type="button" class="btn muted sm" onclick="KoraOps.openTallyHistoryModal()">${K.ico('clock', 'ic-xs')}<span>${K.esc(K.t('sHistory'))} (${logsCnt})</span></button>` : ''}`, `
        <button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal();Kora.ui.renderView();">${K.esc(K.t('confirm'))}</button>`);
      return;
    }

    if (sub === 'audit') {
      const sorted = K.state.inventory.slice().sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
      const audBr = ctx.auditBranch;
      const canPickBr = K.state.branchScope === 'all' && !(K.curUser()?.branch && K.curUser().branch !== 'all');
      K.ui?.openModal(K.L('የቆጠራ ዘዴ እና ስቶክ ማስተካከያ', 'Tally Mode & Stock Audit'), `
        ${switcher}
        <div class="sub-card">
          ${canPickBr ? `
            <label class="lbl">${K.esc(K.t('mBranches'))}</label>
            <select id="audModBr" class="sel sm" onchange="KoraOps.previewAuditBranch(this.value)">
              ${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === audBr ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}
            </select>` : ''}
          <input id="audModFlt" class="inp sm" placeholder="${K.esc(K.t('searchPh'))}" oninput="Kora.onSmartDimInput(this);KoraOps.filterAuditSelect(this.value)">
          <select id="audModSel" class="sel sm">
            ${sorted.map((it) => `<option value="${K.esc(it.id)}" ${K.sameId(it.id, ctx.auditItem?.id) ? 'selected' : ''}>${K.esc(it.name)} (${K.fmtNum(K.getItemStock(it, audBr))})</option>`).join('')}
          </select>
        </div>
        ${logsCnt ? `<button type="button" class="btn muted sm" onclick="KoraOps.openTallyHistoryModal()">${K.ico('clock', 'ic-xs')}<span>${K.esc(K.t('sHistory'))} (${logsCnt})</span></button>` : ''}`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn teal" onclick="KoraOps.applyAuditModal()">${K.esc(K.t('confirm'))}</button>`);
      return;
    }

    const f = K.state.tally.free;
    K.ui?.openModal(K.L('የቆጠራ ዘዴ እና ነጻ ቆጠራ', 'Tally Mode & Free Count'), `
      ${switcher}
      <div class="sub-card">
        <input id="modFreeLbl" class="inp sm" value="${K.esc(f.label || '')}" placeholder="${K.esc(K.L('ማስታወሻ (አማራጭ)', 'Note (optional)'))}">
        <input id="modFreeTrg" type="number" min="0" inputmode="numeric" class="inp sm mono" value="${f.target > 0 ? f.target : ''}" placeholder="${K.esc(K.L('ዒላማ ብዛት (0 = ክፍት)', 'Target Qty (0 = Open)'))}">
        <label class="chk-row"><input id="modFreeLk" type="checkbox" ${f.lockTarget ? 'checked' : ''}><span>${K.esc(K.L('ግቡ ሲሞላ በራሱ ይቆም', 'Stop automatically at target'))}</span></label>
      </div>
      ${logsCnt ? `<button type="button" class="btn muted sm" onclick="KoraOps.openTallyHistoryModal()">${K.ico('clock', 'ic-xs')}<span>${K.esc(K.t('sHistory'))} (${logsCnt})</span></button>` : ''}`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveFreeModal()">${K.esc(K.t('save'))}</button>`);
  }

  function openCarryModal() {
    K.vib(14);
    const carry = Number(K.state.tally.carry || 5);
    const isP = K.PRESETS.includes(carry);
    K.ui?.openModal(K.t('perCarry'), `
      <div class="preset-grid">
        ${K.PRESETS.map((n) => `<button type="button" class="preset-btn ${carry === n ? 'active' : ''}" style="height:42px;font-size:14px;" onclick="KoraOps.setCarry(${n},true)">+${n}</button>`).join('')}
        <button type="button" class="preset-btn ${!isP ? 'active' : ''}" style="height:42px;color:var(--amber);" onclick="KoraOps.openTallyNum('carry')">${!isP ? '+' + K.fmtNum(carry) : K.esc(K.L('ሌላ', 'Other'))}</button>
      </div>`, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  function openTallyHistoryModal() {
    const logs = (K.state.tally.logs || []).slice().reverse();
    K.ui?.openModal(K.t('sHistory'), `
      <div class="sub-card">
        ${logs.map((l) => `
          <div class="card-row" style="padding:5px 0;border-bottom:1px dashed var(--border);">
            <div><b>${K.esc(l.item)}</b><div class="muted-sm">${K.esc(l.date ? K.fmtDateDisplay(l.date) + ' · ' : '')}${K.esc(l.time || '')}</div></div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="pill teal mono">${K.fmtNum(l.qty)}</span>
              <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraOps.delTallyLog('${K.escJs(l.id)}')">${K.ico('close', 'ic-xs')}</button>
            </div>
          </div>`).join('') || `<div style="text-align:center;color:var(--muted);padding:12px;">${K.esc(K.t('noData'))}</div>`}
      </div>`, `
      <button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  function bindSwipeGate() {
    const track = document.getElementById('koraSgTrack');
    const thumb = document.getElementById('koraSgThumb');
    const fill = document.getElementById('koraSgFill');
    if (!track || !thumb || !fill) return;
    let active = false, startX = 0, maxT = 1, fired = false;
    const reset = () => { thumb.style.transform = 'translate3d(0,0,0)'; fill.style.width = '0%'; };
    track.addEventListener('pointerdown', (e) => {
      if (tallyPaused) return;
      const rect = track.getBoundingClientRect();
      maxT = Math.max(40, rect.width - thumb.offsetWidth - 10);
      startX = Math.min(e.clientX, rect.left + rect.width * 0.45);
      active = true; fired = false;
      try { track.setPointerCapture(e.pointerId); } catch {}
    });
    track.addEventListener('pointermove', (e) => {
      if (!active || fired) return;
      const dx = Math.max(0, Math.min(maxT, e.clientX - startX));
      thumb.style.transform = `translate3d(${dx}px,0,0)`;
      fill.style.width = `${Math.round((dx / maxT) * 100)}%`;
      if (dx >= Math.min(maxT * 0.62, 165)) { fired = true; active = false; reset(); addStroke(null, null); }
    });
    const end = () => { if (!active) return; active = false; reset(); };
    track.addEventListener('pointerup', end);
    track.addEventListener('pointercancel', end);
  }

  function triggerStageGlow(isBatch10) {
    if (!K.state.tallyCfg.showTimer) return;
    const st = document.getElementById('koraTallyStage');
    if (!st) return;
    st.classList.remove('glow-ok', 'glow-batch'); void st.offsetWidth;
    st.classList.add(isBatch10 ? 'glow-batch' : 'glow-ok');
    if (stageGlowTimer) clearTimeout(stageGlowTimer);
    stageGlowTimer = setTimeout(() => st.classList.remove('glow-ok', 'glow-batch'), 1800);
  }

  function addStroke(customQty = null, workerIdx = null) {
    if (tallyPaused) { K.ui?.toast(K.L('መጀመሪያ «ቆጠራ ቀጥል» ን ይንኩ', 'Resume tally first'), 'warn'); return false; }
    const ctx = getTallyCtx();
    if (!ctx.enabled) return false;
    const cfg = K.state.tallyCfg;
    const now = Date.now();

    if (customQty === null) {
      if (workerIdx !== null && workerIdx >= 0) {
        const cd = Math.max(1200, Number(cfg.cooldownMs || 0));
        if (now - (workerLastTap[workerIdx] || 0) < cd) return false;
        workerLastTap[workerIdx] = now;
      } else {
        const cd = Math.max(150, Number(cfg.cooldownMs || 0));
        if (now - lastTapMs < cd) return false;
      }
    }
    lastTapMs = now;

    const counted = sumStrokes(ctx.strokes);
    if (ctx.hardStop && ctx.target > 0 && counted >= ctx.target) {
      K.vib([90, 40, 120]); K.playTone(900, 0.14, 'square'); return false;
    }

    const carry = Number(K.state.tally.carry || 5);
    let add = customQty !== null ? K.round4(Number(customQty)) : carry;
    if (customQty === null && !ctx.isAudit && ctx.target > 0 && (ctx.target - counted) > 0 && (ctx.target - counted) < carry) {
      add = K.round4(ctx.target - counted);
    }
    if (!add || add <= 0) return false;
    if (ctx.hardStop && ctx.target > 0 && counted + add > ctx.target) add = K.round4(ctx.target - counted);
    if (add <= 0) return false;

    const entry = { qty: add, isOdd: add !== carry, ts: now };
    if (workerIdx !== null && workerIdx >= 0) entry.worker = workerIdx;
    ctx.strokes.push(entry);
    undoTallyBuf = null;
    K.saveState();

    const newTot = K.round4(counted + add);
    const loads = ctx.strokes.length;
    K.vib(cfg.strongHaptics ? (loads % 10 === 0 ? [70, 35, 100] : 45) : 20);
    K.playTone(loads % 10 === 0 ? 780 : 540, 0.06, loads % 10 === 0 ? 'triangle' : 'sine');
    K.speakCount(loads, newTot);
    if (!patchTallyLiveDOM()) K.ui?.renderView();
    triggerStageGlow(loads % 10 === 0);
    return true;
  }

  function commitTally(btn) {
    const ctx = getTallyCtx();
    const today = K.todayEatIso();

    if (ctx.sub === 'free') {
      const tot = sumStrokes(ctx.strokes);
      if (tot <= 0) return;
      K.state.tally.logs.push({ id: 'tl_' + K.uuid(), item: K.state.tally.free.label || K.t('sFreeCount'), qty: tot, date: today, time: K.nowEatTime() });
      K.state.tally.free.strokes = [];
      K.saveState();
      K.ui?.renderView();
      K.ui?.toast(`${K.t('counted')}: ${K.fmtNum(tot)} — ${K.t('savedOk')}`, 'ok');
      return;
    }

    if (ctx.sub === 'audit') {
      const it = ctx.auditItem;
      const br = ctx.auditBranch;
      if (!it || !br) return;
      const counted = sumStrokes(ctx.strokes);
      const sysBal = K.getItemStock(it, br);
      const diff = K.round4(counted - sysBal);
      if (diff === 0) { K.ui?.toast(K.L('ከሲስተም ቀሪ ጋር እኩል ነው', 'Matches system balance'), 'ok'); return; }
      if (K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

      const resQ = K.getReservedQty(it.id, br);
      if (counted < resQ) { K.ui?.toast(`${K.t('errStock')} (${K.L('የተያዘ', 'Res')}:${K.fmtNum(resQ)})`, 'err'); return; }

      if (K.hasPerm('approve')) {
        if (!it.branchStock) it.branchStock = {};
        it.branchStock[br] = counted;
        K.state.warehouseLedger.push({
          id: 'wl_' + K.uuid(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: br,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal: sysBal, inQty: diff > 0 ? diff : 0, outQty: diff < 0 ? Math.abs(diff) : 0, endBal: counted,
          party: K.curUser().name, ref: K.t('sAudit'), date: today
        });
        const audBrId = K.getBranchIdByName(br);
        if (audBrId && K.isUuid(it.id)) {
          K.api.enqueueCloudOp('rpc_submit_adjustment', {
            p_branch_id: audBrId, p_item_id: it.id, p_counted_qty: counted,
            p_reason: K.t('sAudit'), p_tally_proof: { strokes: ctx.strokes.length, date: today }
          }, null, `AUDIT: ${it.name}`);
        }
        K.logAudit('AUDIT_APPROVED', it.name, `${br}: ${sysBal} ➔ ${counted}`);
        K.ui?.toast(K.t('savedOk'), 'ok');
      } else {
        K.state.pendingApprovals.unshift({
          id: 'ap_' + K.uuid(), itemId: it.id, itemName: it.name, branch: br,
          sysBal, counted, diff, requestedBy: K.curUser().name, date: today
        });
        K.logAudit('AUDIT_REQUESTED', it.name, `${br}: ${sysBal} ➔ ${counted}`);
        K.ui?.toast(K.L('ለባለቤት ማጽደቂያ ተልኳል', 'Sent for Owner approval'), 'ok');
      }
      K.state.tally.audit.strokes = [];
      K.saveState(); K.ui?.renderAll();
      return;
    }

    const tk = ctx.ticket;
    if (!tk) return;
    const countedLines = (tk.items || []).map((x) => ({ ...x, qty: sumStrokes(x.strokes) })).filter((x) => x.qty > 0);
    if (!countedLines.length) { K.ui?.toast(K.L('ቢያንስ 1 ዕቃ ይቁጠሩ', 'Count at least 1 item'), 'warn'); return; }

    if (tk.linkedSaleInv && K.mod.trade) {
      const qtyMap = {};
      countedLines.forEach((l) => { if (l.saleLineId) qtyMap[String(l.saleLineId)] = l.qty; });
      const ok = K.mod.trade.fulfillSaleLines(tk.linkedSaleInv, qtyMap, '', '', '', btn);
      if (ok) {
        const remLines = K.state.salesLedger.filter((s) => s.invNo === tk.linkedSaleInv && s.branch === tk.branch && s.status === 'valid' && (s.fulfillmentStatus === 'PENDING_LOAD' || s.fulfillmentStatus === 'PARTIAL'));
        if (!remLines.length) {
          K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, tk.id));
          sanitizeTickets();
        } else {
          tk.items = remLines.map((s) => ({
            lineKey: String(s.id), saleLineId: s.id, itemId: s.itemId, name: s.itemName,
            target: K.round4(Math.max(0, Number(s.orderedQty ?? s.qty) - Number(s.dispatchedQty ?? 0))), strokes: []
          })).filter((x) => x.target > 0);
        }
        K.saveState(); K.ui?.renderAll();
      }
      return;
    }

    if ((tk.linkedLoadId || tk.linkedSubOrderId) && K.freight?.onTallyCommitted) {
      const fr = K.freight.onTallyCommitted(tk, countedLines);
      if (fr && fr.ok) {
        K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, tk.id));
        sanitizeTickets();
        K.saveState(); K.ui?.renderAll?.();
        K.ui?.toast(`${fr.load.loadNo} ➔ IN_TRANSIT (GP: ${fr.gatePass.passNo})`, 'ok');
        return;
      }
    }

    executeWarehouseMove(tk.dir, { docNo: tk.docNo, party: tk.party || '-', ref: K.t('sTickets') }, tk.branch || getEntryBranch(), countedLines, () => {
      K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, tk.id));
      sanitizeTickets();
    }, btn);
  }

  // ---------------------------------------------------------------------------
  // 6. Transport 2.0 (OSRM Routing, Alternatives, Pin Picker, Digital Signature POD)
  // ---------------------------------------------------------------------------
  function destroyLeafletMap() {
    routeReqSeq++;
    if (leafletMap) { try { leafletMap.remove(); } catch {} leafletMap = null; routeLayerGroup = null; }
  }

  function destroyPickerMap() {
    if (pickerMap) { try { pickerMap.remove(); } catch {} pickerMap = null; }
  }

  function haversineKm(lat1, lng1, lat2, lng2) {
    const R = 6371;
    const dLat = (lat2 - lat1) * Math.PI / 180;
    const dLng = (lng2 - lng1) * Math.PI / 180;
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function healDispatchOrders() {
    const br0 = K.state.branches?.[0];
    const baseLat = br0?.lat || 8.9125, baseLng = br0?.lng || 38.7652;
    if (!K.state.cfg.mapLayer) K.state.cfg.mapLayer = 'street';
    let dirty = false;

    (K.state.dispatchOrders || []).forEach((o, i) => {
      if (o.driver && String(o.driver).trim() && (!o.status || o.status === 'open')) {
        o.status = 'assigned'; dirty = true;
      }
      if (!o.pickupLat || !o.pickupLng) {
        const pb = (K.state.branches || []).find((b) => b.name === o.pickup);
        o.pickupLat = pb?.lat || baseLat; o.pickupLng = pb?.lng || baseLng; dirty = true;
      }
      if (!o.dropLat || !o.dropLng) {
        const z = PRESET_ZONES.find((p) => String(o.dropoff || '').includes(p.name.split(' ')[0])) || PRESET_ZONES[i % PRESET_ZONES.length];
        o.dropLat = z.lat; o.dropLng = z.lng; dirty = true;
      }
      if (o.fuelCost === undefined) { o.fuelCost = 0; dirty = true; }
      if (o.driverCost === undefined) { o.driverCost = 0; dirty = true; }
      if (!o.otp) { o.otp = String(1000 + Math.floor(Math.random() * 9000)); dirty = true; }
    });
    if (dirty) K.saveState();
  }

  function stageMeta(statusKey) {
    return DISPATCH_STAGES.find((s) => s.k === statusKey) || DISPATCH_STAGES[0];
  }

  async function fetchRoadRoutes(pLat, pLng, dLat, dLng) {
    const url = `https://router.project-osrm.org/route/v1/driving/${pLng},${pLat};${dLng},${dLat}?overview=full&geometries=geojson&alternatives=true`;
    try {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), 5500);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(t);
      if (!res.ok) throw new Error('OSRM_' + res.status);
      const data = await res.json();
      if (data && Array.isArray(data.routes) && data.routes.length > 0) {
        return data.routes.slice(0, 3).map((r, idx) => ({
          idx, isRealRoad: true,
          km: Number((r.distance / 1000).toFixed(1)),
          min: Math.max(3, Math.round(r.duration / 60)),
          latlngs: r.geometry.coordinates.map(([lng, lat]) => [lat, lng])
        }));
      }
    } catch {}
    const estKm = Number((haversineKm(pLat, pLng, dLat, dLng) * 1.28).toFixed(1));
    return [{
      idx: 0, isRealRoad: false, km: estKm,
      min: Math.max(5, Math.round((estKm / 26) * 60)),
      latlngs: [[pLat, pLng], [dLat, dLng]]
    }];
  }

  function makeCapsuleIcon(Lf, html) {
    return Lf.divIcon({ className: 'kops-pin-wrap', html, iconSize: [0, 0], iconAnchor: [0, 0] });
  }

  function drawRoutesOnMap(Lf, ord) {
    if (!leafletMap || !routeLayerGroup) return;
    routeLayerGroup.clearLayers();
    const bounds = [];

    cachedRoutes.forEach((rt, idx) => {
      const isSel = idx === selectedRouteIdx;
      const line = Lf.polyline(rt.latlngs, {
        color: isSel ? '#14b8a6' : '#64748b',
        weight: isSel ? 5 : 3.5,
        opacity: isSel ? 0.95 : 0.55,
        dashArray: rt.isRealRoad ? (isSel ? null : '6 6') : '8 6'
      }).addTo(routeLayerGroup);
      line.on('click', () => KoraOps.selectMapRoute(idx));
      if (isSel) {
        rt.latlngs.forEach((pt) => bounds.push(pt));
        if (ord) { ord.roadKm = rt.km; ord.roadMin = rt.min; }
      }
    });

    if (ord) {
      const dropIco = makeCapsuleIcon(Lf, `<div class="kops-pin-dot drop"></div><div class="kops-pin-pill drop">${K.esc(ord.dropoff)}</div>`);
      Lf.marker([ord.dropLat, ord.dropLng], { icon: dropIco }).addTo(routeLayerGroup);
      bounds.push([ord.dropLat, ord.dropLng]);
    }

    const cur = cachedRoutes[selectedRouteIdx];
    const kmEl = document.getElementById('kopsKmVal');
    const etaEl = document.getElementById('kopsEtaVal');
    const altEl = document.getElementById('kopsAltBar');
    if (cur) {
      if (kmEl) kmEl.textContent = `${cur.km} ${K.L('ኪ.ሜ', 'km')}`;
      if (etaEl) etaEl.textContent = `~${cur.min} ${K.L('ደቂቃ', 'min')}`;
    }
    if (altEl) {
      if (cachedRoutes.length > 1) {
        altEl.innerHTML = cachedRoutes.map((rt, i) => `
          <button type="button" class="kops-alt-chip ${i === selectedRouteIdx ? 'on' : ''}" onclick="KoraOps.selectMapRoute(${i})">
            ${K.esc(K.L(`መንገድ ${i + 1}`, `Route ${i + 1}`))} · <b>${rt.km} ${K.esc(K.L('ኪ.ሜ', 'km'))}</b> (${rt.min}${K.esc(K.L('ደ', 'm'))})
          </button>`).join('');
      } else if (cur) {
        altEl.innerHTML = `<span class="kops-alt-chip on">${K.esc(cur.isRealRoad ? K.L('✓ ዋናው የአስፋልት መንገድ', '✓ Road Route') : K.L('ኦፍላይን ግምታዊ መስመር', 'Offline Estimate'))} · ${cur.km} ${K.esc(K.L('ኪ.ሜ', 'km'))}</span>`;
      }
    }
    if (bounds.length >= 2) leafletMap.fitBounds(bounds, { padding: [36, 36] });
  }

  function renderDispatch(sub, root) {
    ensureOpsCss();
    healDispatchOrders();
    if (sub !== 'map') destroyLeafletMap();
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();

    if (sub === 'gatepass') {
      const list = (K.state.gatePasses || []).filter((g) => (br === 'all' || g.branch === br) && (!q || `${g.passNo} ${g.docNo} ${g.party} ${g.plate || ''}`.toLowerCase().includes(q)));
      const showCode = K.isOwner() || K.hasPerm('sellPrice');
      const gpLbl = (st) => st === 'EXITED' ? K.L('ወጥቷል', 'Exited') : (st === 'VOIDED' ? K.t('voidWord') : K.L('የተሰጠ', 'Issued'));
      root.innerHTML = `
        <div class="card-row">
          <b>${K.esc(K.t('sGatePass'))} (${list.length})</b>
          <button type="button" class="btn teal sm" onclick="KoraOps.openQrScanner()">${K.ico('qr', 'ic-xs')}<span>QR</span></button>
        </div>
        <div class="cards-grid">
          ${list.map((g) => `
            <div class="card" style="${g.status === 'VOIDED' ? 'opacity:0.55;' : ''}">
              <div class="card-row">
                <b class="mono" style="color:var(--teal);">${K.esc(g.passNo)}</b>
                <span class="pill ${g.status === 'EXITED' ? 'emerald' : (g.status === 'VOIDED' ? 'rose' : 'amber')}">${K.esc(gpLbl(g.status))}</span>
              </div>
              <b>${K.esc(g.party)} · ${K.esc(g.branch)}</b>
              <div class="muted-sm">${(g.items || []).map((i) => `${K.esc(i.name)} (${K.fmtNum(i.qty)})`).join('፣ ')}</div>
              <div class="card-row muted-sm">
                <span>${K.esc(g.driver || '-')} / ${K.esc(g.plate || '-')} · ${K.esc(K.fmtDateDisplay(g.date))}</span>
                ${showCode && g.status === 'ISSUED' ? `<span class="pill primary mono">${K.esc(K.L('ኮድ', 'PIN'))}: ${K.esc(g.passCode)}</span>` : ''}
              </div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${g.status === 'ISSUED' ? `<button type="button" class="btn emerald sm" style="flex:1;" onclick="KoraOps.openVerifyGatePassModal('${K.escJs(g.id)}')">${K.esc(K.L('መውጫ አረጋግጥ', 'Verify Exit'))}</button>` : ''}
                <button type="button" class="btn muted sm" onclick="KoraComm?.openGatePassShare?.('${K.escJs(g.id)}')">${K.ico('share', 'ic-xs')}<span>${K.esc(K.L('አጋራ', 'Share'))}</span></button>
              </div>
            </div>`).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), K.L('ጭነት ሲወጣ የመውጫ ፈቃድ እዚህ ይታያል', 'Issued gate passes will appear here'), `<button type="button" class="btn soft-teal sm" onclick="KoraOps.openQrScanner()">${K.ico('qr', 'ic-xs')}<span>${K.esc(K.L('QR ስካን', 'Scan QR'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
        </div>`;
      return;
    }

    if (sub === 'fleet') {
      const list = (K.state.fleet || []).filter((f) => !q || `${f.driver} ${f.plate} ${f.type} ${f.phone || ''}`.toLowerCase().includes(q));
      root.innerHTML = `
        <div class="card-row">
          <button type="button" class="btn teal sm" onclick="KoraOps.openFleetModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ተሽከርካሪ', 'Add Vehicle'))}</span></button>
          <span class="pill">${list.length}</span>
        </div>
        <div class="cards-grid">
          ${list.map((f) => `
            <div class="card">
              <div class="card-row">
                <b>${K.esc(f.driver)}</b>
                <span class="pill ${f.online ? 'emerald' : 'muted'}">${K.esc(f.online ? K.L('ዝግጁ', 'Online') : K.L('ከመስመር ውጭ', 'Offline'))}</span>
              </div>
              <div class="muted-sm mono">${K.esc(f.type)} · ${K.esc(f.plate)} · ${K.esc(f.phone || '-')}</div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="btn muted sm" onclick="KoraOps.toggleFleetOnline('${K.escJs(f.id)}')">${K.esc(K.L('ሁኔታ ቀይር', 'Toggle'))}</button>
                ${K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraOps.delFleet('${K.escJs(f.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
              </div>
            </div>`).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', `<button type="button" class="btn teal sm" onclick="KoraOps.openFleetModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ተሽከርካሪ', 'Add Vehicle'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
        </div>`;
      return;
    }

    if (sub === 'map') {
      const activeOrders = (K.state.dispatchOrders || []).filter((o) => o.status !== 'delivered');
      let activeOrd = activeOrders.find((o) => K.sameId(o.id, selectedOrderId)) || activeOrders[0] || null;
      if (activeOrd) selectedOrderId = activeOrd.id;
      const layer = K.state.cfg.mapLayer || 'street';
      const estKm = activeOrd ? (activeOrd.roadKm || Number((haversineKm(activeOrd.pickupLat, activeOrd.pickupLng, activeOrd.dropLat, activeOrd.dropLng) * 1.28).toFixed(1))) : 0;
      const estMin = activeOrd ? (activeOrd.roadMin || Math.max(5, Math.round((estKm / 26) * 60))) : 0;

      root.innerHTML = `
        <div class="card-row">
          <div class="seg" style="flex:1;">
            <button type="button" class="seg-btn ${layer === 'street' ? 'teal' : ''}" onclick="KoraOps.setMapLayer('street')">${K.esc(K.L('መንገድ', 'Street'))}</button>
            <button type="button" class="seg-btn ${layer === 'sat' ? 'teal' : ''}" onclick="KoraOps.setMapLayer('sat')">${K.esc(K.L('ሳተላይት', 'Satellite'))}</button>
            <button type="button" class="seg-btn ${layer === 'dark' ? 'teal' : ''}" onclick="KoraOps.setMapLayer('dark')">${K.esc(K.L('ጨለማ', 'Dark'))}</button>
          </div>
          <button type="button" class="btn teal sm" onclick="KoraOps.shareMyGps()">${K.ico('pin', 'ic-xs')}<span>${K.esc(K.L('የእኔ ቦታ', 'GPS'))}</span></button>
        </div>
        ${activeOrders.length ? `
          <select class="sel sm" onchange="KoraOps.switchMapOrder(this.value)">
            ${activeOrders.map((o) => `<option value="${K.esc(o.id)}" ${activeOrd && K.sameId(o.id, activeOrd.id) ? 'selected' : ''}>${K.esc(o.orderNo)} · ${K.esc(o.pickup)} ➔ ${K.esc(o.dropoff)} (${K.esc(o.driver || K.L('ሹፌር የለም', 'Unassigned'))})</option>`).join('')}
          </select>
          <div class="grid-3">
            <div class="kpi"><span class="kpi-lbl">${K.esc(K.L('ንቁ ጉዞ', 'Active'))}</span><span class="kpi-val sm">${K.esc(activeOrd.orderNo)}</span></div>
            <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('ርቀት', 'Distance'))}</span><span id="kopsKmVal" class="kpi-val sm">${estKm} ${K.esc(K.L('ኪ.ሜ', 'km'))}</span></div>
            <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('ግምት ሰዓት', 'ETA'))}</span><span id="kopsEtaVal" class="kpi-val sm">~${estMin} ${K.esc(K.L('ደቂቃ', 'min'))}</span></div>
          </div>
          <div id="kopsAltBar" class="kops-alt-bar"><span class="kops-alt-chip">${K.esc(K.L('የመንገድ አማራጮችን በማስላት ላይ...', 'Calculating routes...'))}</span></div>
        ` : ''}
        <div class="card" style="padding:0;overflow:hidden;"><div id="koraLiveMap" style="height:52vh;min-height:300px;width:100%;"></div></div>
        ${activeOrd ? `
          <div class="card-row">
            <span class="muted-sm">${K.ico('pin', 'ic-xs')} ${K.esc(activeOrd.pickup)} ➔ ${K.esc(activeOrd.dropoff)}</span>
            <a class="btn primary sm" style="text-decoration:none;" target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/directions?engine=fossgis_osrm_car&route=${activeOrd.pickupLat}%2C${activeOrd.pickupLng}%3B${activeOrd.dropLat}%2C${activeOrd.dropLng}">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('የመንገድ አቅጣጫ', 'Directions'))}</span></a>
          </div>` : ''}`;

      mountLeafletMap(activeOrd);
      return;
    }

    const list = (K.state.dispatchOrders || []).filter((o) => !q || `${o.orderNo} ${o.item} ${o.pickup} ${o.dropoff} ${o.driver || ''}`.toLowerCase().includes(q));
    const totalRev = list.reduce((a, o) => a + Number(o.fee || 0), 0);
    const totalCost = list.reduce((a, o) => a + Number(o.fuelCost || 0) + Number(o.driverCost || 0), 0);

    root.innerHTML = `
      <div class="grid-2">
        <div class="kpi"><span class="kpi-lbl">${K.esc(K.t('sOrders'))}</span><span class="kpi-val sm">${list.length}</span></div>
        <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('የጉዞ የተጣራ ትርፍ', 'Net Trip Profit'))}</span><span class="kpi-val sm">${K.esc(K.fmtMoney(totalRev - totalCost))}</span></div>
      </div>
      <div class="card-row">
        <button type="button" class="btn teal sm" onclick="KoraOps.openNewOrderModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ የማጓጓዣ ትዕዛዝ', 'New Order'))}</span></button>
        <span class="pill">${list.filter((o) => o.status !== 'delivered').length} ${K.esc(K.L('ክፍት', 'Active'))}</span>
      </div>
      <div class="cards-grid">
        ${list.map((o) => {
          const stIdx = Math.max(0, DISPATCH_STAGES.findIndex((s) => s.k === o.status));
          const st = stageMeta(o.status);
          const nextSt = DISPATCH_STAGES[stIdx + 1];
          const km = o.roadKm ? Number(o.roadKm).toFixed(1) : (haversineKm(o.pickupLat, o.pickupLng, o.dropLat, o.dropLng) * 1.28).toFixed(1);
          const net = Number(o.fee || 0) - Number(o.fuelCost || 0) - Number(o.driverCost || 0);
          return `
            <div class="card" style="${o.status === 'delivered' ? 'opacity:0.72;' : ''}">
              <div class="card-row">
                <b class="mono" style="color:var(--teal);">${K.esc(o.orderNo)}</b>
                <span class="pill ${st.cls}">${K.esc(K.L(st.am, st.en))}</span>
              </div>
              <b>${K.esc(o.item)} · ${K.esc(o.qty)}</b>
              <div class="muted-sm">${K.ico('pin', 'ic-xs')} ${K.esc(o.pickup)} ➔ ${K.esc(o.dropoff)} · <b>${km} ${K.esc(K.L('ኪ.ሜ', 'km'))}</b></div>
              <div class="kops-steps">${DISPATCH_STAGES.map((_, i) => `<div class="kops-step-bar ${i <= stIdx ? 'on' : ''}"></div>`).join('')}</div>
              <div class="card-row muted-sm">
                <span>${K.ico('truck', 'ic-xs')} ${K.esc(o.driver || K.L('ሹፌር አልተመደበም', 'Unassigned'))}${o.plate ? ` (${K.esc(o.plate)})` : ''}</span>
                <b class="mono" style="color:${net >= 0 ? 'var(--emerald)' : 'var(--rose)'};">${K.esc(K.fmtMoney(o.fee || 0))}</b>
              </div>
              ${o.status !== 'delivered' && o.otp ? `<div class="pill amber" style="width:fit-content;">${K.esc(K.L('የርክክብ ኮድ', 'Delivery Code'))}: <b class="mono">${K.esc(o.otp)}</b></div>` : ''}
              ${o.status === 'delivered' && o.podSigRef ? `<div class="muted-sm" style="color:var(--emerald);">✓ ${K.esc(K.L('በደንበኛ ፊርማ ተረጋግጧል', 'Signed by customer'))}</div>` : ''}
              <div style="display:flex;gap:5px;flex-wrap:wrap;">
                ${o.status === 'open' ? `<button type="button" class="btn primary sm" style="flex:1;" onclick="KoraOps.openAssignDriver('${K.escJs(o.id)}')">${K.esc(K.L('ሹፌር መድብ', 'Assign'))}</button>` : ''}
                ${nextSt && o.status !== 'open' && nextSt.k !== 'delivered' ? `<button type="button" class="btn teal sm" style="flex:1;" onclick="KoraOps.advanceOrderStage('${K.escJs(o.id)}','${nextSt.k}')">➔ ${K.esc(K.L(nextSt.am, nextSt.en))}</button>` : ''}
                ${o.status !== 'open' && o.status !== 'delivered' ? `<button type="button" class="btn emerald sm" style="flex:1;" onclick="KoraOps.openPodModal('${K.escJs(o.id)}')">${K.ico('check', 'ic-xs')}<span>${K.esc(K.L('ርክክብ አረጋግጥ', 'Confirm Delivery'))}</span></button>` : ''}
                <button type="button" class="btn muted sm" onclick="KoraOps.openOrderOnMap('${K.escJs(o.id)}')" title="${K.esc(K.L('በካርታ እይ', 'View Map'))}">${K.ico('map', 'ic-xs')}</button>
                <button type="button" class="btn muted sm" onclick="KoraOps.openOrderCostModal('${K.escJs(o.id)}')" title="${K.esc(K.L('የጉዞ ወጪ', 'Trip Cost'))}">${K.ico('expense', 'ic-xs')}</button>
              </div>
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), K.L('የመላኪያ ትዕዛዞችን እዚህ ያስተዳድሩ', 'Manage active deliveries here'), `<button type="button" class="btn teal sm" onclick="KoraOps.openNewOrderModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ የማጓጓዣ ትዕዛዝ', 'New Order'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function openVerifyGatePassModal(gpId) {
    const g = (K.state.gatePasses || []).find((x) => K.sameId(x.id, gpId));
    if (!g || g.status !== 'ISSUED') return;
    K.ui?.openModal(`${K.L('የመውጫ ፈቃድ ማረጋገጫ', 'Verify Gate Exit')} · ${g.passNo}`, `
      <div class="sub-card">
        <b>${K.esc(g.party)} · ${K.esc(g.branch)}</b>
        <div class="muted-sm">${(g.items || []).map((i) => `${K.esc(i.name)} (${K.fmtNum(i.qty)})`).join('፣ ')}</div>
        <label class="lbl">${K.esc(K.L('ባለ 4 አሃዝ ሚስጥር ኮድ', '4-Digit Exit Code'))}</label>
        <input id="gpCodeInp" type="tel" inputmode="numeric" maxlength="4" class="inp mono" style="height:44px;font-size:20px;text-align:center;letter-spacing:6px;" onkeydown="if(event.key==='Enter') KoraOps.confirmGateExit('${K.escJs(g.id)}')">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraOps.confirmGateExit('${K.escJs(g.id)}')">${K.esc(K.t('confirm'))}</button>`);
    setTimeout(() => document.getElementById('gpCodeInp')?.focus(), 40);
  }

  function confirmGateExit(gpId) {
    const g = (K.state.gatePasses || []).find((x) => K.sameId(x.id, gpId));
    const code = (document.getElementById('gpCodeInp')?.value || '').trim();
    if (!g || !code || code !== String(g.passCode)) { K.ui?.toast(K.t('errPin'), 'err'); return; }
    g.status = 'EXITED';
    g.exitedAt = K.nowEatTime();
    K.logAudit('GATE_EXIT', g.passNo, `${g.party} (${g.branch})`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openNewOrderModal() {
    ensureOpsCss();
    pickerCoords = { lat: PRESET_ZONES[0].lat, lng: PRESET_ZONES[0].lng };
    K.ui?.openModal(K.L('አዲስ የማጓጓዣ ትዕዛዝ', 'New Delivery Order'), `
      <div class="sub-card">
        <input id="ordItem" class="inp sm" placeholder="${K.esc(K.L('የዕቃ ዝርዝር', 'Item description'))}">
        <div class="grid-2">
          <input id="ordQty" class="inp sm" value="1" placeholder="${K.esc(K.t('qty'))}">
          <input id="ordFee" type="number" min="0" class="inp sm mono" value="0" placeholder="${K.esc(K.t('transportCost'))}">
        </div>
        <div class="grid-2">
          <div>
            <label class="lbl">${K.esc(K.L('መነሻ መጋዘን', 'Pickup'))}</label>
            <select id="ordPick" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('ፈጣን መድረሻ', 'Quick Area'))}</label>
            <select id="ordZone" class="sel sm" onchange="KoraOps.pickPresetZone(Number(this.value))">${PRESET_ZONES.map((z, i) => `<option value="${i}">${K.esc(z.name)}</option>`).join('')}</select>
          </div>
        </div>
        <label class="lbl">${K.esc(K.L('መድረሻ አድራሻ (ወይም ከታች ካርታው ላይ ይንኩ)', 'Dropoff Address (or tap map below)'))}</label>
        <input id="ordDrop" class="inp sm" value="${K.esc(PRESET_ZONES[0].name)}" placeholder="${K.esc(K.t('dropoff'))}">
        <div id="koraPickerMap" class="kops-picker-map"></div>
        <div id="ordCoordLbl" class="muted-sm mono">${pickerCoords.lat}, ${pickerCoords.lng}</div>
      </div>`, `
      <button type="button" class="btn muted" onclick="KoraOps.destroyPickerMap();Kora.ui.closeModal();">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveNewOrder()">${K.esc(K.t('save'))}</button>`);

    setTimeout(async () => {
      const Lf = await ensureLeaflet();
      const el = document.getElementById('koraPickerMap');
      if (!Lf || !el) return;
      destroyPickerMap();
      pickerMap = Lf.map(el, { zoomControl: false, attributionControl: false }).setView([pickerCoords.lat, pickerCoords.lng], 12);
      Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18 }).addTo(pickerMap);
      const pin = Lf.circleMarker([pickerCoords.lat, pickerCoords.lng], { radius: 8, color: '#f59e0b', fillColor: '#f59e0b', fillOpacity: 0.9 }).addTo(pickerMap);
      pickerMap._pin = pin;
      pickerMap.on('click', (ev) => {
        pickerCoords = { lat: Number(ev.latlng.lat.toFixed(5)), lng: Number(ev.latlng.lng.toFixed(5)) };
        pin.setLatLng([pickerCoords.lat, pickerCoords.lng]);
        const lbl = document.getElementById('ordCoordLbl');
        if (lbl) lbl.textContent = `${pickerCoords.lat}, ${pickerCoords.lng}`;
      });
    }, 80);
  }

  function saveNewOrder() {
    const item = (document.getElementById('ordItem')?.value || '').trim();
    const drop = (document.getElementById('ordDrop')?.value || '').trim();
    if (!item || !drop) { K.ui?.toast(K.L('ዕቃ እና መድረሻ አድራሻ ያስገቡ', 'Enter item and dropoff address'), 'warn'); return; }
    const pick = document.getElementById('ordPick')?.value || K.state.branches[0]?.name || '-';
    const brObj = K.state.branches.find((b) => b.name === pick) || K.state.branches[0];
    const orderNo = K.nextDocSeq('DSP');
    const ord = {
      id: 'dsp_' + K.uuid(), orderNo, item, qty: (document.getElementById('ordQty')?.value || '1').trim(),
      pickup: pick, dropoff: drop, fee: Math.max(0, Number(document.getElementById('ordFee')?.value || 0)),
      fuelCost: 0, driverCost: 0,
      pickupLat: brObj?.lat || 8.9125, pickupLng: brObj?.lng || 38.7652,
      dropLat: pickerCoords.lat, dropLng: pickerCoords.lng,
      status: 'open', driver: '', plate: '', otp: String(1000 + Math.floor(Math.random() * 9000)), date: K.todayEatIso()
    };
    K.state.dispatchOrders.unshift(ord);
    selectedOrderId = ord.id;
    destroyPickerMap();
    K.logAudit('DISPATCH_NEW', orderNo, `${item} (${pick} ➔ ${drop})`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openAssignDriver(ordId) {
    if (!K.state.fleet.length) { K.ui?.toast(K.L('መጀመሪያ ተሽከርካሪ ይመዝግቡ', 'Add a vehicle first'), 'warn'); return; }
    K.ui?.openModal(K.L('ሹፌር መድብ', 'Assign Driver'), `
      <select id="selDrvF" class="sel sm">${K.state.fleet.map((f) => `<option value="${K.esc(f.id)}">${K.esc(f.driver)} · ${K.esc(f.plate)}</option>`).join('')}</select>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.confirmAssign('${K.escJs(ordId)}')">${K.esc(K.t('confirm'))}</button>`);
  }

  function confirmAssign(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    const f = K.state.fleet.find((x) => K.sameId(x.id, document.getElementById('selDrvF')?.value));
    if (!o || !f) return;
    o.driver = f.driver; o.plate = f.plate; o.status = 'assigned';
    K.logAudit('DISPATCH_ASSIGN', o.orderNo, f.driver);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openOrderCostModal(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    if (!o) return;
    K.ui?.openModal(`${K.L('የጉዞ ወጪ', 'Trip Costs')} · ${o.orderNo}`, `
      <div class="sub-card">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የነዳጅ ወጪ', 'Fuel Cost'))}</label><input id="ocFuel" type="number" min="0" class="inp sm mono" value="${o.fuelCost || 0}"></div>
          <div><label class="lbl">${K.esc(K.L('የሹፌር አበል', 'Driver Cost'))}</label><input id="ocDrv" type="number" min="0" class="inp sm mono" value="${o.driverCost || 0}"></div>
        </div>
        <label class="lbl">${K.esc(K.L('የማጓጓዣ ገቢ', 'Delivery Fee'))}</label>
        <input id="ocFee" type="number" min="0" class="inp sm mono" value="${o.fee || 0}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveOrderCost('${K.escJs(o.id)}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveOrderCost(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    if (!o) return;
    o.fuelCost = Math.max(0, Number(document.getElementById('ocFuel')?.value || 0));
    o.driverCost = Math.max(0, Number(document.getElementById('ocDrv')?.value || 0));
    o.fee = Math.max(0, Number(document.getElementById('ocFee')?.value || 0));
    K.logAudit('DISPATCH_COST', o.orderNo, `Fee:${o.fee} Cost:${o.fuelCost + o.driverCost}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openPodModal(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    if (!o) return;
    podPhotoDraft = '';
    K.ui?.openModal(`${K.L('የርክክብ ማረጋገጫ', 'Confirm Delivery')} · ${o.orderNo}`, `
      <div class="sub-card">
        <b>${K.esc(o.item)} ➔ ${K.esc(o.dropoff)}</b>
        <label class="lbl">${K.esc(K.L('የተቀባይ ባለ 4 አሃዝ የርክክብ ኮድ', '4-Digit Delivery Code'))}</label>
        <input id="podOtp" type="tel" inputmode="numeric" maxlength="4" class="inp mono" style="height:44px;font-size:20px;text-align:center;letter-spacing:6px;">
        <div class="card-row" style="margin-top:4px;">
          <span class="lbl" style="margin:0;">${K.esc(K.L('የተረካቢ ፊርማ', 'Customer Signature'))}</span>
          <button type="button" class="btn ghost sm" style="height:24px;min-height:24px;" onclick="Kora.ui.clearSig('podSigPad')">${K.esc(K.t('clear'))}</button>
        </div>
        <canvas id="podSigPad" class="sig-pad"></canvas>
        <label class="btn muted sm" style="margin-top:4px;">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('የርክክብ ፎቶ (አማራጭ)', 'Delivery Photo (optional)'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraOps.onPodPhoto(this)"></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraOps.confirmPod('${K.escJs(o.id)}')">${K.esc(K.t('confirm'))}</button>`);
    setTimeout(() => K.ui?.initSigPad('podSigPad'), 60);
  }

  function confirmPod(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    const otp = (document.getElementById('podOtp')?.value || '').trim();
    if (!o || !otp || otp !== String(o.otp || '')) { K.ui?.toast(K.t('errPin'), 'err'); return; }
    o.status = 'delivered';
    o.deliveredAt = `${K.fmtDateDisplay(K.todayEatIso())} ${K.nowEatTime()}`;
    const sigData = K.ui?.readSig('podSigPad') || '';
    if (sigData) o.podSigRef = K.storeAttachment(sigData);
    if (podPhotoDraft) o.podRef = K.storeAttachment(podPhotoDraft);
    podPhotoDraft = '';
    K.logAudit('DISPATCH_DELIVERED', o.orderNo, `${o.dropoff}${o.podSigRef ? ' (SIGNED)' : ''}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openFleetModal() {
    K.ui?.openModal(K.L('አዲስ ተሽከርካሪ', 'Add Vehicle'), `
      <div class="sub-card">
        <input id="flDrv" class="inp sm" placeholder="${K.esc(K.t('driver'))}">
        <div class="grid-2">
          <input id="flPh" type="tel" class="inp sm mono" placeholder="09...">
          <input id="flPlt" class="inp sm mono" placeholder="${K.esc(K.t('plate'))}">
        </div>
        <input id="flTp" class="inp sm" value="FSR" placeholder="${K.esc(K.L('ዓይነት (FSR / Isuzu)', 'Vehicle Type'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveFleet()">${K.esc(K.t('save'))}</button>`);
  }

  function saveFleet() {
    const driver = (document.getElementById('flDrv')?.value || '').trim();
    const plate = (document.getElementById('flPlt')?.value || '').trim();
    if (!driver || !plate) return;
    K.state.fleet.push({
      id: 'fl_' + K.uuid(), driver, plate,
      phone: (document.getElementById('flPh')?.value || '').trim(),
      type: (document.getElementById('flTp')?.value || 'FSR').trim(),
      online: true, lat: 8.985, lng: 38.765
    });
    K.logAudit('FLEET_ADD', plate, driver);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function ensureLeaflet() {
    if (global.L) return Promise.resolve(global.L);
    if (leafletLoading) return leafletLoading;
    leafletLoading = new Promise((resolve) => {
      if (!document.getElementById('koraLeafletCss')) {
        const css = document.createElement('link');
        css.id = 'koraLeafletCss'; css.rel = 'stylesheet';
        css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
        document.head.appendChild(css);
      }
      const sc = document.createElement('script');
      sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      sc.onload = () => resolve(global.L || null);
      sc.onerror = () => resolve(null);
      document.head.appendChild(sc);
    });
    return leafletLoading;
  }

  async function mountLeafletMap(activeOrd) {
    const el0 = document.getElementById('koraLiveMap');
    if (el0 && !global.L && global.KoraUX) {
      el0.innerHTML = `<div style="padding:14px;">${global.KoraUX.skeletonHtml(2)}</div>`;
    }
    const Lf = await ensureLeaflet();
    const el = document.getElementById('koraLiveMap');
    if (!el) return;
    if (!Lf) {
      el.innerHTML = global.KoraUX ? global.KoraUX.emptyHtml(K.L('ካርታውን መጫን አልተቻለም', 'Map unavailable offline'), K.L('ኢንተርኔት ሲመለስ እንደገና ይሞክሩ', 'Check connection and retry')) : '';
      return;
    }
    el.innerHTML = '';
    destroyLeafletMap();

    leafletMap = Lf.map(el, { zoomControl: true, attributionControl: false }).setView([8.985, 38.765], 12);
    const layer = K.state.cfg.mapLayer || 'street';
    const tiles = {
      street: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      sat: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      dark: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png'
    };
    Lf.tileLayer(tiles[layer] || tiles.street, { maxZoom: 19 }).addTo(leafletMap);

    (K.state.branches || []).forEach((b) => {
      if (!b.lat || !b.lng) return;
      const ico = makeCapsuleIcon(Lf, `<div class="kops-pin-dot"></div><div class="kops-pin-pill wh">${K.esc(b.name)}</div>`);
      Lf.marker([b.lat, b.lng], { icon: ico }).addTo(leafletMap);
    });

    (K.state.fleet || []).forEach((f) => {
      if (!f.lat || !f.lng) return;
      const ico = makeCapsuleIcon(Lf, `<div class="kops-pin-pill truck ${f.online ? '' : 'off'}">${K.esc(f.driver)}</div>`);
      Lf.marker([f.lat, f.lng], { icon: ico }).addTo(leafletMap).bindPopup(`<b>${K.esc(f.driver)}</b><br>${K.esc(f.plate || '-')}`);
    });

    routeLayerGroup = Lf.layerGroup().addTo(leafletMap);
    if (activeOrd) {
      const reqId = ++routeReqSeq;
      selectedRouteIdx = 0;
      const fetched = await fetchRoadRoutes(activeOrd.pickupLat, activeOrd.pickupLng, activeOrd.dropLat, activeOrd.dropLng);
      if (reqId !== routeReqSeq || !leafletMap || !routeLayerGroup) return;
      cachedRoutes = fetched;
      drawRoutesOnMap(Lf, activeOrd);
    }
  }

  // Clicker keyboard shortcut (Guarded against open modals & inputs)
  global.addEventListener('keydown', (e) => {
    if (!K.state.loggedIn || K.state.activeMainTab !== 'tally' || tallyPaused) return;
    if (document.getElementById('mainModal')?.classList.contains('open')) return;
    if (K.grid?.isOpen()) return;
    const tag = (document.activeElement?.tagName || '').toUpperCase();
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) return;
    if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'AudioVolumeUp') {
      e.preventDefault();
      addStroke(null, null);
    }
  });

  // Public API
  const KoraOps = {
    renderWarehouse, renderTally, renderDispatch,
    setEntryMode(m) { entryMode = m; K.vib(12); K.ui?.renderView(); },
    setTransferDest(v) { transferDest = v; },
    setFormField(k, v) { entryForm[k] = v; },
    async onSupplierPhoto(inp) {
      const f = inp?.files?.[0];
      if (inp) inp.value = '';
      if (!f) return;
      entryForm.photoData = await K.compressImageFile(f);
      K.ui?.renderView();
    },
    clearSupplierPhoto() { entryForm.photoData = ''; K.ui?.renderView(); },
    openQuickQty, confirmQuickQty, submitEntry, finalizeSupplierIn,
    openReceiveTransferModal, confirmReceiveTransfer,
    recalcBranchItemChain, toggleLedgerDocVoid, openEditDocModal, saveEditDoc,
    hardDeleteLedgerDoc, openItemBinCard, buildFormattedTextReport,
    openTextShareModal, copyTextAreaVal, shareTextAreaVal,

    sendBasketToTally() {
      if (!entryBasket.length) return;
      const br = getEntryBranch();
      const id = 'tk_' + Date.now();
      const items = entryBasket.map((b, i) => ({
        lineKey: b.lineKey || ('ln_' + i + '_' + b.itemId),
        itemId: b.itemId, name: b.name, unit: b.unit, loc: b.loc, target: Number(b.qty || 0), remark: b.remark || '', strokes: []
      }));
      K.state.tally.tickets.push({
        id, dir: entryMode === 'IN' ? 'IN' : 'OUT', docNo: entryForm.docNo || K.getSuggestedBranchDoc(br),
        party: entryForm.party || '', branch: br, activeItemKey: items[0]?.lineKey || '', items
      });
      K.state.tally.activeTicketId = id;
      entryBasket = [];
      resetEntryHeader(br);
      K.saveState(); K.ui?.switchMainTab('tally'); K.ui?.switchSubTab('tickets');
    },
    jumpItemToTally(itemId) {
      const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
      if (!it) return;
      const br = getEntryBranch();
      let tk = getActiveTicket();
      if (!tk || tk.dir !== (entryMode === 'IN' ? 'IN' : 'OUT')) {
        tk = { id: 'tk_' + K.uuid(), dir: entryMode === 'IN' ? 'IN' : 'OUT', docNo: entryForm.docNo || K.getSuggestedBranchDoc(br), party: entryForm.party || '', branch: br, activeItemKey: '', items: [] };
        K.state.tally.tickets.push(tk);
        K.state.tally.activeTicketId = tk.id;
      }
      const key = String(it.id);
      if (!tk.items.some((x) => (x.lineKey || String(x.itemId)) === key)) {
        tk.items.push({ lineKey: key, itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', target: 0, strokes: [] });
      }
      tk.activeItemKey = key; tk.activeItemId = it.id;
      K.state.activeSubTab.tally = 'tickets';
      K.saveState(); K.ui?.switchMainTab('tally');
    },
    selectRack(key) { activeRackKey = key; K.vib(10); K.ui?.renderView(); },
    toggleBulkMap() { bulkMapMode = !bulkMapMode; bulkMapSlots = {}; K.ui?.renderView(); },
    onBinClick, openBinModal, saveBinAssign, removeBinItem, clearBin,
    openQrScanner, stopQrScanner, handleQrPayload, sendRiskAudit,

    // Tally actions
    getActiveTallySummary, syncTallyTopbar, openCapsuleModal, openCarryModal, openTallyHistoryModal,
    switchTallyMode(mode) {
      if (mode === 'tickets' && !(K.state.tally.tickets || []).length) mode = 'free';
      K.state.activeSubTab.tally = mode;
      workerLastTap = [0, 0, 0, 0]; undoTallyBuf = null;
      K.vib(14); K.saveState(); K.ui?.renderView();
      openCapsuleModal();
    },
    selectTicket(id, keepModal = false) {
      K.state.tally.activeTicketId = id;
      K.state.activeSubTab.tally = 'tickets';
      K.saveState(); K.ui?.renderView();
      if (keepModal) openCapsuleModal();
    },
    cycleTicketItem(delta) {
      const tk = getActiveTicket(); if (!tk || tk.items.length <= 1) return;
      K.vib(12); workerLastTap = [0, 0, 0, 0];
      const keys = tk.items.map((x) => x.lineKey || String(x.itemId));
      const idx = Math.max(0, keys.indexOf(String(tk.activeItemKey || tk.activeItemId)));
      const next = tk.items[(idx + delta + tk.items.length) % tk.items.length];
      tk.activeItemKey = next.lineKey || String(next.itemId);
      tk.activeItemId = next.itemId;
      K.saveState(); K.ui?.renderView();
    },
    delTicket() {
      const tks = K.state.tally.tickets || [];
      const idx = tks.findIndex((x) => K.sameId(x.id, K.state.tally.activeTicketId));
      if (idx < 0) return;
      const removed = tks.splice(idx, 1)[0];
      sanitizeTickets(); K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
      K.ui?.toast(`${removed.docNo || K.t('sTickets')} — ${K.t('del')}`, 'warn', () => {
        K.state.tally.tickets.splice(idx, 0, removed);
        K.state.tally.activeTicketId = removed.id;
        K.state.activeSubTab.tally = 'tickets';
        K.saveState(); K.ui?.renderView();
      });
    },
    toggleTicketDir(keepModal = false) {
      const tk = getActiveTicket(); if (!tk) return;
      tk.dir = tk.dir === 'OUT' ? 'IN' : 'OUT';
      K.saveState(); K.ui?.renderView();
      if (keepModal) openCapsuleModal();
    },
    setTicketField(k, v) { const tk = getActiveTicket(); if (tk) { tk[k] = v; K.saveState(); } },
    selectTicketItem(key) {
      const tk = getActiveTicket(); if (!tk) return;
      tk.activeItemKey = key;
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
    },
    openAddTicketItem() {
      const sorted = K.state.inventory.slice().sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
      const br = getEntryBranch();
      K.ui?.openModal(K.t('addTicketItem'), `
        <select id="tkAddIt" class="sel sm">${sorted.map((it) => `<option value="${K.esc(it.id)}">${K.esc(it.name)} (${K.fmtNum(K.getItemStock(it, br))})</option>`).join('')}</select>
        <input id="tkAddTrg" type="number" min="0" step="any" class="inp sm mono" placeholder="${K.esc(K.t('target'))}">`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn teal" onclick="KoraOps.pushTicketItem()">${K.esc(K.t('add'))}</button>`);
    },
    pushTicketItem() {
      const id = document.getElementById('tkAddIt')?.value || '';
      const target = Math.max(0, Number(document.getElementById('tkAddTrg')?.value || 0));
      const it = K.state.inventory.find((x) => K.sameId(x.id, id));
      if (!it) return;
      let tk = getActiveTicket();
      if (!tk) {
        const br = getEntryBranch();
        tk = { id: 'tk_' + K.uuid(), dir: 'OUT', docNo: K.getSuggestedBranchDoc(br), party: '', branch: br, activeItemKey: '', items: [] };
        K.state.tally.tickets.push(tk);
        K.state.tally.activeTicketId = tk.id;
      }
      const key = String(it.id);
      const ex = tk.items.find((x) => (x.lineKey || String(x.itemId)) === key);
      if (ex) ex.target = target;
      else tk.items.push({ lineKey: key, itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', target, strokes: [] });
      tk.activeItemKey = key; tk.activeItemId = it.id;
      K.state.activeSubTab.tally = 'tickets';
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
    },
    saveFreeModal() {
      K.state.tally.free.label = (document.getElementById('modFreeLbl')?.value || '').trim();
      K.state.tally.free.target = Math.max(0, Number(document.getElementById('modFreeTrg')?.value || 0));
      K.state.tally.free.lockTarget = Boolean(document.getElementById('modFreeLk')?.checked);
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
    },
    previewAuditBranch(br) {
      const q = (document.getElementById('audModFlt')?.value || '').trim().toLowerCase();
      const sorted = K.state.inventory.filter((it) => !q || it.name.toLowerCase().includes(q)).sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
      const sel = document.getElementById('audModSel');
      if (sel) sel.innerHTML = sorted.map((it) => `<option value="${K.esc(it.id)}">${K.esc(it.name)} (${K.fmtNum(K.getItemStock(it, br))})</option>`).join('');
    },
    filterAuditSelect(q) {
      const br = document.getElementById('audModBr')?.value || getAuditBranch();
      const clean = (q || '').trim().toLowerCase();
      const sorted = K.state.inventory.filter((it) => !clean || it.name.toLowerCase().includes(clean)).sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
      const sel = document.getElementById('audModSel');
      if (sel) sel.innerHTML = sorted.map((it) => `<option value="${K.esc(it.id)}" ${K.sameId(it.id, K.state.tally.audit.itemId) ? 'selected' : ''}>${K.esc(it.name)} (${K.fmtNum(K.getItemStock(it, br))})</option>`).join('');
    },
    applyAuditModal() {
      const newId = document.getElementById('audModSel')?.value || K.state.tally.audit.itemId;
      const newBr = document.getElementById('audModBr')?.value || getAuditBranch();
      const changed = !K.sameId(newId, K.state.tally.audit.itemId) || newBr !== K.state.tally.audit.branch;
      if (changed) {
        K.state.tally.audit.itemId = newId;
        K.state.tally.audit.branch = newBr;
        K.state.tally.audit.strokes = [];
      }
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
    },
    setCarry(n, closeAfter = false) {
      K.state.tally.carry = Math.max(0.01, Number(n || 1));
      K.vib(14); K.saveState();
      if (closeAfter) K.ui?.closeModal();
      K.ui?.renderView();
    },
    toggleVoice() {
      K.state.tallyCfg.voiceCallout = !K.state.tallyCfg.voiceCallout;
      if (!K.state.tallyCfg.voiceCallout) {
        K.stopVoice();
      } else {
        K.ensureAudioCtx?.();
        if (K.state.tallyCfg.voiceLang !== 'en') K.preloadVoicePack?.(K.state.tallyCfg.voiceGender).catch?.(() => {});
        K.speakCount(1, 1);
      }
      K.vib(14); K.saveState(); syncTallyTopbar();
      K.ui?.toast(K.state.tallyCfg.voiceCallout ? K.L('የድምፅ ቆጠራ በርቷል', 'Voice ON') : K.L('የድምፅ ቆጠራ ጠፍቷል', 'Voice OFF'));
    },
    testVoiceNow() {
      K.ensureAudioCtx?.();
      const testCfg = {
        voiceCallout: true,
        voiceLang: document.getElementById('tcVl')?.value || K.state.tallyCfg.voiceLang || 'am',
        voiceGender: document.getElementById('tcVg')?.value || K.state.tallyCfg.voiceGender || 'male',
        voiceMode: document.getElementById('tcVm')?.value || K.state.tallyCfg.voiceMode || 'LOADS',
        voiceReadStyle: document.getElementById('tcVrs')?.value || K.state.tallyCfg.voiceReadStyle || 'SHORT',
        voiceSpeed: Number(document.getElementById('tcVs')?.value || K.state.tallyCfg.voiceSpeed || 1.0)
      };
      K.speakCount(25, 125, testCfg);
    },
    async reloadVoicePack() {
      const g = document.getElementById('tcVg')?.value || K.state.tallyCfg.voiceGender || 'male';
      K.ui?.toast(K.L('የአማርኛ ድምፅ ፓክ እየተጫነ ነው...', 'Loading Amharic voice pack...'));
      const res = await K.preloadVoicePack?.(g, true);
      const badge = document.getElementById('tcVStat');
      if (badge && res) badge.textContent = `${res.loaded}/${res.total}`;
      if (res?.ok) {
        K.ui?.toast(K.L('የአማርኛ ድምፅ ፓክ ተዘጋጅቷል ✓', 'Amharic voice pack ready ✓'), 'ok');
        K.speakCount(1, 1, { voiceCallout: true, voiceLang: 'am', voiceGender: g, voiceSpeed: Number(document.getElementById('tcVs')?.value || 1.0) });
      } else {
        K.ui?.toast(K.L('የድምፅ ፋይሎች ማውረድ አልተቻለም (ኢንተርኔት ያረጋግጡ)', 'Could not load voice clips (check internet)'), 'err');
      }
    },
    togglePause() { tallyPaused = !tallyPaused; K.vib(18); syncTallyTopbar(); K.ui?.renderView(); },
    addStroke, patchTallyLiveDOM,
    loadMoreEntryItems() { entryPageLimit += 60; K.vib(10); K.ui?.renderView(); },
    tapPingPong(side) { if (side !== ppSide) return; if (addStroke(null, null)) { ppSide = 1 - ppSide; if (!patchTallyLiveDOM()) K.ui?.renderView(); } },
    undoStroke() {
      if (tallyPaused) return;
      const ctx = getTallyCtx();
      if (ctx.strokes.length) { ctx.strokes.pop(); K.vib(16); K.saveState(); if (!patchTallyLiveDOM()) K.ui?.renderView(); }
    },
    openTallyNum(mode) {
      if (mode === 'odd' && tallyPaused) return;
      K.ui?.openModal(mode === 'carry' ? K.t('perCarry') : K.t('oddLoad'), `
        <input id="tNumInp" type="number" min="0.01" step="any" class="inp mono" style="height:44px;font-size:20px;text-align:center;" value="${mode === 'carry' ? K.state.tally.carry : ''}" onkeydown="if(event.key==='Enter') KoraOps.applyTallyNum('${mode}')">`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn teal" onclick="KoraOps.applyTallyNum('${mode}')">${K.esc(K.t('confirm'))}</button>`);
      setTimeout(() => document.getElementById('tNumInp')?.focus(), 40);
    },
    applyTallyNum(mode) {
      const v = K.round4(Math.max(0, Number(document.getElementById('tNumInp')?.value || 0)));
      if (v <= 0) return;
      K.ui?.closeModal();
      if (mode === 'carry') { K.state.tally.carry = v; K.saveState(); K.ui?.renderView(); }
      else addStroke(v, null);
    },
    openTallyCfg() {
      const c = K.state.tallyCfg;
      K.ui?.openModal(K.L('የቆጠራ ቅንብር', 'Tally Settings'), `
        <div class="sub-card">
          <label class="lbl">${K.esc(K.L('የመቁጠሪያ ቁልፍ ዓይነት', 'Trigger Mode'))}</label>
          <select id="tcTr" class="sel sm">
            <option value="TAP" ${c.triggerMode === 'TAP' ? 'selected' : ''}>${K.esc(K.L('ሰፊ ነጠላ ቁልፍ', 'Wide Single Tap'))}</option>
            <option value="SWIPE" ${c.triggerMode === 'SWIPE' ? 'selected' : ''}>${K.esc(K.L('የመንሸራተቻ ማርሽ', 'Swipe-Gate Slider'))}</option>
            <option value="PINGPONG" ${c.triggerMode === 'PINGPONG' ? 'selected' : ''}>${K.esc(K.L('ግራ / ቀኝ ተቀያያሪ', 'Ping-Pong Buttons'))}</option>
          </select>
          <label class="lbl">${K.esc(K.L('የእይታ ዘይቤ', 'Display Style'))}</label>
          <select id="tcVis" class="sel sm">
            <option value="BATCH10" ${c.visualMode !== 'TALLY5' ? 'selected' : ''}>${K.esc(K.L('ዘመናዊ 10-ዙር ነጥቦች (የሚመከር)', 'Modern 10-Batch Dots'))}</option>
            <option value="TALLY5" ${c.visualMode === 'TALLY5' ? 'selected' : ''}>${K.esc(K.L('ባህላዊ 5-በረድፍ ጭረት', 'Classic 5-per-Row Tally'))}</option>
          </select>
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.L('ባለብዙ ጫኝ', 'Carriers'))}</label><select id="tcCar" class="sel sm">${[0, 2, 3, 4].map((n) => `<option value="${n}" ${Number(c.carriers) === n ? 'selected' : ''}>${n === 0 ? K.L('ጠፍቷል', 'Off') : n}</option>`).join('')}</select></div>
            <div><label class="lbl">${K.esc(K.L('ድጋሚ ንኪኪ መከላከያ', 'Cooldown'))}</label><select id="tcCd" class="sel sm">${[0, 500, 1000, 2000].map((ms) => `<option value="${ms}" ${Number(c.cooldownMs) === ms ? 'selected' : ''}>${ms}ms</option>`).join('')}</select></div>
          </div>
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.L('የድምፅ ቋንቋ', 'Voice Lang'))}</label><select id="tcVl" class="sel sm"><option value="am" ${c.voiceLang !== 'en' ? 'selected' : ''}>አማርኛ</option><option value="en" ${c.voiceLang === 'en' ? 'selected' : ''}>English</option></select></div>
            <div><label class="lbl">${K.esc(K.L('የድምፅ ፆታ', 'Voice Gender'))}</label><select id="tcVg" class="sel sm"><option value="male" ${c.voiceGender !== 'female' ? 'selected' : ''}>${K.esc(K.L('ወንድ (አመሀ)', 'Male (Ameha)'))}</option><option value="female" ${c.voiceGender === 'female' ? 'selected' : ''}>${K.esc(K.L('ሴት (መቅደስ)', 'Female (Mekdes)'))}</option></select></div>
          </div>
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.L('የድምፅ ቆጠራ ዓይነት', 'Announce'))}</label><select id="tcVm" class="sel sm"><option value="LOADS" ${c.voiceMode !== 'TOTAL' ? 'selected' : ''}>${K.esc(K.L('ዙር / ጫኝ', 'Loads Count'))}</option><option value="TOTAL" ${c.voiceMode === 'TOTAL' ? 'selected' : ''}>${K.esc(K.L('ጠቅላላ ብዛት', 'Total Qty'))}</option></select></div>
            <div><label class="lbl">${K.esc(K.L('የንባብ ዘይቤ', 'Read Style'))}</label><select id="tcVrs" class="sel sm"><option value="SHORT" ${(c.voiceReadStyle || 'SHORT') === 'SHORT' ? 'selected' : ''}>${K.esc(K.L('አጭር (0-99)', 'Short (0-99)'))}</option><option value="FULL" ${c.voiceReadStyle === 'FULL' ? 'selected' : ''}>${K.esc(K.L('ሙሉ ቁጥር', 'Full Number'))}</option><option value="CYCLE10" ${c.voiceReadStyle === 'CYCLE10' ? 'selected' : ''}>${K.esc(K.L('1-10 ዑደት', '1-10 Cycle'))}</option></select></div>
          </div>
          <div class="grid-2" style="align-items:end;">
            <div><label class="lbl">${K.esc(K.L('የንባብ ፍጥነት', 'Speed'))}</label><select id="tcVs" class="sel sm">${[0.9, 1.0, 1.15, 1.3].map((s) => `<option value="${s}" ${Math.abs(Number(c.voiceSpeed || 1.0) - s) < 0.06 ? 'selected' : ''}>${s}×</option>`).join('')}</select></div>
            <div class="row-gap" style="justify-content:flex-end;">
              <button type="button" class="btn teal sm" onclick="KoraOps.testVoiceNow()">${K.ico('volOn', 'ic-xs')}<span>${K.esc(K.L('ሞክር', 'Test'))}</span></button>
              <button type="button" class="btn muted sm" onclick="KoraOps.reloadVoicePack()" title="${K.esc(K.L('የድምፅ ፓክ አድስ', 'Reload voice pack'))}"><span id="tcVStat" class="mono">${K.getVoicePackStatus?.(c.voiceGender)?.loaded || 0}/22</span></button>
            </div>
          </div>
          <label class="chk-row"><input id="tcVoc" type="checkbox" ${c.voiceCallout ? 'checked' : ''}><span>${K.esc(K.L('የድምፅ ቆጠራ አብራ', 'Voice Callout'))}</span></label>
          <label class="chk-row"><input id="tcTim" type="checkbox" ${c.showTimer !== false ? 'checked' : ''}><span>${K.esc(K.L('የመጨረሻ ንክኪ ሰዓት ቆጣሪ + ብርሃን', 'Last-Tap Timer + Glow'))}</span></label>
          <label class="chk-row"><input id="tcAutoP" type="checkbox" ${c.autoPauseCall !== false ? 'checked' : ''}><span>${K.esc(K.L('ከአፑ ሲወጣ ራስ-ሰር መቆለፊያ', 'Auto-Pause on App Switch'))}</span></label>
          <label class="chk-row"><input id="tcHap" type="checkbox" ${c.strongHaptics ? 'checked' : ''}><span>${K.esc(K.L('ጠንካራ ንዝረት', 'Strong Haptics'))}</span></label>
        </div>`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn teal" onclick="KoraOps.saveTallyCfg()">${K.esc(K.t('save'))}</button>`);
    },
    saveTallyCfg() {
      Object.assign(K.state.tallyCfg, {
        triggerMode: document.getElementById('tcTr')?.value || 'TAP',
        visualMode: document.getElementById('tcVis')?.value || 'BATCH10',
        carriers: Number(document.getElementById('tcCar')?.value || 0),
        cooldownMs: Number(document.getElementById('tcCd')?.value || 500),
        voiceLang: document.getElementById('tcVl')?.value || 'am',
        voiceGender: document.getElementById('tcVg')?.value || 'male',
        voiceMode: document.getElementById('tcVm')?.value || 'LOADS',
        voiceReadStyle: document.getElementById('tcVrs')?.value || 'SHORT',
        voiceSpeed: Number(document.getElementById('tcVs')?.value || 1.0),
        voiceCallout: Boolean(document.getElementById('tcVoc')?.checked),
        showTimer: Boolean(document.getElementById('tcTim')?.checked),
        autoPauseCall: Boolean(document.getElementById('tcAutoP')?.checked),
        strongHaptics: Boolean(document.getElementById('tcHap')?.checked)
      });
      if (K.state.tallyCfg.voiceCallout && K.state.tallyCfg.voiceLang !== 'en') K.preloadVoicePack?.(K.state.tallyCfg.voiceGender).catch?.(() => {});
      K.saveState(); syncTallyTopbar(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    commitTally,
    delTallyLog(id) {
      K.state.tally.logs = (K.state.tally.logs || []).filter((x) => !K.sameId(x.id, id));
      K.saveState(); openTallyHistoryModal();
    },
    stopCadenceTicker,

    // Dispatch & Transport 2.0 actions
    openVerifyGatePassModal, confirmGateExit,
    openNewOrderModal, saveNewOrder, destroyPickerMap,
    pickPresetZone(idx) {
      const z = PRESET_ZONES[idx]; if (!z) return;
      pickerCoords = { lat: z.lat, lng: z.lng };
      const inp = document.getElementById('ordDrop'); if (inp) inp.value = z.name;
      const lbl = document.getElementById('ordCoordLbl'); if (lbl) lbl.textContent = `${z.lat}, ${z.lng}`;
      if (pickerMap) {
        pickerMap.setView([z.lat, z.lng], 13);
        if (pickerMap._pin) pickerMap._pin.setLatLng([z.lat, z.lng]);
      }
    },
    openAssignDriver, confirmAssign,
    advanceOrderStage(ordId, nextStatus) {
      const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
      if (!o) return;
      o.status = nextStatus;
      K.logAudit('DISPATCH_STAGE', o.orderNo, nextStatus);
      K.saveState(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    openOrderOnMap(ordId) {
      selectedOrderId = ordId;
      K.state.activeSubTab.dispatch = 'map';
      K.saveState(); K.ui?.renderAll();
    },
    switchMapOrder(ordId) {
      selectedOrderId = ordId;
      K.ui?.renderView();
    },
    selectMapRoute(idx) {
      selectedRouteIdx = idx;
      const activeOrd = (K.state.dispatchOrders || []).find((o) => K.sameId(o.id, selectedOrderId));
      if (global.L) drawRoutesOnMap(global.L, activeOrd);
    },
    setMapLayer(layer) {
      K.state.cfg.mapLayer = layer;
      K.saveState(); K.ui?.renderView();
    },
    shareMyGps() {
      if (!navigator.geolocation) { K.ui?.toast('GPS unavailable', 'err'); return; }
      navigator.geolocation.getCurrentPosition((pos) => {
        if (K.state.fleet?.[0]) {
          K.state.fleet[0].lat = pos.coords.latitude;
          K.state.fleet[0].lng = pos.coords.longitude;
          K.state.fleet[0].online = true;
        }
        K.saveState();
        if (leafletMap) leafletMap.setView([pos.coords.latitude, pos.coords.longitude], 14);
        K.ui?.toast(K.L('የእኔ GPS ቦታ ተዘምኗል', 'GPS location updated'), 'ok');
      }, () => K.ui?.toast(K.L('GPS ፈቃድ አልተሰጠም', 'Location permission denied'), 'err'), { enableHighAccuracy: true, timeout: 10000 });
    },
    openOrderCostModal, saveOrderCost,
    openPodModal, confirmPod,
    async onPodPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) podPhotoDraft = await K.compressImageFile(f); },
    openFleetModal, saveFleet,
    toggleFleetOnline(id) { const f = K.state.fleet.find((x) => K.sameId(x.id, id)); if (f) { f.online = !f.online; K.saveState(); K.ui?.renderView(); } },
    delFleet(id) {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      K.ui?.verifyPin(true, () => {
        K.state.fleet = K.state.fleet.filter((x) => !K.sameId(x.id, id));
        K.logAudit('FLEET_DEL', id, '');
        K.saveState(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },

    cleanup() {
      stopQrScanner();
      destroyLeafletMap();
      destroyPickerMap();
      stopCadenceTicker();
      K.stopVoice();
    },
    clearDrafts() {
      this.cleanup();
      entryBasket = []; transferBasket = []; bulkMapMode = false; bulkMapSlots = {};
      tallyPaused = false; podPhotoDraft = '';
      resetEntryHeader(getEntryBranch());
    }
  };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && K.state.loggedIn && K.state.activeMainTab === 'tally' && K.state.tallyCfg.autoPauseCall !== false) {
      const ctx = getTallyCtx();
      if (ctx.strokes.length > 0 && !tallyPaused) {
        tallyPaused = true;
        syncTallyTopbar();
        K.ui?.renderView();
      }
    }
  });

  K.ops = {
    warehouse: { render: renderWarehouse, openQuickQty, submitEntry, openItemBinCard, openQrScanner, sendRiskAudit },
    tally: { render: renderTally, addStroke, patchLiveDOM: patchTallyLiveDOM, commit: commitTally, getSummary: getActiveTallySummary },
    dispatch: { render: renderDispatch, openNewOrderModal, openPodModal, openVerifyGatePassModal, openFleetModal }
  };
  K.mod.ops = KoraOps;
  global.KoraOps = KoraOps;
})(window);
