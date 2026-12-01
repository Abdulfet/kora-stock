// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0) — Admin, Setup, Market, ERP & Next-Gen (kora-admin.js)
// Covers: Catalog/Items + Bulk Import, Branches + Period Locks, Racks CRUD,
// Banks, Suppliers, Customers, Expenses, Team + Change PIN, Channels, Approvals,
// Market, ERP Control (FT/Pad/Damage/Handover/Audit), Next-Gen (PhotoDot/BT/GPS/
// Commissions), Backup/Restore, Form Settings & System Settings.
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;
  if (!K.mod) K.mod = {};

  let erpSub = 'ft';       // 'ft' | 'pad' | 'damage' | 'handover' | 'audit'
  let ngSub = 'photodot';  // 'photodot' | 'bt' | 'gps' | 'comm'
  let pdImg = null, pdDots = [], pdZoom = 1, pdImgData = '';
  let btDevice = null, btChar = null;
  let ftPhotoDraft = '';
  let adPhotoDraft = '';
  let dmgPhotoDraft = '';

  function normalizeEthPhone(raw) {
    const d = String(raw || '').replace(/[^\d]/g, '');
    if (d.startsWith('09') || d.startsWith('07')) return '251' + d.slice(1);
    if (d.length === 9 && (d.startsWith('9') || d.startsWith('7'))) return '251' + d;
    return d;
  }

  function normalizeTgHandle(raw) {
    return String(raw || '').trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '').replace(/^@+/, '').split(/[/?#]/)[0];
  }

  // ---------------------------------------------------------------------------
  // 1. Setup / Admin Main Router (Enforces Permissions!)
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
    if (page === 'users') { renderUsersPage(root, q); return; }
    if (page === 'channels') { renderChannelsPage(root, q); return; }
    if (page === 'approvals') { renderApprovalsPage(root); return; }
    if (page === 'market') { renderMarketPage(root, q); return; }
    if (page === 'erp') { renderErpPage(root, q); return; }
    if (page === 'nextgen') { renderNextGenPage(root, q); return; }
    if (page === 'backup') { renderBackupPage(root); return; }
    if (page === 'settings') { renderSettingsPage(root); return; }
    root.innerHTML = `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`;
  }

  // ---------------------------------------------------------------------------
  // 2. Catalog / Items CRUD + Smart Bulk Import (Skips Header Row!)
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
        ${list.map((i) => `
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
            <div style="display:flex;gap:5px;">
              <button type="button" class="btn muted sm" onclick="KoraAdmin.openItemModal('${K.escJs(i.id)}')">${K.ico('edit', 'ic-xs')}<span>${K.esc(K.t('edit'))}</span></button>
              ${K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delItem('${K.escJs(i.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
            </div>
          </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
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
    // Duplicate item name guard!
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
        <label class="lbl">${K.esc(K.L('ከExcel ኮፒ አድርገው ይለጥፉ (ምድብ፣ ዕቃ፣ ብዛት)', 'Paste from Excel (Category, Item, Qty)'))}</label>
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
      // Skip Excel header rows cleanly!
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
          id: 'it_' + Date.now() + '_' + idx, sku: 'KS-' + Math.floor(100 + Math.random() * 900),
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
  // 3. Branches + Period Locks + Racks CRUD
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
      if (b) Object.assign(b, data);
    } else {
      K.state.branches.push({ id: 'br_' + Date.now(), type: 'branch', seq: 1, ...data });
    }
    K.logAudit('BRANCH_SAVE', code, name);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openPeriodLockModal(brName) {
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
      K.state.racks.push({ id: 'rk_' + Date.now(), ...data });
    }
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function delRack(id) {
    K.state.racks = (K.state.racks || []).filter((x) => !K.sameId(x.id, id));
    K.saveState(); K.ui?.renderView();
  }

  // ---------------------------------------------------------------------------
  // 4. Banks, Suppliers, Customers, Expenses, Users (+ Change PIN), Channels, Approvals
  // ---------------------------------------------------------------------------
  function renderBanksPage(root, q, priv) {
    const list = K.computeBankMetrics().filter((b) => !q || `${b.name} ${b.acc}`.toLowerCase().includes(q));
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openBankModal(null)">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mBanks'))}</span></button><span class="pill">${list.length}</span></div>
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
    const name = (document.getElementById('bkN')?.value || '').trim();
    if (!name) return;
    const dup = K.state.banks.find((x) => !K.sameId(x.id, editId) && x.name.toLowerCase() === name.toLowerCase());
    if (dup) { K.ui?.toast(K.L('ይህ ባንክ ቀድሞ አለ', 'Bank name exists'), 'err'); return; }
    const data = { name, acc: (document.getElementById('bkA')?.value || '-').trim(), opening: Math.max(0, Number(document.getElementById('bkO')?.value || 0)), isCash: Boolean(document.getElementById('bkC')?.checked) };
    if (editId) {
      const b = K.state.banks.find((x) => K.sameId(x.id, editId));
      if (b) Object.assign(b, data);
    } else {
      K.state.banks.push({ id: 'bk_' + Date.now(), ...data });
    }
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
    const name = (document.getElementById('spN')?.value || '').trim();
    if (!name) return;
    const data = { name, phone: (document.getElementById('spP')?.value || '').trim(), category: (document.getElementById('spC')?.value || '-').trim() };
    if (editId) { const s = K.state.suppliers.find((x) => K.sameId(x.id, editId)); if (s) Object.assign(s, data); }
    else K.state.suppliers.push({ id: 'sp_' + Date.now(), ...data });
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
    const c = editId ? K.state.customers.find((x) => K.sameId(x.id, editId)) : null;
    K.ui?.openModal(c ? K.t('edit') : K.t('mCustomers'), `
      <div class="sub-card">
        <input id="cuN" class="inp sm" value="${K.esc(c?.name || '')}" placeholder="${K.esc(K.t('customer'))}">
        <input id="cuP" type="tel" class="inp sm mono" value="${K.esc(c?.phone || '')}" placeholder="09...">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የዱቤ ገደብ', 'Credit Limit'))}</label><input id="cuL" type="number" min="0" class="inp sm mono" value="${c?.creditLimit ?? 0}"></div>
          <div><label class="lbl">${K.esc(K.L('ቀናት', 'Days'))}</label><input id="cuD" type="number" min="1" class="inp sm mono" value="${c?.creditDays ?? 14}"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveCustomer('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveCustomer(editId) {
    const name = (document.getElementById('cuN')?.value || '').trim();
    if (!name) return;
    const data = { name, phone: (document.getElementById('cuP')?.value || '').trim(), creditLimit: Math.max(0, Number(document.getElementById('cuL')?.value || 0)), creditDays: Math.max(1, Number(document.getElementById('cuD')?.value || 14)) };
    if (editId) { const c = K.state.customers.find((x) => K.sameId(x.id, editId)); if (c) Object.assign(c, data); }
    else K.state.customers.push({ id: 'cu_' + Date.now(), ...data });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderExpensesPage(root, q, priv) {
    const br = K.state.branchScope;
    const list = (K.state.expensesLedger || []).slice().reverse().filter((e) => (br === 'all' || !e.branch || e.branch === br) && (!q || `${e.title} ${e.bank || ''}`.toLowerCase().includes(q)));
    const tot = list.reduce((a, e) => a + Number(e.amount || 0), 0);
    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn danger sm" onclick="KoraAdmin.openExpenseModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('mExpenses'))}</span></button><span class="pill rose${priv}">${K.esc(K.fmtMoney(tot))}</span></div>
      <div class="cards-grid">
        ${list.map((e) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(e.title)}</b><b class="mono${priv}" style="color:var(--rose);">-${K.esc(K.fmtMoney(e.amount))}</b></div>
            <div class="muted-sm">${K.esc(e.bank || '-')} · ${K.esc(e.branch || '-')} · ${K.esc(K.fmtDateDisplay(e.date))}</div>
          </div>`).join('') || `<div class="card" style="text-align:center;color:var(--muted);">${K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function openExpenseModal() {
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
    const title = (document.getElementById('exT')?.value || '').trim();
    const amount = K.round2(Math.max(0, Number(document.getElementById('exA')?.value || 0)));
    if (!title || amount <= 0) return;
    const bank = document.getElementById('exB')?.value || K.state.banks[0]?.name || '';
    const branch = document.getElementById('exBr')?.value || '';
    K.state.expensesLedger.push({ id: 'ex_' + Date.now(), title, amount, bank, branch, date: K.todayEatIso() });
    K.logAudit('EXPENSE_ADD', title, `${K.fmtMoney(amount)} (${bank})`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderUsersPage(root, q) {
    const roles = K.t('roles');
    const list = K.state.users.filter((u) => !q || `${u.name} ${u.roleKey} ${u.branch}`.toLowerCase().includes(q));
    root.innerHTML = `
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
            <div class="muted-sm">${K.esc(u.branch === 'all' ? K.t('allBranches') : u.branch)}</div>
            ${K.isOwner() ? `
              <div style="display:flex;gap:5px;">
                <button type="button" class="btn muted sm" onclick="KoraAdmin.openUserModal('${K.escJs(u.id)}')">${K.ico('edit', 'ic-xs')}<span>${K.esc(K.t('edit'))}</span></button>
                ${!K.sameId(u.id, K.state.activeUserId) && u.roleKey !== 'owner' ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delUser('${K.escJs(u.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
              </div>` : ''}
          </div>`).join('')}
      </div>`;
  }

  function openUserModal(editId) {
    if (!K.isOwner()) return;
    const u = editId ? K.state.users.find((x) => K.sameId(x.id, editId)) : null;
    const roles = K.t('roles');
    K.ui?.openModal(u ? K.t('edit') : K.t('mUsers'), `
      <div class="sub-card">
        <input id="uN" class="inp sm" value="${K.esc(u?.name || '')}" placeholder="${K.esc(K.L('ሙሉ ስም', 'Full Name'))}">
        <div class="grid-2">
          <select id="uR" class="sel sm">${Object.entries(roles).map(([k, lbl]) => `<option value="${k}" ${(u?.roleKey || 'warehouse') === k ? 'selected' : ''}>${K.esc(lbl)}</option>`).join('')}</select>
          <select id="uB" class="sel sm"><option value="all">${K.esc(K.t('allBranches'))}</option>${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${u?.branch === b.name ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
        </div>
        <label class="lbl">${K.esc(K.t('gatePin'))} (4–6 ${K.esc(K.L('አሃዝ', 'digits'))})</label>
        <input id="uPin" type="tel" inputmode="numeric" maxlength="6" class="inp sm mono" value="${K.esc(u?.pin || '')}" placeholder="1234">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveUser('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveUser(editId) {
    const name = (document.getElementById('uN')?.value || '').trim();
    const roleKey = document.getElementById('uR')?.value || 'warehouse';
    const branch = document.getElementById('uB')?.value || 'all';
    const pin = (document.getElementById('uPin')?.value || '').trim();
    if (!name || !/^\d{4,6}$/.test(pin)) { K.ui?.toast(K.L('ስም እና 4-6 አሃዝ ፒን ያስገቡ', 'Enter name and 4-6 digit PIN'), 'err'); return; }
    const dupPin = K.state.users.find((x) => !K.sameId(x.id, editId) && x.pin === pin);
    if (dupPin) { K.ui?.toast(K.L('ይህ ፒን በሌላ ሰራተኛ ተይዟል', 'PIN already in use'), 'err'); return; }

    const presets = {
      owner: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: true, pay: true, editVoid: true },
      accountant: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: false, pay: true, editVoid: false },
      sales: { sellPrice: true, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false },
      warehouse: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false },
      driver: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false }
    };
    if (editId) {
      const u = K.state.users.find((x) => K.sameId(x.id, editId));
      if (u) Object.assign(u, { name, roleKey, branch, pin, perms: presets[roleKey] || presets.warehouse });
    } else {
      K.state.users.push({ id: 'u_' + Date.now(), name, roleKey, branch, pin, perms: presets[roleKey] || presets.warehouse });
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
      if (String(me.pin) !== oldPin) { K.ui?.toast(K.t('errPin'), 'err'); return; }
      if (K.state.users.some((x) => !K.sameId(x.id, me.id) && x.pin === newPin)) { K.ui?.toast(K.L('ይህ ፒን ተይዟል', 'PIN already used'), 'err'); return; }
      me.pin = newPin;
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
    const c = editId ? K.state.channels.find((x) => K.sameId(x.id, editId)) : null;
    const plats = ['Telegram', 'WhatsApp', 'Email', 'SMS', 'Webhook'];
    K.ui?.openModal(c ? K.t('edit') : K.t('mChannels'), `
      <div class="sub-card">
        <input id="chL" class="inp sm" value="${K.esc(c?.label || '')}" placeholder="${K.esc(K.L('የቻናል ስም', 'Channel Label'))}">
        <div class="grid-2">
          <select id="chP" class="sel sm">${plats.map((p, i) => `<option value="${i}" ${(c?.platformIdx ?? 0) === i ? 'selected' : ''}>${p}</option>`).join('')}</select>
          <select id="chT" class="sel sm"><option value="QTY_ONLY" ${c?.tier === 'QTY_ONLY' ? 'selected' : ''}>QTY_ONLY</option><option value="FULL_FINANCE" ${c?.tier === 'FULL_FINANCE' ? 'selected' : ''}>FULL_FINANCE</option></select>
        </div>
        <input id="chA" class="inp sm mono" value="${K.esc(c?.target || '')}" placeholder="Chat ID / Phone / Email / URL">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraAdmin.saveChannel('${K.escJs(editId || '')}')">${K.esc(K.t('save'))}</button>`);
  }

  function saveChannel(editId) {
    const label = (document.getElementById('chL')?.value || '').trim();
    if (!label) return;
    const data = { label, platformIdx: Number(document.getElementById('chP')?.value || 0), tier: document.getElementById('chT')?.value || 'QTY_ONLY', target: (document.getElementById('chA')?.value || '').trim(), active: true };
    if (editId) { const c = K.state.channels.find((x) => K.sameId(x.id, editId)); if (c) Object.assign(c, data); }
    else K.state.channels.push({ id: 'ch_' + Date.now(), ...data });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderApprovalsPage(root) {
    const list = K.state.pendingApprovals || [];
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
          </div>`).join('') || `<div class="card" style="text-align:center;color:var(--emerald);padding:20px;">${K.esc(K.t('noNotifs'))}</div>`}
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
        if (Number(a.counted) < resQ) { K.ui?.toast(`${K.t('errStock')} (🔒${K.fmtNum(resQ)})`, 'err'); return; }
        if (!it.branchStock) it.branchStock = {};
        const cur = K.getItemStock(it, a.branch);
        const diff = K.round4(Number(a.counted) - cur);
        it.branchStock[a.branch] = Number(a.counted);
        if (diff !== 0) {
          K.state.warehouseLedger.push({
            id: 'wl_' + Date.now(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: a.branch,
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
  // 5. Market (Available Stock Aware, Add/Delete Ads, Fixed Telegram/WhatsApp)
  // ---------------------------------------------------------------------------
  function renderMarketPage(root, q) {
    const autoAds = K.state.inventory.map((it) => {
      const avail = K.getAvailableStock(it, 'all');
      return {
        id: 'inv_' + it.id, isCustom: false, title: it.name, category: it.category || '-',
        price: Number(it.sellPrice || 0), unit: K.getUnitLabel(it), stock: avail,
        seller: K.getOrgName(), phone: '', telegram: '', photoRef: ''
      };
    });
    const all = [...(K.state.marketAds || []).map((a) => ({ ...a, isCustom: true })), ...autoAds]
      .filter((a) => !q || `${a.title} ${a.category} ${a.seller}`.toLowerCase().includes(q));

    root.innerHTML = `
      <div class="card-row"><button type="button" class="btn teal sm" onclick="KoraAdmin.openAdModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ማስታወቂያ', 'Post Ad'))}</span></button><span class="pill">${all.length}</span></div>
      <div class="cards-grid">
        ${all.map((a) => {
          const img = K.getAttachment(a.photoRef);
          return `
            <div class="card">
              ${img ? `<img src="${img}" style="width:100%;height:120px;object-fit:cover;border-radius:8px;">` : ''}
              <div class="card-row"><b>${K.esc(a.title)}</b><span class="pill ${a.stock > 0 ? 'emerald' : 'rose'}">${a.stock > 0 ? K.fmtNum(a.stock) : '0'}</span></div>
              <div class="card-row"><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(a.price))} / ${K.esc(a.unit)}</b><span class="muted-sm">${K.esc(a.category)}</span></div>
              <div style="display:flex;gap:5px;">
                <button type="button" class="btn teal sm" style="flex:1;" onclick="KoraAdmin.shareAdOrder('${K.escJs(a.id)}')">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('ትዕዛዝ ላክ', 'Order'))}</span></button>
                ${a.isCustom ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delAd('${K.escJs(a.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
              </div>
            </div>`;
        }).join('')}
      </div>`;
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
      id: 'ad_' + Date.now(), title, category: K.L('ገበያ', 'Market'),
      price: Math.max(0, Number(document.getElementById('adP')?.value || 0)),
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

    if (phone) { window.open(`https://wa.me/${phone}?text=${encodeURIComponent(msg)}`, '_blank'); return; }
    if (tg) {
      navigator.clipboard?.writeText(msg).catch(() => {});
      K.ui?.toast(K.L('መልዕክቱ ኮፒ ተደርጓል — ቴሌግራም ላይ ይለጥፉ', 'Message copied — paste in Telegram'), 'ok');
      window.open(`https://t.me/${encodeURIComponent(tg)}`, '_blank');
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
      // Branch-isolated Pad Gap detection (NO 120-doc ceiling!)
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
      body = `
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
      id: 'ft_' + Date.now(), refNo, bank: document.getElementById('ftBk')?.value || '',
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
      id: 'wl_' + Date.now(), docNo: K.nextDocSeq('ADJ'), type: 'ADJ', status: 'valid', branch: br,
      itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
      openBal, inQty: 0, outQty: qty, endBal, party: K.curUser().name, ref: reason, date: today
    });
    K.state.damagedStock.unshift({ id: 'dm_' + Date.now(), itemId: it.id, itemName: it.name, branch: br, qty, reason, date: today });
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
    if (!u1 || !u2 || !u1.pin || !u2.pin || String(u1.pin) !== p1 || String(u2.pin) !== p2) {
      K.ui?.toast(K.t('errPin'), 'err'); return;
    }
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const today = K.todayEatIso();
    let inQ = 0, outQ = 0;
    K.state.warehouseLedger.forEach((r) => {
      if (r.status === 'valid' && r.date === today && r.branch === br) { inQ += Number(r.inQty || 0); outQ += Number(r.outQty || 0); }
    });
    K.state.handovers.unshift({ id: 'ho_' + Date.now(), from: u1.name, to: u2.name, branch: br, inQty: K.round4(inQ), outQty: K.round4(outQ), date: today });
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
            <button type="button" class="btn emerald sm" onclick="KoraAdmin.doGeoCheck('IN','${K.escJs(br)}')">${K.esc(K.L('ገባ (Check-In)', 'Check-In'))}</button>
            <button type="button" class="btn danger sm" onclick="KoraAdmin.doGeoCheck('OUT','${K.escJs(br)}')">${K.esc(K.L('ወጣ (Check-Out)', 'Check-Out'))}</button>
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
    // Cap max canvas dimension at 1400px (prevents 12MP mobile crash!)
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
    // Distinguish drag/pan from clean tap!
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
      await new Promise((r) => setTimeout(r, 25)); // Inter-chunk delay prevents garbled lines!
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
      K.state.geoLogs.unshift({ id: 'geo_' + Date.now(), type, user: K.curUser().name, branch: br.name, distM, inside, date: K.todayEatIso(), time: K.nowEatTime() });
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
    K.state.commissions.unshift({ id: 'cm_' + Date.now(), agent, amount, ref: (document.getElementById('cmRef')?.value || '-').trim(), paid: false, date: K.todayEatIso() });
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // Properly deducts paid commission via expensesLedger so bank balance stays 100% reconciled!
  function payCommission(id) {
    const c = (K.state.commissions || []).find((x) => K.sameId(x.id, id));
    if (!c || c.paid) return;
    const bank = K.state.banks[0]?.name || '';
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    c.paid = true;
    K.state.expensesLedger.push({
      id: 'ex_' + Date.now(), title: `${K.L('ኮሚሽን', 'Commission')}: ${c.agent} (${c.ref})`,
      amount: c.amount, bank, branch: br, date: K.todayEatIso()
    });
    K.logAudit('COMMISSION_PAID', c.agent, K.fmtMoney(c.amount));
    K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 8. Backup / Restore & System Settings
  // ---------------------------------------------------------------------------
  function renderBackupPage(root) {
    root.innerHTML = `
      <div class="card">
        <b>${K.esc(K.t('mBackup'))}</b>
        <div class="muted-sm">${K.esc(K.L('ሙሉውን የድርጅት ዳታ በJSON ፋይል ያውርዱ ወይም ይመልሱ።', 'Download or restore a full JSON backup of your workspace.'))}</div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px;">
          <button type="button" class="btn teal" onclick="KoraAdmin.exportBackup()">${K.ico('download', 'ic-sm')}<span>${K.esc(K.L('ባክአፕ አውርድ (.json)', 'Download Backup'))}</span></button>
          <label class="btn primary">${K.ico('db', 'ic-sm')}<span>${K.esc(K.L('ባክአፕ መልስ (.json)', 'Restore Backup'))}</span><input type="file" accept=".json,application/json" style="display:none;" onchange="KoraAdmin.importBackup(this)"></label>
        </div>
      </div>`;
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(K.state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `KoraStock_Backup_${K.todayEatIso()}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
    K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function importBackup(inp) {
    const f = inp?.files?.[0];
    if (inp) inp.value = '';
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || !Array.isArray(parsed.inventory) || !Array.isArray(parsed.branches)) {
          K.ui?.toast(K.L('የተበላሸ ወይም የተሳሳተ የባክአፕ ፋይል', 'Invalid backup file format'), 'err');
          return;
        }
        // Clean full replacement preserving current login session!
        const def = K.createDefaultState();
        const curUid = K.state.activeUserId;
        const fresh = { ...def, ...parsed, loggedIn: true };
        if (fresh.users.some((u) => K.sameId(u.id, curUid))) fresh.activeUserId = curUid;
        K.state = fresh;
        K.saveState();
        K.ui?.renderAll();
        K.ui?.toast(K.t('savedOk'), 'ok');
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
      ['crossDock', K.L('ቀጥታ አቅርቦት (Cross-Dock)', 'Direct Delivery')],
      ['counter', K.L('የቆጠራ ሞጁል', 'Tally Counter Module')],
      ['modDispatch', K.L('የማጓጓዣ ሞጁል', 'Dispatch Module')],
      ['modTransfer', K.L('የቅርንጫፍ ዝውውር', 'Branch Transfers')],
      ['modGatePass', K.L('የመውጫ ፈቃድ (Gate Pass)', 'Gate Pass')],
      ['modShift', K.L('የገንዘብ ፈረቃ (Shifts)', 'Cashier Shifts')],
      ['modSupplierForm', K.L('የአቅራቢ ገቢ ፊርማ ቅጽ', 'Supplier Receipt Form')],
      ['autoDimSym', K.L('ራስ-ሰር መጠን ምልክት (x➔×, r➔Ø)', 'Auto Dimension Symbols')]
    ];

    root.innerHTML = `
      <div class="card">
        <b>${K.esc(K.L('የድርጅት መረጃ', 'Organization Profile'))}</b>
        <div class="grid-2">
          <input id="stAmN" class="inp sm" value="${K.esc(K.state.org.amName)}" placeholder="ስም (አማርኛ)">
          <input id="stEnN" class="inp sm" value="${K.esc(K.state.org.enName)}" placeholder="Name (English)">
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የቀን አቆጣጠር', 'Calendar'))}</label>
            <select class="sel sm" onchange="Kora.state.cfg.calendar=this.value;Kora.saveState();Kora.ui.renderAll();">
              <option value="ET" ${c.calendar === 'ET' ? 'selected' : ''}>${K.esc(K.t('calEt'))}</option>
              <option value="GR" ${c.calendar !== 'ET' ? 'selected' : ''}>${K.esc(K.t('calGr'))}</option>
            </select>
          </div>
          <div><label class="lbl">VAT (%)</label><input id="stVat" type="number" min="0" max="50" class="inp sm mono" value="${K.state.vatRate || 15}"></div>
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
    K.ui?.openModal(K.t('mFormCfg'), `
      <div class="sub-card">
        ${flds.map(([k, lbl]) => `
          <div class="card-row" style="padding:5px 0;border-bottom:1px dashed var(--border);">
            <span style="font-size:12px;font-weight:800;">${K.esc(lbl)}</span>
            <input type="checkbox" class="sw-inp" ${c[k] ? 'checked' : ''} onchange="Kora.state.cfg['${k}']=this.checked;Kora.saveState();">
          </div>`).join('')}
      </div>`, `
      <button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal();Kora.ui.renderView();">${K.esc(K.t('close'))}</button>`);
  }

  const KoraAdmin = {
    renderSetupPage, openItemModal, saveItem, delItem, openBulkImportModal, runBulkImport,
    openBranchModal, saveBranch, openPeriodLockModal, setPeriodLock,
    openRackModal, saveRack, delRack,
    openBankModal, saveBank,
    openSupplierModal, saveSupplier,
    delSupplier(id) { K.state.suppliers = K.state.suppliers.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    openCustomerModal, saveCustomer,
    delCustomer(id) { K.state.customers = K.state.customers.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    openExpenseModal, saveExpense,
    openUserModal, saveUser,
    delUser(id) { K.state.users = K.state.users.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    openChangePinModal, saveChangePin,
    openChannelModal, saveChannel,
    delChannel(id) { K.state.channels = K.state.channels.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    reviewApproval,
    openAdModal, saveAd, shareAdOrder,
    async onAdPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) adPhotoDraft = await K.compressImageFile(f); },
    delAd(id) { K.state.marketAds = K.state.marketAds.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    setErpSub(s) { erpSub = s; K.ui?.renderView(); },
    openFtModal, saveFt,
    async onFtPhoto(inp) { const f = inp?.files?.[0]; if (inp) inp.value = ''; if (f) ftPhotoDraft = await K.compressImageFile(f); },
    delFt(id) { K.state.ftRefs = K.state.ftRefs.filter((x) => !K.sameId(x.id, id)); K.saveState(); K.ui?.renderView(); },
    openDamageModal, saveDamage, openHandoverModal, confirmHandover,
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
    exportBackup, importBackup, openFormCfgModal,
    saveOrgSettings() {
      const am = (document.getElementById('stAmN')?.value || '').trim();
      const en = (document.getElementById('stEnN')?.value || '').trim();
      if (am) K.state.org.amName = am;
      if (en) K.state.org.enName = en;
      K.state.vatRate = Math.max(0, Math.min(50, Number(document.getElementById('stVat')?.value || 15)));
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    toggleCfg(key, val) {
      K.state.cfg[key] = Boolean(val);
      K.saveState(); K.ui?.renderAll();
    }
  };

  K.mod.admin = KoraAdmin;
  global.KoraAdmin = KoraAdmin;
})(window);
