// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0) — Full-Screen Live Grid & WYSIWYG Export (kora-grid.js)
// Isolated Stock & Finance spreadsheet workspaces, real P&L, drag-resizable columns,
// custom/formula columns, Undo/Redo, Saved Views, WYSIWYG PDF, Excel (.xls) & CSV.
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  let gridOpen = false;
  let gridDomain = 'stock'; // 'stock' | 'finance'
  let stockTab = 'daily';   // 'daily' | 'weekly' | 'last_week' | 'monthly' | 'all' | 'history'
  let finTab = 'cashflow';  // 'cashflow' | 'banks' | 'credit' | 'pnl'
  let refDate = K.todayEatIso();
  let gridSearch = '';
  let gridSearchOpen = false;
  let gridMenuOpen = false;
  let selectedColKey = null;
  let dailySort = 'DOC';   // 'DOC' | 'TIME'
  let zeroOnly = false;
  let showActions = false;
  let selectedRows = {};   // { rowId: rowObj }
  let gridRowLimit = 200;

  const undoStacks = { stock: [], finance: [] };
  const redoStacks = { stock: [], finance: [] };

  const COLOR_SWATCHES = ['', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#a855f7', '#0f172a', '#ffffff'];
  const BG_SWATCHES = ['', 'rgba(14,165,233,0.16)', 'rgba(16,185,129,0.16)', 'rgba(245,158,11,0.16)', 'rgba(239,68,68,0.16)', 'rgba(168,85,247,0.16)'];

  function getStyle() {
    const st = K.state.gridStyles;
    if (!st[gridDomain]) {
      st[gridDomain] = { theme: 'auto', fontSize: 11, rowPad: 5, bold: true, italic: false, wrap: false, hideZero: false, showSubtot: false, showSign: false, paper: 'MOBILE', colWidths: {}, colStyles: {}, collapsedCats: {} };
    }
    const cur = st[gridDomain];
    if (!cur.colWidths) cur.colWidths = {};
    if (!cur.colStyles) cur.colStyles = {};
    if (!cur.collapsedCats) cur.collapsedCats = {};
    return cur;
  }

  function snapshotStyle() {
    try {
      const snap = JSON.stringify(getStyle());
      const stk = undoStacks[gridDomain];
      if (stk.length && stk[stk.length - 1] === snap) return;
      stk.push(snap);
      if (stk.length > 20) stk.shift();
      redoStacks[gridDomain] = [];
    } catch {}
  }

  function undo() {
    const stk = undoStacks[gridDomain];
    if (!stk.length) { K.ui?.toast(K.L('የሚመለስ ለውጥ የለም', 'Nothing to undo'), 'warn'); return; }
    K.vib(14);
    try {
      const prev = JSON.parse(stk.pop());
      redoStacks[gridDomain].push(JSON.stringify(getStyle()));
      K.state.gridStyles[gridDomain] = prev;
      K.saveState();
      renderOverlay();
    } catch {
      K.ui?.toast(K.L('Undo አልተሳካም', 'Undo failed'), 'err');
    }
  }

  function redo() {
    const stk = redoStacks[gridDomain];
    if (!stk.length) return;
    K.vib(14);
    try {
      const next = JSON.parse(stk.pop());
      undoStacks[gridDomain].push(JSON.stringify(getStyle()));
      K.state.gridStyles[gridDomain] = next;
      K.saveState();
      renderOverlay();
    } catch {}
  }

  function resolveLightGrid() {
    const st = getStyle();
    if (st.theme === 'light') return true;
    if (st.theme === 'dark') return false;
    return document.documentElement.getAttribute('data-theme') === 'light';
  }

  function getEffectiveColStyle(colKey, defAlign = 'left') {
    const st = getStyle();
    const cs = st.colStyles[colKey] || {};
    return {
      bold: cs.bold !== undefined ? cs.bold : st.bold,
      italic: cs.italic !== undefined ? cs.italic : st.italic,
      align: cs.align || defAlign,
      color: cs.color || '',
      bg: cs.bg || ''
    };
  }

  // Safe numeric parser for formula cells (never turns 'INV-1001' into -1001!)
  function parseCellNumeric(val) {
    if (typeof val === 'number') return Number.isFinite(val) ? val : 0;
    const s = String(val ?? '').trim();
    if (!s || s === '-') return 0;
    const clean = s.replace(/,/g, '').replace(/(ብር|ETB|kg|ኪ\.ግ|\+)/gi, '').trim();
    if (/^[+-]?\d+(?:\.\d+)?$/.test(clean)) return parseFloat(clean);
    return 0;
  }

  function getSysFieldVal(inv, fieldKey, curQty, availQty, resQty) {
    if (!inv) return { disp: '-', num: 0 };
    const canCost = K.hasPerm('costPrice');
    const canSell = K.hasPerm('sellPrice');
    if (fieldKey === 'unit') return { disp: K.getUnitLabel(inv), num: 0 };
    if (fieldKey === 'zoneCode') return { disp: inv.zoneCode || '-', num: 0 };
    if (fieldKey === 'reservedQty') return { disp: K.fmtNum(resQty || 0), num: Number(resQty || 0) };
    if (fieldKey === 'availQty') return { disp: K.fmtNum(availQty ?? curQty ?? 0), num: Number(availQty ?? curQty ?? 0) };
    if (fieldKey === 'unitWeightKg') {
      const w = Number(inv.unitWeightKg || 0);
      return { disp: w > 0 ? K.fmtNum(K.round2(w * Number(curQty || 0))) : '-', num: K.round2(w * Number(curQty || 0)) };
    }
    if (fieldKey === 'buyPrice') {
      if (!canCost) return { disp: K.t('hiddenVal'), num: 0 };
      const c = Number(inv.landedCost || 0);
      return { disp: K.fmtNum(c), num: c };
    }
    if (fieldKey === 'sellPrice') {
      if (!canSell) return { disp: K.t('hiddenVal'), num: 0 };
      const p = Number(inv.sellPrice || 0);
      return { disp: K.fmtNum(p), num: p };
    }
    if (fieldKey === 'stockValue') {
      if (!canCost) return { disp: K.t('hiddenVal'), num: 0 };
      const v = K.round2(Number(availQty ?? curQty ?? 0) * Number(inv.landedCost || 0));
      return { disp: K.fmtNum(v), num: v };
    }
    return { disp: '-', num: 0 };
  }

  function getDateRangeForTab(tab) {
    const end = refDate || K.todayEatIso();
    if (tab === 'daily') return { start: end, end };
    if (tab === 'weekly') {
      const [y, m, d] = end.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dow = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() - (dow - 1));
      return { start: dt.toISOString().slice(0, 10), end };
    }
    if (tab === 'last_week') {
      const [y, m, d] = end.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, d));
      const dow = dt.getUTCDay() || 7;
      dt.setUTCDate(dt.getUTCDate() - (dow - 1));
      const prevEnd = new Date(dt.getTime() - 86400000).toISOString().slice(0, 10);
      const prevStart = new Date(dt.getTime() - 7 * 86400000).toISOString().slice(0, 10);
      return { start: prevStart, end: prevEnd };
    }
    if (tab === 'monthly') return { start: end.slice(0, 7) + '-01', end };
    return { start: '2000-01-01', end: '2099-12-31' };
  }

  // ---------------------------------------------------------------------------
  // Dataset Builder (Stock & Finance — 100% accurate math & branch/date scoped)
  // ---------------------------------------------------------------------------
  function buildDataset() {
    const st = getStyle();
    const br = K.state.branchScope || 'all';
    const q = gridSearch.trim().toLowerCase();
    const customCols = K.state.gridCols[gridDomain] || [];
    const hiddenSet = new Set(K.state.gridHidden[gridDomain] || []);
    const activeBrObj = K.state.branches.find((b) => b.name === br) || K.state.branches[0];
    const lowLim = Number(activeBrObj?.lowLimit ?? 20);

    let baseCols = [], rawRows = [], title = '', subtitle = '', totalsMap = {};

    if (gridDomain === 'stock') {
      const range = getDateRangeForTab(stockTab);
      const brLbl = br === 'all' ? K.t('allBranches') : br;

      if (stockTab === 'matrix') {
        title = K.L('የቅርንጫፎች ክምችት ንጽጽር', 'Multi-Branch Stock Matrix');
        subtitle = `${K.state.branches.length} ${K.L('ቅርንጫፎች', 'Branches')} · ${K.fmtDateDisplay(refDate)}`;
        const brs = K.state.branches || [];
        baseCols = [
          { k: 'item', lbl: K.L('የዕቃ አይነት', 'Item'), w: 155, defAlign: 'left' },
          ...brs.map((b, i) => ({ k: 'br_' + i, lbl: b.name, w: 82, defAlign: 'right' })),
          { k: 'tot', lbl: K.L('ጠቅላላ', 'Total'), w: 78, defAlign: 'right' }
        ];
        const brSums = brs.map(() => 0);
        let grandTot = 0;
        const sorted = (K.state.inventory || []).slice()
          .filter((it) => !q || `${it.name} ${it.category || ''} ${it.sku || ''} ${it.barcode || ''}`.toLowerCase().includes(q))
          .sort((a, b) => (a.category || '').localeCompare(b.category || '') || K.compareItemsSmart(a.name, b.name, a.category || ''));

        sorted.forEach((it) => {
          const map = { item: it.name };
          const numMap = {};
          let rowSum = 0;
          brs.forEach((b, i) => {
            const v = K.getItemStock(it, b.name);
            map['br_' + i] = K.fmtNum(v);
            numMap['br_' + i] = v;
            brSums[i] += v;
            rowSum += v;
          });
          if (st.hideZero && rowSum <= 0) return;
          map.tot = K.fmtNum(rowSum);
          numMap.tot = rowSum;
          grandTot += rowSum;
          const minL = Number(it.minStock || 0) || lowLim;
          rawRows.push({
            rowId: 'it_' + it.id, inv: it, curQty: rowSum,
            rowCls: rowSum <= 0 ? 'kg-zero' : (rowSum <= minL ? 'kg-low' : ''),
            map, numMap
          });
        });
        totalsMap = { item: `${K.L('ጠቅላላ', 'TOTAL')} (${rawRows.length})`, tot: K.fmtNum(grandTot) };
        brs.forEach((_, i) => { totalsMap['br_' + i] = K.fmtNum(brSums[i]); });
      } else if (stockTab === 'history') {
        title = K.L('ሙሉ ዕለታዊ ሌጀር', 'Full Stock Ledger');
        subtitle = `${brLbl} · ≤ ${K.fmtDateDisplay(refDate)}`;
        baseCols = [
          { k: 'doc',   lbl: K.L('ሰነድ / ፓድ', 'Doc / Ref'), w: 96,  defAlign: 'left' },
          { k: 'item',  lbl: K.L('የዕቃ አይነት', 'Item'),      w: 150, defAlign: 'left' },
          { k: 'open',  lbl: K.L('መነሻ', 'Open'),            w: 62,  defAlign: 'right' },
          { k: 'in',    lbl: K.L('ገቢ (+)', 'IN (+)'),       w: 66,  defAlign: 'right' },
          { k: 'out',   lbl: K.L('ወጪ (-)', 'OUT (-)'),      w: 66,  defAlign: 'right' },
          { k: 'bal',   lbl: K.L('ቀሪ', 'Bal'),              w: 66,  defAlign: 'right' },
          { k: 'party', lbl: K.L('ደንበኛ / አቅራቢ', 'Party'),  w: 115, defAlign: 'left' },
          { k: 'date',  lbl: K.L('ቀን', 'Date'),             w: 92,  defAlign: 'center' }
        ];

        let sumIn = 0, sumOut = 0;
        const list = (K.state.warehouseLedger || [])
          .filter((r) => {
            if (br !== 'all' && r.branch !== br) return false;
            if (refDate && r.date && r.date > refDate) return false;
            if (zeroOnly && Number(r.endBal || 0) > 0) return false;
            if (q && !`${r.docNo} ${r.itemName} ${r.party} ${r.ref} ${r.branch} ${r.date}`.toLowerCase().includes(q)) return false;
            return true;
          })
          .slice()
          .sort((a, b) => {
            if (dailySort === 'TIME') return String(a.date || '').localeCompare(String(b.date || '')) || String(a.id || '').localeCompare(String(b.id || ''));
            return (a.date !== b.date ? String(a.date).localeCompare(String(b.date)) : K.docNumInt(a.docNo) - K.docNumInt(b.docNo));
          });

        let prevDoc = '';
        list.forEach((r, idx) => {
          const isV = r.status === 'void';
          if (idx > 0 && r.docNo !== prevDoc) rawRows.push({ isBlank: true });
          const same = r.docNo === prevDoc;
          prevDoc = r.docNo;
          const inQ = isV ? 0 : Number(r.inQty || 0);
          const outQ = isV ? 0 : Number(r.outQty || 0);
          sumIn += inQ; sumOut += outQ;
          const inv = K.state.inventory.find((x) => K.sameId(x.id, r.itemId)) || null;
          rawRows.push({
            rowId: 'wl_' + r.id,
            rawRec: r,
            sameDoc: same,
            inv,
            curQty: Number(r.endBal || 0),
            rowCls: isV ? 'kg-void' : (r.type === 'IN' ? 'kg-in' : (r.type === 'ADJ' ? 'kg-adj' : (Number(r.endBal || 0) <= 0 ? 'kg-zero' : ''))),
            map: {
              doc: same ? '↳' : (r.docNo || '-'),
              item: isV ? `${r.itemName} (${K.t('voidWord')})` : r.itemName,
              open: isV ? '-' : K.fmtNum(r.openBal),
              in: inQ > 0 ? `+${K.fmtNum(inQ)}` : '',
              out: outQ > 0 ? `-${K.fmtNum(outQ)}` : '',
              bal: isV ? '-' : K.fmtNum(r.endBal),
              party: same ? '↳' : `${r.party || '-'}${r.ref && r.ref !== '-' ? ' · ' + r.ref : ''}`,
              date: same ? '↳' : K.fmtDateDisplay(r.date)
            },
            numMap: { open: Number(r.openBal || 0), in: inQ, out: outQ, bal: Number(r.endBal || 0) }
          });
        });

        totalsMap = {
          doc: K.L('ድምር', 'TOTAL'),
          item: `${list.length} ${K.L('መስመር', 'rows')}`,
          open: '', in: `+${K.fmtNum(sumIn)}`, out: `-${K.fmtNum(sumOut)}`, bal: '', party: '', date: ''
        };
      } else {
        const tabLabels = {
          daily: K.t('pDaily'), weekly: K.t('pWeek'), last_week: K.t('pLastWeek'),
          monthly: K.t('pMonth'), all: K.t('pAll')
        };
        title = `${K.L('የክምችት ሠንጠረዥ', 'Stock Sheet')} — ${tabLabels[stockTab] || ''}`;
        subtitle = `${brLbl} · ${stockTab === 'all' ? K.t('pAll') : `${K.fmtDateDisplay(range.start)} – ${K.fmtDateDisplay(range.end)}`}`;

        // Compute movements from FULL ledger first (Category Search NEVER zeroes movements!)
        const mvMap = {};
        const postMap = {};
        (K.state.warehouseLedger || []).forEach((r) => {
          if (r.status !== 'valid') return;
          if (br !== 'all' && r.branch !== br) return;
          const key = String(r.itemId);
          if (r.date > range.end) {
            if (!postMap[key]) postMap[key] = { inQ: 0, outQ: 0, adjQ: 0 };
            if (r.type === 'ADJ') postMap[key].adjQ += Number(r.inQty || 0) - Number(r.outQty || 0);
            else { postMap[key].inQ += Number(r.inQty || 0); postMap[key].outQ += Number(r.outQty || 0); }
          } else if (r.date >= range.start) {
            if (!mvMap[key]) mvMap[key] = { inQ: 0, outQ: 0, adjQ: 0 };
            if (r.type === 'ADJ') mvMap[key].adjQ += Number(r.inQty || 0) - Number(r.outQty || 0);
            else { mvMap[key].inQ += Number(r.inQty || 0); mvMap[key].outQ += Number(r.outQty || 0); }
          }
        });

        const hasAnyAdj = Object.values(mvMap).some((m) => m.adjQ !== 0);
        baseCols = [
          { k: 'item', lbl: K.L('የዕቃ አይነት', 'Item Name'), w: 162, defAlign: 'left' },
          { k: 'open', lbl: K.L('መነሻ', 'Open'),            w: 62,  defAlign: 'right' },
          { k: 'in',   lbl: K.L('የገባ (+)', 'IN (+)'),       w: 66,  defAlign: 'right' },
          { k: 'out',  lbl: K.L('የወጣ (-)', 'OUT (-)'),      w: 66,  defAlign: 'right' },
          ...(hasAnyAdj ? [{ k: 'adj', lbl: K.L('ማስተካከያ', 'Adj'), w: 64, defAlign: 'right' }] : []),
          { k: 'bal',  lbl: K.L('ቀሪ', 'Balance'),           w: 68,  defAlign: 'right' }
        ];

        const groups = {};
        (K.state.inventory || []).forEach((it) => {
          const cat = (it.category || K.L('ጠቅላላ', 'General')).trim();
          if (q && !`${it.name} ${cat} ${it.sku || ''} ${it.zoneCode || ''}`.toLowerCase().includes(q)) return;
          const curNow = K.getItemStock(it, br);
          const resQty = K.getReservedQty(it.id, br);
          const mv = mvMap[String(it.id)] || { inQ: 0, outQ: 0, adjQ: 0 };
          const post = postMap[String(it.id)] || { inQ: 0, outQ: 0, adjQ: 0 };
          const endQty = K.round4(Math.max(0, curNow - post.inQ + post.outQ - post.adjQ));
          const openQty = K.round4(Math.max(0, endQty - mv.inQ + mv.outQ - mv.adjQ));
          if (st.hideZero && endQty <= 0 && mv.inQ <= 0 && mv.outQ <= 0 && mv.adjQ === 0) return;
          if (!groups[cat]) groups[cat] = [];
          groups[cat].push({ inv: it, openQty, inQ: K.round4(mv.inQ), outQ: K.round4(mv.outQ), adjQ: K.round4(mv.adjQ), endQty, resQty, availQty: K.round4(Math.max(0, curNow - resQty)) });
        });

        let tOpen = 0, tIn = 0, tOut = 0, tAdj = 0, tBal = 0, itemCnt = 0;
        Object.keys(groups).sort((a, b) => a.localeCompare(b)).forEach((cat, gi) => {
          if (gi > 0) rawRows.push({ isBlank: true });
          const items = groups[cat].sort((a, b) => K.compareItemsSmart(a.inv.name, b.inv.name, cat));
          const collapsed = Boolean(st.collapsedCats[cat]);
          rawRows.push({ isCat: true, cat, count: items.length, collapsed, catIds: items.map((x) => 'it_' + x.inv.id) });

          let cOpen = 0, cIn = 0, cOut = 0, cAdj = 0, cBal = 0, prevLtz = null;
          items.forEach((x) => {
            itemCnt++;
            cOpen += x.openQty; cIn += x.inQ; cOut += x.outQ; cAdj += x.adjQ; cBal += x.endQty;
            tOpen += x.openQty; tIn += x.inQ; tOut += x.outQ; tAdj += x.adjQ; tBal += x.endQty;
            if (collapsed) return;

            const ltz = K.parseLtzInfo(x.inv.name);
            if (ltz && prevLtz && ltz.groupKey !== prevLtz) rawRows.push({ isBlank: true });
            prevLtz = ltz ? ltz.groupKey : null;

            const rowCls = x.endQty <= 0 ? 'kg-zero' : (x.endQty <= lowLim ? 'kg-low' : '');
            rawRows.push({
              rowId: 'it_' + x.inv.id,
              inv: x.inv,
              curQty: x.endQty,
              availQty: x.availQty,
              resQty: x.resQty,
              rowCls,
              map: {
                item: x.resQty > 0 ? `${x.inv.name} [🔒${K.fmtNum(x.resQty)}]` : x.inv.name,
                open: K.fmtNum(x.openQty),
                in: x.inQ > 0 ? `+${K.fmtNum(x.inQ)}` : '0',
                out: x.outQ > 0 ? `-${K.fmtNum(x.outQ)}` : '0',
                adj: x.adjQ !== 0 ? `${x.adjQ > 0 ? '+' : ''}${K.fmtNum(x.adjQ)}` : '0',
                bal: K.fmtNum(x.endQty)
              },
              numMap: { open: x.openQty, in: x.inQ, out: x.outQ, adj: x.adjQ, bal: x.endQty }
            });
          });

          if (st.showSubtot) {
            rawRows.push({
              isSubtot: true,
              map: {
                item: `${K.L('ንዑስ ድምር', 'Subtotal')} (${items.length})`,
                open: K.fmtNum(cOpen), in: `+${K.fmtNum(cIn)}`, out: `-${K.fmtNum(cOut)}`,
                adj: cAdj !== 0 ? `${cAdj > 0 ? '+' : ''}${K.fmtNum(cAdj)}` : '0',
                bal: K.fmtNum(cBal)
              }
            });
          }
        });

        totalsMap = {
          item: `${K.L('ጠቅላላ', 'TOTAL')} (${itemCnt})`,
          open: K.fmtNum(tOpen), in: `+${K.fmtNum(tIn)}`, out: `-${K.fmtNum(tOut)}`,
          adj: tAdj !== 0 ? `${tAdj > 0 ? '+' : ''}${K.fmtNum(tAdj)}` : '0',
          bal: K.fmtNum(tBal)
        };
      }
    } else {
      // FINANCE DOMAIN (Respects permissions, branchScope, refDate, and REAL P&L!)
      const brLbl = br === 'all' ? K.t('allBranches') : br;
      const canBanks = K.hasPerm('banks');
      const canProfit = K.hasPerm('profit');

      if (finTab === 'banks') {
        title = K.L('የባንክ እና ካዝና ሚዛን', 'Banks & Cash Balances');
        subtitle = `${brLbl} · ${K.fmtDateDisplay(refDate)}`;
        baseCols = [
          { k: 'bank', lbl: K.L('ባንክ / ካዝና', 'Account'), w: 148, defAlign: 'left' },
          { k: 'acc',  lbl: K.L('ሂሳብ ቁጥር', 'Account No'), w: 112, defAlign: 'left' },
          { k: 'open', lbl: K.L('መነሻ', 'Opening'),         w: 84,  defAlign: 'right', isMoney: true },
          { k: 'in',   lbl: K.L('ገቢ (+)', 'Inflow'),       w: 84,  defAlign: 'right', isMoney: true },
          { k: 'out',  lbl: K.L('ወጪ (-)', 'Outflow'),      w: 84,  defAlign: 'right', isMoney: true },
          { k: 'bal',  lbl: K.L('ቀሪ ሚዛን', 'Ending'),      w: 96,  defAlign: 'right', isMoney: true }
        ];

        const banks = canBanks ? K.computeBankMetrics() : [];
        let sO = 0, sI = 0, sX = 0, sE = 0;
        banks.forEach((b) => {
          if (q && !`${b.name} ${b.acc}`.toLowerCase().includes(q)) return;
          sO += b.opening; sI += b.inflow; sX += b.outflow; sE += b.ending;
          rawRows.push({
            rowId: 'bk_' + b.id,
            rowCls: b.ending < 0 ? 'kg-zero' : 'kg-in',
            map: {
              bank: b.name, acc: b.acc || '-',
              open: K.fmtNum(b.opening), in: `+${K.fmtNum(b.inflow)}`,
              out: `-${K.fmtNum(b.outflow)}`, bal: K.fmtMoney(b.ending)
            },
            numMap: { open: b.opening, in: b.inflow, out: b.outflow, bal: b.ending }
          });
        });
        totalsMap = {
          bank: K.L('ጠቅላላ', 'TOTAL'), acc: `${rawRows.length}`,
          open: K.fmtNum(sO), in: `+${K.fmtNum(sI)}`, out: `-${K.fmtNum(sX)}`, bal: K.fmtMoney(sE)
        };
      } else if (finTab === 'credit') {
        title = K.L('የዱቤ መዝገብ', 'Credit Ledger');
        subtitle = `${brLbl} · ${K.fmtDateDisplay(refDate)}`;
        baseCols = [
          { k: 'ref',   lbl: K.L('ሰነድ', 'Doc'),          w: 88,  defAlign: 'left' },
          { k: 'party', lbl: K.L('ደንበኛ / አቅራቢ', 'Party'), w: 142, defAlign: 'left' },
          { k: 'kind',  lbl: K.L('ዓይነት', 'Type'),        w: 86,  defAlign: 'center' },
          { k: 'total', lbl: K.L('ጠቅላላ', 'Total'),        w: 84,  defAlign: 'right', isMoney: true },
          { k: 'paid',  lbl: K.L('የተከፈለ', 'Paid'),        w: 80,  defAlign: 'right', isMoney: true },
          { k: 'due',   lbl: K.L('ቀሪ ዕዳ', 'Balance'),      w: 92,  defAlign: 'right', isMoney: true },
          { k: 'date',  lbl: K.L('ማብቂያ ቀን', 'Due Date'),  w: 90,  defAlign: 'center' }
        ];

        let sTot = 0, sPaid = 0, sDue = 0;
        const today = K.todayEatIso();
        (K.state.creditLedger || []).forEach((c) => {
          if (c.status === 'void') return;
          if (c.type === 'payable' && !canBanks) return;
          if (br !== 'all' && c.branch && c.branch !== br) return;
          const rem = K.round2(Math.max(0, Number(c.total || 0) - Number(c.paid || 0)));
          if (st.hideZero && rem <= 0) return;
          if (q && !`${c.docNo} ${c.party} ${c.items || ''}`.toLowerCase().includes(q)) return;
          sTot += Number(c.total || 0); sPaid += Number(c.paid || 0); sDue += rem;
          const over = rem > 0 && c.dueDate && c.dueDate < today;
          rawRows.push({
            rowId: 'cr_' + c.id,
            rowCls: rem <= 0 ? 'kg-in' : (over ? 'kg-zero' : 'kg-low'),
            map: {
              ref: c.docNo || '-', party: c.party || '-',
              kind: c.type === 'receivable' ? K.t('receivable') : K.t('payable'),
              total: K.fmtNum(c.total), paid: K.fmtNum(c.paid), due: K.fmtMoney(rem),
              date: K.fmtDateDisplay(c.dueDate)
            },
            numMap: { total: Number(c.total || 0), paid: Number(c.paid || 0), due: rem }
          });
        });
        totalsMap = { ref: K.L('ድምር', 'TOTAL'), party: `${rawRows.length}`, kind: '', total: K.fmtNum(sTot), paid: K.fmtNum(sPaid), due: K.fmtMoney(sDue), date: '' };
      } else if (finTab === 'pnl') {
        // REAL Profit & Loss: Gross Profit from Valid Sales - Operating Expenses
        title = K.L('ትርፍ እና ኪሳራ (P&L)', 'Profit & Loss Statement');
        subtitle = `${brLbl} · ≤ ${K.fmtDateDisplay(refDate)}`;
        baseCols = [
          { k: 'doc',    lbl: K.L('ሰነድ', 'Ref'),            w: 90,  defAlign: 'left' },
          { k: 'desc',   lbl: K.L('ዝርዝር', 'Description'),   w: 156, defAlign: 'left' },
          { k: 'rev',    lbl: K.L('ሽያጭ', 'Revenue'),        w: 88,  defAlign: 'right', isMoney: true },
          { k: 'cogs',   lbl: K.L('ወጪ / COGS', 'Cost/Exp'), w: 88,  defAlign: 'right', isMoney: true },
          { k: 'profit', lbl: K.L('የተጣራ ትርፍ', 'Net Profit'), w: 94, defAlign: 'right', isMoney: true },
          { k: 'date',   lbl: K.L('ቀን', 'Date'),            w: 88,  defAlign: 'center' }
        ];

        let tRev = 0, tCost = 0, tNet = 0;
        if (canProfit) {
          (K.state.salesLedger || []).forEach((s) => {
            if (s.status !== 'valid') return;
            if (br !== 'all' && s.branch !== br) return;
            if (refDate && s.date && s.date > refDate) return;
            const desc = `${s.customer} · ${s.itemName}`;
            if (q && !`${s.invNo} ${desc}`.toLowerCase().includes(q)) return;
            const rev = K.round2(s.total || 0);
            const prof = K.round2(s.profit || 0);
            const cogs = K.round2(rev - prof);
            tRev += rev; tCost += cogs; tNet += prof;
            rawRows.push({
              rowId: 'pnl_s_' + s.id,
              rowCls: prof >= 0 ? 'kg-in' : 'kg-zero',
              map: { doc: s.invNo, desc, rev: K.fmtNum(rev), cogs: K.fmtNum(cogs), profit: `${prof >= 0 ? '+' : ''}${K.fmtNum(prof)}`, date: K.fmtDateDisplay(s.date) },
              numMap: { rev, cogs, profit: prof }
            });
          });
          (K.state.expensesLedger || []).forEach((e) => {
            if (e.status === 'void') return;
            if (br !== 'all' && e.branch && e.branch !== br) return;
            if (refDate && e.date && e.date > refDate) return;
            const desc = `${K.L('ወጪ', 'Expense')}: ${e.title}`;
            if (q && !`${desc} ${e.bank || ''}`.toLowerCase().includes(q)) return;
            const amt = K.round2(e.amount || 0);
            tCost += amt; tNet -= amt;
            rawRows.push({
              rowId: 'pnl_e_' + e.id,
              rowCls: 'kg-low',
              map: { doc: 'EXP', desc, rev: '-', cogs: K.fmtNum(amt), profit: `-${K.fmtNum(amt)}`, date: K.fmtDateDisplay(e.date) },
              numMap: { rev: 0, cogs: amt, profit: -amt }
            });
          });
        }
        totalsMap = { doc: K.L('የተጣራ', 'NET'), desc: `${rawRows.length}`, rev: K.fmtNum(tRev), cogs: K.fmtNum(tCost), profit: K.fmtMoney(tNet), date: '' };
      } else {
        // CASHFLOW LEDGER (Sales receipts + Credit collections - Purchase payments - Credit repayments - Expenses)
        title = K.L('የገንዘብ ፍሰት (Cashflow)', 'Cashflow Ledger');
        subtitle = `${brLbl} · ≤ ${K.fmtDateDisplay(refDate)}`;
        baseCols = [
          { k: 'doc',  lbl: K.L('ሰነድ', 'Ref'),            w: 90,  defAlign: 'left' },
          { k: 'desc', lbl: K.L('ዝርዝር / ደንበኛ', 'Detail'), w: 162, defAlign: 'left' },
          { k: 'in',   lbl: K.L('ገቢ (+)', 'Cash In'),     w: 86,  defAlign: 'right', isMoney: true },
          { k: 'out',  lbl: K.L('ወጪ (-)', 'Cash Out'),    w: 86,  defAlign: 'right', isMoney: true },
          { k: 'date', lbl: K.L('ቀን', 'Date'),            w: 90,  defAlign: 'center' }
        ];

        const crAm = K.I18N.am.creditMethod, crEn = K.I18N.en.creditMethod;
        const isCr = (m) => m === crAm || m === crEn;
        let tIn = 0, tOut = 0;

        (K.state.salesLedger || []).forEach((s) => {
          if (s.status !== 'valid') return;
          if (br !== 'all' && s.branch !== br) return;
          if (refDate && s.date && s.date > refDate) return;
          const cashAmt = (s.payments || []).filter((p) => !isCr(p.method)).reduce((a, p) => a + Number(p.amount || 0), 0);
          if (cashAmt <= 0) return;
          const desc = `${s.customer} · ${s.itemName}`;
          if (q && !`${s.invNo} ${desc}`.toLowerCase().includes(q)) return;
          tIn += cashAmt;
          rawRows.push({
            rowId: 'cf_s_' + s.id, rowCls: 'kg-in',
            map: { doc: s.invNo, desc, in: `+${K.fmtNum(cashAmt)}`, out: '-', date: K.fmtDateDisplay(s.date) },
            numMap: { in: cashAmt, out: 0 }
          });
        });
        if (canBanks) {
          (K.state.purchasesLedger || []).forEach((p) => {
            if (p.status === 'void') return;
            if (br !== 'all' && p.branch !== br) return;
            if (refDate && p.date && p.date > refDate) return;
            const cashAmt = (p.payments || []).filter((py) => !isCr(py.method)).reduce((a, py) => a + Number(py.amount || 0), 0);
            if (cashAmt <= 0) return;
            const desc = `${K.L('ግዢ', 'Buy')}: ${p.supplier} · ${p.itemName}`;
            if (q && !`${p.purNo} ${desc}`.toLowerCase().includes(q)) return;
            tOut += cashAmt;
            rawRows.push({
              rowId: 'cf_p_' + p.id, rowCls: 'kg-low',
              map: { doc: p.purNo, desc, in: '-', out: `-${K.fmtNum(cashAmt)}`, date: K.fmtDateDisplay(p.date) },
              numMap: { in: 0, out: cashAmt }
            });
          });
          (K.state.cashLedger || []).forEach((tx) => {
            if (tx.status === 'void') return;
            if (br !== 'all' && tx.branch && tx.branch !== br) return;
            if (refDate && tx.date && tx.date > refDate) return;
            const amt = Number(tx.amount || 0);
            if (amt <= 0) return;
            const desc = `${tx.note || tx.party} (${tx.bank})`;
            if (q && !`${tx.docNo} ${desc}`.toLowerCase().includes(q)) return;
            if (tx.dir === 'IN') tIn += amt; else tOut += amt;
            rawRows.push({
              rowId: 'cf_c_' + tx.id, rowCls: tx.dir === 'IN' ? 'kg-in' : 'kg-low',
              map: { doc: tx.docNo || 'TX', desc, in: tx.dir === 'IN' ? `+${K.fmtNum(amt)}` : '-', out: tx.dir === 'OUT' ? `-${K.fmtNum(amt)}` : '-', date: K.fmtDateDisplay(tx.date) },
              numMap: { in: tx.dir === 'IN' ? amt : 0, out: tx.dir === 'OUT' ? amt : 0 }
            });
          });
          (K.state.expensesLedger || []).forEach((e) => {
            if (e.status === 'void') return;
            if (br !== 'all' && e.branch && e.branch !== br) return;
            if (refDate && e.date && e.date > refDate) return;
            const amt = Number(e.amount || 0);
            const desc = `${K.L('ወጪ', 'Exp')}: ${e.title} (${e.bank || '-'})`;
            if (q && !desc.toLowerCase().includes(q)) return;
            tOut += amt;
            rawRows.push({
              rowId: 'cf_e_' + e.id, rowCls: 'kg-low',
              map: { doc: 'EXP', desc, in: '-', out: `-${K.fmtNum(amt)}`, date: K.fmtDateDisplay(e.date) },
              numMap: { in: 0, out: amt }
            });
          });
          (K.state.bankTransfers || []).forEach((bt) => {
            if (bt.status === 'void') return;
            if (refDate && bt.date && bt.date > refDate) return;
            const amt = Number(bt.amount || 0);
            if (amt <= 0) return;
            const desc = `${K.L('የባንክ ዝውውር', 'Transfer')}: ${bt.fromBank} ➔ ${bt.toBank}${bt.note ? ' · ' + bt.note : ''}`;
            if (q && !`${bt.docNo} ${desc}`.toLowerCase().includes(q)) return;
            tIn += amt; tOut += amt;
            rawRows.push({
              rowId: 'cf_bt_' + bt.id, rowCls: 'kg-adj',
              map: { doc: bt.docNo || 'BTF', desc, in: `+${K.fmtNum(amt)}`, out: `-${K.fmtNum(amt)}`, date: K.fmtDateDisplay(bt.date) },
              numMap: { in: amt, out: amt }
            });
          });
        }
        totalsMap = { doc: K.L('የተጣራ', 'NET'), desc: K.fmtMoney(tIn - tOut), in: `+${K.fmtNum(tIn)}`, out: `-${K.fmtNum(tOut)}`, date: '' };
      }
    }

    // Merge base + custom columns, apply Show/Hide filter
    const allCols = [
      ...baseCols,
      ...customCols.map((c) => ({ ...c, isCustom: true, w: c.w || 96, defAlign: (c.type === 'number' || c.type === 'formula' || c.sysKey === 'buyPrice' || c.sysKey === 'sellPrice' || c.sysKey === 'stockValue') ? 'right' : 'left' }))
    ];
    const visCols = allCols.filter((c) => !hiddenSet.has(c.k));
    const finalCols = visCols.length ? visCols : allCols.slice(0, 1);

    // Evaluate custom columns in 2 passes (non-formula first, then formula so cross-references work!)
    const customSums = {};
    rawRows.forEach((r) => {
      if (r.isCat || r.isBlank || r.isSubtot) return;
      if (!r.numMap) r.numMap = {};
      customCols.filter((cc) => cc.type !== 'formula').forEach((cc) => {
        if (cc.type === 'sys') {
          const sv = getSysFieldVal(r.inv, cc.sysKey, r.curQty, r.availQty, r.resQty);
          r.map[cc.k] = sv.disp;
          r.numMap[cc.k] = sv.num;
          if (sv.num) customSums[cc.k] = (customSums[cc.k] || 0) + sv.num;
        } else {
          const val = K.state.gridCellData?.[r.rowId]?.[cc.k] ?? '';
          r.map[cc.k] = val;
          const nv = parseCellNumeric(val);
          r.numMap[cc.k] = nv;
          if (cc.type === 'number') customSums[cc.k] = (customSums[cc.k] || 0) + nv;
        }
      });
      customCols.filter((cc) => cc.type === 'formula').forEach((cc) => {
        const a = r.numMap[cc.opA] !== undefined ? r.numMap[cc.opA] : parseCellNumeric(r.map[cc.opA]);
        const b = r.numMap[cc.opB] !== undefined ? r.numMap[cc.opB] : parseCellNumeric(r.map[cc.opB]);
        let res = 0;
        if (cc.op === '+') res = a + b;
        else if (cc.op === '-') res = a - b;
        else if (cc.op === '*') res = a * b;
        else if (cc.op === '/') res = b !== 0 ? a / b : 0;
        res = K.round2(res);
        r.map[cc.k] = K.fmtNum(res);
        r.numMap[cc.k] = res;
        customSums[cc.k] = (customSums[cc.k] || 0) + res;
      });
    });

    customCols.forEach((cc) => {
      if (customSums[cc.k] !== undefined) totalsMap[cc.k] = K.fmtNum(K.round2(customSums[cc.k]));
    });

    return { title, subtitle, cols: finalCols, allCols, rows: rawRows, totalsMap };
  }

  // ---------------------------------------------------------------------------
  // Full-Screen Live Grid UI Renderer
  // ---------------------------------------------------------------------------
  function renderOverlay() {
    let ov = document.getElementById('koraLiveGridOverlay');
    if (!gridOpen) {
      if (ov) ov.remove();
      document.body.classList.remove('kg-open');
      return;
    }
    document.body.classList.add('kg-open');
    if (!ov) {
      ov = document.createElement('div');
      ov.id = 'koraLiveGridOverlay';
      document.body.appendChild(ov);
    }

    const st = getStyle();
    const isLight = resolveLightGrid();
    ov.className = `kg-overlay ${isLight ? 'light' : ''}`;

    const ds = buildDataset();
    const selStyle = selectedColKey ? getEffectiveColStyle(selectedColKey, 'left') : { bold: st.bold, italic: st.italic, align: 'left', color: '', bg: '' };
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
    const privCls = K.state.privacyBlur ? ' priv-blur' : '';

    const actColOn = showActions && gridDomain === 'stock';
    const actColW = actColOn ? 68 : 36;
    const colgroupHtml = `<colgroup><col style="width:32px;">${ds.cols.map((c) => `<col style="width:${Number(st.colWidths[c.k] || c.w)}px;">`).join('')}<col style="width:${actColW}px;"></colgroup>`;
    const letterRow = `<tr class="kg-letters"><th class="kg-rn" onclick="KoraGrid.selectCol(null)">#</th>${ds.cols.map((c, i) => `
      <th class="${selectedColKey === c.k ? 'col-sel' : ''}" onclick="KoraGrid.selectCol('${K.escJs(c.k)}')">
        ${letters[i] || (i + 1)}
        <span class="kg-resizer" data-col="${K.esc(c.k)}" data-defw="${c.w}" onclick="event.stopPropagation()"></span>
      </th>`).join('')}<th class="kg-addcol" onclick="KoraGrid.openAddColModal()" title="${K.esc(K.L('አዲስ ዓምድ', 'Add Column'))}">+</th></tr>`;

    const headRow = `<tr class="kg-heads"><th class="kg-rn">1</th>${ds.cols.map((c) => {
      const ef = getEffectiveColStyle(c.k, c.defAlign);
      return `<th class="${selectedColKey === c.k ? 'col-sel' : ''}" style="font-size:${st.fontSize}px;text-align:${ef.align};white-space:${st.wrap ? 'normal' : 'nowrap'};">${K.esc(c.lbl)}</th>`;
    }).join('')}<th style="cursor:pointer;text-align:center;" onclick="KoraGrid.openColManager()">${K.ico('table', 'ic-xs')}</th></tr>`;

    let rn = 1;
    const visibleRows = ds.rows.slice(0, gridRowLimit);
    const bodyHtml = visibleRows.map((r) => {
      if (r.isBlank) return `<tr class="kg-blank"><td class="kg-rn"></td><td colspan="${ds.cols.length + 1}"></td></tr>`;
      rn++;
      if (r.isCat) {
        const allCatSel = (r.catIds || []).length > 0 && r.catIds.every((id) => Boolean(selectedRows[id]));
        return `<tr class="kg-cat ${allCatSel ? 'kg-sel' : ''}"><td class="kg-rn" onclick="KoraGrid.toggleCatSel('${K.escJs(r.cat)}')" title="${K.esc(K.L('ምድብ ምረጥ', 'Select Category'))}">${allCatSel ? '✓' : rn}</td><td colspan="${ds.cols.length + 1}" style="padding:${st.rowPad}px 8px;font-size:${st.fontSize}px;" onclick="KoraGrid.toggleCat('${K.escJs(r.cat)}')">${r.collapsed ? '▸' : '▾'} ${K.esc(r.cat)} (${r.count})</td></tr>`;
      }
      if (r.isSubtot) {
        return `<tr class="kg-subtot"><td class="kg-rn"></td>${ds.cols.map((c) => {
          const ef = getEffectiveColStyle(c.k, c.defAlign);
          return `<td style="padding:${Math.max(3, st.rowPad - 1)}px 7px;text-align:${ef.align};">${K.esc(r.map[c.k] ?? '')}</td>`;
        }).join('')}<td></td></tr>`;
      }
      const isSel = Boolean(selectedRows[r.rowId]);
      let actCell = '<td></td>';
      if (actColOn) {
        if (stockTab === 'history' && r.rawRec && !r.sameDoc) {
          const rec = r.rawRec;
          const isV = rec.status === 'void';
          actCell = `<td style="text-align:center;padding:2px;" onclick="event.stopPropagation()">
            <div style="display:inline-flex;gap:3px;">
              ${isV && rec.type !== 'VOID' ? `<button type="button" class="icon-btn sm" style="width:24px;height:22px;color:var(--emerald);" onclick="KoraOps.toggleLedgerDocVoid('${K.escJs(rec.docNo)}','${K.escJs(rec.branch)}',false)">${K.ico('undo', 'ic-xs')}</button>` : ''}
              ${!isV ? `<button type="button" class="icon-btn sm" style="width:24px;height:22px;" onclick="KoraOps.openEditDocModal('${K.escJs(rec.docNo)}','${K.escJs(rec.branch)}')">${K.ico('edit', 'ic-xs')}</button>` : ''}
              ${K.isOwner() ? `<button type="button" class="icon-btn sm" style="width:24px;height:22px;color:var(--rose);" onclick="KoraOps.hardDeleteLedgerDoc('${K.escJs(rec.docNo)}','${K.escJs(rec.branch)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
            </div>
          </td>`;
        } else if (stockTab !== 'history' && r.inv) {
          actCell = `<td style="text-align:center;padding:2px;" onclick="event.stopPropagation()">
            <div style="display:inline-flex;gap:3px;">
              <button type="button" class="icon-btn sm" style="width:24px;height:22px;color:var(--teal);" onclick="KoraOps.openItemBinCard('${K.escJs(r.inv.id)}')" title="${K.esc(K.L('ታሪክ ካርድ', 'Bin Card'))}">${K.ico('clock', 'ic-xs')}</button>
              <button type="button" class="icon-btn sm" style="width:24px;height:22px;" onclick="KoraAdmin.openItemModal('${K.escJs(r.inv.id)}')">${K.ico('edit', 'ic-xs')}</button>
            </div>
          </td>`;
        }
      }
      return `<tr class="${r.rowCls || ''} ${isSel ? 'kg-sel' : ''}" onclick="KoraGrid.toggleRowSel('${K.escJs(r.rowId)}')"><td class="kg-rn">${isSel ? '✓' : rn}</td>${ds.cols.map((c) => {
        const ef = getEffectiveColStyle(c.k, c.defAlign);
        const editable = c.isCustom && (c.type === 'text' || c.type === 'number');
        const val = r.map[c.k] ?? '';
        const css = [
          `padding:${st.rowPad}px 7px`, `font-size:${st.fontSize}px`, `text-align:${ef.align}`,
          `font-weight:${ef.bold ? '800' : '500'}`, `font-style:${ef.italic ? 'italic' : 'normal'}`,
          `white-space:${st.wrap ? 'normal' : 'nowrap'}`,
          ef.color ? `color:${ef.color}` : '', ef.bg ? `background:${ef.bg}` : ''
        ].filter(Boolean).join(';');
        const clickAttr = editable ? `onclick="event.stopPropagation();KoraGrid.editCell('${K.escJs(r.rowId)}','${K.escJs(c.k)}','${K.escJs(c.lbl)}','${c.type}')"` : '';
        const mask = c.isMoney ? privCls : '';
        return `<td class="${selectedColKey === c.k ? 'col-sel' : ''} ${editable ? 'kg-edit-cell' : ''}${mask}" style="${css}" ${clickAttr}>${K.esc(val)}</td>`;
      }).join('')}${actCell}</tr>`;
    }).join('') + (ds.rows.length > visibleRows.length ? `<tr><td colspan="${ds.cols.length + 2}" style="text-align:center;padding:10px;"><button type="button" class="btn muted sm" onclick="KoraGrid.loadMoreRows()">${K.esc(K.L(`ተጨማሪ ረድፎች አሳይ (${visibleRows.length}/${ds.rows.length})`, `Load More Rows (${visibleRows.length}/${ds.rows.length})`))}</button></td></tr>` : '') || `<tr><td colspan="${ds.cols.length + 2}" style="text-align:center;padding:30px;color:var(--muted);">${K.esc(K.t('noData'))}</td></tr>`;

    const totRow = `<tr class="kg-tot"><td class="kg-rn">Σ</td>${ds.cols.map((c) => {
      const ef = getEffectiveColStyle(c.k, c.defAlign);
      const mask = c.isMoney ? privCls : '';
      return `<td class="${mask}" style="padding:${st.rowPad + 2}px 7px;font-size:${st.fontSize}px;text-align:${ef.align};">${K.esc(ds.totalsMap[c.k] ?? '')}</td>`;
    }).join('')}<td></td></tr>`;

    const bottomTabs = gridDomain === 'stock'
      ? [
          ['daily', K.t('pDaily')], ['weekly', K.t('pWeek')], ['last_week', K.t('pLastWeek')],
          ['monthly', K.t('pMonth')], ['all', K.t('pAll')], ['matrix', K.L('ቅርንጫፎች', 'Branches')], ['history', K.L('ሙሉ ታሪክ', 'Full Log')]
        ].map(([k, lbl]) => `<button type="button" class="kg-stab ${stockTab === k ? 'on' : ''}" onclick="KoraGrid.setTab('${k}')">${K.esc(lbl)}</button>`).join('')
      : [
          ['cashflow', K.L('ገቢ / ወጪ', 'Cashflow')],
          ...(K.hasPerm('banks') ? [['banks', K.L('ባንክ / ካዝና', 'Banks')]] : []),
          ['credit', K.t('sCredit')],
          ...(K.hasPerm('profit') ? [['pnl', K.L('ትርፍ / ኪሳራ', 'P&L')]] : [])
        ].map(([k, lbl]) => `<button type="button" class="kg-stab ${finTab === k ? 'on' : ''}" onclick="KoraGrid.setTab('${k}')">${K.esc(lbl)}</button>`).join('');

    const menuPop = gridMenuOpen ? `
      <div class="kg-menu-pop" onclick="event.stopPropagation()">
        <button type="button" class="kg-mitem" onclick="KoraGrid.openAddColModal()"><span>+ ${K.esc(K.L('አዲስ ዓምድ / ቀመር', 'Add Column / Formula'))}</span><span>+</span></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.openColManager()"><span>${K.esc(K.L('ዓምዶችን አሳይ / ደብቅ', 'Show / Hide Columns'))}</span>${K.ico('table', 'ic-xs')}</button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.openViewsModal()"><span>${K.esc(K.L('የተቀመጡ እይታዎች', 'Saved Views'))}</span><b>${(K.state.gridViews || []).length}</b></button>
        <hr class="kg-msep">
        <button type="button" class="kg-mitem" onclick="KoraGrid.toggleTheme()"><span>${K.esc(isLight ? K.L('ጥቁር ገጽታ', 'Dark View') : K.L('ነጭ ገጽታ', 'Light View'))}</span>${K.ico(isLight ? 'moon' : 'sun', 'ic-xs')}</button>
        ${gridDomain === 'stock' ? `<button type="button" class="kg-mitem" onclick="KoraGrid.toggleActionsCol()"><span>${K.esc(K.L('የማስተካከያ አምድ', 'Edit Actions Column'))}</span><b>${showActions ? '✓' : ''}</b></button>` : ''}
        ${gridDomain === 'stock' && stockTab !== 'history' ? `<button type="button" class="kg-mitem" onclick="KoraGrid.toggleSubtotals()"><span>${K.esc(K.L('የምድብ ንዑስ ድምር', 'Category Subtotals'))}</span><b>${st.showSubtot ? '✓' : ''}</b></button>` : ''}
        <button type="button" class="kg-mitem" onclick="KoraGrid.toggleHideZero()"><span>${K.esc(K.L('ዜሮ ቀሪ ደብቅ', 'Hide Zero Rows'))}</span><b>${st.hideZero ? '✓' : ''}</b></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.toggleSignLine()"><span>${K.esc(K.L('የፊርማ መስመር (PDF)', 'Signature Line'))}</span><b>${st.showSign ? '✓' : ''}</b></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.cyclePaper()"><span>${K.esc(K.L('የወረቀት መጠን', 'Paper Size'))}</span><b>${st.paper}</b></button>
        <hr class="kg-msep">
        <button type="button" class="kg-mitem" onclick="KoraGrid.exportPdf()"><span>${K.esc(K.L('PDF / ህትመት', 'Export PDF / Print'))}</span><b>PDF</b></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.exportXls()"><span>${K.esc(K.L('Excel አውርድ (.xls)', 'Export Excel (.xls)'))}</span><b>XLS</b></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.exportCsv()"><span>${K.esc(K.L('CSV አውርድ', 'Export CSV'))}</span><b>CSV</b></button>
        <button type="button" class="kg-mitem" onclick="KoraGrid.shareSheet()"><span>${K.esc(K.L('ቀጥታ አጋራ', 'Share'))}</span>${K.ico('share', 'ic-xs')}</button>
        <hr class="kg-msep">
        <button type="button" class="kg-mitem" style="color:var(--rose);" onclick="KoraGrid.resetStyle()"><span>${K.esc(K.L('ቅርጸቱን ወደ ነባር መልስ', 'Reset Layout'))}</span>${K.ico('refresh', 'ic-xs')}</button>
      </div>` : '';

    ov.innerHTML = `
      <div class="kg-top">
        <button type="button" class="kg-ibtn" onclick="KoraGrid.close()" title="${K.esc(K.t('close'))}">${K.ico('back', 'ic-sm')}</button>
        <div class="kg-title-wrap">
          <div class="kg-title">${K.esc(ds.title)}</div>
          <div class="kg-sub">${K.esc(ds.subtitle)}</div>
        </div>
        <button type="button" class="kg-ibtn" ${undoStacks[gridDomain].length ? '' : 'disabled'} onclick="KoraGrid.undo()">${K.ico('undo', 'ic-xs')}</button>
        <button type="button" class="kg-ibtn" ${redoStacks[gridDomain].length ? '' : 'disabled'} onclick="KoraGrid.redo()">${K.ico('redo', 'ic-xs')}</button>
        <button type="button" class="kg-ibtn ${gridSearchOpen ? 'on' : ''}" onclick="KoraGrid.toggleSearch()">${K.ico('search', 'ic-xs')}</button>
        <button type="button" class="kg-ibtn ${gridMenuOpen ? 'on' : ''}" onclick="event.stopPropagation();KoraGrid.toggleMenu()">${K.ico('more', 'ic-sm')}</button>
      </div>
      ${menuPop}
      ${gridSearchOpen ? `
        <div class="kg-searchbar">
          <input id="kgSearchInp" class="inp sm" value="${K.esc(gridSearch)}" placeholder="${K.esc(K.L('ዕቃ፣ ምድብ ወይም ሰነድ ፈልግ...', 'Search item, category, doc...'))}" oninput="KoraGrid.setQuery(this.value)">
          <input type="date" class="inp sm mono" style="width:126px;" value="${K.esc(refDate)}" onchange="KoraGrid.setDate(this.value)">
          ${gridDomain === 'stock' && stockTab === 'history' ? `
            <button type="button" class="kg-ibtn ${dailySort === 'TIME' ? 'on' : ''}" style="width:auto;padding:0 7px;font-size:10px;font-weight:900;" onclick="KoraGrid.toggleDailySort()">${dailySort === 'DOC' ? '1-9' : K.ico('clock', 'ic-xs')}</button>
            <button type="button" class="kg-ibtn ${zeroOnly ? 'on' : ''}" style="width:28px;font-weight:900;color:var(--amber);" onclick="KoraGrid.toggleZeroOnly()">0</button>` : ''}
        </div>` : ''}
      <div class="kg-fmtbar">
        <button type="button" class="kg-fbtn ${selStyle.bold ? 'on' : ''}" onclick="KoraGrid.toggleFmt('bold')"><b>B</b></button>
        <button type="button" class="kg-fbtn ${selStyle.italic ? 'on' : ''}" onclick="KoraGrid.toggleFmt('italic')"><i>I</i></button>
        <button type="button" class="kg-fbtn" onclick="KoraGrid.stepFont(-1)">A−</button>
        <span class="kg-fsize">${st.fontSize}</span>
        <button type="button" class="kg-fbtn" onclick="KoraGrid.stepFont(1)">A+</button>
        <button type="button" class="kg-fbtn" onclick="KoraGrid.cycleAlign()">${K.ico(selStyle.align === 'center' ? 'alignC' : (selStyle.align === 'right' ? 'alignR' : 'alignL'), 'ic-xs')}</button>
        <button type="button" class="kg-fbtn ${st.wrap ? 'on' : ''}" onclick="KoraGrid.toggleWrap()">${K.ico('wrap', 'ic-xs')}</button>
        ${selectedColKey ? `
          <button type="button" class="kg-fbtn" onclick="KoraGrid.openColColorModal()" title="${K.esc(K.L('ቀለም', 'Color'))}">${K.ico('palette', 'ic-xs')}</button>
          <span class="pill teal" style="font-size:10px;white-space:nowrap;">${K.esc(ds.cols.find((c) => c.k === selectedColKey)?.lbl || selectedColKey)}</span>` : ''}
      </div>
      <div class="kg-wrap" onclick="KoraGrid.closeMenu()">
        <table class="kg-tbl">
          ${colgroupHtml}
          <thead>${letterRow}${headRow}</thead>
          <tbody>${bodyHtml}</tbody>
          <tfoot>${totRow}</tfoot>
        </table>
      </div>
      ${Object.keys(selectedRows).length ? `
        <div class="kg-pdf-bar">
          <button type="button" class="btn muted sm" onclick="KoraGrid.clearSelection()">${K.esc(K.t('clear'))} (${Object.keys(selectedRows).length})</button>
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn primary sm" onclick="KoraGrid.shareSelectedText()">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('ጽሑፍ', 'Text'))}</span></button>
            <button type="button" class="btn teal sm" onclick="KoraGrid.exportSelectedPdf()">PDF</button>
            <button type="button" class="btn emerald sm" onclick="KoraGrid.shareSelectedPdf()">${K.esc(K.t('share'))}</button>
          </div>
        </div>` : ''}
      <div class="kg-tabs">${bottomTabs}</div>`;

    bindResizers(ov, st);
  }

  function bindResizers(ov, st) {
    ov.querySelectorAll('.kg-resizer').forEach((handle) => {
      handle.onpointerdown = (e) => {
        e.preventDefault(); e.stopPropagation();
        const colKey = handle.dataset.col;
        const startX = e.clientX;
        const startW = Number(st.colWidths[colKey] || handle.dataset.defw || 90);
        const allHandles = Array.from(ov.querySelectorAll('.kg-resizer'));
        const idx = allHandles.indexOf(handle);
        const colEl = ov.querySelectorAll('colgroup col')[idx + 1];
        let moved = false, curW = startW;

        const onMove = (ev) => {
          const w = Math.max(46, Math.min(340, Math.round(startW + (ev.clientX - startX))));
          if (!moved && w !== startW) { snapshotStyle(); moved = true; }
          curW = w;
          st.colWidths[colKey] = w;
          if (colEl) colEl.style.width = w + 'px';
        };
        const onEnd = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onEnd);
          window.removeEventListener('pointercancel', onEnd);
          if (moved) { st.colWidths[colKey] = curW; K.saveState(); }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onEnd);
        window.addEventListener('pointercancel', onEnd);
      };
    });
  }

  // ---------------------------------------------------------------------------
  // Exact WYSIWYG HTML / PDF / Excel / CSV Export Engine
  // ---------------------------------------------------------------------------
  function buildExactExportHtml(ds) {
    const st = getStyle();
    const isLight = resolveLightGrid();
    const pageBg = isLight ? '#ffffff' : '#0b111b';
    const textClr = isLight ? '#0f172a' : '#f1f5f9';
    const brdClr = isLight ? '#cbd5e1' : '#334155';
    const headBg = isLight ? '#0f172a' : '#1e293b';
    const catBg = isLight ? '#d1fae5' : '#0f2e28';
    const catClr = isLight ? '#065f46' : '#5eead4';
    const paperCss = st.paper === 'MOBILE' ? '110mm 215mm' : (st.paper === 'A4L' ? 'A4 landscape' : (st.paper === 'A5P' ? 'A5 portrait' : 'A4 portrait'));

    const headCells = ds.cols.map((c) => {
      const ef = getEffectiveColStyle(c.k, c.defAlign);
      return `<th style="text-align:${ef.align};font-size:${st.fontSize}px;padding:${st.rowPad + 2}px 6px;border:1px solid ${brdClr};background:${headBg};color:#fff;">${K.esc(c.lbl)}</th>`;
    }).join('');

    const bodyRows = ds.rows.map((r) => {
      if (r.isBlank) return `<tr><td colspan="${ds.cols.length}" style="height:8px;border:none;"></td></tr>`;
      if (r.isCat) return `<tr><td colspan="${ds.cols.length}" style="background:${catBg};color:${catClr};font-weight:900;padding:${st.rowPad + 1}px 8px;border:1px solid ${brdClr};font-size:${st.fontSize}px;">${K.esc(r.cat)} (${r.count})</td></tr>`;
      if (r.isSubtot) {
        return `<tr style="background:${isLight ? '#f1f5f9' : '#111b2a'};font-weight:900;">${ds.cols.map((c) => {
          const ef = getEffectiveColStyle(c.k, c.defAlign);
          return `<td style="text-align:${ef.align};padding:${st.rowPad}px 6px;border:1px solid ${brdClr};font-size:${st.fontSize}px;">${K.esc(r.map[c.k] ?? '')}</td>`;
        }).join('')}</tr>`;
      }
      const rowBg = r.rowCls === 'kg-zero' ? (isLight ? '#fee2e2' : '#351114')
        : r.rowCls === 'kg-low' ? (isLight ? '#fef3c7' : '#2a1a0d')
        : r.rowCls === 'kg-in' ? (isLight ? '#ecfdf5' : '#0c2918')
        : pageBg;
      return `<tr style="background:${rowBg};">${ds.cols.map((c) => {
        const ef = getEffectiveColStyle(c.k, c.defAlign);
        const css = [
          `text-align:${ef.align}`, `font-size:${st.fontSize}px`, `padding:${st.rowPad}px 6px`,
          `border:1px solid ${brdClr}`, `font-weight:${ef.bold ? '800' : '500'}`,
          `font-style:${ef.italic ? 'italic' : 'normal'}`,
          `white-space:${st.wrap ? 'normal' : 'nowrap'}`,
          ef.color ? `color:${ef.color}` : `color:${textClr}`,
          ef.bg ? `background:${ef.bg}` : ''
        ].filter(Boolean).join(';');
        return `<td style="${css}">${K.esc(r.map[c.k] ?? '')}</td>`;
      }).join('')}</tr>`;
    }).join('');

    const footCells = ds.cols.map((c) => {
      const ef = getEffectiveColStyle(c.k, c.defAlign);
      return `<td style="text-align:${ef.align};font-size:${st.fontSize}px;font-weight:900;padding:${st.rowPad + 2}px 6px;border:1px solid ${brdClr};background:${headBg};color:#5eead4;">${K.esc(ds.totalsMap[c.k] ?? '')}</td>`;
    }).join('');

    return `<!DOCTYPE html><html lang="${K.state.lang}"><head><meta charset="UTF-8"><title>${K.esc(ds.title)}</title>
      <style>
        @page { size: ${paperCss}; margin: 10mm; }
        body { margin: 0; padding: 14px; font-family: system-ui, Arial, sans-serif; background: ${pageBg}; color: ${textClr}; }
        .hdr { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #14b8a6; padding-bottom: 8px; margin-bottom: 10px; }
        table { width: 100%; border-collapse: collapse; }
      </style></head><body>
      <div class="hdr">
        <div><div style="font-size:16px;font-weight:900;">${K.esc(K.getOrgName())}</div><div style="font-size:12px;color:#14b8a6;font-weight:800;">${K.esc(ds.title)}</div></div>
        <div style="text-align:right;font-size:11px;opacity:0.85;">${K.esc(ds.subtitle)}</div>
      </div>
      <table><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody><tfoot><tr>${footCells}</tr></tfoot></table>
      ${st.showSign ? `<div style="display:flex;justify-content:space-between;margin-top:22px;font-size:11px;font-weight:800;"><span>${K.esc(K.L('ያዘጋጀው፦ ___________________', 'Prepared by: ___________________'))}</span><span>${K.esc(K.L('ያረጋገጠው፦ ___________________', 'Approved by: ___________________'))}</span></div>` : ''}
    </body></html>`;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2500);
  }

  async function generatePdfBlob(ds) {
    if (!global.html2canvas || !global.jspdf?.jsPDF) return null;
    const st = getStyle();
    const stage = document.getElementById('pdfStage');
    if (!stage) return null;
    try {
      const isLand = st.paper === 'A4L';
      const wPx = st.paper === 'MOBILE' ? 420 : (isLand ? 1050 : (st.paper === 'A5P' ? 560 : 760));
      stage.style.width = wPx + 'px';
      const html = buildExactExportHtml(ds);
      const bodyOnly = html.split('<body>')[1]?.split('</body>')[0] || '';
      stage.innerHTML = `<div style="width:${wPx}px;padding:14px;background:${resolveLightGrid() ? '#fff' : '#0b111b'};color:${resolveLightGrid() ? '#0f172a' : '#f1f5f9'};font-family:system-ui,Arial,sans-serif;">${bodyOnly}</div>`;
      const canvas = await global.html2canvas(stage.firstElementChild, { scale: 1.6, useCORS: true });
      const { jsPDF } = global.jspdf;
      const fmt = st.paper === 'MOBILE' ? [110, 215] : (st.paper === 'A5P' ? 'a5' : 'a4');
      const pdf = new jsPDF({ orientation: isLand ? 'l' : 'p', unit: 'mm', format: fmt });
      const pw = pdf.internal.pageSize.getWidth();
      const ph = pdf.internal.pageSize.getHeight();
      const imgH = (canvas.height * pw) / canvas.width;
      const imgData = canvas.toDataURL('image/jpeg', 0.92);
      let leftH = imgH, y = 0;
      pdf.addImage(imgData, 'JPEG', 0, y, pw, imgH);
      leftH -= ph;
      while (leftH > 1) {
        y -= ph;
        pdf.addPage();
        pdf.addImage(imgData, 'JPEG', 0, y, pw, imgH);
        leftH -= ph;
      }
      return pdf.output('blob');
    } catch {
      return null;
    } finally {
      stage.innerHTML = '';
    }
  }

  // ---------------------------------------------------------------------------
  // Public KoraGrid API
  // ---------------------------------------------------------------------------
  const KoraGrid = {
    isOpen: () => gridOpen,
    open(domain = 'stock', initialTab = null) {
      gridDomain = domain === 'finance' ? 'finance' : 'stock';
      if (initialTab) {
        if (gridDomain === 'stock') stockTab = initialTab;
        else finTab = initialTab;
      }
      refDate = K.todayEatIso();
      gridOpen = true;
      gridMenuOpen = false;
      selectedColKey = null;
      K.vib(16);
      K.ui?.ensureBackGuard?.();
      renderOverlay();
    },
    close() {
      if (!gridOpen) return;
      gridOpen = false;
      gridMenuOpen = false;
      selectedColKey = null;
      selectedRows = {};
      gridRowLimit = 200;
      renderOverlay();
    },
    loadMoreRows() { gridRowLimit += 200; K.vib(10); renderOverlay(); },
    setTab(tab) {
      K.vib(12);
      if (gridDomain === 'stock') stockTab = tab;
      else finTab = tab;
      selectedColKey = null; selectedRows = {}; gridRowLimit = 200;
      renderOverlay();
    },
    setDate(d) { refDate = d || K.todayEatIso(); renderOverlay(); },
    setQuery(v) {
      gridSearch = String(v || '');
      if (this._qTimer) clearTimeout(this._qTimer);
      this._qTimer = setTimeout(() => {
        const pos = document.getElementById('kgSearchInp')?.selectionStart;
        const wrap = document.querySelector('.kg-wrap');
        const prevScroll = wrap ? wrap.scrollLeft : 0;
        renderOverlay();
        const wrap2 = document.querySelector('.kg-wrap');
        if (wrap2) wrap2.scrollLeft = prevScroll;
        const inp = document.getElementById('kgSearchInp');
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos ?? inp.value.length, pos ?? inp.value.length); } catch {} }
      }, 110);
    },
    toggleSearch() { gridSearchOpen = !gridSearchOpen; if (!gridSearchOpen) gridSearch = ''; renderOverlay(); if (gridSearchOpen) setTimeout(() => document.getElementById('kgSearchInp')?.focus(), 40); },
    toggleMenu() { gridMenuOpen = !gridMenuOpen; renderOverlay(); },
    closeMenu() { if (gridMenuOpen) { gridMenuOpen = false; renderOverlay(); } },
    selectCol(colKey) { K.vib(10); selectedColKey = selectedColKey === colKey ? null : colKey; renderOverlay(); },
    toggleCat(cat) { const st = getStyle(); st.collapsedCats[cat] = !st.collapsedCats[cat]; K.saveState(); renderOverlay(); },
    undo, redo,

    toggleFmt(prop) {
      snapshotStyle();
      const st = getStyle();
      if (selectedColKey) {
        st.colStyles[selectedColKey] = st.colStyles[selectedColKey] || {};
        const cur = getEffectiveColStyle(selectedColKey)[prop];
        st.colStyles[selectedColKey][prop] = !cur;
      } else {
        st[prop] = !st[prop];
      }
      K.saveState(); renderOverlay();
    },
    stepFont(d) {
      snapshotStyle();
      const st = getStyle();
      st.fontSize = Math.max(8, Math.min(18, Number(st.fontSize || 11) + d));
      K.saveState(); renderOverlay();
    },
    cycleAlign() {
      snapshotStyle();
      const st = getStyle();
      const order = ['left', 'center', 'right'];
      if (selectedColKey) {
        st.colStyles[selectedColKey] = st.colStyles[selectedColKey] || {};
        const cur = getEffectiveColStyle(selectedColKey).align;
        st.colStyles[selectedColKey].align = order[(order.indexOf(cur) + 1) % 3];
      } else {
        st.align = order[(order.indexOf(st.align || 'left') + 1) % 3];
      }
      K.saveState(); renderOverlay();
    },
    toggleWrap() { snapshotStyle(); const st = getStyle(); st.wrap = !st.wrap; K.saveState(); renderOverlay(); },
    toggleTheme() { snapshotStyle(); const st = getStyle(); st.theme = resolveLightGrid() ? 'dark' : 'light'; gridMenuOpen = false; K.saveState(); renderOverlay(); },
    toggleHideZero() { snapshotStyle(); const st = getStyle(); st.hideZero = !st.hideZero; gridMenuOpen = false; K.saveState(); renderOverlay(); },
    cyclePaper() { snapshotStyle(); const st = getStyle(); const p = ['MOBILE', 'A4P', 'A4L', 'A5P']; st.paper = p[(p.indexOf(st.paper || 'MOBILE') + 1) % p.length]; K.saveState(); renderOverlay(); },
    resetStyle() {
      snapshotStyle();
      K.state.gridStyles[gridDomain] = { theme: 'auto', fontSize: 11, rowPad: 5, bold: true, italic: false, wrap: false, hideZero: false, showSubtot: false, showSign: false, paper: 'MOBILE', colWidths: {}, colStyles: {}, collapsedCats: {} };
      K.state.gridHidden[gridDomain] = [];
      gridMenuOpen = false; selectedColKey = null;
      K.saveState(); renderOverlay();
      K.ui?.toast(K.t('savedOk'), 'ok');
    },

    openColColorModal() {
      if (!selectedColKey) return;
      const ef = getEffectiveColStyle(selectedColKey);
      K.ui?.openModal(K.L('የዓምድ ቀለም', 'Column Color'), `
        <div class="sub-card">
          <label class="lbl">${K.esc(K.L('የጽሑፍ ቀለም', 'Text Color'))}</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${COLOR_SWATCHES.map((c) => `<button type="button" class="swatch ${ef.color === c ? 'on' : ''}" style="background:${c || 'conic-gradient(#0ea5e9,#10b981,#f59e0b,#ef4444)'};" onclick="KoraGrid.setColColor('color','${c}')"></button>`).join('')}
          </div>
          <label class="lbl" style="margin-top:8px;">${K.esc(K.L('የጀርባ ቀለም', 'Fill Color'))}</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${BG_SWATCHES.map((c) => `<button type="button" class="swatch ${ef.bg === c ? 'on' : ''}" style="background:${c || 'transparent'};" onclick="KoraGrid.setColColor('bg','${c}')"></button>`).join('')}
          </div>
        </div>`,
        `<button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
    },
    setColColor(kind, val) {
      if (!selectedColKey) return;
      snapshotStyle();
      const st = getStyle();
      st.colStyles[selectedColKey] = st.colStyles[selectedColKey] || {};
      st.colStyles[selectedColKey][kind] = val;
      K.saveState(); renderOverlay(); this.openColColorModal();
    },

    openAddColModal() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      const colOpts = ds.allCols.map((c) => `<option value="${K.esc(c.k)}">${K.esc(c.lbl)}</option>`).join('');
      const sysOpts = gridDomain === 'stock' ? `
        <option value="unit">${K.esc(K.L('መለኪያ (Unit)', 'Unit'))}</option>
        <option value="zoneCode">${K.esc(K.L('ቦታ / ዞን', 'Zone / Bin'))}</option>
        <option value="reservedQty">${K.esc(K.L('የተያዘ ክምችት', 'Reserved Qty'))}</option>
        <option value="availQty">${K.esc(K.L('የሚሸጥ ክምችት', 'Available Qty'))}</option>
        <option value="unitWeightKg">${K.esc(K.L('ጠቅላላ ክብደት (ኪ.ግ)', 'Total Weight (kg)'))}</option>
        ${K.hasPerm('costPrice') ? `<option value="buyPrice">${K.esc(K.L('መግዣ ዋጋ (WAC)', 'Landed Cost'))}</option><option value="stockValue">${K.esc(K.L('የክምችት ዋጋ', 'Stock Value'))}</option>` : ''}
        ${K.hasPerm('sellPrice') ? `<option value="sellPrice">${K.esc(K.L('መሸጫ ዋጋ', 'Sell Price'))}</option>` : ''}` : '';

      K.ui?.openModal(K.L('አዲስ ዓምድ / ቀመር ጨምር', 'Add Column / Formula'), `
        <div class="sub-card">
          <label class="lbl">${K.esc(K.L('የዓምድ ስም', 'Column Label'))}</label>
          <input id="kgNewLbl" class="inp" placeholder="${K.esc(K.L('ለምሳሌ: ጠቅላላ ዋጋ', 'e.g. Total Value'))}">
          <label class="lbl">${K.esc(K.L('ዓይነት', 'Type'))}</label>
          <select id="kgNewType" class="sel" onchange="KoraGrid.onColTypeChange(this.value)">
            ${sysOpts ? `<option value="sys">${K.esc(K.L('ከሲስተም ዳታ', 'System Field'))}</option>` : ''}
            <option value="formula">${K.esc(K.L('ቀመር (Formula)', 'Formula (A op B)'))}</option>
            <option value="number">${K.esc(K.L('በእጅ ቁጥር', 'Manual Number'))}</option>
            <option value="text">${K.esc(K.L('በእጅ ጽሑፍ', 'Manual Text'))}</option>
          </select>
          <div id="kgSysBox" style="${sysOpts ? '' : 'display:none;'}">
            <label class="lbl">${K.esc(K.L('መረጃ ምረጥ', 'Select Field'))}</label>
            <select id="kgSysKey" class="sel">${sysOpts}</select>
          </div>
          <div id="kgFrmBox" style="${sysOpts ? 'display:none;' : ''}">
            <div class="grid-3">
              <select id="kgOpA" class="sel">${colOpts}</select>
              <select id="kgOp" class="sel"><option value="+">+</option><option value="-">−</option><option value="*">×</option><option value="/">÷</option></select>
              <select id="kgOpB" class="sel">${colOpts}</select>
            </div>
          </div>
        </div>`,
        `<button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
         <button type="button" class="btn teal" onclick="KoraGrid.saveNewCol()">${K.esc(K.t('add'))}</button>`);
    },
    onColTypeChange(val) {
      const sb = document.getElementById('kgSysBox'), fb = document.getElementById('kgFrmBox');
      if (sb) sb.style.display = val === 'sys' ? 'block' : 'none';
      if (fb) fb.style.display = val === 'formula' ? 'block' : 'none';
    },
    saveNewCol() {
      const lbl = (document.getElementById('kgNewLbl')?.value || '').trim();
      const type = document.getElementById('kgNewType')?.value || 'text';
      if (!lbl) return;
      const col = { k: 'c_' + K.uuid().slice(0, 8), lbl, type, w: 96 };
      if (type === 'sys') col.sysKey = document.getElementById('kgSysKey')?.value || 'unit';
      if (type === 'formula') {
        col.opA = document.getElementById('kgOpA')?.value;
        col.op = document.getElementById('kgOp')?.value || '+';
        col.opB = document.getElementById('kgOpB')?.value;
      }
      K.state.gridCols[gridDomain].push(col);
      K.saveState(); K.ui?.closeModal(); renderOverlay(); K.ui?.toast(K.t('savedOk'), 'ok');
    },

    editCell(rowId, colKey, colLbl, colType) {
      const cur = K.state.gridCellData?.[rowId]?.[colKey] ?? '';
      K.ui?.openModal(colLbl, `
        <input id="kgCellInp" type="${colType === 'number' ? 'number' : 'text'}" step="any" class="inp ${colType === 'number' ? 'mono' : ''}" value="${K.esc(cur)}" onkeydown="if(event.key==='Enter') KoraGrid.saveCell('${K.escJs(rowId)}','${K.escJs(colKey)}')">`,
        `<button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
         <button type="button" class="btn teal" onclick="KoraGrid.saveCell('${K.escJs(rowId)}','${K.escJs(colKey)}')">${K.esc(K.t('save'))}</button>`);
      setTimeout(() => document.getElementById('kgCellInp')?.focus(), 40);
    },
    saveCell(rowId, colKey) {
      const val = document.getElementById('kgCellInp')?.value ?? '';
      if (!K.state.gridCellData[rowId]) K.state.gridCellData[rowId] = {};
      K.state.gridCellData[rowId][colKey] = val;
      K.saveState(); K.ui?.closeModal(); renderOverlay();
    },

    openColManager() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      const hid = new Set(K.state.gridHidden[gridDomain] || []);
      K.ui?.openModal(K.L('ዓምዶችን አሳይ / ደብቅ', 'Show / Hide Columns'), `
        <div class="sub-card">
          ${ds.allCols.map((c) => `
            <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
              <span style="font-size:12px;font-weight:800;">${K.esc(c.lbl)}</span>
              <div style="display:flex;align-items:center;gap:6px;">
                ${c.isCustom ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraGrid.delCustomCol('${K.escJs(c.k)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
                <input type="checkbox" class="sw-inp" ${!hid.has(c.k) ? 'checked' : ''} onchange="KoraGrid.toggleColVis('${K.escJs(c.k)}',this)">
              </div>
            </div>`).join('')}
        </div>`,
        `<button type="button" class="btn teal" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
    },
    toggleColVis(colKey, chkEl) {
      const ds = buildDataset();
      const hid = new Set(K.state.gridHidden[gridDomain] || []);
      if (!chkEl.checked) {
        if (ds.allCols.length - hid.size <= 1) {
          chkEl.checked = true;
          K.ui?.toast(K.L('ቢያንስ 1 ዓምድ መታየት አለበት', 'At least 1 column must remain visible'), 'warn');
          return;
        }
        hid.add(colKey);
      } else {
        hid.delete(colKey);
      }
      K.state.gridHidden[gridDomain] = Array.from(hid);
      K.saveState(); renderOverlay();
    },
    delCustomCol(colKey) {
      K.state.gridCols[gridDomain] = (K.state.gridCols[gridDomain] || []).filter((c) => c.k !== colKey);
      K.state.gridHidden[gridDomain] = (K.state.gridHidden[gridDomain] || []).filter((k) => k !== colKey);
      K.saveState(); renderOverlay(); this.openColManager();
    },

    openViewsModal() {
      gridMenuOpen = false; renderOverlay();
      const views = (K.state.gridViews || []).filter((v) => v.domain === gridDomain);
      K.ui?.openModal(K.L('የተቀመጡ እይታዎች', 'Saved Grid Views'), `
        <div class="sub-card">
          <div style="display:flex;gap:6px;">
            <input id="kgViewName" class="inp sm" placeholder="${K.esc(K.L('የእይታ ስም...', 'View name...'))}">
            <button type="button" class="btn teal sm" onclick="KoraGrid.saveView()">${K.esc(K.t('save'))}</button>
          </div>
          ${views.map((v) => `
            <div class="card-row" style="padding:5px 0;border-bottom:1px dashed var(--border);">
              <button type="button" class="btn muted sm" style="flex:1;justify-content:flex-start;" onclick="KoraGrid.loadView('${K.escJs(v.id)}')">${K.esc(v.name)}</button>
              <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraGrid.delView('${K.escJs(v.id)}')">${K.ico('trash', 'ic-xs')}</button>
            </div>`).join('') || `<div style="text-align:center;font-size:11px;color:var(--muted);padding:10px;">${K.esc(K.t('noData'))}</div>`}
        </div>`,
        `<button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
    },
    saveView() {
      const name = (document.getElementById('kgViewName')?.value || '').trim();
      if (!name) return;
      K.state.gridViews.push({
        id: 'gv_' + K.uuid(), domain: gridDomain, name,
        style: JSON.parse(JSON.stringify(getStyle())),
        hidden: (K.state.gridHidden[gridDomain] || []).slice()
      });
      K.saveState(); this.openViewsModal(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    loadView(id) {
      const v = (K.state.gridViews || []).find((x) => K.sameId(x.id, id));
      if (!v) return;
      snapshotStyle();
      K.state.gridStyles[gridDomain] = JSON.parse(JSON.stringify(v.style));
      K.state.gridHidden[gridDomain] = (v.hidden || []).slice();
      K.saveState(); K.ui?.closeModal(); renderOverlay();
    },
    delView(id) {
      K.state.gridViews = (K.state.gridViews || []).filter((x) => !K.sameId(x.id, id));
      K.saveState(); this.openViewsModal();
    },

    async exportPdf() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      K.ui?.toast(K.L('PDF በመዘጋጀት ላይ...', 'Generating PDF...'));
      const blob = await generatePdfBlob(ds);
      const fname = `KoraStock_${gridDomain}_${refDate}.pdf`;
      if (blob) {
        downloadBlob(blob, fname);
        K.ui?.toast(K.t('savedOk'), 'ok');
        return;
      }
      // Popup-free hidden iframe print fallback (PWA & WebView friendly)
      K.ui?.printHtml?.(buildExactExportHtml(ds), ds.title || 'KoraStock');
    },
    exportXls() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      const html = buildExactExportHtml(ds);
      // UTF-8 BOM guarantees Amharic displays properly in Excel!
      const blob = new Blob(['\uFEFF' + html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
      downloadBlob(blob, `KoraStock_${gridDomain}_${refDate}.xls`);
      K.ui?.toast(K.t('savedOk'), 'ok');
    },
    exportCsv() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      const lines = [ds.cols.map((c) => K.csvSafeCell(c.lbl)).join(',')];
      ds.rows.forEach((r) => {
        if (r.isBlank) return;
        if (r.isCat) { lines.push(K.csvSafeCell(`=== ${r.cat} (${r.count}) ===`)); return; }
        lines.push(ds.cols.map((c) => K.csvSafeCell(r.map[c.k] ?? '')).join(','));
      });
      lines.push(ds.cols.map((c) => K.csvSafeCell(ds.totalsMap[c.k] ?? '')).join(','));
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      downloadBlob(blob, `KoraStock_${gridDomain}_${refDate}.csv`);
      K.ui?.toast(K.t('savedOk'), 'ok');
    },
    async shareSheet() {
      gridMenuOpen = false; renderOverlay();
      const ds = buildDataset();
      const blob = await generatePdfBlob(ds);
      const fname = `KoraStock_${gridDomain}_${refDate}.pdf`;
      if (blob && navigator.canShare) {
        const file = new File([blob], fname, { type: 'application/pdf' });
        if (navigator.canShare({ files: [file] })) {
          try { await navigator.share({ title: ds.title, files: [file] }); return; } catch {}
        }
      }
      if (blob && K.api.getToken() && navigator.onLine) {
        const file = new File([blob], fname, { type: 'application/pdf' });
        const tier = gridDomain === 'finance' ? 'FULL_FINANCE' : 'QTY_ONLY';
        const r = await K.api.uploadNotifyFile({ file, reportTitle: ds.title, dataTier: tier });
        if (r?.success) { K.ui?.toast(K.L('ወደ ቻናል ተልኳል', 'Sent to channel'), 'ok'); return; }
      }
      if (blob) { downloadBlob(blob, fname); K.ui?.toast(K.t('savedOk'), 'ok'); }
      else this.exportCsv();
    },

    refresh() { if (gridOpen) renderOverlay(); },
    toggleActionsCol() { showActions = !showActions; gridMenuOpen = false; K.vib(12); renderOverlay(); },
    toggleSubtotals() { snapshotStyle(); const st = getStyle(); st.showSubtot = !st.showSubtot; gridMenuOpen = false; K.saveState(); renderOverlay(); },
    toggleSignLine() { snapshotStyle(); const st = getStyle(); st.showSign = !st.showSign; gridMenuOpen = false; K.saveState(); renderOverlay(); },
    toggleDailySort() { dailySort = dailySort === 'DOC' ? 'TIME' : 'DOC'; K.vib(12); renderOverlay(); },
    toggleZeroOnly() { zeroOnly = !zeroOnly; K.vib(12); renderOverlay(); },
    toggleRowSel(rowId) {
      K.vib(12);
      if (selectedRows[rowId]) delete selectedRows[rowId];
      else selectedRows[rowId] = true;
      renderOverlay();
    },
    toggleCatSel(cat) {
      const ds = buildDataset();
      const catRow = ds.rows.find((r) => r.isCat && r.cat === cat);
      if (!catRow || !catRow.catIds?.length) return;
      K.vib(14);
      const allSel = catRow.catIds.every((id) => Boolean(selectedRows[id]));
      catRow.catIds.forEach((id) => { if (allSel) delete selectedRows[id]; else selectedRows[id] = true; });
      renderOverlay();
    },
    clearSelection() { selectedRows = {}; K.vib(12); renderOverlay(); },
    buildSelectedDataset() {
      const ds = buildDataset();
      const ids = new Set(Object.keys(selectedRows));
      if (!ids.size) return ds;
      const filt = ds.rows.filter((r) => !r.isBlank && !r.isSubtot && !r.isCat && ids.has(r.rowId));
      return { ...ds, rows: filt, title: `${ds.title} (${filt.length})` };
    },
    shareSelectedText() {
      const ds = this.buildSelectedDataset();
      if (gridDomain === 'stock' && stockTab === 'history') {
        const recs = ds.rows.map((r) => r.rawRec).filter(Boolean);
        KoraOps?.openTextShareModal(KoraOps.buildFormattedTextReport('daily', recs));
      } else {
        const items = ds.rows.map((r) => ({ name: r.inv?.name || r.map?.item || r.map?.desc || '-', bal: r.curQty ?? r.map?.bal ?? 0, unit: r.inv ? K.getUnitLabel(r.inv) : '' }));
        KoraOps?.openTextShareModal(KoraOps.buildFormattedTextReport('stock', items));
      }
    },
    async exportSelectedPdf() {
      const ds = this.buildSelectedDataset();
      K.ui?.toast(K.L('PDF በመዘጋጀት ላይ...', 'Generating PDF...'));
      const blob = await generatePdfBlob(ds);
      if (blob) { downloadBlob(blob, `KoraStock_Selected_${refDate}.pdf`); this.clearSelection(); K.ui?.toast(K.t('savedOk'), 'ok'); }
      else this.exportPdf();
    },
    async shareSelectedPdf() {
      const ds = this.buildSelectedDataset();
      const blob = await generatePdfBlob(ds);
      const fname = `KoraStock_Selected_${refDate}.pdf`;
      if (blob && navigator.canShare) {
        const file = new File([blob], fname, { type: 'application/pdf' });
        if (navigator.canShare({ files: [file] })) {
          try { await navigator.share({ title: ds.title, files: [file] }); this.clearSelection(); return; } catch {}
        }
      }
      if (blob) { downloadBlob(blob, fname); this.clearSelection(); K.ui?.toast(K.t('savedOk'), 'ok'); }
    }
  };

  K.grid = KoraGrid;
  global.KoraGrid = KoraGrid;
})(window);
