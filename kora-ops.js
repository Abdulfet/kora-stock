// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0) — Warehouse, Tally & Dispatch Engine (kora-ops.js)
// Covers: Fast Entry (OUT/IN/Transfer, Safe Drag Basket, Available Stock Guard),
// Rack Map & Smart QR Scanner, Alerts, Industrial Tally (Hard-Stop, Per-Carrier
// Debounce, Explicit Audit Branch, Amharic Voice), Gate Pass, Dispatch & Fleet.
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;
  if (!K.mod) K.mod = {};

  // Transient operational state (cleared cleanly on logout via clearDrafts)
  let entryMode = 'OUT'; // 'OUT' | 'IN' | 'TRANSFER'
  let entryBasket = [];
  let transferBasket = [];
  let transferDest = '';
  let entryForm = { branch: '', docNo: '', party: '', ref: '', driver: '', plate: '', fiscal: '', po: '', license: '', receiver: '', kg: '', note: '', photoData: '' };
  let activeRackKey = ''; // 'branch|code' (prevents Rack A collision across branches!)
  let bulkMapMode = false;
  let bulkMapSlots = {};
  let activeBinSlots = [];

  let tallyPaused = false;
  let lastTapMs = 0;
  let workerLastTap = [0, 0, 0, 0];
  let ppSide = 0;
  let qrStream = null;
  let qrLoopId = null;
  let leafletMap = null;
  let leafletLoading = null;
  let podPhotoDraft = '';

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
      license: '', receiver: K.curUser()?.name || '', kg: '', note: '', photoData: ''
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
  function renderWarehouse(sub, root) {
    destroyLeafletMap();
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
  // 2. Fast Warehouse Entry (OUT / IN / TRANSFER + Safe Drag Basket)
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

    const items = K.state.inventory.slice().sort((a, b) => {
      const ca = (a.category || '').localeCompare(b.category || '');
      return ca !== 0 ? ca : K.compareItemsSmart(a.name, b.name, a.category || '');
    }).filter((it) => !q || `${it.name} ${it.category || ''} ${it.zoneCode || ''} ${it.sku || ''}`.toLowerCase().includes(q));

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

    root.innerHTML = `
      <div class="seg">
        <button type="button" class="seg-btn ${entryMode === 'OUT' ? 'out' : ''}" onclick="KoraOps.setEntryMode('OUT')">${K.esc(K.t('modeOut'))}</button>
        <button type="button" class="seg-btn ${entryMode === 'IN' ? 'in' : ''}" onclick="KoraOps.setEntryMode('IN')">${K.esc(K.t('modeIn'))}</button>
        ${K.state.cfg.modTransfer && otherBranches.length ? `<button type="button" class="seg-btn ${isTrf ? 'teal' : ''}" onclick="KoraOps.setEntryMode('TRANSFER')">${K.esc(K.t('modeTransfer'))}</button>` : ''}
      </div>

      <div class="card">${formHtml}</div>

      <div class="card-row">
        <span class="muted-sm">${K.esc(br)} · ${items.length} ${K.esc(K.L('ዕቃዎች', 'items'))}</span>
        <button type="button" class="btn muted sm" onclick="KoraAdmin.openItemModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newItem'))}</span></button>
      </div>

      <div class="tile-grid">
        ${items.map((it) => {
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
                <span>${K.esc(it.zoneCode || '-')} · ${K.esc(K.getUnitLabel(it))}${resQ > 0 ? ` · 🔒${K.fmtNum(resQ)}` : ''}</span>
                <button type="button" class="btn ghost sm" style="height:22px;padding:0 6px;color:var(--teal);border-color:var(--teal);" onclick="event.stopPropagation();KoraOps.jumpItemToTally('${K.escJs(it.id)}')">${K.ico('tally', 'ic-xs')}</button>
              </div>
            </div>`;
        }).join('') || `<div class="card" style="grid-column:1/-1;text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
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

  // Uses live DOM row lookup instead of stale inline index (Fixes drag-reorder corruption!)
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
          <span style="flex:1;min-width:0;font-size:12px;font-weight:800;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(b.name)}</span>
          <input type="number" min="0.01" step="any" class="inp sm mono b-q-inp" style="width:72px;text-align:center;" value="${b.qty}">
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
    K.vib(14);
    K.ui?.openModal(it.name, `
      <div class="sub-card">
        <div class="card-row">
          <span class="muted-sm">${K.esc(K.formatLoc(it))}</span>
          <span class="pill teal">${K.esc(K.L('የሚሸጥ', 'Avail'))}: ${K.fmtNum(avail)} ${K.esc(K.getUnitLabel(it))}</span>
        </div>
        <input id="qkQty" type="number" min="0.01" step="any" inputmode="decimal" class="inp mono" style="height:44px;font-size:19px;text-align:center;" placeholder="${K.esc(K.t('qty'))}" onkeydown="if(event.key==='Enter') KoraOps.confirmQuickQty('${K.escJs(it.id)}')">
        ${isIn ? `<input id="qkRem" class="inp sm" placeholder="${K.esc(K.t('lineRemark'))}">` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.confirmQuickQty('${K.escJs(it.id)}')">${K.esc(K.t('add'))}</button>`);
    setTimeout(() => document.getElementById('qkQty')?.focus(), 40);
  }

  function confirmQuickQty(itemId) {
    const qty = K.round4(Math.max(0, Number(document.getElementById('qkQty')?.value || 0)));
    const remark = (document.getElementById('qkRem')?.value || '').trim();
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it || qty <= 0) return;

    if (entryMode === 'TRANSFER') {
      const ex = transferBasket.find((x) => K.sameId(x.itemId, itemId));
      if (ex) ex.qty = K.round4(ex.qty + qty);
      else transferBasket.push({ lineKey: 'ln_' + Date.now(), itemId: it.id, name: it.name, unit: K.getUnitLabel(it), qty });
    } else if (entryMode === 'IN' && remark) {
      entryBasket.push({ lineKey: 'ln_' + Date.now() + '_' + Math.random().toString(36).slice(2, 4), itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', qty, remark });
    } else {
      const ex = entryBasket.find((x) => K.sameId(x.itemId, itemId) && !x.remark);
      if (ex) ex.qty = K.round4(ex.qty + qty);
      else entryBasket.push({ lineKey: 'ln_' + Date.now(), itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', qty, remark: '' });
    }

    K.vib(16); K.ui?.closeModal(); K.ui?.renderView();
  }

  function submitEntry(btn) {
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
          id: 'wl_' + Date.now() + '_' + idx, docNo, type: 'IN', status: 'valid', branch: br,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal, inQty: Number(b.qty), outQty: 0, endBal,
          party: entryForm.party || '-', ref: `${entryForm.driver || '-'} / ${entryForm.plate || '-'}`,
          remark: b.remark || '', attRef: idx === 0 ? photoId : '', sigRef: idx === 0 ? sigId : '', date: today
        });
      });

      const brObj = K.state.branches.find((x) => x.name === br);
      const dn = K.docNumInt(docNo);
      if (brObj && dn > Number(brObj.seq || 0)) brObj.seq = dn;

      K.state.pendingFinanceDeliveries.unshift({
        id: 'pfd_' + Date.now(), docNo, supplier: entryForm.party || '-', branch: br,
        fiscalNo: entryForm.fiscal || '', poNo: entryForm.po || '',
        driver: entryForm.driver || '', plate: entryForm.plate || '',
        attRef: photoId, sigRef: sigId, items: itemsSnap, status: 'PENDING_FINANCE', date: today
      });

      K.logAudit('SUPPLIER_IN', docNo, `${entryForm.party || '-'} (${itemsSnap.length} items)`);
      entryBasket = [];
      resetEntryHeader(br);
      K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  // Enforces getAvailableStock() on manual OUT so reserved sales stock is NEVER stolen!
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
      clean.forEach((l, idx) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
        if (!it) return;
        if (!it.branchStock) it.branchStock = {};
        const openBal = K.getItemStock(it, br);
        const endBal = K.round4(dir === 'IN' ? openBal + Number(l.qty) : Math.max(0, openBal - Number(l.qty)));
        it.branchStock[br] = endBal;
        K.state.warehouseLedger.push({
          id: 'wl_' + Date.now() + '_' + idx, docNo, type: dir, status: 'valid', branch: br,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal, inQty: dir === 'IN' ? Number(l.qty) : 0, outQty: dir === 'OUT' ? Number(l.qty) : 0, endBal,
          party: hdr.party || '-', ref: [hdr.ref, hdr.driver, hdr.plate, hdr.note].filter(Boolean).join(' · ') || '-',
          date: today
        });
      });

      const brObj = K.state.branches.find((x) => x.name === br);
      const dn = K.docNumInt(docNo);
      if (brObj && dn > Number(brObj.seq || 0)) brObj.seq = dn;

      K.logAudit(`WH_${dir}`, docNo, `${br} · ${clean.length} items`);
      if (onDone) onDone();
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    };

    if (isDup) {
      K.ui?.verifyPin(true, runCommit);
      return true;
    }
    runCommit();
    return true;
  }

  // Branch Transfer Send & Receive (Enforces received <= sentQty!)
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
        id: 'wl_' + Date.now() + '_' + idx, docNo: trNo, type: 'OUT', status: 'valid', branch: fromBr,
        itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
        openBal, inQty: 0, outQty: Number(b.qty), endBal, party: toBr,
        ref: `${entryForm.driver || '-'} / ${entryForm.plate || '-'}`, reason: 'TRANSFER_OUT', date: today
      });
    });

    K.state.branchTransfers.unshift({
      id: 'trf_' + Date.now(), transferNo: trNo, fromBranch: fromBr, toBranch: toBr,
      driver: entryForm.driver || '', plate: entryForm.plate || '', note: entryForm.note || '',
      items: itemsSnap, status: 'IN_TRANSIT', date: today
    });
    K.logAudit('TRANSFER_OUT', trNo, `${fromBr} ➔ ${toBr}`);
    transferBasket = [];
    resetEntryHeader(fromBr);
    K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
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
      <button type="button" class="btn emerald" onclick="KoraOps.confirmReceiveTransfer('${K.escJs(tr.id)}')">${K.esc(K.t('receiveNow'))}</button>`);
  }

  function confirmReceiveTransfer(trId) {
    const tr = (K.state.branchTransfers || []).find((x) => K.sameId(x.id, trId));
    if (!tr || tr.status !== 'IN_TRANSIT') return;
    const today = K.todayEatIso();
    if (K.isDateLocked(tr.toBranch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const vals = Array.from(document.querySelectorAll('.tr-rec-inp')).map((el) => Math.max(0, Number(el.value || 0)));
    let hasDiff = false;

    (tr.items || []).forEach((x, idx) => {
      // Strictly cap receivedQty <= sentQty to prevent creating phantom stock!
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
        id: 'wl_' + Date.now() + '_' + idx, docNo: tr.transferNo, type: 'IN', status: 'valid', branch: tr.toBranch,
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
          <button type="button" class="icon-btn sm ${bulkMapMode ? 'on' : ''}" onclick="KoraOps.toggleBulkMap()" title="Bulk">${K.ico('check', 'ic-xs')}</button>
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
    // Update item's zoneCode if removed from its primary bin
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

  // Smart QR Scanner (Handles KORA-ITEM|id|zone, KORA|GP-...|code, and A-01 / A-1!)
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

    // 1. Shelf Item QR: KORA-ITEM|<id>|<zone>
    if (s.startsWith('KORA-ITEM|')) {
      const [, itemId, zone] = s.split('|');
      const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
      if (it) { KoraAdmin?.openItemModal(it.id); return; }
      if (zone) raw = zone;
    }
    // 2. Gate Pass QR: KORA|<passNo>|<docNo>|<passCode>
    if (s.startsWith('KORA|')) {
      const [, passNo] = s.split('|');
      const gp = (K.state.gatePasses || []).find((g) => g.passNo === passNo && g.status === 'ISSUED');
      if (gp) { openVerifyGatePassModal(gp.id); return; }
    }
    // 3. Bin code (normalize A-1 -> A-01)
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
  // 5. Industrial Tally Engine (Hard-Stop, Per-Carrier Debounce, Explicit Audit Branch)
  // ---------------------------------------------------------------------------
  function sumStrokes(arr) { return K.round4((arr || []).reduce((s, x) => s + Number(x.qty || 0), 0)); }

  function ensureActiveTicket() {
    const tks = K.state.tally.tickets;
    if (!tks.length) {
      const br = getEntryBranch();
      const id = 'tk_' + Date.now();
      tks.push({ id, dir: 'OUT', docNo: K.getSuggestedBranchDoc(br), party: '', branch: br, activeItemKey: '', items: [] });
      K.state.tally.activeTicketId = id;
    } else if (!tks.some((x) => K.sameId(x.id, K.state.tally.activeTicketId))) {
      K.state.tally.activeTicketId = tks[0].id;
    }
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
    const sub = K.state.activeSubTab.tally || 'tickets';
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
    const tk = ensureActiveTicket();
    const item = getActiveTicketItem(tk);
    if (!item) return { sub, strokes: [], target: 0, hardStop: false, isAudit: false, dir: tk.dir, enabled: false, ticket: tk };
    return { sub, strokes: item.strokes, target: Number(item.target || 0), hardStop: tk.dir === 'OUT', isAudit: false, dir: tk.dir, enabled: true, ticket: tk, ticketItem: item };
  }

  function renderTally(sub, root) {
    destroyLeafletMap();
    if (sub === 'history') {
      const logs = (K.state.tally.logs || []).slice().reverse();
      root.innerHTML = `
        <div class="cards-grid">
          ${logs.map((l) => `
            <div class="card">
              <div class="card-row">
                <div><b>${K.esc(l.item)}</b><div class="muted-sm">${K.esc(l.date ? K.fmtDateDisplay(l.date) + ' · ' : '')}${K.esc(l.time || '')}</div></div>
                <div style="display:flex;align-items:center;gap:6px;">
                  <span class="pill teal mono">${K.fmtNum(l.qty)}</span>
                  <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraOps.delTallyLog('${K.escJs(l.id)}')">${K.ico('close', 'ic-xs')}</button>
                </div>
              </div>
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
      return;
    }

    const ctx = getTallyCtx();
    const cfg = K.state.tallyCfg;
    const carry = Number(K.state.tally.carry || 5);
    const cnt = sumStrokes(ctx.strokes);
    const loads = ctx.strokes.length;
    const rem = ctx.target > 0 ? K.round4(Math.max(0, ctx.target - cnt)) : null;
    const remLoads = rem !== null ? Math.ceil(rem / Math.max(1, carry)) : null;
    const doneLock = Boolean(ctx.enabled && ctx.hardStop && ctx.target > 0 && cnt >= ctx.target);
    const oddFinish = (!doneLock && !ctx.isAudit && rem !== null && rem > 0 && rem < carry) ? rem : 0;

    let topHtml = '';
    if (sub === 'tickets') {
      const tk = ctx.ticket;
      topHtml = `
        <div class="chip-row">
          ${K.state.tally.tickets.map((x, i) => `<button type="button" class="f-chip ${K.sameId(x.id, tk.id) ? 'on' : ''}" onclick="KoraOps.selectTicket('${K.escJs(x.id)}')">${K.esc(x.docNo || (K.t('sTickets') + ' ' + (i + 1)))}</button>`).join('')}
          <button type="button" class="f-chip" style="border-style:dashed;color:var(--teal);border-color:var(--teal);" onclick="KoraOps.addTicket()">+ ${K.esc(K.t('newTicket'))}</button>
        </div>
        <div class="card">
          <div style="display:grid;grid-template-columns:auto 1fr 1fr auto;gap:5px;align-items:center;">
            <button type="button" class="btn sm ${tk.dir === 'OUT' ? 'danger' : 'emerald'}" onclick="KoraOps.toggleTicketDir()">${K.esc(tk.dir === 'OUT' ? K.t('modeOut') : K.t('modeIn'))}</button>
            <input class="inp sm mono" value="${K.esc(tk.docNo)}" placeholder="${K.esc(K.t('docNo'))}" oninput="KoraOps.setTicketField('docNo',this.value)">
            <input class="inp sm" value="${K.esc(tk.party)}" placeholder="${K.esc(K.t('party'))}" oninput="KoraOps.setTicketField('party',this.value)">
            <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraOps.delTicket()">${K.ico('trash', 'ic-xs')}</button>
          </div>
          <div class="chip-row">
            ${tk.items.map((x) => {
              const key = x.lineKey || String(x.itemId);
              const q = sumStrokes(x.strokes);
              const done = x.target > 0 && q >= x.target;
              const act = key === String(tk.activeItemKey || tk.activeItemId);
              return `<button type="button" class="btn sm ${act ? 'teal' : (done ? 'emerald' : 'muted')}" onclick="KoraOps.selectTicketItem('${K.escJs(key)}')">${done ? '✓ ' : ''}${K.esc(x.name)}${x.remark ? ` (${K.esc(x.remark)})` : ''} (${x.target > 0 ? `${K.fmtNum(q)}/${K.fmtNum(x.target)}` : K.fmtNum(q)})</button>`;
            }).join('')}
            <button type="button" class="btn ghost sm" style="border-style:dashed;color:var(--amber);border-color:var(--amber);" onclick="KoraOps.openAddTicketItem()">+ ${K.esc(K.t('addTicketItem'))}</button>
          </div>
        </div>`;
    } else if (sub === 'free') {
      const f = K.state.tally.free;
      topHtml = `
        <div class="card">
          <div style="display:grid;grid-template-columns:1fr 100px auto;gap:5px;">
            <input class="inp sm" value="${K.esc(f.label)}" placeholder="${K.esc(K.t('notePh'))}" oninput="KoraOps.setFreeField('label',this.value)">
            <input type="number" min="0" class="inp sm mono" value="${f.target || ''}" placeholder="${K.esc(K.t('target'))}" oninput="KoraOps.setFreeField('target',this.value)">
            <button type="button" class="icon-btn sm ${f.lockTarget ? 'on' : ''}" onclick="KoraOps.toggleFreeLock()" title="Hard-Stop">${K.ico(f.lockTarget ? 'lock' : 'play', 'ic-xs')}</button>
          </div>
        </div>`;
    } else {
      const sorted = K.state.inventory.slice().sort((a, b) => K.compareItemsSmart(a.name, b.name, a.category || ''));
      const audBr = ctx.auditBranch;
      const canPickBr = K.state.branchScope === 'all' && !(K.curUser()?.branch && K.curUser().branch !== 'all');
      topHtml = `
        <div class="card">
          <div class="grid-2">
            <select class="sel sm" onchange="KoraOps.changeAuditItem(this.value)">
              ${sorted.map((it) => `<option value="${K.esc(it.id)}" ${K.sameId(it.id, ctx.auditItem?.id) ? 'selected' : ''}>${K.esc(it.name)} (${K.fmtNum(K.getItemStock(it, audBr))})</option>`).join('')}
            </select>
            ${canPickBr
              ? `<select class="sel sm" onchange="KoraOps.changeAuditBranch(this.value)">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === audBr ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>`
              : `<input class="inp sm mono" readonly value="${K.esc(audBr)} · ${K.fmtNum(ctx.target)}">`}
          </div>
        </div>`;
    }

    const effAdd = oddFinish > 0 ? oddFinish : carry;
    let triggerHtml = '';
    if (!ctx.enabled) {
      triggerHtml = `<button type="button" class="tap-btn" onclick="KoraOps.openAddTicketItem()">+ ${K.esc(K.t('addTicketItem'))}</button>`;
    } else if (doneLock) {
      triggerHtml = `<button type="button" class="tap-btn done-lock" disabled>${K.ico('check', 'ic-sm')}<span>${K.esc(K.t('targetReached'))}</span></button>`;
    } else if (Number(cfg.carriers || 0) >= 2) {
      const n = Math.min(4, Math.max(2, Number(cfg.carriers)));
      const wCounts = [0, 0, 0, 0];
      ctx.strokes.forEach((s) => { if (s.worker >= 0 && s.worker < 4) wCounts[s.worker]++; });
      triggerHtml = `<div class="mc-grid" style="grid-template-columns:repeat(${n},1fr);">
        ${Array.from({ length: n }, (_, i) => `
          <button type="button" class="mc-btn c${i}" onclick="KoraOps.addStroke(null,${i})">
            <span>${K.esc(K.L(`ጫኝ ${i + 1}`, `C${i + 1}`))} (+${effAdd})</span>
            <b class="mono" style="font-size:16px;">${wCounts[i]}</b>
          </button>`).join('')}
      </div>`;
    } else if (cfg.triggerMode === 'PINGPONG') {
      triggerHtml = `<div class="grid-2">
        <button type="button" class="pp-btn ${ppSide === 0 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(0)">◀ ${K.esc(K.L('ግራ', 'Left'))} (+${effAdd})</button>
        <button type="button" class="pp-btn ${ppSide === 1 ? 'ready' : ''}" onclick="KoraOps.tapPingPong(1)">${K.esc(K.L('ቀኝ', 'Right'))} ▶ (+${effAdd})</button>
      </div>`;
    } else if (cfg.triggerMode === 'TAP') {
      triggerHtml = `<button type="button" class="tap-btn ${oddFinish ? 'odd-fin' : ''}" onclick="KoraOps.addStroke()">${K.ico('zap', 'ic-sm')}<span>+${effAdd} ${K.esc(oddFinish ? K.t('oddLoad') : K.t('counted'))}</span></button>`;
    } else {
      triggerHtml = `
        <div id="koraSgTrack" class="sg-track ${oddFinish ? 'odd-fin' : ''}">
          <div id="koraSgFill" class="sg-fill"></div>
          <span class="sg-label">${K.esc(K.L('ወደ ቀኝ ይግፉ', 'Slide right'))} (+${effAdd})</span>
          <div id="koraSgThumb" class="sg-thumb">❯❯</div>
        </div>`;
    }

    // 10-batch dots visual
    const compBatches = loads === 0 ? 0 : Math.floor((loads - 1) / 10);
    const curSlice = ctx.strokes.slice(compBatches * 10);
    const dotsHtml = Array.from({ length: 10 }, (_, i) => {
      const s = curSlice[i];
      if (!s) return `<div class="b-dot">${i + 1}</div>`;
      const cls = s.worker >= 0 ? `w${s.worker % 4}` : (s.isOdd ? 'odd' : 'filled');
      return `<div class="b-dot ${cls} ${i === curSlice.length - 1 ? 'latest' : ''}">+${s.qty}</div>`;
    }).join('');

    const commitLbl = sub === 'tickets' ? K.t('postTicket') : (sub === 'audit' ? K.t('submitAudit') : K.t('saveLog'));
    root.innerHTML = `
      ${topHtml}
      <div class="card">
        <div class="card-row">
          <span class="muted-sm">${K.esc(K.t('perCarry'))}: <b class="mono" style="color:var(--teal);">×${carry}</b></span>
          <div style="display:flex;gap:5px;">
            <button type="button" class="icon-btn sm ${cfg.voiceCallout ? 'on' : ''}" onclick="KoraOps.toggleVoice()">${K.ico(cfg.voiceCallout ? 'volOn' : 'volOff', 'ic-xs')}</button>
            <button type="button" class="icon-btn sm ${tallyPaused ? 'locked' : ''}" onclick="KoraOps.togglePause()">${K.ico(tallyPaused ? 'lock' : 'pause', 'ic-xs')}</button>
            <button type="button" class="icon-btn sm" onclick="KoraOps.openTallyCfg()">${K.ico('settings', 'ic-xs')}</button>
          </div>
        </div>
        <div class="preset-grid">
          ${K.PRESETS.map((n) => `<button type="button" class="preset-btn ${carry === n ? 'active' : ''}" onclick="KoraOps.setCarry(${n})">+${n}</button>`).join('')}
          <button type="button" class="preset-btn ${!K.PRESETS.includes(carry) ? 'active' : ''}" onclick="KoraOps.openTallyNum('carry')">${!K.PRESETS.includes(carry) ? '+' + carry : K.esc(K.L('ሌላ', 'Other'))}</button>
        </div>
      </div>

      <div class="t-stage">
        <div class="t-stats-4">
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(K.t('counted'))}</span><span class="t-kpi-val c-em">${K.fmtNum(cnt)}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(K.t('loads'))}</span><span class="t-kpi-val c-tl">${loads}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(ctx.isAudit ? K.L('ልዩነት', 'Diff') : K.t('remQty'))}</span><span class="t-kpi-val c-am">${ctx.isAudit ? ((cnt - ctx.target >= 0 ? '+' : '') + K.fmtNum(cnt - ctx.target)) : (rem !== null ? K.fmtNum(rem) : '∞')}</span></div>
          <div class="t-kpi"><span class="t-kpi-lbl">${K.esc(ctx.isAudit ? K.L('ሲስተም', 'System') : K.t('remLoads'))}</span><span class="t-kpi-val c-pr">${ctx.isAudit ? K.fmtNum(ctx.target) : (remLoads !== null ? K.fmtNum(remLoads) : '∞')}</span></div>
        </div>
        <div class="dot-ring">${dotsHtml}</div>
        ${tallyPaused ? `<div class="t-pause-mask open">${K.ico('lock', 'ic-lg')}<b style="color:var(--amber);">${K.esc(K.t('pauseTitle'))}</b><button type="button" class="btn teal" onclick="KoraOps.togglePause()">${K.ico('play', 'ic-sm')}<span>${K.esc(K.t('resumeBtn'))}</span></button></div>` : ''}
      </div>

      <div style="margin:6px 0;">${triggerHtml}</div>

      <div style="display:grid;grid-template-columns:0.8fr 0.8fr 0.8fr 1.6fr;gap:5px;">
        <button type="button" class="btn muted sm" onclick="KoraOps.undoStroke()">${K.ico('undo', 'ic-xs')}<span>${K.esc(K.t('undo'))}</span></button>
        <button type="button" class="btn muted sm" onclick="KoraOps.openTallyNum('odd')">+ ${K.esc(K.t('oddLoad'))}</button>
        <button type="button" class="btn muted sm" onclick="KoraOps.clearStrokes()">${K.ico('trash', 'ic-xs')}</button>
        <button type="button" class="btn teal sm" onclick="KoraOps.commitTally(this)">${K.ico('check', 'ic-xs')}<span>${K.esc(commitLbl)}</span></button>
      </div>`;

    if (cfg.triggerMode === 'SWIPE' && !doneLock && ctx.enabled && Number(cfg.carriers || 0) < 2) {
      bindSwipeGate();
    }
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

  function addStroke(customQty = null, workerIdx = null) {
    if (tallyPaused) return false;
    const ctx = getTallyCtx();
    if (!ctx.enabled) return false;
    const cfg = K.state.tallyCfg;
    const now = Date.now();

    // Per-carrier independent debounce (fixes Carrier 2 tap drop!)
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
    K.saveState();

    const newTot = K.round4(counted + add);
    const loads = ctx.strokes.length;
    K.vib(cfg.strongHaptics ? 45 : 20);
    K.playTone(loads % 10 === 0 ? 780 : 540, 0.06, loads % 10 === 0 ? 'triangle' : 'sine');
    K.speakCount(loads, newTot);
    K.ui?.renderView();
    return true;
  }

  function commitTally(btn) {
    const ctx = getTallyCtx();
    const today = K.todayEatIso();

    if (ctx.sub === 'free') {
      const tot = sumStrokes(ctx.strokes);
      if (tot <= 0) return;
      K.state.tally.logs.push({ id: 'tl_' + Date.now(), item: K.state.tally.free.label || K.t('sFreeCount'), qty: tot, date: today, time: K.nowEatTime() });
      K.state.tally.free.strokes = [];
      K.saveState(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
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
      if (counted < resQ) { K.ui?.toast(`${K.t('errStock')} (🔒${K.fmtNum(resQ)})`, 'err'); return; }

      if (K.hasPerm('approve')) {
        if (!it.branchStock) it.branchStock = {};
        it.branchStock[br] = counted;
        K.state.warehouseLedger.push({
          id: 'wl_' + Date.now(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: br,
          itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
          openBal: sysBal, inQty: diff > 0 ? diff : 0, outQty: diff < 0 ? Math.abs(diff) : 0, endBal: counted,
          party: K.curUser().name, ref: K.t('sAudit'), date: today
        });
        K.logAudit('AUDIT_APPROVED', it.name, `${br}: ${sysBal} ➔ ${counted}`);
        K.ui?.toast(K.t('savedOk'), 'ok');
      } else {
        K.state.pendingApprovals.unshift({
          id: 'ap_' + Date.now(), itemId: it.id, itemName: it.name, branch: br,
          sysBal, counted, diff, requestedBy: K.curUser().name, date: today
        });
        K.logAudit('AUDIT_REQUESTED', it.name, `${br}: ${sysBal} ➔ ${counted}`);
        K.ui?.toast(K.L('ለባለቤት ማጽደቂያ ተልኳል', 'Sent for Owner approval'), 'ok');
      }
      K.state.tally.audit.strokes = [];
      K.saveState(); K.ui?.renderAll();
      return;
    }

    // Ticket Commit (Supports linked sale partial load WITHOUT deleting unfinished ticket!)
    const tk = ctx.ticket;
    const countedLines = (tk.items || []).map((x) => ({ ...x, qty: sumStrokes(x.strokes) })).filter((x) => x.qty > 0);
    if (!countedLines.length) { K.ui?.toast(K.L('ቢያንስ 1 ዕቃ ይቁጠሩ', 'Count at least 1 item'), 'warn'); return; }

    if (tk.linkedSaleInv && K.mod.trade) {
      const qtyMap = {};
      countedLines.forEach((l) => { if (l.saleLineId) qtyMap[String(l.saleLineId)] = l.qty; });
      const ok = K.mod.trade.fulfillSaleLines(tk.linkedSaleInv, qtyMap, '', '', '', btn);
      if (ok) {
        // Keep ticket if any lines remain unfulfilled!
        const remLines = K.state.salesLedger.filter((s) => s.invNo === tk.linkedSaleInv && s.branch === tk.branch && s.status === 'valid' && (s.fulfillmentStatus === 'PENDING_LOAD' || s.fulfillmentStatus === 'PARTIAL'));
        if (!remLines.length) {
          K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, tk.id));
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

    executeWarehouseMove(tk.dir, { docNo: tk.docNo, party: tk.party || '-', ref: K.t('sTickets') }, tk.branch || getEntryBranch(), countedLines, () => {
      K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, tk.id));
      ensureActiveTicket();
    }, btn);
  }

  // ---------------------------------------------------------------------------
  // 6. Dispatch, Gate Pass, Live Map (with Leaflet Cleanup!) & Fleet CRUD
  // ---------------------------------------------------------------------------
  function destroyLeafletMap() {
    if (leafletMap) {
      try { leafletMap.remove(); } catch {}
      leafletMap = null;
    }
  }

  function renderDispatch(sub, root) {
    if (sub !== 'map') destroyLeafletMap();
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();

    if (sub === 'gatepass') {
      const list = (K.state.gatePasses || []).filter((g) => (br === 'all' || g.branch === br) && (!q || `${g.passNo} ${g.docNo} ${g.party} ${g.plate || ''}`.toLowerCase().includes(q)));
      const showCode = K.isOwner() || K.hasPerm('sellPrice');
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
                <span class="pill ${g.status === 'EXITED' ? 'emerald' : (g.status === 'VOIDED' ? 'rose' : 'amber')}">${K.esc(g.status)}</span>
              </div>
              <b>${K.esc(g.party)} · ${K.esc(g.branch)}</b>
              <div class="muted-sm">${(g.items || []).map((i) => `${K.esc(i.name)} (${K.fmtNum(i.qty)})`).join('፣ ')}</div>
              <div class="card-row muted-sm">
                <span>${K.esc(g.driver || '-')} / ${K.esc(g.plate || '-')} · ${K.esc(K.fmtDateDisplay(g.date))}</span>
                ${showCode && g.status === 'ISSUED' ? `<span class="pill primary mono">PIN: ${K.esc(g.passCode)}</span>` : ''}
              </div>
              ${g.status === 'ISSUED' ? `<button type="button" class="btn emerald sm" onclick="KoraOps.openVerifyGatePassModal('${K.escJs(g.id)}')">${K.esc(K.L('መውጫ አረጋግጥ', 'Verify Exit'))}</button>` : ''}
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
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
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
      return;
    }

    if (sub === 'map') {
      root.innerHTML = `<div class="card" style="padding:0;overflow:hidden;"><div id="koraLiveMap" style="height:64vh;min-height:320px;width:100%;"></div></div>`;
      mountLeafletMap();
      return;
    }

    // Orders Tab (Searchable!)
    const list = (K.state.dispatchOrders || []).filter((o) => !q || `${o.orderNo} ${o.item} ${o.pickup} ${o.dropoff} ${o.driver || ''}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row">
        <button type="button" class="btn teal sm" onclick="KoraOps.openNewOrderModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ትዕዛዝ', 'New Order'))}</span></button>
        <span class="pill">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${list.map((o) => `
          <div class="card">
            <div class="card-row">
              <b class="mono" style="color:var(--primary);">${K.esc(o.orderNo)}</b>
              <span class="pill ${o.status === 'delivered' ? 'emerald' : (o.status === 'open' ? 'amber' : 'teal')}">${K.esc(o.status)}</span>
            </div>
            <b>${K.esc(o.item)} (${K.esc(o.qty)})</b>
            <div class="muted-sm">${K.esc(o.pickup)} ➔ ${K.esc(o.dropoff)}</div>
            <div class="muted-sm">${K.esc(o.driver || K.L('ሹፌር አልተመደበም', 'Unassigned'))} ${o.plate ? `· ${K.esc(o.plate)}` : ''} · ${K.esc(K.fmtMoney(o.fee || 0))}</div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              ${o.status === 'open' ? `<button type="button" class="btn primary sm" onclick="KoraOps.openAssignDriver('${K.escJs(o.id)}')">${K.esc(K.L('ሹፌር መድብ', 'Assign'))}</button>` : ''}
              ${o.status !== 'open' && o.status !== 'delivered' ? `<button type="button" class="btn emerald sm" onclick="KoraOps.openPodModal('${K.escJs(o.id)}')">${K.esc(K.L('ርክክብ (POD)', 'Confirm POD'))}</button>` : ''}
            </div>
          </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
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
    K.ui?.openModal(K.L('አዲስ የማጓጓዣ ትዕዛዝ', 'New Delivery Order'), `
      <div class="sub-card">
        <input id="ordItem" class="inp sm" placeholder="${K.esc(K.L('ዕቃ', 'Item'))}">
        <div class="grid-2">
          <input id="ordQty" class="inp sm" value="1" placeholder="${K.esc(K.t('qty'))}">
          <input id="ordFee" type="number" min="0" class="inp sm mono" value="0" placeholder="${K.esc(K.t('transportCost'))}">
        </div>
        <select id="ordPick" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
        <input id="ordDrop" class="inp sm" placeholder="${K.esc(K.t('dropoff'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraOps.saveNewOrder()">${K.esc(K.t('save'))}</button>`);
  }

  function saveNewOrder() {
    const item = (document.getElementById('ordItem')?.value || '').trim();
    const drop = (document.getElementById('ordDrop')?.value || '').trim();
    if (!item || !drop) { K.ui?.toast(K.L('ዕቃ እና መድረሻ አድራሻ ያስገቡ', 'Enter item and dropoff address'), 'warn'); return; }
    const pick = document.getElementById('ordPick')?.value || K.state.branches[0]?.name || '-';
    const brObj = K.state.branches.find((b) => b.name === pick) || K.state.branches[0];
    const orderNo = K.nextDocSeq('DSP');
    K.state.dispatchOrders.unshift({
      id: 'dsp_' + Date.now(), orderNo, item, qty: (document.getElementById('ordQty')?.value || '1').trim(),
      pickup: pick, dropoff: drop, fee: Math.max(0, Number(document.getElementById('ordFee')?.value || 0)),
      pickupLat: brObj?.lat || 8.9125, pickupLng: brObj?.lng || 38.7652,
      dropLat: (brObj?.lat || 8.985) + 0.015, dropLng: (brObj?.lng || 38.765) + 0.015,
      status: 'open', driver: '', plate: '', otp: String(1000 + Math.floor(Math.random() * 9000)), date: K.todayEatIso()
    });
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
    o.driver = f.driver; o.plate = f.plate; o.status = 'in_transit';
    K.logAudit('DISPATCH_ASSIGN', o.orderNo, f.driver);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openPodModal(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    if (!o) return;
    podPhotoDraft = '';
    K.ui?.openModal(`${K.L('የርክክብ ማረጋገጫ (POD)', 'Confirm Delivery')} · ${o.orderNo}`, `
      <div class="sub-card">
        <b>${K.esc(o.item)} ➔ ${K.esc(o.dropoff)}</b>
        <label class="lbl">${K.esc(K.L('የተቀባይ 4-አሃዝ OTP ኮድ', '4-Digit Handover OTP'))}</label>
        <input id="podOtp" type="tel" inputmode="numeric" maxlength="4" class="inp mono" style="height:44px;font-size:20px;text-align:center;letter-spacing:6px;">
        <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('የርክክብ ፎቶ', 'Delivery Photo'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraOps.onPodPhoto(this)"></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraOps.confirmPod('${K.escJs(o.id)}')">${K.esc(K.t('confirm'))}</button>`);
  }

  function confirmPod(ordId) {
    const o = K.state.dispatchOrders.find((x) => K.sameId(x.id, ordId));
    const otp = (document.getElementById('podOtp')?.value || '').trim();
    if (!o || !otp || otp !== String(o.otp || '')) { K.ui?.toast(K.t('errPin'), 'err'); return; }
    o.status = 'delivered';
    if (podPhotoDraft) o.podRef = K.storeAttachment(podPhotoDraft);
    podPhotoDraft = '';
    K.logAudit('DISPATCH_DELIVERED', o.orderNo, o.dropoff);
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
      id: 'fl_' + Date.now(), driver, plate,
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
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(css);
      const sc = document.createElement('script');
      sc.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
      sc.onload = () => resolve(global.L || null);
      sc.onerror = () => resolve(null);
      document.head.appendChild(sc);
    });
    return leafletLoading;
  }

  async function mountLeafletMap() {
    const Lf = await ensureLeaflet();
    const el = document.getElementById('koraLiveMap');
    if (!Lf || !el) return;
    destroyLeafletMap();
    leafletMap = Lf.map(el).setView([8.985, 38.765], 12);
    Lf.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19 }).addTo(leafletMap);
    const pts = [];
    (K.state.branches || []).forEach((b) => {
      if (b.lat && b.lng) { Lf.marker([b.lat, b.lng]).addTo(leafletMap).bindPopup(`<b>${K.esc(b.name)}</b>`); pts.push([b.lat, b.lng]); }
    });
    (K.state.dispatchOrders || []).filter((o) => o.status !== 'delivered').forEach((o) => {
      if (o.pickupLat && o.dropLat) {
        Lf.polyline([[o.pickupLat, o.pickupLng], [o.dropLat, o.dropLng]], { color: '#14b8a6', weight: 4, dashArray: '8 6' }).addTo(leafletMap);
        Lf.circleMarker([o.dropLat, o.dropLng], { radius: 7, color: '#f59e0b', fillOpacity: 0.85 }).addTo(leafletMap).bindPopup(`<b>${K.esc(o.orderNo)}</b><br>${K.esc(o.dropoff)}`);
        pts.push([o.dropLat, o.dropLng]);
      }
    });
    if (pts.length >= 2) leafletMap.fitBounds(pts, { padding: [30, 30] });
  }

  // Clicker keyboard shortcut (Guarded against open modals & inputs!)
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
      if (inp) inp.value = ''; // Allows re-selecting the same file!
      if (!f) return;
      entryForm.photoData = await K.compressImageFile(f);
      K.ui?.renderView();
    },
    clearSupplierPhoto() { entryForm.photoData = ''; K.ui?.renderView(); },
    openQuickQty, confirmQuickQty, submitEntry, finalizeSupplierIn,
    openReceiveTransferModal, confirmReceiveTransfer,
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
      const tk = ensureActiveTicket();
      const key = String(it.id);
      if (!tk.items.some((x) => (x.lineKey || String(x.itemId)) === key)) {
        tk.items.push({ lineKey: key, itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', target: 0, strokes: [] });
      }
      tk.activeItemKey = key; tk.activeItemId = it.id;
      K.saveState(); K.ui?.switchMainTab('tally'); K.ui?.switchSubTab('tickets');
    },
    selectRack(key) { activeRackKey = key; K.vib(10); K.ui?.renderView(); },
    toggleBulkMap() { bulkMapMode = !bulkMapMode; bulkMapSlots = {}; K.ui?.renderView(); },
    onBinClick, openBinModal, saveBinAssign, removeBinItem, clearBin,
    openQrScanner, stopQrScanner, handleQrPayload, sendRiskAudit,

    // Tally actions
    selectTicket(id) { K.state.tally.activeTicketId = id; K.saveState(); K.ui?.renderView(); },
    addTicket() {
      const br = getEntryBranch();
      const id = 'tk_' + Date.now();
      K.state.tally.tickets.push({ id, dir: 'OUT', docNo: K.getSuggestedBranchDoc(br), party: '', branch: br, activeItemKey: '', items: [] });
      K.state.tally.activeTicketId = id;
      K.saveState(); K.ui?.renderView();
    },
    delTicket() {
      K.state.tally.tickets = K.state.tally.tickets.filter((x) => !K.sameId(x.id, K.state.tally.activeTicketId));
      ensureActiveTicket(); K.saveState(); K.ui?.renderView();
    },
    toggleTicketDir() { const tk = ensureActiveTicket(); tk.dir = tk.dir === 'OUT' ? 'IN' : 'OUT'; K.saveState(); K.ui?.renderView(); },
    setTicketField(k, v) { const tk = ensureActiveTicket(); tk[k] = v; K.saveState(); },
    selectTicketItem(key) { const tk = ensureActiveTicket(); tk.activeItemKey = key; K.saveState(); K.ui?.renderView(); },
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
      const tk = ensureActiveTicket();
      const key = String(it.id);
      const ex = tk.items.find((x) => (x.lineKey || String(x.itemId)) === key);
      if (ex) ex.target = target;
      else tk.items.push({ lineKey: key, itemId: it.id, name: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01', target, strokes: [] });
      tk.activeItemKey = key; tk.activeItemId = it.id;
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView();
    },
    setFreeField(k, v) {
      K.state.tally.free[k] = k === 'target' ? Math.max(0, Number(v || 0)) : v;
      K.saveState();
      if (k === 'target') K.ui?.renderView();
    },
    toggleFreeLock() { K.state.tally.free.lockTarget = !K.state.tally.free.lockTarget; K.saveState(); K.ui?.renderView(); },
    changeAuditItem(id) {
      if (K.state.tally.audit.strokes.length && !confirm(K.L('ያልተቀመጠው ቆጠራ ይጸዳል — ይቀጥሉ?', 'Clear current audit counts?'))) { K.ui?.renderView(); return; }
      K.state.tally.audit.itemId = id; K.state.tally.audit.strokes = []; K.saveState(); K.ui?.renderView();
    },
    changeAuditBranch(br) {
      K.state.tally.audit.branch = br; K.state.tally.audit.strokes = []; K.saveState(); K.ui?.renderView();
    },
    setCarry(n) { K.state.tally.carry = Math.max(1, Number(n || 1)); K.vib(12); K.saveState(); K.ui?.renderView(); },
    toggleVoice() { K.state.tallyCfg.voiceCallout = !K.state.tallyCfg.voiceCallout; if (!K.state.tallyCfg.voiceCallout) K.stopVoice(); K.saveState(); K.ui?.renderView(); },
    togglePause() { tallyPaused = !tallyPaused; K.vib(18); K.ui?.renderView(); },
    addStroke,
    tapPingPong(side) { if (side !== ppSide) return; if (addStroke(null, null)) { ppSide = 1 - ppSide; K.ui?.renderView(); } },
    undoStroke() { const ctx = getTallyCtx(); if (ctx.strokes.length) { ctx.strokes.pop(); K.vib(16); K.saveState(); K.ui?.renderView(); } },
    clearStrokes() { const ctx = getTallyCtx(); if (!ctx.strokes.length) return; ctx.strokes.length = 0; K.vib(24); K.saveState(); K.ui?.renderView(); },
    openTallyNum(mode) {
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
            <option value="SWIPE" ${c.triggerMode === 'SWIPE' ? 'selected' : ''}>${K.esc(K.L('የመንሸራተቻ ማርሽ', 'Swipe-Gate Slider'))}</option>
            <option value="PINGPONG" ${c.triggerMode === 'PINGPONG' ? 'selected' : ''}>${K.esc(K.L('ግራ / ቀኝ ተቀያያሪ', 'Ping-Pong Buttons'))}</option>
            <option value="TAP" ${c.triggerMode === 'TAP' ? 'selected' : ''}>${K.esc(K.L('ሰፊ ነጠላ ቁልፍ', 'Wide Single Tap'))}</option>
          </select>
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.L('ባለብዙ ጫኝ', 'Carriers'))}</label><select id="tcCar" class="sel sm">${[0, 2, 3, 4].map((n) => `<option value="${n}" ${Number(c.carriers) === n ? 'selected' : ''}>${n === 0 ? K.L('ጠፍቷል', 'Off') : n}</option>`).join('')}</select></div>
            <div><label class="lbl">${K.esc(K.L('ድጋሚ ንኪኪ መከላከያ', 'Cooldown'))}</label><select id="tcCd" class="sel sm">${[0, 500, 1000, 2000].map((ms) => `<option value="${ms}" ${Number(c.cooldownMs) === ms ? 'selected' : ''}>${ms}ms</option>`).join('')}</select></div>
          </div>
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.L('የድምፅ ቋንቋ', 'Voice Lang'))}</label><select id="tcVl" class="sel sm"><option value="am" ${c.voiceLang !== 'en' ? 'selected' : ''}>አማርኛ</option><option value="en" ${c.voiceLang === 'en' ? 'selected' : ''}>English</option></select></div>
            <div><label class="lbl">${K.esc(K.L('የንባብ ፍጥነት', 'Speed'))}</label><select id="tcVs" class="sel sm">${[1.0, 1.2, 1.4].map((s) => `<option value="${s}" ${Number(c.voiceSpeed) === s ? 'selected' : ''}>${s}×</option>`).join('')}</select></div>
          </div>
          <label class="chk-row"><input id="tcVoc" type="checkbox" ${c.voiceCallout ? 'checked' : ''}><span>${K.esc(K.L('የድምፅ ቆጠራ አብራ', 'Voice Callout'))}</span></label>
          <label class="chk-row"><input id="tcHap" type="checkbox" ${c.strongHaptics ? 'checked' : ''}><span>${K.esc(K.L('ጠንካራ ንዝረት', 'Strong Haptics'))}</span></label>
        </div>`, `
        <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
        <button type="button" class="btn teal" onclick="KoraOps.saveTallyCfg()">${K.esc(K.t('save'))}</button>`);
    },
    saveTallyCfg() {
      Object.assign(K.state.tallyCfg, {
        triggerMode: document.getElementById('tcTr')?.value || 'SWIPE',
        carriers: Number(document.getElementById('tcCar')?.value || 0),
        cooldownMs: Number(document.getElementById('tcCd')?.value || 500),
        voiceLang: document.getElementById('tcVl')?.value || 'am',
        voiceSpeed: Number(document.getElementById('tcVs')?.value || 1.2),
        voiceCallout: Boolean(document.getElementById('tcVoc')?.checked),
        strongHaptics: Boolean(document.getElementById('tcHap')?.checked)
      });
      K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    commitTally,
    delTallyLog(id) { K.state.tally.logs = (K.state.tally.logs || []).filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },

    // Dispatch actions
    openVerifyGatePassModal, confirmGateExit,
    openNewOrderModal, saveNewOrder, openAssignDriver, confirmAssign,
    openPodModal, confirmPod,
    async onPodPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) podPhotoDraft = await K.compressImageFile(f); },
    openFleetModal, saveFleet,
    toggleFleetOnline(id) { const f = K.state.fleet.find((x) => K.sameId(x.id, id)); if (f) { f.online = !f.online; K.saveState(); K.ui?.renderView(); } },
    delFleet(id) { K.state.fleet = K.state.fleet.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },

    cleanup() {
      stopQrScanner();
      destroyLeafletMap();
      K.stopVoice();
    },
    clearDrafts() {
      this.cleanup();
      entryBasket = []; transferBasket = []; bulkMapMode = false; bulkMapSlots = {};
      tallyPaused = false; podPhotoDraft = '';
      resetEntryHeader(getEntryBranch());
    }
  };

  K.mod.ops = KoraOps;
  global.KoraOps = KoraOps;
})(window);
