// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0 — v36) — Admin, HR, Market 2.0, ERP & Next-Gen
// (kora-admin.js)
// Covers:
// • Strict RBAC Enforcement on all Admin/Finance/Config mutations (OWASP A01)
// • Cascade Branch & Bank Rename (protects stock & accounting keys)
// • Catalog/Items + Smart Bulk Import, Branches + Period Locks, Racks CRUD
// • Banks, Suppliers, Customers, Expenses, Channels, Approvals
// • Workforce & HR (Team + Change PIN, Shift Schedules, Leave Requests, Payroll)
// • Market 2.0 (Tiered Bulk Pricing, Cart/RFQ -> Proforma, Safe External Links)
// • ERP Control (FT/Pad/Damage/Dual-PIN Handover/Audit) & Next-Gen Tools
// • Prototype-Pollution-Safe Backup/Restore + Dynamic No-Code Form Builder
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;
  if (!K.mod) K.mod = {};

  let erpSub = 'ft';       // 'ft' | 'pad' | 'damage' | 'handover' | 'audit'
  let ngSub = 'photodot';  // 'photodot' | 'bt' | 'gps' | 'comm'
  let hrSub = 'staff';     // 'staff' | 'schedule' | 'leave' | 'payroll'
  let formCfgTab = 'sales';
  let pdImg = null, pdDots = [], pdZoom = 1, pdImgData = '';
  let btDevice = null, btChar = null;
  let ftPhotoDraft = '';
  let adPhotoDraft = '';
  let dmgPhotoDraft = '';
  let marketPageLimit = 48;
  let lastMarketFilterSig = '';
  let itemsPageLimit = 60;
  let lastItemsQuery = '';
  function getMarketCart() {
    if (!Array.isArray(K.state.marketCart)) K.state.marketCart = [];
    return K.state.marketCart;
  }

  function ensureHrState() {
    if (!K.state.hr || typeof K.state.hr !== 'object') {
      K.state.hr = { schedules: [], leaves: [], advances: [], payrolls: [] };
    }
    ['schedules', 'leaves', 'advances', 'payrolls'].forEach((k) => {
      if (!Array.isArray(K.state.hr[k])) K.state.hr[k] = [];
    });
  }

  function normalizeEthPhone(raw) {
    const d = String(raw || '').replace(/[^\d]/g, '');
    if (d.startsWith('09') || d.startsWith('07')) return '251' + d.slice(1);
    if (d.length === 9 && (d.startsWith('9') || d.startsWith('7'))) return '251' + d;
    return d;
  }

  function normalizeTgHandle(raw) {
    return String(raw || '').trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '').replace(/^@+/, '').split(/[/?#]/)[0];
  }

  function sanitizeJsonObj(val) {
    if (Array.isArray(val)) return val.map(sanitizeJsonObj);
    if (val && typeof val === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(val)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        out[k] = sanitizeJsonObj(v);
      }
      return out;
    }
    return val;
  }

  // Cascade branch rename across every ledger & stock map so zero records are orphaned
  function cascadeBranchRename(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;
    (K.state.inventory || []).forEach((it) => {
      if (it.branchStock && Object.prototype.hasOwnProperty.call(it.branchStock, oldName)) {
        it.branchStock[newName] = K.round4(Number(it.branchStock[newName] || 0) + Number(it.branchStock[oldName] || 0));
        delete it.branchStock[oldName];
      }
    });
    const fixBr = (arr, field = 'branch') => (arr || []).forEach((r) => { if (r && r[field] === oldName) r[field] = newName; });
    fixBr(K.state.warehouseLedger);
    fixBr(K.state.salesLedger);
    fixBr(K.state.purchasesLedger);
    fixBr(K.state.creditLedger);
    fixBr(K.state.cashLedger);
    fixBr(K.state.expensesLedger);
    fixBr(K.state.racks);
    fixBr(K.state.gatePasses);
    fixBr(K.state.shifts);
    fixBr(K.state.users);
    fixBr(K.state.pendingApprovals);
    fixBr(K.state.pendingFinanceDeliveries);
    fixBr(K.state.damagedStock);
    fixBr(K.state.handovers);
    fixBr(K.state.geoLogs);
    fixBr(K.state.padVoids);
    fixBr(K.state.branchTransfers, 'fromBranch');
    fixBr(K.state.branchTransfers, 'toBranch');
    fixBr(K.state.dispatchOrders, 'pickup');
    if (K.state.hr?.schedules) fixBr(K.state.hr.schedules);

    // Bin slots keys: 'oldName|A-01' -> 'newName|A-01'
    const nextBins = {};
    Object.entries(K.state.binSlots || {}).forEach(([k, v]) => {
      if (k.startsWith(oldName + '|')) nextBins[newName + k.slice(oldName.length)] = v;
      else nextBins[k] = v;
    });
    K.state.binSlots = nextBins;

    if (K.state.periodLocks && Object.prototype.hasOwnProperty.call(K.state.periodLocks, oldName)) {
      K.state.periodLocks[newName] = K.state.periodLocks[oldName];
      delete K.state.periodLocks[oldName];
    }
    if (K.state.branchScope === oldName) K.state.branchScope = newName;
    if (K.state.tally?.audit?.branch === oldName) K.state.tally.audit.branch = newName;
  }

  // Cascade bank rename across payments, cashLedger, expenses, transfers & FT refs
  function cascadeBankRename(oldName, newName) {
    if (!oldName || !newName || oldName === newName) return;
    const fixPays = (arr) => (arr || []).forEach((r) => {
      (r.payments || []).forEach((p) => { if (p.method === oldName) p.method = newName; });
    });
    fixPays(K.state.salesLedger);
    fixPays(K.state.purchasesLedger);
    (K.state.cashLedger || []).forEach((t) => { if (t.bank === oldName) t.bank = newName; });
    (K.state.expensesLedger || []).forEach((e) => { if (e.bank === oldName) e.bank = newName; });
    (K.state.bankTransfers || []).forEach((bt) => {
      if (bt.fromBank === oldName) bt.fromBank = newName;
      if (bt.toBank === oldName) bt.toBank = newName;
    });
    (K.state.creditLedger || []).forEach((c) => { if (c.approvedBank === oldName) c.approvedBank = newName; });
    (K.state.ftRefs || []).forEach((f) => { if (f.bank === oldName) f.bank = newName; });
  }

  // ---------------------------------------------------------------------------
  // 1. Setup / Admin Main Router (Strict RBAC Guard)
  // ---------------------------------------------------------------------------
  function renderSetupPage(page, root) {
    if (!K.canAccessMainTab('setup:' + page)) {
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--rose);padding:24px;">${K.esc(K.t('hiddenVal'))}</div>`;
      return;
    }
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    if (page === 'items') { renderItemsPage(root, q, priv); return; }
    if (page === 'branches') { renderBranchesPage(root, q); return; }
    if (page === 'racks') { renderRacksPage(root, q); return; }
    if (page === 'banks') { renderBanksPage(root, q, priv); return; }
    if (page === 'suppliers') { renderSuppliersPage(root, q); return; }
    if (page === 'customers') { renderCustomersPage(root, q, priv); return; }
    if (page === 'expenses') { renderExpensesPage(root, q, priv); return; }
    if (page === 'users') { renderUsersPage(root, q, priv); return; }
    if (page === 'channels') { renderChannelsPage(root, q); return; }
    if (page === 'approvals') { renderApprovalsPage(root); return; }
    if (page === 'platform' && window.KoraPlatform) { KoraPlatform.renderPlatformHub(root); return; }
    if (page === 'market') { renderMarketPage(root, q); return; }
    if (page === 'erp') { renderErpPage(root, q); return; }
    if (page === 'nextgen') { renderNextGenPage(root, q); return; }
    if (page === 'backup') { renderBackupPage(root); return; }
    if (page === 'settings') { renderSettingsPage(root); return; }
    root.innerHTML = `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`;
  }

  // ---------------------------------------------------------------------------
  // 2. Catalog / Items CRUD + Smart Bulk Import (Skips Header Row)
  // ---------------------------------------------------------------------------
  function renderItemsPage(root, q, priv) {
    const br = K.state.branchScope;
    const list = K.state.inventory.slice()
      .filter((i) => !q || `${i.name} ${i.category || ''} ${i.sku || ''} ${i.zoneCode || ''}`.toLowerCase().includes(q))
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || K.compareItemsSmart(a.name, b.name, a.category || ''));

    root.innerHTML = `
      <div class="card-row">
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          <button type="button" class="btn teal sm" onclick="KoraAdmin.openItemModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newItem'))}</span></button>
          <button type="button" class="btn muted sm" onclick="KoraAdmin.openBulkImportModal()">${K.ico('download', 'ic-xs')}<span>${K.esc(K.t('bulkImport'))}</span></button>
        </div>
        <span class="pill">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${(() => { if (q !== lastItemsQuery) { lastItemsQuery = q; itemsPageLimit = 60; } return ''; })()}${list.slice(0, itemsPageLimit).map((i) => `
          <div class="card">
            <div class="card-row">
              <b>${K.esc(i.name)}</b>
              <span class="pill teal mono">${K.fmtNum(K.getItemStock(i, br))} ${K.esc(K.getUnitLabel(i))}</span>
            </div>
            <div class="muted-sm">${K.esc(i.category || '-')} · ${K.esc(i.sku || '-')} · ${K.esc(K.formatLoc(i))}${i.expiry ? ` · ${K.esc(K.fmtDateDisplay(i.expiry))}` : ''}</div>
            <div class="card-row muted-sm">
              ${K.hasPerm('sellPrice') ? `<span class="${priv}">${K.esc(K.t('unitPrice'))}: <b class="mono">${K.esc(K.fmtMoney(i.sellPrice))}</b></span>` : '<span></span>'}
              ${K.hasPerm('costPrice') ? `<span class="${priv}">${K.esc(K.t('costPrice'))}: <b class="mono">${K.fmtNum(i.landedCost)}</b></span>` : ''}
            </div>
            <div style="display:flex;gap:5px;flex-wrap:wrap;">
              <button type="button" class="btn muted sm" onclick="KoraAdmin.openItemModal('${K.escJs(i.id)}')">${K.ico('edit', 'ic-xs')}<span>${K.esc(K.t('edit'))}</span></button>
              ${(K.state.cfg.modCommercePro !== false && (K.hasPerm('sellPrice') || K.hasPerm('banks'))) ? `<button type="button" class="btn soft-teal sm" onclick="KoraCommerce.openPublishModal('${K.escJs(i.id)}')">${K.ico('market', 'ic-xs')}<span>${K.esc(K.L('አሳትም', 'Publish'))}</span></button>` : ''}
              ${K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delItem('${K.escJs(i.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
            </div>
          </div>`).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData')) : K.esc(K.t('noData'))}</div>`}
        ${list.length > itemsPageLimit ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraAdmin.loadMoreItems()">${K.esc(K.L(`ተጨማሪ አሳይ (${itemsPageLimit}/${list.length})`, `Load More (${itemsPageLimit}/${list.length})`))}</button>` : ''}
      </div>`;
  }

  function openItemModal(editId) {
    const it = editId ? K.state.inventory.find((x) => K.sameId(x.id, editId)) : null;
    const units = K.t('units'), styles = K.t('styles');
    const canCost = K.hasPerm('costPrice'), canSell = K.hasPerm('sellPrice'), canFloor = K.hasPerm('floorPrice');
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');

    K.ui?.openModal(it ? K.t('edit') : K.t('newItem'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('የዕቃ ስም', 'Item Name'))}</label>
        <input id="imName" class="inp sm" value="${K.esc(it?.name || '')}" oninput="Kora.onSmartDimInput(this)">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ምድብ', 'Category'))}</label><input id="imCat" class="inp sm" value="${K.esc(it?.category || '')}" placeholder="${K.esc(K.L('መደበኛ', 'General'))}"></div>
          <div><label class="lbl">SKU</label><input id="imSku" class="inp sm mono" value="${K.esc(it?.sku || ('KS-' + Math.floor(100 + Math.random() * 900)))}"></div>
        </div>
        <div class="grid-3">
          <div><label class="lbl">${K.esc(K.L('ዋና መለኪያ', 'Main Unit'))}</label><select id="imU" class="sel sm">${units.map((u, idx) => `<option value="${idx}" ${(it?.unitIdx ?? 0) === idx ? 'selected' : ''}>${K.esc(u)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.L('ንዑስ መለኪያ', 'Sub Unit'))}</label><select id="imSU" class="sel sm">${units.map((u, idx) => `<option value="${idx}" ${(it?.subUnitIdx ?? 0) === idx ? 'selected' : ''}>${K.esc(u)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.L('በ1 ጥቅል', 'Pack Size'))}</label><input id="imPack" type="number" min="1" class="inp sm mono" value="${it?.packSize || 1}"></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('አቀማመጥ', 'Style'))}</label><select id="imSty" class="sel sm">${styles.map((s, idx) => `<option value="${idx}" ${(it?.styleIdx ?? 0) === idx ? 'selected' : ''}>${K.esc(s)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.L('ቦታ / ዞን', 'Zone / Bin'))}</label><input id="imZone" class="inp sm mono" value="${K.esc(it?.zoneCode || 'A-01')}"></div>
        </div>
        ${(canCost || canFloor || canSell) ? `
          <div class="grid-3">
            ${canCost ? `<div><label class="lbl">${K.esc(K.t('costPrice'))}</label><input id="imCost" type="number" min="0" step="any" class="inp sm mono" value="${it?.landedCost ?? 0}"></div>` : '<div></div>'}
            ${canFloor ? `<div><label class="lbl">${K.esc(K.t('floorPrice'))}</label><input id="imFlr" type="number" min="0" step="any" class="inp sm mono" value="${it?.floorPrice ?? 0}"></div>` : '<div></div>'}
            ${canSell ? `<div><label class="lbl">${K.esc(K.t('unitPrice'))}</label><input id="imSell" type="number" min="0" step="any" class="inp sm mono" value="${it?.sellPrice ?? 0}"></div>` : '<div></div>'}
          </div>` : ''}
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የ1 ፍሬ ክብደት (ኪ.ግ)', 'Unit Weight (kg)'))}</label><input id="imWt" type="number" min="0" step="0.001" class="inp sm mono" value="${it?.unitWeightKg ?? 0}"></div>
          <div><label class="lbl">${K.esc(K.L('ማብቂያ ቀን', 'Expiry Date'))}</label><input id="imExp" type="date" class="inp sm" value="${K.esc(it?.expiry || '')}"></div>
        </div>
        ${!it ? `
          <div class="grid-2">
            <div><label class="lbl">${K.esc(K.t('mBranches'))}</label><select id="imBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === br ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select></div>
            <div><label class="lbl">${K.esc(K.L('መነሻ ክምችት', 'Opening Stock'))}</label><input id="imOpen" type="number" min="0" step="any" class="inp sm mono" value="0"></div>
          </div>` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveItem('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveItem(editId) {
    const name = K.formatSmartDim((document.getElementById('imName')?.value || '').trim());
    if (!name) return;
    const dup = K.state.inventory.find((x) => !K.sameId(x.id, editId) && x.name.toLowerCase() === name.toLowerCase());
    if (dup) { K.ui?.toast(K.L('ይህ የዕቃ ስም ቀድሞ ተመዝግቧል', 'Item name already exists'), 'err'); return; }

    const zone = (document.getElementById('imZone')?.value || 'A-01').trim().toUpperCase();
    const payload = {
      name,
      category: (document.getElementById('imCat')?.value || '').trim() || K.L('መደበኛ', 'General'),
      sku: (document.getElementById('imSku')?.value || '').trim(),
      unitIdx: Number(document.getElementById('imU')?.value || 0),
      subUnitIdx: Number(document.getElementById('imSU')?.value || 0),
      packSize: Math.max(1, Math.floor(Number(document.getElementById('imPack')?.value || 1))),
      styleIdx: Number(document.getElementById('imSty')?.value || 0),
      zoneCode: zone,
      unitWeightKg: Math.max(0, Number(document.getElementById('imWt')?.value || 0)),
      expiry: document.getElementById('imExp')?.value || ''
    };
    if (K.hasPerm('costPrice')) payload.landedCost = Math.max(0, Number(document.getElementById('imCost')?.value || 0));
    if (K.hasPerm('floorPrice')) payload.floorPrice = Math.max(0, Number(document.getElementById('imFlr')?.value || 0));
    if (K.hasPerm('sellPrice')) payload.sellPrice = Math.max(0, Number(document.getElementById('imSell')?.value || 0));

    if (editId) {
      const it = K.state.inventory.find((x) => K.sameId(x.id, editId));
      if (!it) return;
      Object.assign(it, payload);
      K.syncBinZoneOnItemEdit(it.id, zone, K.state.branchScope);
      K.logAudit('ITEM_EDIT', it.name, zone);
    } else {
      const br = document.getElementById('imBr')?.value || K.state.branches[0]?.name || '';
      const openQ = Math.max(0, Number(document.getElementById('imOpen')?.value || 0));
      const id = 'it_' + Date.now();
      const bs = {};
      if (br && openQ > 0) bs[br] = openQ;
      K.state.inventory.push({ id, landedCost: 0, floorPrice: 0, sellPrice: 0, piecesPerBundle: 1, ...payload, branchStock: bs });
      K.syncBinZoneOnItemEdit(id, zone, br);
      K.logAudit('ITEM_ADD', name, `${br}: ${openQ}`);
    }

    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function delItem(id) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const it = K.state.inventory.find((x) => K.sameId(x.id, id));
    if (!it) return;
    if (K.getReservedQty(it.id, 'all') > 0) {
      K.ui?.toast(K.L('ጭነት የሚጠብቅ ዕቃ መሰረዝ አይችልም', 'Cannot delete item with pending loads'), 'err');
      return;
    }
    K.ui?.verifyPin(true, () => {
      K.state.inventory = K.state.inventory.filter((x) => !K.sameId(x.id, id));
      Object.keys(K.state.binSlots).forEach((k) => {
        K.state.binSlots[k] = (K.state.binSlots[k] || []).filter((x) => !K.sameId(x, id));
        if (!K.state.binSlots[k].length) delete K.state.binSlots[k];
      });
      K.logAudit('ITEM_DELETE', it.name, '');
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function openBulkImportModal() {
    K.ui?.openModal(K.t('bulkImport'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.t('mBranches'))}</label>
        <select id="biBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
        <label class="lbl">${K.esc(K.L('ከሠንጠረዥ ኮፒ አድርገው ይለጥፉ (ምድብ፣ ዕቃ፣ ብዛት)', 'Paste rows (Category, Item, Qty)'))}</label>
        <textarea id="biTxt" class="txtarea" placeholder="ብረት, 20x20x1.5, 50&#10;ብረት, 30x30x1.5, 40"></textarea>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.runBulkImport()">${K.esc(K.t('add'))}</button>`);
  }

  function runBulkImport() {
    const raw = (document.getElementById('biTxt')?.value || '').trim();
    const br = document.getElementById('biBr')?.value || K.state.branches[0]?.name || '';
    if (!raw) return;
    let curCat = K.L('መደበኛ', 'General'), added = 0;
    const headerRe = /^(ምድብ|ካቴጎሪ|ዕቃ|ብዛት|category|item|name|qty|quantity|stock)$/i;

    raw.split(/\r?\n/).forEach((line, idx) => {
      const parts = (line.includes('\t') ? line.split('\t') : line.split(',')).map((s) => s.trim());
      const [c0 = '', c1 = '', c2 = ''] = parts;
      if (!c0) return;
      if (idx === 0 && (headerRe.test(c0) || headerRe.test(c1) || headerRe.test(c2))) return;

      let name = '', qty = 0;
      if (parts.length >= 3 && c2 !== '') { curCat = c0; name = K.formatSmartDim(c1); qty = Math.max(0, Number(c2.replace(/[^\d.]/g, '')) || 0); }
      else if (parts.length >= 2 && /^\d+(?:\.\d+)?$/.test(c1.replace(/,/g, ''))) { name = K.formatSmartDim(c0); qty = Math.max(0, Number(c1.replace(/,/g, '')) || 0); }
      else if (parts.length >= 2 && c1 !== '') { curCat = c0; name = K.formatSmartDim(c1); }
      else { curCat = c0; return; }
      if (!name || headerRe.test(name)) return;

      const ex = K.state.inventory.find((i) => i.name.toLowerCase() === name.toLowerCase());
      if (!ex) {
        const bs = {}; if (qty > 0 && br) bs[br] = qty;
        K.state.inventory.push({
          id: 'it_' + K.uuid(), sku: 'KS-' + Math.floor(100 + Math.random() * 900),
          name, category: curCat, unitIdx: 0, subUnitIdx: 0, packSize: 1, styleIdx: 1,
          zoneCode: 'A-01', landedCost: 0, floorPrice: 0, sellPrice: 0, expiry: '',
          unitWeightKg: 0, piecesPerBundle: 1, branchStock: bs
        });
        added++;
      } else if (qty > 0 && br) {
        if (!ex.branchStock) ex.branchStock = {};
        ex.branchStock[br] = K.round4(Number(ex.branchStock[br] || 0) + qty);
      }
    });

    K.logAudit('BULK_IMPORT', br, `+${added} items`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll();
    K.ui?.toast(`${added} ${K.L('አዳዲስ ዕቃዎች ገብተዋል', 'new items imported')}`, 'ok');
  }

  // ---------------------------------------------------------------------------
  // 3. Branches (Cascade Rename) + Period Locks + Racks CRUD
  // ---------------------------------------------------------------------------
  function renderBranchesPage(root, q) {
    const list = K.state.branches.filter((b) => !q || `${b.name} ${b.code}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row">
        <div style="display:flex;gap:5px;">
          <button type="button" class="btn teal sm" onclick="KoraAdmin.openBranchModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mBranches'))}</span></button>
          <button type="button" class="btn muted sm" onclick="Kora.ui.openSetup('racks')">${K.ico('map', 'ic-xs')}<span>${K.esc(K.t('rackMap'))}</span></button>
        </div>
        <span class="pill">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${list.map((b) => {
          const lk = K.state.periodLocks?.[b.name] || '';
          return `
            <div class="card">
              <div class="card-row"><b>${K.esc(b.name)}</b><span class="pill primary mono">${K.esc(b.code)}</span></div>
              <div class="muted-sm">${K.esc(K.L('ዝቅተኛ ገደብ', 'Low'))}: ${b.lowLimit} · ${K.esc(K.L('አስቸኳይ', 'Crit'))}: ${b.criticalLimit} · GPS: ${b.lat || '-'}, ${b.lng || '-'}</div>
              <div class="card-row">
                <span class="pill ${lk ? 'rose' : 'emerald'}">${lk ? `${K.esc(K.t('periodLock'))}: ${K.esc(K.fmtDateDisplay(lk))}` : K.esc(K.L('ክፍት ጊዜ', 'Open Period'))}</span>
                <div style="display:flex;gap:4px;">
                  ${K.isOwner() ? `<button type="button" class="btn muted sm" onclick="KoraAdmin.openPeriodLockModal('${K.escJs(b.name)}')">${K.ico('lock', 'ic-xs')}</button>` : ''}
                  <button type="button" class="btn muted sm" onclick="KoraAdmin.openBranchModal('${K.escJs(b.id)}')">${K.ico('edit', 'ic-xs')}</button>
                </div>
              </div>
            </div>`;
        }).join('')}
      </div>`;
  }

  function openBranchModal(editId) {
    if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const b = editId ? K.state.branches.find((x) => K.sameId(x.id, editId)) : null;
    K.ui?.openModal(b ? K.t('edit') : K.t('mBranches'), `
      <div class="sub-card">
        <div class="grid-2">
          <input id="brN" class="inp sm" value="${K.esc(b?.name || '')}" placeholder="${K.esc(K.L('የቅርንጫፍ ስም', 'Branch Name'))}">
          <input id="brC" class="inp sm mono" value="${K.esc(b?.code || '')}" placeholder="WH2 / BR2">
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ዝቅተኛ ገደብ', 'Low Limit'))}</label><input id="brLow" type="number" min="1" class="inp sm mono" value="${b?.lowLimit ?? 20}"></div>
          <div><label class="lbl">${K.esc(K.L('አስቸኳይ ገደብ', 'Critical Limit'))}</label><input id="brCrit" type="number" min="0" class="inp sm mono" value="${b?.criticalLimit ?? 5}"></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">GPS Lat</label><input id="brLat" type="number" step="0.0001" class="inp sm mono" value="${b?.lat ?? ''}" placeholder="8.9850"></div>
          <div><label class="lbl">GPS Lng</label><input id="brLng" type="number" step="0.0001" class="inp sm mono" value="${b?.lng ?? ''}" placeholder="38.7650"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveBranch('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveBranch(editId) {
    if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const name = (document.getElementById('brN')?.value || '').trim();
    const code = (document.getElementById('brC')?.value || '').trim().toUpperCase();
    if (!name || !code) return;
    const dup = K.state.branches.find((x) => !K.sameId(x.id, editId) && (x.code.toUpperCase() === code || x.name.toLowerCase() === name.toLowerCase()));
    if (dup) { K.ui?.toast(K.L('ይህ ቅርንጫፍ/ኮድ ቀድሞ አለ', 'Branch name or code exists'), 'err'); return; }
    const data = {
      name, code,
      lowLimit: Math.max(1, Number(document.getElementById('brLow')?.value || 20)),
      criticalLimit: Math.max(0, Number(document.getElementById('brCrit')?.value || 5)),
      lat: document.getElementById('brLat')?.value ? Number(document.getElementById('brLat').value) : null,
      lng: document.getElementById('brLng')?.value ? Number(document.getElementById('brLng').value) : null
    };
    if (editId) {
      const b = K.state.branches.find((x) => K.sameId(x.id, editId));
      if (b) {
        const oldName = b.name;
        Object.assign(b, data);
        if (oldName !== name) cascadeBranchRename(oldName, name);
      }
    } else {
      K.state.branches.push({ id: 'br_' + K.uuid(), type: 'branch', seq: 1, ...data });
    }
    K.logAudit('BRANCH_SAVE', code, name);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openPeriodLockModal(brName) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const cur = K.state.periodLocks?.[brName] || '';
    K.ui?.openModal(`${K.t('periodLock')} · ${brName}`, `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('እስከዚህ ቀን ድረስ ቆልፍ', 'Lock records up to date'))}</label>
        <input id="plDate" type="date" class="inp sm" value="${K.esc(cur || K.todayEatIso(-1))}">
      </div>`, `
      ${cur ? `<button type="button" class="btn danger" onclick="KoraAdmin.setPeriodLock('${K.escJs(brName)}','')">${K.esc(K.L('ክፈት', 'Unlock'))}</button>` : `<button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>`}
      <button type="button" class="btn teal" onclick="KoraAdmin.setPeriodLock('${K.escJs(brName)}',document.getElementById('plDate').value)">${K.esc(K.t('save'))}</button>`);
  }

  function setPeriodLock(brName, dateIso) {
    if (!K.isOwner()) return;
    if (!dateIso) delete K.state.periodLocks[brName];
    else K.state.periodLocks[brName] = dateIso;
    K.logAudit(dateIso ? 'PERIOD_LOCK' : 'PERIOD_UNLOCK', brName, dateIso || 'OPEN');
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderRacksPage(root, q) {
    const list = (K.state.racks || []).filter((r) => !q || `${r.name} ${r.code} ${r.branch}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row">
        <button type="button" class="btn teal sm" onclick="KoraAdmin.openRackModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ መደርደሪያ', 'Add Rack'))}</span></button>
        <span class="pill">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${list.map((r) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(r.name)}</b><span class="pill primary mono">${K.esc(r.code)} (${r.cols}×${r.rows})</span></div>
            <div class="muted-sm">${K.esc(r.branch)}</div>
            <div style="display:flex;gap:5px;">
              <button type="button" class="btn muted sm" onclick="KoraAdmin.openRackModal('${K.escJs(r.id)}')">${K.ico('edit', 'ic-xs')}</button>
              <button type="button" class="btn danger sm" onclick="KoraAdmin.delRack('${K.escJs(r.id)}')">${K.ico('trash', 'ic-xs')}</button>
            </div>
          </div>`).join('')}
      </div>`;
  }

  function openRackModal(editId) {
    const r = editId ? (K.state.racks || []).find((x) => K.sameId(x.id, editId)) : null;
    K.ui?.openModal(r ? K.t('edit') : K.t('rackMap'), `
      <div class="sub-card">
        <select id="rkBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === r?.branch ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
        <div class="grid-2">
          <input id="rkCode" class="inp sm mono" value="${K.esc(r?.code || '')}" placeholder="A / B / D">
          <input id="rkName" class="inp sm" value="${K.esc(r?.name || '')}" placeholder="${K.esc(K.L('መደርደሪያ D', 'Rack D'))}">
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('አምዶች', 'Cols'))}</label><input id="rkCols" type="number" min="1" max="12" class="inp sm mono" value="${r?.cols || 4}"></div>
          <div><label class="lbl">${K.esc(K.L('ረድፎች', 'Rows'))}</label><input id="rkRows" type="number" min="1" max="12" class="inp sm mono" value="${r?.rows || 4}"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveRack('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveRack(editId) {
    const branch = document.getElementById('rkBr')?.value || K.state.branches[0]?.name || '';
    const code = (document.getElementById('rkCode')?.value || '').trim().toUpperCase();
    const name = (document.getElementById('rkName')?.value || '').trim() || `Rack ${code}`;
    if (!code) return;
    const data = { branch, code, name, cols: Math.max(1, Math.min(12, Number(document.getElementById('rkCols')?.value || 4))), rows: Math.max(1, Math.min(12, Number(document.getElementById('rkRows')?.value || 4))) };
    if (editId) {
      const r = K.state.racks.find((x) => K.sameId(x.id, editId));
      if (r) Object.assign(r, data);
    } else {
      K.state.racks.push({ id: 'rk_' + K.uuid(), ...data });
    }
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function delRack(id) {
    if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const idx = (K.state.racks || []).findIndex((x) => K.sameId(x.id, id));
    if (idx < 0) return;
    const removed = K.state.racks.splice(idx, 1)[0];
    K.saveState(); K.ui?.renderView();
    K.ui?.toast(`${removed.name} — ${K.t('del')}`, 'warn', () => {
      K.state.racks.splice(idx, 0, removed);
      K.saveState(); K.ui?.renderView();
    });
  }

  // ---------------------------------------------------------------------------
  // 4. Banks (Cascade Rename), Suppliers, Customers, Expenses, Channels, Approvals
  // ---------------------------------------------------------------------------
  function renderBanksPage(root, q, priv) {
    const list = K.computeBankMetrics().filter((b) => !q || `${b.name} ${b.acc}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row">
        <div style="display:flex;gap:5px;">
          <button type="button" class="btn teal sm" onclick="KoraAdmin.openBankModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mBanks'))}</span></button>
          ${K.state.banks.length >= 2 && global.KoraTrade?.openBankTransferModal ? `<button type="button" class="btn muted sm" onclick="KoraTrade.openBankTransferModal()">⇄ ${K.esc(K.L('ዝውውር', 'Transfer'))}</button>` : ''}
        </div>
        <span class="pill">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${list.map((b) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(b.name)}</b><span class="pill ${b.isCash ? 'amber' : 'primary'}">${K.esc(b.isCash ? K.L('ካዝና', 'Cash') : K.L('ባንክ', 'Bank'))}</span></div>
            <div class="muted-sm mono">${K.esc(b.acc || '-')}</div>
            <div class="card-row"><b class="mono${priv}" style="color:var(--teal);">${K.esc(K.fmtMoney(b.ending))}</b><button type="button" class="btn muted sm" onclick="KoraAdmin.openBankModal('${K.escJs(b.id)}')">${K.ico('edit', 'ic-xs')}</button></div>
          </div>`).join('')}
      </div>`;
  }

  function openBankModal(editId) {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const b = editId ? K.state.banks.find((x) => K.sameId(x.id, editId)) : null;
    K.ui?.openModal(b ? K.t('edit') : K.t('mBanks'), `
      <div class="sub-card">
        <input id="bkN" class="inp sm" value="${K.esc(b?.name || '')}" placeholder="${K.esc(K.L('የባንክ / ካዝና ስም', 'Account Name'))}">
        <input id="bkA" class="inp sm mono" value="${K.esc(b?.acc || '')}" placeholder="${K.esc(K.L('ሂሳብ ቁጥር', 'Account No'))}">
        <input id="bkO" type="number" min="0" step="any" class="inp sm mono" value="${b?.opening ?? 0}" placeholder="${K.esc(K.L('መነሻ ሚዛን', 'Opening Balance'))}">
        <label class="chk-row"><input id="bkC" type="checkbox" ${b?.isCash ? 'checked' : ''}><span>${K.esc(K.L('ጥሬ ገንዘብ ካዝና ነው', 'Cash Drawer Account'))}</span></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveBank('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveBank(editId) {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const name = (document.getElementById('bkN')?.value || '').trim();
    if (!name) return;
    const dup = K.state.banks.find((x) => !K.sameId(x.id, editId) && x.name.toLowerCase() === name.toLowerCase());
    if (dup) { K.ui?.toast(K.L('ይህ ባንክ ቀድሞ አለ', 'Bank name exists'), 'err'); return; }
    const data = { name, acc: (document.getElementById('bkA')?.value || '-').trim(), opening: Math.max(0, Number(document.getElementById('bkO')?.value || 0)), isCash: Boolean(document.getElementById('bkC')?.checked) };
    if (editId) {
      const b = K.state.banks.find((x) => K.sameId(x.id, editId));
      if (b) {
        const oldName = b.name;
        Object.assign(b, data);
        if (oldName !== name) cascadeBankRename(oldName, name);
      }
    } else {
      K.state.banks.push({ id: 'bk_' + K.uuid(), ...data });
    }
    K.logAudit('BANK_SAVE', name, data.acc);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderSuppliersPage(root, q) {
    const list = (K.state.suppliers || []).filter((s) => !q || `${s.name} ${s.phone || ''} ${s.category || ''}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openSupplierModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mSuppliers'))}</span></button><span class="pill">${list.length}</span></div>
      <div class="cards-grid">
        ${list.map((s) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(s.name)}</b><span class="pill">${K.esc(s.category || '-')}</span></div>
            <div class="card-row muted-sm"><span class="mono">${K.esc(s.phone || '-')}</span><div style="display:flex;gap:4px;"><button type="button" class="btn muted sm" onclick="KoraAdmin.openSupplierModal('${K.escJs(s.id)}')">${K.ico('edit', 'ic-xs')}</button><button type="button" class="btn danger sm" onclick="KoraAdmin.delSupplier('${K.escJs(s.id)}')">${K.ico('trash', 'ic-xs')}</button></div></div>
          </div>`).join('')}
      </div>`;
  }

  function openSupplierModal(editId) {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('costPrice') && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const s = editId ? K.state.suppliers.find((x) => K.sameId(x.id, editId)) : null;
    K.ui?.openModal(s ? K.t('edit') : K.t('mSuppliers'), `
      <div class="sub-card">
        <input id="spN" class="inp sm" value="${K.esc(s?.name || '')}" placeholder="${K.esc(K.t('supplier'))}">
        <input id="spP" type="tel" class="inp sm mono" value="${K.esc(s?.phone || '')}" placeholder="09...">
        <input id="spC" class="inp sm" value="${K.esc(s?.category || '')}" placeholder="${K.esc(K.L('ምድብ', 'Category'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveSupplier('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveSupplier(editId) {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('costPrice') && !K.hasPerm('banks')) return;
    const name = (document.getElementById('spN')?.value || '').trim();
    if (!name) return;
    const data = { name, phone: (document.getElementById('spP')?.value || '').trim(), category: (document.getElementById('spC')?.value || '-').trim() };
    if (editId) { const s = K.state.suppliers.find((x) => K.sameId(x.id, editId)); if (s) Object.assign(s, data); }
    else K.state.suppliers.push({ id: 'sp_' + K.uuid(), ...data });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderCustomersPage(root, q, priv) {
    const list = (K.state.customers || []).filter((c) => !q || `${c.name} ${c.phone || ''}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openCustomerModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mCustomers'))}</span></button><span class="pill">${list.length}</span></div>
      <div class="cards-grid">
        ${list.map((c) => {
          const used = K.state.creditLedger.filter((x) => x.status !== 'void' && x.type === 'receivable' && x.party.toLowerCase() === c.name.toLowerCase()).reduce((a, x) => a + Math.max(0, x.total - x.paid), 0);
          return `
            <div class="card">
              <div class="card-row"><b>${K.esc(c.name)}</b><span class="pill ${used > 0 ? 'amber' : 'emerald'}${priv}">${K.esc(K.fmtMoney(used))}</span></div>
              <div class="muted-sm mono">${K.esc(c.phone || '-')} · ${K.esc(K.L('ገደብ', 'Limit'))}: ${K.esc(K.fmtMoney(c.creditLimit || 0))} (${c.creditDays || 14}d)</div>
              <div style="display:flex;gap:5px;"><button type="button" class="btn muted sm" onclick="KoraAdmin.openCustomerModal('${K.escJs(c.id)}')">${K.ico('edit', 'ic-xs')}</button><button type="button" class="btn danger sm" onclick="KoraAdmin.delCustomer('${K.escJs(c.id)}')">${K.ico('trash', 'ic-xs')}</button></div>
            </div>`;
        }).join('')}
      </div>`;
  }

  function openCustomerModal(editId) {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const c = editId ? K.state.customers.find((x) => K.sameId(x.id, editId)) : null;
    const cfHtml = typeof K.renderCustomFieldsHtml === 'function' ? K.renderCustomFieldsHtml('customer', c?.customFields || {}, 'cu_cf_') : '';
    K.ui?.openModal(c ? K.t('edit') : K.t('mCustomers'), `
      <div class="sub-card">
        <input id="cuN" class="inp sm" value="${K.esc(c?.name || '')}" placeholder="${K.esc(K.t('customer'))}">
        <input id="cuP" type="tel" class="inp sm mono" value="${K.esc(c?.phone || '')}" placeholder="09...">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የዱቤ ገደብ', 'Credit Limit'))}</label><input id="cuL" type="number" min="0" class="inp sm mono" value="${c?.creditLimit ?? 0}"></div>
          <div><label class="lbl">${K.esc(K.L('ቀናት', 'Days'))}</label><input id="cuD" type="number" min="1" class="inp sm mono" value="${c?.creditDays ?? 14}"></div>
        </div>
        ${cfHtml}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveCustomer('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveCustomer(editId) {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('banks')) return;
    const name = (document.getElementById('cuN')?.value || '').trim();
    if (!name) return;
    const customFields = typeof K.readCustomFields === 'function' ? K.readCustomFields('customer', 'cu_cf_') : {};
    const data = { name, phone: (document.getElementById('cuP')?.value || '').trim(), creditLimit: Math.max(0, Number(document.getElementById('cuL')?.value || 0)), creditDays: Math.max(1, Number(document.getElementById('cuD')?.value || 14)), customFields };
    if (editId) { const c = K.state.customers.find((x) => K.sameId(x.id, editId)); if (c) Object.assign(c, data); }
    else K.state.customers.push({ id: 'cu_' + K.uuid(), ...data });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderExpensesPage(root, q, priv) {
    const br = K.state.branchScope;
    const list = (K.state.expensesLedger || []).slice().reverse().filter((e) => (br === 'all' || !e.branch || e.branch === br) && (!q || `${e.title} ${e.bank || ''}`.toLowerCase().includes(q)));
    const tot = list.filter((e) => e.status !== 'void').reduce((a, e) => a + Number(e.amount || 0), 0);
    const canVoid = K.hasPerm('banks') && (K.isOwner() || K.hasPerm('editVoid'));
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn danger sm" onclick="KoraAdmin.openExpenseModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mExpenses'))}</span></button><span class="pill rose${priv}">${K.esc(K.fmtMoney(tot))}</span></div>
      <div class="cards-grid">
        ${list.map((e) => {
          const isV = e.status === 'void';
          return `
          <div class="card" style="${isV ? 'opacity:0.58;border-color:rgba(244,63,94,0.4);' : ''}">
            <div class="card-row">
              <b>${K.esc(e.title)}${isV ? ` <span class="pill rose">${K.esc(K.t('voidWord'))}</span>` : ''}</b>
              <b class="mono${priv}" style="color:var(--rose);${isV ? 'text-decoration:line-through;' : ''}">-${K.esc(K.fmtMoney(e.amount))}</b>
            </div>
            <div class="card-row muted-sm">
              <span>${K.esc(e.bank || '-')} · ${K.esc(e.branch || '-')} · ${K.esc(K.fmtDateDisplay(e.date))}</span>
              ${canVoid ? `<button type="button" class="btn sm ${isV ? 'soft-primary' : 'danger'}" onclick="KoraAdmin.toggleExpenseVoid('${K.escJs(e.id)}')">${K.esc(isV ? K.t('unvoidWord') : K.t('voidWord'))}</button>` : ''}
            </div>
          </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData')) : K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function toggleExpenseVoid(expId) {
    if (!K.hasPerm('banks') || (!K.isOwner() && !K.hasPerm('editVoid'))) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const e = (K.state.expensesLedger || []).find((x) => K.sameId(x.id, expId));
    if (!e) return;
    if (e.branch && K.isDateLocked(e.branch, e.date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const makeVoid = e.status !== 'void';
    K.ui?.verifyPin(!makeVoid, () => {
      e.status = makeVoid ? 'void' : 'valid';
      if (K.isUuid(e.id)) {
        K.api.enqueueCloudOp('rpc_toggle_expense_void', { p_expense_id: e.id, p_void: makeVoid }, null, `${makeVoid ? 'VOID' : 'RESTORE'} ${e.title}`);
      }
      K.logAudit(makeVoid ? 'VOID_EXPENSE' : 'RESTORE_EXPENSE', e.title, K.fmtMoney(e.amount));
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function openExpenseModal() {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    K.ui?.openModal(K.t('mExpenses'), `
      <div class="sub-card">
        <input id="exT" class="inp sm" placeholder="${K.esc(K.L('የወጪ ርዕስ', 'Expense Title'))}">
        <input id="exA" type="number" min="1" step="any" class="inp sm mono" placeholder="${K.esc(K.L('መጠን', 'Amount'))}">
        <div class="grid-2">
          <select id="exB" class="sel sm">${K.state.banks.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
          <select id="exBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === br ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn danger" onclick="KoraAdmin.saveExpense()">${K.esc(K.t('save'))}</button>`);
  }

  function saveExpense() {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const title = (document.getElementById('exT')?.value || '').trim();
    const amount = K.round2(Math.max(0, Number(document.getElementById('exA')?.value || 0)));
    if (!title || amount <= 0) return;
    const bank = document.getElementById('exB')?.value || K.state.banks[0]?.name || '';
    const branch = document.getElementById('exBr')?.value || '';
    const today = K.todayEatIso();
    if (branch && K.isDateLocked(branch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const expRec = { id: 'ex_' + K.uuid(), title, amount, bank, branch, status: 'valid', date: today, createdTs: Date.now() };
    K.state.expensesLedger.push(expRec);
    K.api.enqueueCloudOp('rpc_post_expense', {
      p_title: title, p_amount: amount,
      p_bank_id: K.getBankIdByName(bank), p_branch_id: K.getBranchIdByName(branch),
      p_idempotency_key: expRec.id
    }, null, `${K.t('mExpenses')}: ${title}`);
    K.logAudit('EXPENSE_ADD', title, `${K.fmtMoney(amount)} (${bank})`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 4B. Workforce & HR (Team + PIN, Shift Schedules, Leave Requests, Payroll)
  // ---------------------------------------------------------------------------
  function renderUsersPage(root, q, priv) {
    ensureHrState();
    const roles = K.t('roles');
    const canPay = K.isOwner() || K.hasPerm('banks');
    const tabs = [
      ['staff', K.L('ሰራተኞች', 'Team')],
      ['schedule', K.L('ስምሪት / ፈረቃ', 'Schedules')],
      ['leave', K.L('ፍቃድ', 'Leave')],
      ...(canPay ? [['payroll', K.L('ደመወዝ', 'Payroll')]] : [])
    ];
    if (hrSub === 'payroll' && !canPay) hrSub = 'staff';

    let body = '';
    if (hrSub === 'schedule') {
      const list = K.state.hr.schedules.filter((s) => !q || `${s.userName} ${s.branch} ${s.slot}`.toLowerCase().includes(q));
      body = `
        <div class="card-row">
          ${K.isOwner() ? `<button type="button" class="btn teal sm" onclick="KoraAdmin.openScheduleModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ስምሪት', 'Assign Shift'))}</span></button>` : '<span></span>'}
          <span class="pill">${list.length}</span>
        </div>
        <div class="cards-grid">
          ${list.map((s) => `
            <div class="card">
              <div class="card-row"><b>${K.esc(s.userName)}</b><span class="pill teal">${K.esc(s.slot)}</span></div>
              <div class="muted-sm">${K.esc(s.branch)} · ${K.esc(s.days || K.L('ሰኞ – ቅዳሜ', 'Mon – Sat'))}${s.note ? ` · ${K.esc(s.note)}` : ''}</div>
              ${K.isOwner() ? `<button type="button" class="btn danger sm" style="width:fit-content;" onclick="KoraAdmin.delSchedule('${K.escJs(s.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (hrSub === 'leave') {
      const me = K.curUser();
      const list = K.state.hr.leaves.filter((lv) => (K.isOwner() || K.hasPerm('approve') || K.sameId(lv.userId, me.id)) && (!q || `${lv.userName} ${lv.kind} ${lv.reason}`.toLowerCase().includes(q)));
      const stLbl = (st) => st === 'APPROVED' ? K.L('ጸድቋል', 'Approved') : (st === 'REJECTED' ? K.L('ውድቅ ሆኗል', 'Rejected') : K.L('በመጠባበቅ ላይ', 'Pending'));
      body = `
        <div class="card-row">
          <button type="button" class="btn teal sm" onclick="KoraAdmin.openLeaveModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('የፍቃድ ጥያቄ', 'Request Leave'))}</span></button>
          <span class="pill">${list.length}</span>
        </div>
        <div class="cards-grid">
          ${list.map((lv) => `
            <div class="card">
              <div class="card-row">
                <b>${K.esc(lv.userName)} · ${K.esc(lv.kind)}</b>
                <span class="pill ${lv.status === 'APPROVED' ? 'emerald' : (lv.status === 'REJECTED' ? 'rose' : 'amber')}">${K.esc(stLbl(lv.status))}</span>
              </div>
              <div class="muted-sm">${K.esc(K.fmtDateDisplay(lv.fromDate))} ➔ ${K.esc(K.fmtDateDisplay(lv.toDate))} (${lv.days} ${K.esc(K.L('ቀን', 'days'))})</div>
              ${lv.reason ? `<div class="muted-sm">${K.esc(lv.reason)}</div>` : ''}
              ${lv.status === 'PENDING' && (K.isOwner() || K.hasPerm('approve')) ? `
                <div style="display:flex;gap:5px;">
                  <button type="button" class="btn emerald sm" onclick="KoraAdmin.reviewLeave('${K.escJs(lv.id)}',true)">${K.esc(K.t('confirm'))}</button>
                  <button type="button" class="btn danger sm" onclick="KoraAdmin.reviewLeave('${K.escJs(lv.id)}',false)">${K.esc(K.t('cancel'))}</button>
                </div>` : ''}
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (hrSub === 'payroll' && canPay) {
      const monthPrefix = K.todayEatIso().slice(0, 7);
      body = `
        <div class="card-row">
          <button type="button" class="btn amber sm" onclick="KoraAdmin.openAdvanceModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ቅድመ-ክፍያ (Advance)', 'Salary Advance'))}</span></button>
          <span class="pill mono">${K.esc(monthPrefix)}</span>
        </div>
        <div class="cards-grid">
          ${K.state.users.map((u) => {
            const base = Number(u.salary || 0);
            const adv = K.state.hr.advances.filter((a) => K.sameId(a.userId, u.id) && !a.settled).reduce((s, a) => s + Number(a.amount || 0), 0);
            const comm = (K.state.commissions || []).filter((c) => !c.paid && c.agent.toLowerCase() === u.name.toLowerCase()).reduce((s, c) => s + Number(c.amount || 0), 0);
            const net = K.round2(Math.max(0, base + comm - adv));
            const paidThisMonth = K.state.hr.payrolls.some((p) => K.sameId(p.userId, u.id) && p.month === monthPrefix);
            return `
              <div class="card">
                <div class="card-row"><b>${K.esc(u.name)}</b><span class="pill ${paidThisMonth ? 'emerald' : 'primary'}">${K.esc(paidThisMonth ? K.L('ተከፍሏል', 'Paid') : (roles[u.roleKey] || u.roleKey))}</span></div>
                <div class="muted-sm${priv}">${K.esc(K.L('መደበኛ', 'Base'))}: ${K.fmtNum(base)} · ${K.esc(K.L('ኮሚሽን', 'Comm'))}: +${K.fmtNum(comm)} · ${K.esc(K.L('ቅድመ-ክፍያ', 'Adv'))}: -${K.fmtNum(adv)}</div>
                <div class="card-row">
                  <b class="mono${priv}" style="color:var(--teal);">${K.esc(K.L('የተጣራ', 'Net'))}: ${K.esc(K.fmtMoney(net))}</b>
                  ${!paidThisMonth && net > 0 ? `<button type="button" class="btn emerald sm" onclick="KoraAdmin.payStaffSalary('${K.escJs(u.id)}',${net})">${K.esc(K.L('ደመወዝ ክፈል', 'Pay Salary'))}</button>` : ''}
                </div>
              </div>`;
          }).join('')}
        </div>`;
    } else {
      const list = K.state.users.filter((u) => !q || `${u.name} ${u.roleKey} ${u.branch}`.toLowerCase().includes(q));
      body = `
        <div class="card-row">
          <div style="display:flex;gap:5px;">
            ${K.isOwner() ? `<button type="button" class="btn teal sm" onclick="KoraAdmin.openUserModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mUsers'))}</span></button>` : ''}
            <button type="button" class="btn primary sm" onclick="KoraAdmin.openChangePinModal()">${K.ico('key', 'ic-xs')}<span>${K.esc(K.t('mPin'))}</span></button>
          </div>
          <span class="pill">${list.length}</span>
        </div>
        <div class="cards-grid">
          ${list.map((u) => `
            <div class="card">
              <div class="card-row"><b>${K.esc(u.name)}</b><span class="pill ${u.roleKey === 'owner' ? 'teal' : 'primary'}">${K.esc(roles[u.roleKey] || u.roleKey)}</span></div>
              <div class="muted-sm">${K.esc(u.branch === 'all' ? K.t('allBranches') : u.branch)}${canPay && u.salary ? ` · <span class="mono${priv}">${K.esc(K.fmtMoney(u.salary))}</span>` : ''}</div>
              ${K.isOwner() ? `
                <div style="display:flex;gap:5px;">
                  <button type="button" class="btn muted sm" onclick="KoraAdmin.openUserModal('${K.escJs(u.id)}')">${K.ico('edit', 'ic-xs')}<span>${K.esc(K.t('edit'))}</span></button>
                  ${!K.sameId(u.id, K.state.activeUserId) && u.roleKey !== 'owner' ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delUser('${K.escJs(u.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
                </div>` : ''}
            </div>`).join('')}
        </div>`;
    }

    root.innerHTML = `<div class="chip-row">${tabs.map(([k, lbl]) => `<button type="button" class="f-chip ${hrSub === k ? 'on' : ''}" onclick="KoraAdmin.setHrSub('${k}')">${K.esc(lbl)}</button>`).join('')}</div>${body}`;
  }

  function openScheduleModal() {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    K.ui?.openModal(K.L('አዲስ የሰራተኛ ስምሪት', 'Assign Staff Shift'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.t('mUsers'))}</label>
        <select id="scUser" class="sel sm">${K.state.users.map((u) => `<option value="${K.esc(u.id)}">${K.esc(u.name)}</option>`).join('')}</select>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('mBranches'))}</label><select id="scBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.L('ፈረቃ', 'Shift'))}</label><select id="scSlot" class="sel sm"><option>${K.esc(K.L('ሙሉ ቀን (2:00–11:00)', 'Full Day'))}</option><option>${K.esc(K.L('ጠዋት (2:00–6:30)', 'Morning'))}</option><option>${K.esc(K.L('ከሰዓት (6:30–11:30)', 'Afternoon'))}</option><option>${K.esc(K.L('ምሽት / ጥበቃ', 'Night'))}</option></select></div>
        </div>
        <input id="scDays" class="inp sm" value="${K.esc(K.L('ሰኞ – ቅዳሜ', 'Mon – Sat'))}" placeholder="${K.esc(K.L('ቀናት', 'Work Days'))}">
        <input id="scNote" class="inp sm" placeholder="${K.esc(K.t('notePh'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveSchedule()">${K.esc(K.t('save'))}</button>`);
  }

  function saveSchedule() {
    if (!K.isOwner()) return;
    ensureHrState();
    const uid = document.getElementById('scUser')?.value || '';
    const u = K.state.users.find((x) => K.sameId(x.id, uid));
    if (!u) return;
    K.state.hr.schedules.unshift({
      id: 'sch_' + K.uuid(), userId: u.id, userName: u.name,
      branch: document.getElementById('scBr')?.value || K.state.branches[0]?.name || '',
      slot: document.getElementById('scSlot')?.value || '',
      days: (document.getElementById('scDays')?.value || '').trim(),
      note: (document.getElementById('scNote')?.value || '').trim()
    });
    K.logAudit('HR_SCHEDULE', u.name, document.getElementById('scSlot')?.value || '');
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openLeaveModal() {
    const today = K.todayEatIso();
    K.ui?.openModal(K.L('የፍቃድ ጥያቄ', 'Leave Request'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('የፍቃድ ዓይነት', 'Leave Type'))}</label>
        <select id="lvKind" class="sel sm">
          <option>${K.esc(K.L('የዓመት ፍቃድ', 'Annual Leave'))}</option>
          <option>${K.esc(K.L('የሕመም ፍቃድ', 'Sick Leave'))}</option>
          <option>${K.esc(K.L('አስቸኳይ / ቤተሰብ', 'Emergency Leave'))}</option>
        </select>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ከቀን', 'From'))}</label><input id="lvFrom" type="date" class="inp sm" value="${today}"></div>
          <div><label class="lbl">${K.esc(K.L('እስከ ቀን', 'To'))}</label><input id="lvTo" type="date" class="inp sm" value="${today}"></div>
        </div>
        <input id="lvRea" class="inp sm" placeholder="${K.esc(K.L('ምክንያት', 'Reason'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveLeave()">${K.esc(K.t('send'))}</button>`);
  }

  function saveLeave() {
    ensureHrState();
    const me = K.curUser();
    const fromDate = document.getElementById('lvFrom')?.value || K.todayEatIso();
    const toDate = document.getElementById('lvTo')?.value || fromDate;
    const days = Math.max(1, Math.round((new Date(toDate) - new Date(fromDate)) / 86400000) + 1);
    K.state.hr.leaves.unshift({
      id: 'lv_' + K.uuid(), userId: me.id, userName: me.name,
      kind: document.getElementById('lvKind')?.value || '',
      fromDate, toDate, days,
      reason: (document.getElementById('lvRea')?.value || '').trim(),
      status: K.isOwner() ? 'APPROVED' : 'PENDING', date: K.todayEatIso()
    });
    K.logAudit('HR_LEAVE_REQ', me.name, `${days}d`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function reviewLeave(id, approve) {
    if (!K.isOwner() && !K.hasPerm('approve')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    ensureHrState();
    const lv = K.state.hr.leaves.find((x) => K.sameId(x.id, id));
    if (!lv) return;
    lv.status = approve ? 'APPROVED' : 'REJECTED';
    K.logAudit(approve ? 'HR_LEAVE_OK' : 'HR_LEAVE_NO', lv.userName, `${lv.days}d`);
    K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openAdvanceModal() {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    K.ui?.openModal(K.L('የደመወዝ ቅድመ-ክፍያ', 'Salary Advance'), `
      <div class="sub-card">
        <select id="advUser" class="sel sm">${K.state.users.map((u) => `<option value="${K.esc(u.id)}">${K.esc(u.name)}</option>`).join('')}</select>
        <div class="grid-2">
          <input id="advAmt" type="number" min="1" step="any" class="inp sm mono" placeholder="${K.esc(K.L('መጠን', 'Amount'))}">
          <select id="advBank" class="sel sm">${K.state.banks.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn amber" onclick="KoraAdmin.saveAdvance()">${K.esc(K.t('save'))}</button>`);
  }

  function saveAdvance() {
    if (!K.hasPerm('banks')) return;
    ensureHrState();
    const uid = document.getElementById('advUser')?.value || '';
    const u = K.state.users.find((x) => K.sameId(x.id, uid));
    const amount = K.round2(Math.max(0, Number(document.getElementById('advAmt')?.value || 0)));
    const bank = document.getElementById('advBank')?.value || K.state.banks[0]?.name || '';
    if (!u || amount <= 0) return;
    const today = K.todayEatIso();
    const br = u.branch === 'all' ? (K.state.branches[0]?.name || '') : u.branch;
    if (br && K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    K.state.hr.advances.unshift({ id: 'adv_' + K.uuid(), userId: u.id, userName: u.name, amount, bank, settled: false, date: today });
    K.state.expensesLedger.push({
      id: 'ex_' + K.uuid(), title: `${K.L('ቅድመ-ክፍያ', 'Advance')}: ${u.name}`,
      amount, bank, branch: u.branch === 'all' ? (K.state.branches[0]?.name || '') : u.branch, date: today, createdTs: Date.now()
    });
    K.logAudit('HR_ADVANCE', u.name, K.fmtMoney(amount));
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function payStaffSalary(userId, netAmt) {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    ensureHrState();
    const u = K.state.users.find((x) => K.sameId(x.id, userId));
    const amt = K.round2(Math.max(0, Number(netAmt || 0)));
    if (!u || amt <= 0) return;
    const month = K.todayEatIso().slice(0, 7);
    if (K.state.hr.payrolls.some((p) => K.sameId(p.userId, u.id) && p.month === month)) return;
    const bank = K.state.banks[0]?.name || '';
    const today = K.todayEatIso();
    const br = u.branch === 'all' ? (K.state.branches[0]?.name || '') : u.branch;
    if (br && K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

    K.ui?.verifyPin(true, () => {
      K.state.hr.advances.forEach((a) => { if (K.sameId(a.userId, u.id) && !a.settled) a.settled = true; });
      (K.state.commissions || []).forEach((c) => { if (!c.paid && c.agent.toLowerCase() === u.name.toLowerCase()) c.paid = true; });
      K.state.hr.payrolls.unshift({ id: 'pay_' + K.uuid(), userId: u.id, userName: u.name, month, amount: amt, bank, date: today });
      K.state.expensesLedger.push({
        id: 'ex_' + K.uuid(), title: `${K.L('ደመወዝ', 'Salary')} (${month}): ${u.name}`,
        amount: amt, bank, branch: u.branch === 'all' ? (K.state.branches[0]?.name || '') : u.branch, date: today, createdTs: Date.now()
      });
      K.logAudit('HR_PAYROLL', u.name, `${month} · ${K.fmtMoney(amt)}`);
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function openUserModal(editId) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const u = editId ? K.state.users.find((x) => K.sameId(x.id, editId)) : null;
    const roles = K.t('roles');
    K.ui?.openModal(u ? K.t('edit') : K.t('mUsers'), `
      <div class="sub-card">
        <input id="uN" class="inp sm" value="${K.esc(u?.name || '')}" placeholder="${K.esc(K.L('ሙሉ ስም', 'Full Name'))}">
        <div class="grid-2">
          <select id="uR" class="sel sm">${Object.entries(roles).map(([k, lbl]) => `<option value="${k}" ${(u?.roleKey || 'warehouse') === k ? 'selected' : ''}>${K.esc(lbl)}</option>`).join('')}</select>
          <select id="uB" class="sel sm"><option value="all">${K.esc(K.t('allBranches'))}</option>${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${u?.branch === b.name ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('gatePin'))} (4–6)</label><input id="uPin" type="password" inputmode="numeric" maxlength="6" class="inp sm mono" value="" placeholder="${K.esc(u ? K.L('•••• (ለመቀየር ብቻ)', '•••• (keep)') : '1234')}"></div>
          <div><label class="lbl">${K.esc(K.L('ወርሃዊ ደመወዝ', 'Monthly Salary'))}</label><input id="uSal" type="number" min="0" class="inp sm mono" value="${u?.salary || 0}"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveUser('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveUser(editId) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const name = (document.getElementById('uN')?.value || '').trim();
    const roleKey = document.getElementById('uR')?.value || 'warehouse';
    const branch = document.getElementById('uB')?.value || 'all';
    const pin = (document.getElementById('uPin')?.value || '').trim();
    const salary = K.round2(Math.max(0, Number(document.getElementById('uSal')?.value || 0)));
    const pinRequired = !editId || pin !== '';
    if (!name || (pinRequired && !/^\d{4,6}$/.test(pin))) { K.ui?.toast(K.L('ስም እና 4-6 አሃዝ ፒን ያስገቡ', 'Enter name and 4-6 digit PIN'), 'err'); return; }
    if (pinRequired) {
      const dupPin = K.state.users.find((x) => !K.sameId(x.id, editId) && K.verifyUserPin(x, pin));
      if (dupPin) { K.ui?.toast(K.L('ይህ ፒን በሌላ ሰራተኛ ተይዟል', 'PIN already in use'), 'err'); return; }
    }

    const presets = {
      owner: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: true, pay: true, editVoid: true },
      accountant: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: false, pay: true, editVoid: false },
      sales: { sellPrice: true, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false },
      warehouse: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false },
      driver: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false }
    };
    if (editId) {
      const u = K.state.users.find((x) => K.sameId(x.id, editId));
      if (u) {
        Object.assign(u, { name, roleKey, branch, salary, perms: presets[roleKey] || presets.warehouse });
        if (pin) K.setUserPin(u, pin);
      }
    } else {
      const nu = { id: 'u_' + K.uuid(), name, roleKey, branch, pin: '', salary, perms: presets[roleKey] || presets.warehouse };
      K.setUserPin(nu, pin);
      K.state.users.push(nu);
    }
    K.logAudit('USER_SAVE', name, roleKey);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openChangePinModal() {
    K.ui?.openModal(K.t('mPin'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('የአሁኑ ፒን', 'Current PIN'))}</label>
        <input id="cpOld" type="password" inputmode="numeric" maxlength="6" class="inp sm mono">
        <label class="lbl">${K.esc(K.L('አዲሱ ፒን (4–6 አሃዝ)', 'New PIN (4–6 digits)'))}</label>
        <input id="cpNew" type="password" inputmode="numeric" maxlength="6" class="inp sm mono">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveChangePin()">${K.esc(K.t('save'))}</button>`);
  }

  async function saveChangePin() {
    const oldPin = (document.getElementById('cpOld')?.value || '').trim();
    const newPin = (document.getElementById('cpNew')?.value || '').trim();
    if (!/^\d{4,6}$/.test(newPin)) { K.ui?.toast(K.L('አዲሱ ፒን 4-6 አሃዝ መሆን አለበት', 'PIN must be 4-6 digits'), 'err'); return; }
    if (K.api.getToken() && navigator.onLine) {
      try {
        const res = await K.api.changePin(oldPin, newPin);
        if (!res?.success) { K.ui?.toast(res?.error || K.t('errPin'), 'err'); return; }
      } catch (e) { K.ui?.toast(String(e?.message || K.t('errPin')), 'err'); return; }
    } else {
      const me = K.curUser();
      if (!K.verifyUserPin(me, oldPin)) { K.ui?.toast(K.t('errPin'), 'err'); return; }
      if (K.state.users.some((x) => !K.sameId(x.id, me.id) && K.verifyUserPin(x, newPin))) { K.ui?.toast(K.L('ይህ ፒን ተይዟል', 'PIN already used'), 'err'); return; }
      K.setUserPin(me, newPin);
    }
    K.logAudit('PIN_CHANGED', K.curUser().name, '');
    K.saveState(); K.ui?.closeModal(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderChannelsPage(root, q) {
    const plats = ['Telegram', 'WhatsApp', 'Email', 'SMS', 'Webhook'];
    const list = (K.state.channels || []).filter((c) => !q || `${c.label} ${c.target}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openChannelModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mChannels'))}</span></button><span class="pill">${list.length}</span></div>
      <div class="cards-grid">
        ${list.map((c) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(c.label)}</b><span class="pill primary">${K.esc(plats[c.platformIdx || 0])}</span></div>
            <div class="muted-sm mono">${K.esc(c.target || '-')} · ${K.esc(c.tier)}</div>
            <div style="display:flex;gap:5px;">
              <button type="button" class="btn muted sm" onclick="KoraAdmin.openChannelModal('${K.escJs(c.id)}')">${K.ico('edit', 'ic-xs')}</button>
              <button type="button" class="btn danger sm" onclick="KoraAdmin.delChannel('${K.escJs(c.id)}')">${K.ico('trash', 'ic-xs')}</button>
            </div>
          </div>`).join('')}
      </div>`;
  }

  function openChannelModal(editId) {
    if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const c = editId ? K.state.channels.find((x) => K.sameId(x.id, editId)) : null;
    const plats = ['Telegram', 'WhatsApp', 'Email', 'SMS', 'Webhook'];
    K.ui?.openModal(c ? K.t('edit') : K.t('mChannels'), `
      <div class="sub-card">
        <input id="chL" class="inp sm" value="${K.esc(c?.label || '')}" placeholder="${K.esc(K.L('የቻናል ስም', 'Channel Label'))}">
        <div class="grid-2">
          <select id="chP" class="sel sm">${plats.map((p, i) => `<option value="${i}" ${(c?.platformIdx ?? 0) === i ? 'selected' : ''}>${p}</option>`).join('')}</select>
          <select id="chT" class="sel sm"><option value="QTY_ONLY" ${c?.tier === 'QTY_ONLY' ? 'selected' : ''}>${K.esc(K.L('ብዛት ብቻ', 'Qty Only'))}</option><option value="FULL_FINANCE" ${c?.tier === 'FULL_FINANCE' ? 'selected' : ''}>${K.esc(K.L('ሙሉ ፋይናንስ', 'Full Finance'))}</option></select>
        </div>
        <input id="chA" class="inp sm mono" value="${K.esc(c?.target || '')}" placeholder="Chat ID / Phone / Email / URL">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveChannel('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveChannel(editId) {
    if (!K.isOwner() && !K.hasPerm('banks')) return;
    const label = (document.getElementById('chL')?.value || '').trim();
    if (!label) return;
    const data = { label, platformIdx: Number(document.getElementById('chP')?.value || 0), tier: document.getElementById('chT')?.value || 'QTY_ONLY', target: (document.getElementById('chA')?.value || '').trim(), active: true };
    if (editId) { const c = K.state.channels.find((x) => K.sameId(x.id, editId)); if (c) Object.assign(c, data); }
    else K.state.channels.push({ id: 'ch_' + K.uuid(), ...data });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderApprovalsPage(root) {
    ensureHrState();
    const list = K.state.pendingApprovals || [];
    const pendLeaves = (K.state.hr.leaves || []).filter((l) => l.status === 'PENDING');
    root.innerHTML = `
      <div class="cards-grid">
        ${list.map((a) => `
          <div class="card" style="border-color:var(--primary);">
            <div class="card-row"><b>${K.esc(a.itemName)}</b><span class="pill ${a.diff >= 0 ? 'emerald' : 'rose'} mono">${a.diff >= 0 ? '+' : ''}${K.fmtNum(a.diff)}</span></div>
            <div class="muted-sm">${K.esc(a.branch)} · ${K.fmtNum(a.sysBal)} ➔ <b>${K.fmtNum(a.counted)}</b> · ${K.esc(a.requestedBy)} · ${K.esc(K.fmtDateDisplay(a.date))}</div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn emerald sm" onclick="KoraAdmin.reviewApproval('${K.escJs(a.id)}',true)">${K.esc(K.t('confirm'))}</button>
              <button type="button" class="btn danger sm" onclick="KoraAdmin.reviewApproval('${K.escJs(a.id)}',false)">${K.esc(K.t('cancel'))}</button>
            </div>
          </div>`).join('')}
        ${pendLeaves.map((lv) => `
          <div class="card" style="border-color:var(--amber);">
            <div class="card-row"><b>${K.esc(lv.userName)} · ${K.esc(lv.kind)}</b><span class="pill amber">${lv.days} ${K.esc(K.L('ቀን', 'd'))}</span></div>
            <div class="muted-sm">${K.esc(K.fmtDateDisplay(lv.fromDate))} ➔ ${K.esc(K.fmtDateDisplay(lv.toDate))}${lv.reason ? ` · ${K.esc(lv.reason)}` : ''}</div>
            <div style="display:flex;gap:6px;">
              <button type="button" class="btn emerald sm" onclick="KoraAdmin.reviewLeave('${K.escJs(lv.id)}',true)">${K.esc(K.t('confirm'))}</button>
              <button type="button" class="btn danger sm" onclick="KoraAdmin.reviewLeave('${K.escJs(lv.id)}',false)">${K.esc(K.t('cancel'))}</button>
            </div>
          </div>`).join('')}
        ${!list.length && !pendLeaves.length ? `<div class="card" style="text-align:center;color:var(--emerald);padding:20px;">${K.esc(K.t('noNotifs'))}</div>` : ''}
      </div>`;
  }

  function reviewApproval(id, approve) {
    if (!K.hasPerm('approve')) return;
    const a = (K.state.pendingApprovals || []).find((x) => K.sameId(x.id, id));
    if (!a) return;
    if (approve) {
      const it = K.state.inventory.find((x) => K.sameId(x.id, a.itemId));
      if (it) {
        const resQ = K.getReservedQty(it.id, a.branch);
        if (Number(a.counted) < resQ) { K.ui?.toast(`${K.t('errStock')} (${K.L('የተያዘ', 'Res')}:${K.fmtNum(resQ)})`, 'err'); return; }
        if (!it.branchStock) it.branchStock = {};
        const cur = K.getItemStock(it, a.branch);
        const diff = K.round4(Number(a.counted) - cur);
        it.branchStock[a.branch] = Number(a.counted);
        if (diff !== 0) {
          K.state.warehouseLedger.push({
            id: 'wl_' + K.uuid(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: a.branch,
            itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
            openBal: cur, inQty: diff > 0 ? diff : 0, outQty: diff < 0 ? Math.abs(diff) : 0, endBal: Number(a.counted),
            party: a.requestedBy, ref: K.t('sAudit'), date: K.todayEatIso()
          });
        }
      }
      K.logAudit('AUDIT_APPROVED', a.itemName, `${a.branch}: ${a.counted}`);
    } else {
      K.logAudit('AUDIT_REJECTED', a.itemName, a.branch);
    }
    K.state.pendingApprovals = K.state.pendingApprovals.filter((x) => !K.sameId(x.id, id));
    K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 5. Market 2.0 (First-Class Tab: All / Posted Ads / Catalog / Cart & RFQ)
  //    Strictly isolates internal costPrice/floorPrice; zero blast radius on error
  // ---------------------------------------------------------------------------
  function getMarketCartCount() {
    return getMarketCart().reduce((s, x) => s + Number(x.qty || 0), 0);
  }

  function renderMarket(sub, root) {
    if (!K.canAccessMainTab('market')) {
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--rose);padding:24px;">${K.esc(K.t('hiddenVal'))}</div>`;
      return;
    }
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    try {
      renderMarketPage(root, q, sub || 'all');
    } catch (err) {
      K.recordRuntimeError?.('market.render', err?.message || String(err));
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--amber);padding:20px;">${K.esc(K.L('የገበያ እይታ ጊዜያዊ ችግር አጋጥሞታል — ደግመው ይሞክሩ', 'Market view encountered a temporary error — please retry'))}</div>`;
    }
  }

  function renderMarketPage(root, q, sub = 'all') {
    const cartCnt = getMarketCartCount();
    const linePrice = (x) => (x.bulkPrice > 0 && x.qty >= x.bulkMin) ? x.bulkPrice : x.basePrice;

    if (sub === 'cart') {
      const cart = getMarketCart();
      const grand = K.round2(cart.reduce((s, x) => s + Number(x.qty || 0) * linePrice(x), 0));
      root.innerHTML = `
        <div class="card-row">
          <b>${K.esc(K.L('የገበያ ቅርጫት እና ፕሮፎርማ', 'Market Cart & RFQ'))}</b>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn muted sm" onclick="KoraTrade.openProformaCenter()">${K.ico('form', 'ic-xs')}<span>${K.esc(K.L('ፕሮፎርማዎች', 'Proformas'))}</span></button>
            ${cart.length ? `<button type="button" class="btn teal sm" onclick="KoraAdmin.cartToProforma()">➔ ${K.esc(K.L('ፕሮፎርማ ፍጠር', 'Create Proforma'))}</button>` : ''}
          </div>
        </div>
        <div class="card">
          ${cart.map((x, idx) => `
            <div class="card-row" style="padding:6px 0;border-bottom:1px dashed var(--border);">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(x.title)}</b>
                <div class="muted-sm mono">${K.esc(K.fmtMoney(linePrice(x)))} × ${K.fmtNum(x.qty)} ${K.esc(x.unit || '')} ${x.bulkPrice > 0 && x.qty >= x.bulkMin ? `<span style="color:var(--emerald);">(${K.esc(K.L('ጅምላ', 'Bulk'))})</span>` : ''}</div>
              </div>
              <div style="display:flex;align-items:center;gap:4px;">
                <input type="number" min="1" class="inp sm mono" style="width:66px;" value="${x.qty}" onchange="KoraAdmin.setCartQtyInline(${idx},this.value)">
                <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraAdmin.remCartItemInline(${idx})">${K.ico('close', 'ic-xs')}</button>
              </div>
            </div>`).join('') || (global.KoraUX ? global.KoraUX.emptyHtml(K.L('ቅርጫቱ ባዶ ነው', 'Cart is empty'), K.L('ከገበያ ዕቃዎችን ይጨምሩ', 'Add items from Market')) : `<div style="text-align:center;color:var(--muted);padding:20px;">${K.esc(K.t('noData'))}</div>`)}
          ${cart.length ? `
            <div class="card-row" style="padding-top:8px;">
              <b>${K.esc(K.L('ጠቅላላ ድምር', 'Total'))}</b>
              <b class="mono" style="color:var(--teal);font-size:15px;">${K.esc(K.fmtMoney(grand))}</b>
            </div>` : ''}
        </div>`;
      return;
    }

    const customAds = (K.state.marketAds || []).map((a) => ({ ...a, isCustom: true }));
    const autoAds = sub === 'ads' ? [] : K.state.inventory.map((it) => {
      const avail = K.getAvailableStock(it, 'all');
      const baseP = Number(it.sellPrice || 0);
      return {
        id: 'inv_' + it.id, itemId: it.id, isCustom: false, title: it.name, category: it.category || '-',
        price: baseP, bulkMin: 10, bulkPrice: baseP > 0 ? K.round2(baseP * 0.95) : 0,
        unit: K.getUnitLabel(it), stock: avail, seller: K.getOrgName(), phone: '', telegram: '', photoRef: ''
      };
    });
    const source = sub === 'ads' ? customAds : (sub === 'catalog' ? autoAds : [...customAds, ...autoAds]);
    const mCats = Array.from(new Set(source.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-'))).sort((a, b) => a.localeCompare(b));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && mCats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const all = source.filter((a) => (activeCat === 'ALL' || (a.category || '').trim() === activeCat) && (!q || `${a.title} ${a.category} ${a.seller}`.toLowerCase().includes(q)));

    root.innerHTML = `
      ${mCats.length > 1 ? `
        <div class="chip-row" role="tablist" aria-label="${K.esc(K.L('ምድቦች', 'Categories'))}">
          <button type="button" class="f-chip ${activeCat === 'ALL' ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('ALL')">${K.esc(K.L('ሁሉም', 'All'))}</button>
          ${mCats.map((c) => `<button type="button" class="f-chip ${activeCat === c ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('${K.escJs(c)}')">${K.esc(c)}</button>`).join('')}
        </div>` : ''}
      <div class="card-row">
        <button type="button" class="btn teal sm" onclick="KoraAdmin.openAdModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ማስታወቂያ', 'Post Ad'))}</span></button>
        <span class="pill">${all.length}</span>
      </div>
      <div class="cards-grid">
        ${(() => { const sig = `${sub}|${q}`; if (sig !== lastMarketFilterSig) { lastMarketFilterSig = sig; marketPageLimit = 48; } return ''; })()}${all.slice(0, marketPageLimit).map((a) => {
          const img = K.getSafeImgSrc(K.getAttachment(a.photoRef));
          return `
            <div class="card">
              ${img ? `<img src="${K.esc(img)}" loading="lazy" decoding="async" style="width:100%;height:120px;object-fit:cover;border-radius:12px;">` : ''}
              <div class="card-row"><b>${K.esc(a.title)}</b><span class="pill ${a.stock > 0 ? 'emerald' : 'rose'}">${a.stock > 0 ? K.fmtNum(a.stock) : '0'}</span></div>
              <div class="card-row"><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(a.price))} / ${K.esc(a.unit)}</b><span class="muted-sm">${K.esc(a.category)}</span></div>
              ${a.bulkPrice > 0 && a.bulkMin > 1 ? `<div class="muted-sm" style="color:var(--emerald);">${K.esc(K.L(`የጅምላ ዋጋ (${a.bulkMin}+): ${K.fmtMoney(a.bulkPrice)}`, `Bulk (${a.bulkMin}+): ${K.fmtMoney(a.bulkPrice)}`))}</div>` : ''}
              <div style="display:flex;gap:7px;margin-top:2px;">
                <button type="button" class="btn soft-primary sm" onclick="KoraAdmin.addToMarketCart('${K.escJs(a.id)}')">+ ${K.esc(K.L('ቅርጫት', 'Cart'))}</button>
                <button type="button" class="btn soft-teal sm" style="flex:1;" onclick="KoraAdmin.shareAdOrder('${K.escJs(a.id)}')">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('ትዕዛዝ ላክ', 'Order'))}</span></button>
                ${a.isCustom && K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delAd('${K.escJs(a.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
              </div>
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', `<button type="button" class="btn teal sm" onclick="KoraAdmin.openAdModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ማስታወቂያ', 'Post Ad'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
        ${all.length > marketPageLimit ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraAdmin.loadMoreMarket()">${K.esc(K.L(`ተጨማሪ አሳይ (${marketPageLimit}/${all.length})`, `Load More (${marketPageLimit}/${all.length})`))}</button>` : ''}
      </div>`;
  }

  function addToMarketCart(adId) {
    const custom = (K.state.marketAds || []).find((a) => K.sameId(a.id, adId));
    const inv = adId.startsWith('inv_') ? K.state.inventory.find((i) => K.sameId(i.id, adId.slice(4))) : null;
    const title = custom?.title || inv?.name || '';
    if (!title) return;
    const basePrice = Number(custom?.price ?? inv?.sellPrice ?? 0);
    const bulkMin = Number(custom?.bulkMin || 10);
    const bulkPrice = Number(custom?.bulkPrice || (basePrice > 0 ? K.round2(basePrice * 0.95) : 0));
    const unit = custom?.unit || (inv ? K.getUnitLabel(inv) : K.t('units')[0]);
    const cart = getMarketCart();
    const ex = cart.find((x) => x.id === adId);
    if (ex) ex.qty += 1;
    else cart.push({ id: adId, itemId: inv ? inv.id : '', title, basePrice, bulkMin, bulkPrice, qty: 1, unit });
    K.saveState();
    K.vib(14); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView();
    K.ui?.toast(`${title} +1`, 'ok');
  }

  function openMarketCart() {
    const cart = getMarketCart();
    const linePrice = (x) => (x.bulkPrice > 0 && x.qty >= x.bulkMin) ? x.bulkPrice : x.basePrice;
    const grand = K.round2(cart.reduce((s, x) => s + Number(x.qty || 0) * linePrice(x), 0));
    K.ui?.openModal(K.L('የገበያ ቅርጫት እና የዋጋ ጥያቄ (ፕሮፎርማ)', 'Market Cart & RFQ'), `
      <div class="sub-card">
        ${cart.map((x, idx) => `
          <div class="card-row" style="padding:5px 0;border-bottom:1px dashed var(--border);">
            <div style="min-width:0;flex:1;">
              <b>${K.esc(x.title)}</b>
              <div class="muted-sm mono">${K.esc(K.fmtMoney(linePrice(x)))} × ${x.qty} ${x.bulkPrice > 0 && x.qty >= x.bulkMin ? `<span style="color:var(--emerald);">(${K.esc(K.L('ጅምላ', 'Bulk'))})</span>` : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:4px;">
              <input type="number" min="1" class="inp sm mono" style="width:62px;" value="${x.qty}" onchange="KoraAdmin.setCartQty(${idx},this.value)">
              <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraAdmin.remCartItem(${idx})">${K.ico('close', 'ic-xs')}</button>
            </div>
          </div>`).join('') || `<div style="text-align:center;color:var(--muted);padding:16px;">${K.esc(K.t('noData'))}</div>`}
        ${cart.length ? `<div class="card-row" style="padding-top:6px;"><b>${K.esc(K.L('ጠቅላላ', 'Total'))}</b><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(grand))}</b></div>` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>
      ${cart.length ? `<button type="button" class="btn teal" onclick="KoraAdmin.cartToProforma()">➔ ${K.esc(K.L('ወደ ፕሮፎርማ ቀይር', 'Create Proforma'))}</button>` : `<button type="button" class="btn teal" disabled>${K.esc(K.t('confirm'))}</button>`}`);
  }

  function cartToProforma() {
    const cart = getMarketCart();
    if (!cart.length) return;
    const linePrice = (x) => (x.bulkPrice > 0 && x.qty >= x.bulkMin) ? x.bulkPrice : x.basePrice;
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const qtnNo = K.nextDocSeq('QTN');
    const lines = cart.map((x) => {
      const p = linePrice(x);
      return {
        itemId: x.itemId || (K.state.inventory[0]?.id || ''), itemName: x.title, branch: br,
        qty: Number(x.qty || 1), unitFactor: 1, unitLabel: x.unit, price: p, total: K.round2(Number(x.qty || 1) * p)
      };
    });
    const grand = K.round2(lines.reduce((s, l) => s + l.total, 0));
    K.state.quotations.unshift({
      id: 'qtn_' + K.uuid(), qtnNo, customer: K.L('የገበያ ደንበኛ', 'Market Buyer'),
      note: K.L('ከኮራ ገበያ ቅርጫት የተፈጠረ', 'Created from Kora Market Cart'),
      lines, subtotal: grand, vatAmt: 0, grandTotal: grand,
      converted: false, date: K.todayEatIso(), by: K.curUser().name
    });
    K.state.marketCart = [];
    K.logAudit('MARKET_RFQ', qtnNo, K.fmtMoney(grand));
    K.saveState(); K.ui?.closeModal(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView();
    K.ui?.toast(`${qtnNo} — ${K.t('savedOk')}`, 'ok');
    global.KoraTrade?.openProformaCenter?.();
  }

  function openAdModal() {
    adPhotoDraft = '';
    K.ui?.openModal(K.L('አዲስ የገበያ ማስታወቂያ', 'Post Market Ad'), `
      <div class="sub-card">
        <input id="adT" class="inp sm" placeholder="${K.esc(K.L('የምርት ስም', 'Product Title'))}">
        <div class="grid-2">
          <input id="adP" type="number" min="0" class="inp sm mono" placeholder="${K.esc(K.t('unitPrice'))}">
          <input id="adS" type="number" min="1" class="inp sm mono" value="10" placeholder="${K.esc(K.t('qty'))}">
        </div>
        <div class="grid-2">
          <input id="adBM" type="number" min="2" class="inp sm mono" placeholder="${K.esc(K.L('ዝቅተኛ ጅምላ ብዛት', 'Bulk Min Qty'))}">
          <input id="adBP" type="number" min="0" class="inp sm mono" placeholder="${K.esc(K.L('የጅምላ ዋጋ', 'Bulk Price'))}">
        </div>
        <div class="grid-2">
          <input id="adPh" type="tel" class="inp sm mono" placeholder="09...">
          <input id="adTg" class="inp sm" placeholder="@username">
        </div>
        <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('ፎቶ ጨምር', 'Add Photo'))}</span><input type="file" accept="image/*" style="display:none;" onchange="KoraAdmin.onAdPhoto(this)"></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveAd()">${K.esc(K.t('save'))}</button>`);
  }

  function saveAd() {
    const title = (document.getElementById('adT')?.value || '').trim();
    if (!title) return;
    K.state.marketAds.unshift({
      id: 'ad_' + K.uuid(), title, category: K.L('ገበያ', 'Market'),
      price: Math.max(0, Number(document.getElementById('adP')?.value || 0)),
      bulkMin: Math.max(0, Number(document.getElementById('adBM')?.value || 0)),
      bulkPrice: Math.max(0, Number(document.getElementById('adBP')?.value || 0)),
      stock: Math.max(0, Number(document.getElementById('adS')?.value || 1)),
      unit: K.t('units')[0], seller: K.getOrgName(),
      phone: (document.getElementById('adPh')?.value || '').trim(),
      telegram: normalizeTgHandle(document.getElementById('adTg')?.value || ''),
      photoRef: K.storeAttachment(adPhotoDraft)
    });
    adPhotoDraft = '';
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function shareAdOrder(adId) {
    const custom = (K.state.marketAds || []).find((a) => K.sameId(a.id, adId));
    const inv = adId.startsWith('inv_') ? K.state.inventory.find((i) => K.sameId(i.id, adId.slice(4))) : null;
    const title = custom?.title || inv?.name || '';
    const price = custom?.price ?? inv?.sellPrice ?? 0;
    const msg = `${K.getOrgName()} — ${title} (${K.fmtMoney(price)})`;
    const phone = normalizeEthPhone(custom?.phone || '');
    const tg = normalizeTgHandle(custom?.telegram || '');

    if (phone) { window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer'); return; }
    if (tg) {
      navigator.clipboard?.writeText(msg).catch(() => {});
      K.ui?.toast(K.L('መልዕክቱ ኮፒ ተደርጓል — ቴሌግራም ላይ ይለጥፉ', 'Message copied — paste in Telegram'), 'ok');
      window.open(`https://t.me/${encodeURIComponent(tg)}`, '_blank', 'noopener,noreferrer');
      return;
    }
    if (navigator.share) { navigator.share({ text: msg }).catch(() => {}); return; }
    navigator.clipboard?.writeText(msg).then(() => K.ui?.toast(K.t('copy') + ' ✓', 'ok')).catch(() => K.ui?.toast(msg));
  }

  // ---------------------------------------------------------------------------
  // 6. ERP Control Hub (FT CRUD, Branch-Scoped Pad Gaps, Damage, Dual-PIN Handover, Audit)
  // ---------------------------------------------------------------------------
  function renderErpPage(root, q) {
    const tabs = [['ft', 'FT'], ['pad', K.L('ፓድ ኦዲት', 'Pad Audit')], ['damage', K.L('ጉዳት', 'Damage')], ['handover', K.L('ርክክብ', 'Handover')], ['audit', K.L('ኦዲት', 'Audit Log')]];
    let body = '';

    if (erpSub === 'ft') {
      const list = (K.state.ftRefs || []).filter((x) => !q || `${x.refNo} ${x.party} ${x.bank}`.toLowerCase().includes(q));
      body = `
        <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openFtModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('FT አረጋግጥ', 'Verify FT'))}</span></button><span class="pill">${list.length}</span></div>
        <div class="cards-grid">
          ${list.map((x) => `
            <div class="card">
              <div class="card-row"><b class="mono" style="color:var(--teal);">${K.esc(x.refNo)}</b><span class="pill primary">${K.esc(x.bank)}</span></div>
              <div class="card-row"><span>${K.esc(x.party || '-')}</span><b class="mono">${K.esc(K.fmtMoney(x.amount))}</b></div>
              <div class="card-row muted-sm"><span>${K.esc(K.fmtDateDisplay(x.date))} · ${K.esc(x.by || '')}</span>${K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delFt('${K.escJs(x.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}</div>
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (erpSub === 'pad') {
      const br = K.state.branchScope;
      const byBr = {};
      (K.state.warehouseLedger || []).forEach((r) => {
        if (br !== 'all' && r.branch !== br) return;
        const n = K.docNumInt(r.docNo);
        if (n <= 0) return;
        const k = r.branch || '-';
        if (!byBr[k]) byBr[k] = new Set();
        byBr[k].add(n);
      });
      (K.state.padVoids || []).forEach((v) => {
        const n = K.docNumInt(v.padNo);
        if (n > 0 && byBr[v.branch || '-']) byBr[v.branch || '-'].add(n);
      });

      const gapCards = Object.entries(byBr).map(([bName, numSet]) => {
        const sorted = Array.from(numSet).sort((a, b) => a - b);
        const recent = sorted.slice(-150);
        const missing = [];
        for (let i = 1; i < recent.length; i++) {
          const diff = recent[i] - recent[i - 1];
          if (diff > 1 && diff <= 30) {
            for (let m = recent[i - 1] + 1; m < recent[i]; m++) missing.push(m);
          }
        }
        return `
          <div class="card">
            <div class="card-row"><b>${K.esc(bName)}</b><span class="pill ${missing.length ? 'rose' : 'emerald'}">${missing.length ? `${missing.length} ${K.esc(K.L('የዘለሉ', 'Gaps'))}` : 'OK ✓'}</span></div>
            <div class="muted-sm mono">${missing.length ? missing.slice(0, 25).join(', ') : K.esc(K.L('ምንም የዘለለ ቁጥር የለም', 'No missing pad numbers'))}</div>
          </div>`;
      }).join('');
      body = gapCards || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`;
    } else if (erpSub === 'damage') {
      const list = (K.state.damagedStock || []).filter((d) => !q || `${d.itemName} ${d.reason}`.toLowerCase().includes(q));
      body = `
        <div class="card-row"><button type="button" class="btn danger sm" onclick="KoraAdmin.openDamageModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ጉዳት መዝግብ', 'Log Damage'))}</span></button><span class="pill">${list.length}</span></div>
        <div class="cards-grid">
          ${list.map((d) => `<div class="card"><div class="card-row"><b>${K.esc(d.itemName)}</b><span class="pill rose mono">-${K.fmtNum(d.qty)}</span></div><div class="muted-sm">${K.esc(d.branch)} · ${K.esc(d.reason)} · ${K.esc(K.fmtDateDisplay(d.date))}</div></div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (erpSub === 'handover') {
      body = `
        <div class="card-row"><button type="button" class="btn primary sm" onclick="KoraAdmin.openHandoverModal()">${K.ico('key', 'ic-xs')}<span>${K.esc(K.L('ባለ 2 PIN ርክክብ', 'Dual-PIN Handover'))}</span></button><span class="pill">${(K.state.handovers || []).length}</span></div>
        <div class="cards-grid">
          ${(K.state.handovers || []).slice(0, 20).map((h) => `<div class="card"><div class="card-row"><b>${K.esc(h.from)} ➔ ${K.esc(h.to)}</b><span class="pill emerald">${K.esc(h.branch)}</span></div><div class="muted-sm">${K.esc(K.fmtDateDisplay(h.date))} · +${K.fmtNum(h.inQty)} / -${K.fmtNum(h.outQty)}</div></div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else {
      const logs = (K.state.auditLogs || []).filter((l) => !q || `${l.action} ${l.ref} ${l.details} ${l.actor}`.toLowerCase().includes(q)).slice(0, 80);
      const errs = K.state.runtimeErrors || [];
      body = `
        ${K.isOwner() && errs.length ? `
          <div class="card" style="border-color:var(--rose);">
            <div class="card-row">
              <b style="color:var(--rose);">${K.esc(K.L('የሲስተም ስህተት ምዝገባ', 'Runtime Error Telemetry'))} (${errs.length})</b>
              <button type="button" class="btn muted sm" onclick="Kora.state.runtimeErrors=[];Kora.saveState(true);Kora.ui.renderView();">${K.esc(K.t('clear'))}</button>
            </div>
            ${errs.slice(0, 5).map((e) => `<div class="muted-sm mono" style="word-break:break-word;">[${K.esc(e.time)}] ${K.esc(e.source)}: ${K.esc(e.message)}</div>`).join('')}
          </div>` : ''}
        <div class="cards-grid">
          ${logs.map((l) => `<div class="card"><div class="card-row"><b class="mono" style="color:var(--teal);">${K.esc(l.action)}</b><span class="muted-sm">${K.esc(K.fmtDateDisplay(l.date))} ${K.esc(l.time || '')}</span></div><div><b>${K.esc(l.ref)}</b> — ${K.esc(l.details)}</div><div class="muted-sm">${K.esc(l.actor)}</div></div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    }

    root.innerHTML = `<div class="chip-row">${tabs.map(([k, lbl]) => `<button type="button" class="f-chip ${erpSub === k ? 'on' : ''}" onclick="KoraAdmin.setErpSub('${k}')">${K.esc(lbl)}</button>`).join('')}</div>${body}`;
  }

  function openFtModal() {
    ftPhotoDraft = '';
    K.ui?.openModal(K.L('የFT / ቴሌብር ደረሰኝ ማረጋገጫ', 'Verify FT / Bank Ref'), `
      <div class="sub-card">
        <input id="ftRef" class="inp sm mono" placeholder="FT260123456">
        <div class="grid-2">
          <select id="ftBk" class="sel sm">${K.state.banks.map((b) => `<option value="${K.esc(b.name)}">${K.esc(b.name)}</option>`).join('')}</select>
          <input id="ftAmt" type="number" min="1" step="any" class="inp sm mono" placeholder="${K.esc(K.L('መጠን', 'Amount'))}">
        </div>
        <input id="ftParty" class="inp sm" placeholder="${K.esc(K.t('customer'))}">
        <label class="btn muted sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('የደረሰኝ ፎቶ', 'Receipt Photo'))}</span><input type="file" accept="image/*" style="display:none;" onchange="KoraAdmin.onFtPhoto(this)"></label>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveFt()">${K.esc(K.t('save'))}</button>`);
  }

  function saveFt() {
    const refNo = (document.getElementById('ftRef')?.value || '').trim().toUpperCase();
    const amount = K.round2(Math.max(0, Number(document.getElementById('ftAmt')?.value || 0)));
    if (!refNo || amount <= 0) return;
    const dup = (K.state.ftRefs || []).some((x) => x.refNo.toUpperCase() === refNo) || (K.state.creditLedger || []).some((x) => String(x.ftRef || '').toUpperCase() === refNo);
    if (dup) { K.ui?.toast(K.t('errDupFt'), 'err'); return; }
    K.state.ftRefs.unshift({
      id: 'ft_' + K.uuid(), refNo, bank: document.getElementById('ftBk')?.value || '',
      amount, party: (document.getElementById('ftParty')?.value || '-').trim(),
      photoRef: K.storeAttachment(ftPhotoDraft), date: K.todayEatIso(), by: K.curUser().name
    });
    ftPhotoDraft = '';
    K.logAudit('FT_VERIFIED', refNo, K.fmtMoney(amount));
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openDamageModal() {
    dmgPhotoDraft = '';
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    K.ui?.openModal(K.L('የተበላሸ ዕቃ መዝግብ', 'Log Damaged Stock'), `
      <div class="sub-card">
        <select id="dmIt" class="sel sm">${K.state.inventory.map((i) => `<option value="${K.esc(i.id)}">${K.esc(i.name)} (${K.fmtNum(K.getAvailableStock(i, br))})</option>`).join('')}</select>
        <div class="grid-2">
          <select id="dmBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === br ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
          <input id="dmQty" type="number" min="0.01" step="any" class="inp sm mono" value="1" placeholder="${K.esc(K.t('qty'))}">
        </div>
        <input id="dmRea" class="inp sm" placeholder="${K.esc(K.L('ምክንያት', 'Reason'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn danger" onclick="KoraAdmin.saveDamage()">${K.esc(K.t('save'))}</button>`);
  }

  function saveDamage() {
    const itemId = document.getElementById('dmIt')?.value || '';
    const br = document.getElementById('dmBr')?.value || '';
    const qty = K.round4(Math.max(0, Number(document.getElementById('dmQty')?.value || 0)));
    const reason = (document.getElementById('dmRea')?.value || K.L('ጉዳት', 'Damaged')).trim();
    const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
    if (!it || qty <= 0) return;
    if (K.getAvailableStock(it, br) < qty) { K.ui?.toast(K.t('errStock'), 'err'); return; }
    const today = K.todayEatIso();
    if (K.isDateLocked(br, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }

    if (!it.branchStock) it.branchStock = {};
    const openBal = K.getItemStock(it, br);
    const endBal = K.round4(Math.max(0, openBal - qty));
    it.branchStock[br] = endBal;
    K.state.warehouseLedger.push({
      id: 'wl_' + K.uuid(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: br,
      itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
      openBal, inQty: 0, outQty: qty, endBal, party: K.curUser().name, ref: reason, date: today
    });
    K.state.damagedStock.unshift({ id: 'dm_' + K.uuid(), itemId: it.id, itemName: it.name, branch: br, qty, reason, date: today });
    K.logAudit('DAMAGED_STOCK', it.name, `${br} -${qty} (${reason})`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openHandoverModal() {
    if (K.state.users.length < 2) { K.ui?.toast(K.L('ቢያንስ 2 ሰራተኞች ያስፈልጋሉ', 'Need at least 2 staff users'), 'warn'); return; }
    const u0 = K.state.users[0], u1 = K.state.users[1];
    K.ui?.openModal(K.L('ባለ 2 PIN የፈረቃ ርክክብ', 'Dual-PIN Shift Handover'), `
      <div class="sub-card">
        <div class="grid-2">
          <select id="hoFrom" class="sel sm">${K.state.users.map((u) => `<option value="${K.esc(u.id)}" ${K.sameId(u.id, u0.id) ? 'selected' : ''}>${K.esc(u.name)}</option>`).join('')}</select>
          <input id="hoPin1" type="password" inputmode="numeric" maxlength="6" class="inp sm mono" placeholder="PIN 1">
        </div>
        <div class="grid-2">
          <select id="hoTo" class="sel sm">${K.state.users.map((u) => `<option value="${K.esc(u.id)}" ${K.sameId(u.id, u1.id) ? 'selected' : ''}>${K.esc(u.name)}</option>`).join('')}</select>
          <input id="hoPin2" type="password" inputmode="numeric" maxlength="6" class="inp sm mono" placeholder="PIN 2">
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.confirmHandover()">${K.esc(K.t('confirm'))}</button>`);
  }

  function confirmHandover() {
    const id1 = document.getElementById('hoFrom')?.value, id2 = document.getElementById('hoTo')?.value;
    const p1 = (document.getElementById('hoPin1')?.value || '').trim(), p2 = (document.getElementById('hoPin2')?.value || '').trim();
    if (K.sameId(id1, id2)) { K.ui?.toast(K.L('ሁለት የተለያዩ ሰራተኞች ይምረጡ', 'Select two different staff'), 'err'); return; }
    const u1 = K.state.users.find((x) => K.sameId(x.id, id1)), u2 = K.state.users.find((x) => K.sameId(x.id, id2));
    if (!u1 || !u2 || !K.verifyUserPin(u1, p1) || !K.verifyUserPin(u2, p2)) {
      K.ui?.toast(K.t('errPin'), 'err'); return;
    }
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const today = K.todayEatIso();
    let inQ = 0, outQ = 0;
    K.state.warehouseLedger.forEach((r) => {
      if (r.status === 'valid' && r.date === today && r.branch === br) { inQ += Number(r.inQty || 0); outQ += Number(r.outQty || 0); }
    });
    K.state.handovers.unshift({ id: 'ho_' + K.uuid(), from: u1.name, to: u2.name, branch: br, inQty: K.round4(inQ), outQty: K.round4(outQ), date: today });
    K.logAudit('SHIFT_HANDOVER', br, `${u1.name} ➔ ${u2.name}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 7. Next-Gen Tools (Photo Dot Counter, BLE Thermal Printer, GPS, Commissions)
  // ---------------------------------------------------------------------------
  function renderNextGenPage(root) {
    const tabs = [['photodot', K.L('ፎቶ ቆጣሪ', 'Photo Dot')], ['bt', K.L('ብሉቱዝ ህትመት', 'BT Printer')], ['gps', 'GPS'], ['comm', K.L('ኮሚሽን', 'Commissions')]];
    let body = '';

    if (ngSub === 'photodot') {
      body = `
        <div class="card">
          <div class="card-row">
            <label class="btn teal sm">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('ፎቶ ምረጥ', 'Load Photo'))}</span><input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraAdmin.loadPhotoDot(this)"></label>
            <span class="pill teal mono">${pdDots.length}</span>
            <div style="display:flex;gap:4px;">
              <button type="button" class="btn muted sm" onclick="KoraAdmin.pdUndo()">${K.ico('undo', 'ic-xs')}</button>
              <button type="button" class="btn muted sm" onclick="KoraAdmin.pdZoomStep(0.3)">+</button>
              <button type="button" class="btn muted sm" onclick="KoraAdmin.pdZoomStep(-0.3)">−</button>
              <button type="button" class="btn emerald sm" onclick="KoraAdmin.pdSendToTally()">${K.esc(K.t('sendToTally'))}</button>
            </div>
          </div>
          <div style="overflow:auto;max-height:52vh;border:1px solid var(--border);border-radius:10px;text-align:center;">
            <canvas id="koraPdCanvas" style="max-width:100%;touch-action:manipulation;"></canvas>
          </div>
        </div>`;
    } else if (ngSub === 'bt') {
      body = `
        <div class="card">
          <div class="card-row">
            <b>${K.esc(K.L('ብሉቱዝ 58/80mm ደረሰኝ ማተሚያ', 'Bluetooth Thermal Printer'))}</b>
            <span class="pill ${btChar ? 'emerald' : 'muted'}">${K.esc(btChar ? K.L('ተገናኝቷል', 'Connected') : K.L('አልተገናኘም', 'Disconnected'))}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="btn teal sm" onclick="KoraAdmin.connectBt()">${K.ico('printer', 'ic-xs')}<span>${K.esc(K.L('ማተሚያ አገናኝ', 'Connect Printer'))}</span></button>
            <button type="button" class="btn primary sm" onclick="KoraAdmin.printTestReceipt()">${K.esc(K.L('የሙከራ ደረሰኝ አትም', 'Print Test Receipt'))}</button>
          </div>
        </div>`;
    } else if (ngSub === 'gps') {
      const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
      body = `
        <div class="card">
          <div class="card-row"><b>${K.esc(K.L('የሰራተኛ GPS ቼክ-ኢን', 'GPS Geofence Check-In'))}</b><span class="pill">${K.state.geoRadiusM || 250}m</span></div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn emerald sm" onclick="KoraAdmin.doGeoCheck('IN','${K.escJs(br)}')">${K.esc(K.L('ገባ', 'Check-In'))}</button>
            <button type="button" class="btn danger sm" onclick="KoraAdmin.doGeoCheck('OUT','${K.escJs(br)}')">${K.esc(K.L('ወጣ', 'Check-Out'))}</button>
          </div>
        </div>
        <div class="cards-grid">
          ${(K.state.geoLogs || []).slice(0, 20).map((g) => `<div class="card"><div class="card-row"><b>${K.esc(g.type)} · ${K.esc(g.user)} (${K.esc(g.branch)})</b><span class="pill ${g.inside ? 'emerald' : 'rose'}">${g.distM}m</span></div><div class="muted-sm">${K.esc(K.fmtDateDisplay(g.date))} ${K.esc(g.time)}</div></div>`).join('')}
        </div>`;
    } else {
      body = `
        <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openCommModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ኮሚሽን መዝግብ', 'Add Commission'))}</span></button><span class="pill">${(K.state.commissions || []).length}</span></div>
        <div class="cards-grid">
          ${(K.state.commissions || []).map((c) => `
            <div class="card">
              <div class="card-row"><b>${K.esc(c.agent)}</b><span class="pill ${c.paid ? 'emerald' : 'amber'}">${K.esc(K.fmtMoney(c.amount))}</span></div>
              <div class="card-row muted-sm"><span>${K.esc(c.ref || '-')} · ${K.esc(K.fmtDateDisplay(c.date))}</span>${!c.paid && K.hasPerm('banks') ? `<button type="button" class="btn emerald sm" onclick="KoraAdmin.payCommission('${K.escJs(c.id)}')">${K.esc(K.L('ክፈል', 'Pay'))}</button>` : ''}</div>
            </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    }

    root.innerHTML = `<div class="chip-row">${tabs.map(([k, lbl]) => `<button type="button" class="f-chip ${ngSub === k ? 'on' : ''}" onclick="KoraAdmin.setNgSub('${k}')">${K.esc(lbl)}</button>`).join('')}</div>${body}`;
    if (ngSub === 'photodot' && pdImg) setTimeout(drawPhotoDotCanvas, 30);
  }

  async function loadPhotoDot(inp) {
    const f = inp?.files?.[0];
    if (inp) inp.value = '';
    if (!f) return;
    pdImgData = await K.compressImageFile(f, 1100, 0.8);
    const img = new Image();
    img.onload = () => { pdImg = img; pdDots = []; pdZoom = 1; drawPhotoDotCanvas(); };
    img.src = pdImgData;
  }

  function drawPhotoDotCanvas() {
    const cv = document.getElementById('koraPdCanvas');
    if (!cv || !pdImg) return;
    const scale = Math.min(pdZoom, 1400 / Math.max(pdImg.width, pdImg.height));
    cv.width = Math.max(100, Math.round(pdImg.width * scale));
    cv.height = Math.max(100, Math.round(pdImg.height * scale));
    const ctx = cv.getContext('2d');
    ctx.drawImage(pdImg, 0, 0, cv.width, cv.height);
    pdDots.forEach((d, idx) => {
      const x = d.nx * cv.width, y = d.ny * cv.height;
      ctx.beginPath(); ctx.arc(x, y, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#14b8a6'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = '#042f2e'; ctx.font = 'bold 11px monospace'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), x, y);
    });
    let px = 0, py = 0;
    cv.onpointerdown = (e) => { px = e.clientX; py = e.clientY; };
    cv.onpointerup = (e) => {
      if (Math.hypot(e.clientX - px, e.clientY - py) > 8) return;
      const r = cv.getBoundingClientRect();
      pdDots.push({ nx: (e.clientX - r.left) / r.width, ny: (e.clientY - r.top) / r.height });
      K.vib(14); K.ui?.renderView();
    };
  }

  async function connectBt() {
    if (!navigator.bluetooth) { K.ui?.toast(K.L('ብሉቱዝ በዚህ ብራውዘር አይደገፍም', 'Web Bluetooth not supported'), 'err'); return; }
    try {
      btDevice = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: ['000018f0-0000-1000-8000-00805f9b34fb'] });
      btDevice.addEventListener('gattserverdisconnected', () => { btChar = null; K.ui?.renderView(); });
      const server = await btDevice.gatt.connect();
      const svc = await server.getPrimaryService('000018f0-0000-1000-8000-00805f9b34fb');
      const chars = await svc.getCharacteristics();
      btChar = chars.find((c) => c.properties.write || c.properties.writeWithoutResponse) || chars[0];
      K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
    } catch { K.ui?.toast(K.L('ማተሚያ ማገናኘት አልተቻለም', 'Failed to connect printer'), 'err'); }
  }

  async function printTestReceipt() {
    if (!btChar) { K.ui?.toast(K.L('መጀመሪያ ማተሚያ ያገናኙ', 'Connect printer first'), 'warn'); return; }
    const text = `${K.state.org.enName || 'KORA STOCK'}\nDate: ${K.todayEatIso()}\n------------------------\nPrinter Ready OK\n\n\n`;
    const bytes = new TextEncoder().encode(text);
    for (let i = 0; i < bytes.length; i += 80) {
      const chunk = bytes.slice(i, i + 80);
      await (btChar.writeValueWithoutResponse ? btChar.writeValueWithoutResponse(chunk) : btChar.writeValue(chunk));
      await new Promise((r) => setTimeout(r, 25));
    }
    K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function doGeoCheck(type, brName) {
    const br = K.state.branches.find((b) => b.name === brName);
    if (!br || !br.lat || !br.lng) {
      K.ui?.toast(K.L('ለዚህ ቅርንጫፍ GPS ኮርዲኔት አልተመዘገበም', 'Configure branch GPS coordinates first'), 'warn');
      return;
    }
    if (!navigator.geolocation) { K.ui?.toast('GPS unavailable', 'err'); return; }
    navigator.geolocation.getCurrentPosition((pos) => {
      const toRad = (d) => d * Math.PI / 180;
      const dLat = toRad(pos.coords.latitude - br.lat), dLng = toRad(pos.coords.longitude - br.lng);
      const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(br.lat)) * Math.cos(toRad(pos.coords.latitude)) * Math.sin(dLng / 2) ** 2;
      const distM = Math.round(6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
      const inside = distM <= Number(K.state.geoRadiusM || 250);
      K.state.geoLogs.unshift({ id: 'geo_' + K.uuid(), type, user: K.curUser().name, branch: br.name, distM, inside, date: K.todayEatIso(), time: K.nowEatTime() });
      K.logAudit(`GPS_${type}`, br.name, `${distM}m`);
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${distM}m — ${inside ? 'OK ✓' : K.L('ከክልል ውጭ', 'Outside zone')}`, inside ? 'ok' : 'warn');
    }, () => K.ui?.toast(K.L('GPS ፈቃድ አልተሰጠም', 'Location permission denied'), 'err'), { enableHighAccuracy: true, timeout: 10000 });
  }

  function openCommModal() {
    K.ui?.openModal(K.L('የሻጭ / ደላላ ኮሚሽን', 'Record Commission'), `
      <div class="sub-card">
        <input id="cmAg" class="inp sm" placeholder="${K.esc(K.L('የደላላ / ሻጭ ስም', 'Agent Name'))}">
        <div class="grid-2">
          <input id="cmAmt" type="number" min="1" step="any" class="inp sm mono" placeholder="${K.esc(K.L('መጠን', 'Amount'))}">
          <input id="cmRef" class="inp sm mono" placeholder="INV-...">
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveComm()">${K.esc(K.t('save'))}</button>`);
  }

  function saveComm() {
    const agent = (document.getElementById('cmAg')?.value || '').trim();
    const amount = K.round2(Math.max(0, Number(document.getElementById('cmAmt')?.value || 0)));
    if (!agent || amount <= 0) return;
    K.state.commissions.unshift({ id: 'cm_' + K.uuid(), agent, amount, ref: (document.getElementById('cmRef')?.value || '-').trim(), paid: false, date: K.todayEatIso() });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function payCommission(id) {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const c = (K.state.commissions || []).find((x) => K.sameId(x.id, id));
    if (!c || c.paid) return;
    const bank = K.state.banks[0]?.name || '';
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    c.paid = true;
    K.state.expensesLedger.push({
      id: 'ex_' + K.uuid(), title: `${K.L('ኮሚሽን', 'Commission')}: ${c.agent} (${c.ref})`,
      amount: c.amount, bank, branch: br, date: K.todayEatIso(), createdTs: Date.now()
    });
    K.logAudit('COMMISSION_PAID', c.agent, K.fmtMoney(c.amount));
    K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 8. Safe Backup / Restore, System Settings & No-Code Form Field Builder
  // ---------------------------------------------------------------------------
  function renderBackupPage(root) {
    root.innerHTML = `
      <div class="card">
        <b>${K.esc(K.t('mBackup'))}</b>
        <div class="muted-sm">${K.esc(K.L('ሙሉውን የድርጅት ዳታ በJSON ፋይል ያውርዱ ወይም ይመልሱ። ለደህንነት ሲባል የባለቤት ፒን ማረጋገጫ ያስፈልጋል።', 'Download or restore a full JSON backup. Owner PIN is required for security.'))}</div>
        <label class="chk-row"><input id="bkIncPin" type="checkbox"><span>${K.esc(K.L('የሰራተኞችን ፒን ኮድ አካትት (ለግል ቅጂ ብቻ)', 'Include staff PINs (private backup only)'))}</span></label>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button type="button" class="btn teal" onclick="KoraAdmin.exportBackup()">${K.ico('download', 'ic-sm')}<span>${K.esc(K.L('ባክአፕ አውርድ (.json)', 'Download Backup'))}</span></button>
          <label class="btn primary">${K.ico('db', 'ic-sm')}<span>${K.esc(K.L('ባክአፕ መልስ (.json)', 'Restore Backup'))}</span><input type="file" accept=".json,application/json" style="display:none;" onchange="KoraAdmin.importBackup(this)"></label>
        </div>
      </div>`;
  }

  function exportBackup() {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const includePins = Boolean(document.getElementById('bkIncPin')?.checked);
    K.ui?.verifyPin(true, () => {
      const snap = JSON.parse(JSON.stringify(K.state));
      if (!includePins && Array.isArray(snap.users)) {
        snap.users = snap.users.map((u) => ({ ...u, pin: '', pinHash: '', pinSalt: '' }));
      }
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = `KoraStock_Backup_${K.todayEatIso()}.json`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2500);
      K.logAudit('BACKUP_EXPORT', includePins ? 'WITH_PINS' : 'REDACTED', '');
      K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function importBackup(inp) {
    if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const f = inp?.files?.[0];
    if (inp) inp.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const raw = JSON.parse(String(reader.result || '{}'));
        const parsed = sanitizeJsonObj(raw);
        if (!parsed || !Array.isArray(parsed.inventory) || !Array.isArray(parsed.branches)) {
          K.ui?.toast(K.L('የተበላሸ ወይም የተሳሳተ የባክአፕ ፋይል', 'Invalid backup file format'), 'err');
          return;
        }
        K.ui?.verifyPin(true, () => {
          const def = K.createDefaultState();
          const curUid = K.state.activeUserId;
          const prevUsers = K.state.users || [];
          const fresh = { ...def, ...parsed, loggedIn: true };
          // Preserve existing PIN hashes if backup was exported with redacted PINs
          if (Array.isArray(fresh.users)) {
            fresh.users = fresh.users.map((u) => {
              if (!u.pin && !u.pinHash) {
                const match = prevUsers.find((p) => K.sameId(p.id, u.id) || p.name === u.name);
                if (match?.pinHash && match?.pinSalt) return { ...u, pin: '', pinHash: match.pinHash, pinSalt: match.pinSalt };
                if (match?.pin) return { ...u, pin: match.pin };
              }
              return u;
            });
            K.migrateLocalPins(fresh.users);
          }
          if (fresh.users.some((u) => K.sameId(u.id, curUid))) fresh.activeUserId = curUid;
          K.state = fresh;
          K.logAudit('BACKUP_RESTORE', f.name || 'backup.json', '');
          K.saveState();
          K.ui?.renderAll();
          K.ui?.toast(K.t('savedOk'), 'ok');
        });
      } catch {
        K.ui?.toast(K.L('ፋይሉን ማንበብ አልተቻለም', 'Failed to parse JSON'), 'err');
      }
    };
    reader.readAsText(f);
  }

  function renderSettingsPage(root) {
    const c = K.state.cfg;
    const mods = [
      ['vat', K.L('VAT (ተ.እ.ታ) አስላ', 'Enable VAT')],
      ['expiry', K.L('የማብቂያ ቀን ክትትል', 'Expiry Tracking')],
      ['crossDock', K.L('ቀጥታ አቅርቦት', 'Direct Delivery')],
      ['counter', K.L('የቆጠራ ሞጁል (በመጋዘን ውስጥ)', 'Tally Counter Module (in Warehouse)')],
      ['modMarket', K.L('የገበያ ሞጁል (ታብ)', 'Market Module (Tab)')],
      ['modCommercePro', K.L('ዘመናዊ ገበያ (B2B/B2C + Multi-Currency)', 'Commerce Pro (B2B/B2C + FX)')],
      ['modDispatch', K.L('የማጓጓዣ ሞጁል', 'Dispatch Module')],
      ['modFreightBoard', K.L('የጭነት ገበያ (Uber Freight Load Board)', 'Freight Load Board (Bidding + e-POD)')],
      ['modPlatformPro', K.L('የፕላትፎርም ማዕከል (Payouts & Disputes)', 'Platform Hub (Payouts & Disputes)')],
      ['modTransfer', K.L('የቅርንጫፍ ዝውውር', 'Branch Transfers')],
      ['modGatePass', K.L('የመውጫ ፈቃድ', 'Gate Pass')],
      ['modShift', K.L('የገንዘብ ፈረቃ', 'Cashier Shifts')],
      ['modSupplierForm', K.L('የአቅራቢ ገቢ ፊርማ ቅጽ', 'Supplier Receipt Form')],
      ['autoDimSym', K.L('ራስ-ሰር መጠን ምልክት (x➔×, r➔Ø)', 'Auto Dimension Symbols')]
    ];

    root.innerHTML = `
      <div class="card">
        <b>${K.esc(K.L('የድርጅት መረጃ እና ገጽታ', 'Organization & Appearance'))}</b>
        <div class="grid-2">
          <input id="stAmN" class="inp sm" value="${K.esc(K.state.org.amName)}" placeholder="ስም (አማርኛ)">
          <input id="stEnN" class="inp sm" value="${K.esc(K.state.org.enName)}" placeholder="Name (English)">
        </div>
        <div class="grid-3">
          <div><label class="lbl">${K.esc(K.L('የቀን አቆጣጠር', 'Calendar'))}</label>
            <select class="sel sm" onchange="KoraAdmin.setCalendarMode(this.value)">
              <option value="ET" ${c.calendar === 'ET' ? 'selected' : ''}>${K.esc(K.t('calEt'))}</option>
              <option value="GR" ${c.calendar !== 'ET' ? 'selected' : ''}>${K.esc(K.t('calGr'))}</option>
            </select>
          </div>
          <div><label class="lbl">${K.esc(K.L('ገጽታ', 'Theme'))}</label>
            <select class="sel sm" onchange="Kora.ui.setTheme(this.value)">
              <option value="dark" ${K.state.theme === 'dark' ? 'selected' : ''}>${K.esc(K.L('ጨለማ', 'Dark'))}</option>
              <option value="light" ${K.state.theme === 'light' ? 'selected' : ''}>${K.esc(K.L('ብርሃን', 'Light'))}</option>
              <option value="auto" ${K.state.theme === 'auto' ? 'selected' : ''}>${K.esc(K.L('ራስ-ሰር', 'Auto'))}</option>
            </select>
          </div>
          <div><label class="lbl">VAT (%)</label><input id="stVat" type="number" min="0" max="50" class="inp sm mono" value="${K.state.vatRate || 15}"></div>
        </div>
        <div>
          <label class="lbl">${K.esc(K.L('የንግድ ዘርፍ (Preset)', 'Industry Preset'))}</label>
          <select class="sel sm" onchange="KoraAdmin.setIndustryPreset(this.value)">
            <option value="general" ${K.state.industry === 'general' ? 'selected' : ''}>${K.esc(K.L('ጠቅላላ ንግድ', 'General Trade'))}</option>
            <option value="metal" ${K.state.industry === 'metal' ? 'selected' : ''}>${K.esc(K.L('ብረታ ብረት እና ህንፃ መሳሪያ', 'Steel & Hardware'))}</option>
            <option value="fmcg" ${K.state.industry === 'fmcg' ? 'selected' : ''}>${K.esc(K.L('ምግብ እና መጠጥ (FMCG)', 'FMCG / Expiry'))}</option>
            <option value="retail" ${K.state.industry === 'retail' ? 'selected' : ''}>${K.esc(K.L('ችርቻሮ ሱቅ', 'Retail Shop'))}</option>
          </select>
        </div>
        <button type="button" class="btn teal sm" onclick="KoraAdmin.saveOrgSettings()">${K.esc(K.t('save'))}</button>
      </div>
      <div class="card">
        <b>${K.esc(K.L('ሞጁሎች እና ባህሪያት', 'Modules & Features'))}</b>
        ${mods.map(([k, lbl]) => `
          <div class="card-row" style="padding:5px 0;border-bottom:1px dashed var(--border);">
            <span style="font-size:12px;font-weight:800;">${K.esc(lbl)}</span>
            <input type="checkbox" class="sw-inp" ${c[k] !== false ? 'checked' : ''} onchange="KoraAdmin.toggleCfg('${k}',this.checked)">
          </div>`).join('')}
      </div>`;
  }

  function openFormCfgModal() {
    const c = K.state.cfg;
    const flds = [
      ['showPadField', K.t('padNo')], ['showDriverField', `${K.t('driver')} / ${K.t('plate')}`],
      ['showKgField', K.t('weightKg')], ['showNoteField', K.t('notePh')]
    ];
    const mods = [
      ['sales', K.t('sSales')], ['warehouse', K.t('tWarehouse')],
      ['purchase', K.t('sPurchases')], ['customer', K.t('customer')]
    ];
    const curList = K.state.customForms?.[formCfgTab] || [];

    K.ui?.openModal(K.t('mFormCfg'), `
      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('የመጋዘን ነባር መስኮች', 'Standard Warehouse Fields'))}</b>
        ${flds.map(([k, lbl]) => `
          <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
            <span style="font-size:12px;font-weight:800;">${K.esc(lbl)}</span>
            <input type="checkbox" class="sw-inp" ${c[k] ? 'checked' : ''} onchange="Kora.state.cfg['${k}']=this.checked;Kora.saveState();">
          </div>`).join('')}
      </div>
      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('የድርጅቱ ብጁ የቅጽ መስኮች (ያለ ኮድ)', 'Custom Form Fields (No-Code)'))}</b>
        <div class="chip-row">${mods.map(([k, lbl]) => `<button type="button" class="f-chip ${formCfgTab === k ? 'on' : ''}" onclick="KoraAdmin.setFormCfgTab('${k}')">${K.esc(lbl)} (${(K.state.customForms?.[k] || []).length})</button>`).join('')}</div>
        <div style="display:grid;grid-template-columns:1fr 86px auto;gap:5px;">
          <input id="cfNewLbl" class="inp sm" placeholder="${K.esc(K.L('የመስክ ስም...', 'Field name...'))}">
          <select id="cfNewType" class="sel sm"><option value="text">${K.esc(K.L('ጽሁፍ', 'Text'))}</option><option value="number">${K.esc(K.L('ቁጥር', 'Num'))}</option><option value="date">${K.esc(K.L('ቀን', 'Date'))}</option></select>
          <button type="button" class="btn teal sm" onclick="KoraAdmin.addCustomFormField()">+</button>
        </div>
        ${curList.map((f, idx) => `
          <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
            <span style="font-size:12px;font-weight:800;">${K.esc(f.label)} <span class="pill">${K.esc(f.type)}</span></span>
            <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraAdmin.delCustomFormField('${formCfgTab}',${idx})">${K.ico('trash', 'ic-xs')}</button>
          </div>`).join('') || `<div class="muted-sm" style="text-align:center;padding:6px;">${K.esc(K.t('noData'))}</div>`}
      </div>`, `
      <button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal();Kora.ui.renderView();">${K.esc(K.t('close'))}</button>`);
  }

  const KoraAdmin = {
    renderSetupPage, openItemModal, saveItem, delItem, openBulkImportModal, runBulkImport,
    openBranchModal, saveBranch, openPeriodLockModal, setPeriodLock,
    openRackModal, saveRack, delRack,
    openBankModal, saveBank,
    openSupplierModal, saveSupplier,
    delSupplier(id) {
      if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const idx = (K.state.suppliers || []).findIndex((x) => K.sameId(x.id, id));
      if (idx < 0) return;
      const removed = K.state.suppliers.splice(idx, 1)[0];
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${removed.name} — ${K.t('del')}`, 'warn', () => { K.state.suppliers.splice(idx, 0, removed); K.saveState(); K.ui?.renderView(); });
    },
    openCustomerModal, saveCustomer,
    delCustomer(id) {
      if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const idx = (K.state.customers || []).findIndex((x) => K.sameId(x.id, id));
      if (idx < 0) return;
      const removed = K.state.customers.splice(idx, 1)[0];
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${removed.name} — ${K.t('del')}`, 'warn', () => { K.state.customers.splice(idx, 0, removed); K.saveState(); K.ui?.renderView(); });
    },
    openExpenseModal, saveExpense, toggleExpenseVoid,
    // HR & Team
    setHrSub(s) { hrSub = s; K.ui?.renderView(); },
    openScheduleModal, saveSchedule,
    delSchedule(id) {
      if (!K.isOwner()) return;
      ensureHrState();
      const idx = K.state.hr.schedules.findIndex((x) => K.sameId(x.id, id));
      if (idx < 0) return;
      const removed = K.state.hr.schedules.splice(idx, 1)[0];
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${removed.userName} — ${K.t('del')}`, 'warn', () => { K.state.hr.schedules.splice(idx, 0, removed); K.saveState(); K.ui?.renderView(); });
    },
    openLeaveModal, saveLeave, reviewLeave,
    openAdvanceModal, saveAdvance, payStaffSalary,
    openUserModal, saveUser,
    delUser(id) {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const target = K.state.users.find((x) => K.sameId(x.id, id));
      if (!target) return;
      if (K.sameId(id, K.state.activeUserId)) {
        K.ui?.toast(K.L('ራስዎን መሰረዝ አይችሉም', 'Cannot delete currently signed-in user'), 'err');
        return;
      }
      const owners = K.state.users.filter((x) => x.roleKey === 'owner');
      if (target.roleKey === 'owner' && owners.length <= 1) {
        K.ui?.toast(K.L('የመጨረሻውን ባለቤት መሰረዝ አይቻልም', 'Cannot delete the last owner'), 'err');
        return;
      }
      K.ui?.verifyPin(true, () => {
        K.state.users = K.state.users.filter((x) => !K.sameId(x.id, id));
        K.logAudit('USER_DEL', target.name, target.roleKey);
        K.saveState(true); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },
    openChangePinModal, saveChangePin,
    openChannelModal, saveChannel,
    delChannel(id) {
      if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const idx = (K.state.channels || []).findIndex((x) => K.sameId(x.id, id));
      if (idx < 0) return;
      const removed = K.state.channels.splice(idx, 1)[0];
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${removed.label} — ${K.t('del')}`, 'warn', () => { K.state.channels.splice(idx, 0, removed); K.saveState(); K.ui?.renderView(); });
    },
    reviewApproval,
    // Market 2.0
    renderMarket, getMarketCartCount,
    loadMoreMarket() { marketPageLimit += 48; K.vib(10); K.ui?.renderView(); },
    loadMoreItems() { itemsPageLimit += 60; K.vib(10); K.ui?.renderView(); },
    openAdModal, saveAd, shareAdOrder, addToMarketCart, openMarketCart, cartToProforma,
    setCartQty(idx, val) { const c = getMarketCart(); if (c[idx]) { c[idx].qty = Math.max(1, Number(val || 1)); K.saveState(); openMarketCart(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); } },
    remCartItem(idx) { const c = getMarketCart(); c.splice(idx, 1); K.saveState(); openMarketCart(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView(); },
    setCartQtyInline(idx, val) { const c = getMarketCart(); if (c[idx]) { c[idx].qty = Math.max(1, Number(val || 1)); K.saveState(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView(); } },
    remCartItemInline(idx) { const c = getMarketCart(); c.splice(idx, 1); K.saveState(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView(); },
    clearDrafts() { K.state.marketCart = []; ftPhotoDraft = ''; adPhotoDraft = ''; dmgPhotoDraft = ''; pdDots = []; },
    async onAdPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) adPhotoDraft = await K.compressImageFile(f); },
    delAd(id) {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const idx = (K.state.marketAds || []).findIndex((x) => K.sameId(x.id, id));
      if (idx < 0) return;
      const removed = K.state.marketAds.splice(idx, 1)[0];
      K.saveState(); K.ui?.renderView();
      K.ui?.toast(`${removed.title} — ${K.t('del')}`, 'warn', () => { K.state.marketAds.splice(idx, 0, removed); K.saveState(); K.ui?.renderView(); });
    },
    // ERP
    setErpSub(s) { erpSub = s; K.ui?.renderView(); },
    openFtModal, saveFt,
    async onFtPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) ftPhotoDraft = await K.compressImageFile(f); },
    delFt(id) {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      K.state.ftRefs = K.state.ftRefs.filter((x) => !K.sameId(x.id, id));
      K.saveState(); K.ui?.renderView();
    },
    openDamageModal, saveDamage, openHandoverModal, confirmHandover,
    // Next-Gen
    setNgSub(s) { ngSub = s; K.ui?.renderView(); },
    loadPhotoDot,
    pdUndo() { pdDots.pop(); K.ui?.renderView(); },
    pdZoomStep(d) { pdZoom = Math.max(0.5, Math.min(2.4, pdZoom + d)); drawPhotoDotCanvas(); },
    pdSendToTally() {
      if (!pdDots.length) return;
      K.state.tally.free.strokes.push({ qty: pdDots.length, isOdd: true, ts: Date.now() });
      K.saveState(); K.ui?.switchMainTab('tally'); K.ui?.switchSubTab('free');
      K.ui?.toast(`+${pdDots.length} ${K.t('counted')}`, 'ok');
    },
    connectBt, printTestReceipt, doGeoCheck, openCommModal, saveComm, payCommission,
    // Backup, Forms & Settings
    exportBackup, importBackup, openFormCfgModal,
    setFormCfgTab(tab) { formCfgTab = tab; openFormCfgModal(); },
    addCustomFormField() {
      const label = (document.getElementById('cfNewLbl')?.value || '').trim();
      const type = document.getElementById('cfNewType')?.value || 'text';
      if (!label) return;
      if (!K.state.customForms) K.state.customForms = {};
      if (!Array.isArray(K.state.customForms[formCfgTab])) K.state.customForms[formCfgTab] = [];
      K.state.customForms[formCfgTab].push({ id: 'cf_' + K.uuid().toString(36), label, type });
      K.saveState(); openFormCfgModal();
    },
    delCustomFormField(tab, idx) {
      if (Array.isArray(K.state.customForms?.[tab])) {
        K.state.customForms[tab].splice(idx, 1);
        K.saveState(); openFormCfgModal();
      }
    },
    saveOrgSettings() {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const am = (document.getElementById('stAmN')?.value || '').trim();
      const en = (document.getElementById('stEnN')?.value || '').trim();
      if (am) K.state.org.amName = am;
      if (en) K.state.org.enName = en;
      K.state.vatRate = Math.max(0, Math.min(50, Number(document.getElementById('stVat')?.value || 15)));
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    setCalendarMode(val) {
      if (!K.isOwner()) return;
      K.state.cfg.calendar = val === 'GR' ? 'GR' : 'ET';
      K.saveState(); K.ui?.renderAll();
    },
    setIndustryPreset(mode) {
      if (!K.isOwner()) return;
      if (typeof K.applyIndustryPreset === 'function') K.applyIndustryPreset(mode);
      K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    toggleCfg(key, val) {
      if (!K.isOwner()) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      K.state.cfg[key] = Boolean(val);
      K.saveState(); K.ui?.renderAll();
    }
  };

  K.mod.admin = KoraAdmin;
  global.KoraAdmin = KoraAdmin;
})(window);
