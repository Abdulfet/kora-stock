// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0 — v36) — Dashboard, Analytics, Trade, Proforma & Shifts
// (kora-trade.js)
// Covers:
// • Dashboard Overview, Finance & Stock Previews, Bank Transfers, Smart Analytics
// • Sales (Exact 0.01 Cent VAT/Payment Engine, Multi-Unit, Floor/Credit Guards,
//   White-Paper Receipt Preview/Print, Atomic Multi-Line Void/Restore + cashLedger)
// • Proforma / Quotations -> 1-Tap Sale Conversion + White-Paper PDF Print
// • Purchases (Multi-Unit Engine, Exact Base-Unit WAC, Supplier Finance Costing)
// • Credit (cashLedger Accounting, Global FT Deduplication) & Timestamp-Isolated Shifts
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;
  if (!K.mod) K.mod = {};

  let saleDraft = null;
  let purDraft = null;
  let finApproveDraft = null;
  let proformaDraft = null;
  let tradeListLimit = { sales: 50, purchases: 50, credit: 50 };
  let lastTradeFilterSig = '';

  const isCreditMethod = (m) => m === K.I18N.am.creditMethod || m === K.I18N.en.creditMethod;

  function isCashBank(bankName) {
    const b = (K.state.banks || []).find((x) => x.name === bankName);
    if (!b) return false;
    return Boolean(b.isCash || /^CASH/i.test(b.acc || '') || /ካዝና|cash/i.test(b.name || ''));
  }

  function getBranchUuidByName(brName) {
    if (!brName || brName === 'all') return null;
    const b = (K.state.branches || []).find((x) => x.name === brName);
    return b && /^[0-9a-f-]{36}$/i.test(String(b.id || '')) ? b.id : null;
  }

  // Exact integer-cent math helper (prevents floating-point 1-Birr rounding drift)
  function toCents(v) { return Math.round((Number(v || 0) + Number.EPSILON) * 100); }
  function fromCents(c) { return Math.round(Number(c || 0)) / 100; }

  function fmtSignedFlow(val, sign) {
    const n = K.round2(val || 0);
    if (n <= 0) return '0';
    return `${sign}${K.fmtNum(n)}`;
  }

  // ---------------------------------------------------------------------------
  // 1. Actionable Notifications Engine (Branch & Permission Scoped)
  // ---------------------------------------------------------------------------
  function collectNotifications() {
    const br = K.state.branchScope;
    const me = K.curUser();
    const effBr = (me?.branch && me.branch !== 'all') ? me.branch : br;
    const matchBr = (b) => effBr === 'all' || !b || b === effBr;

    const loadMap = new Map();
    (K.state.salesLedger || []).forEach((s) => {
      if (s.status !== 'valid') return;
      if (s.fulfillmentStatus !== 'PENDING_LOAD' && s.fulfillmentStatus !== 'PARTIAL') return;
      if (!matchBr(s.branch)) return;
      const rem = K.round4(Math.max(0, Number(s.orderedQty ?? s.qty ?? 0) - Number(s.dispatchedQty ?? 0)));
      if (rem <= 0) return;
      if (!loadMap.has(s.invNo)) {
        loadMap.set(s.invNo, { invNo: s.invNo, branchDoc: s.branchDoc, customer: s.customer, branch: s.branch, date: s.date, lines: [] });
      }
      loadMap.get(s.invNo).lines.push({ saleId: s.id, itemId: s.itemId, itemName: s.itemName, unit: s.unit, rem });
    });

    const loads = Array.from(loadMap.values());
    const inbound = (K.state.purchasesLedger || []).filter((p) => p.status === 'pending' && matchBr(p.branch));
    const transfers = (K.state.branchTransfers || []).filter((tr) => tr.status === 'IN_TRANSIT' && matchBr(tr.toBranch));
    const finPend = (K.hasPerm('costPrice') || K.hasPerm('banks'))
      ? (K.state.pendingFinanceDeliveries || []).filter((d) => d.status === 'PENDING_FINANCE' && matchBr(d.branch))
      : [];
    const payables = K.hasPerm('pay')
      ? (K.state.creditLedger || []).filter((c) => c.type === 'payable' && c.status === 'approved' && c.total > c.paid)
      : [];
    const approvals = K.hasPerm('approve')
      ? (K.state.pendingApprovals || []).filter((a) => matchBr(a.branch))
      : [];
    const leaves = (K.isOwner() || K.hasPerm('approve'))
      ? (K.state.hr?.leaves || []).filter((lv) => lv.status === 'PENDING')
      : [];
    const gatePasses = (K.state.gatePasses || []).filter((g) => g.status === 'ISSUED' && matchBr(g.branch));

    const total = loads.length + inbound.length + transfers.length + finPend.length + payables.length + approvals.length + leaves.length;
    return { loads, inbound, transfers, finPend, payables, approvals, leaves, gatePasses, total };
  }

  function openNotificationCenter() {
    K.vib(16);
    const n = collectNotifications();
    const secs = [];

    if (n.loads.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--teal);">${K.esc(K.t('pendingLoad'))} (${n.loads.length})</b>
          ${n.loads.map((g) => `
            <div class="notif-item">
              <div style="min-width:0;">
                <b>${K.esc(g.branchDoc || g.invNo)} · ${K.esc(g.customer)}</b>
                <div class="muted-sm">${K.esc(g.branch)} · ${g.lines.map((l) => `${K.esc(l.itemName)} (${K.fmtNum(l.rem)})`).join('፣ ')}</div>
              </div>
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button type="button" class="btn muted sm" onclick="Kora.ui.closeModal();KoraTrade.queueSaleToTally('${K.escJs(g.invNo)}')">${K.ico('tally', 'ic-xs')}</button>
                <button type="button" class="btn teal sm" onclick="Kora.ui.closeModal();KoraTrade.openLoadSaleModal('${K.escJs(g.invNo)}')">${K.esc(K.t('loadNow'))}</button>
              </div>
            </div>`).join('')}
        </div>`);
    }

    if (n.inbound.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--amber);">${K.esc(K.t('pendingInbound'))} (${n.inbound.length})</b>
          ${n.inbound.map((p) => `
            <div class="notif-item warn">
              <div style="min-width:0;">
                <b>${K.esc(p.itemName)} · ${K.fmtNum(p.qty)} ${K.esc(p.unit)}</b>
                <div class="muted-sm">${K.esc(p.branchDoc || p.purNo)} · ${K.esc(p.supplier)} · ${K.esc(p.branch)}</div>
              </div>
              <button type="button" class="btn emerald sm" onclick="Kora.ui.closeModal();KoraTrade.receivePendingPurchase('${K.escJs(p.id)}')">${K.esc(K.t('receiveNow'))}</button>
            </div>`).join('')}
        </div>`);
    }

    if (n.transfers.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--primary);">${K.esc(K.t('inTransit'))} (${n.transfers.length})</b>
          ${n.transfers.map((tr) => `
            <div class="notif-item cyan">
              <div style="min-width:0;">
                <b>${K.esc(tr.transferNo)} · ${K.esc(tr.fromBranch)} ➔ ${K.esc(tr.toBranch)}</b>
                <div class="muted-sm">${(tr.items || []).map((x) => `${K.esc(x.name)} (${K.fmtNum(x.sentQty)})`).join('፣ ')}</div>
              </div>
              <button type="button" class="btn primary sm" onclick="Kora.ui.closeModal();KoraOps.openReceiveTransferModal('${K.escJs(tr.id)}')">${K.esc(K.t('receiveNow'))}</button>
            </div>`).join('')}
        </div>`);
    }

    if (n.finPend.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--amber);">${K.esc(K.t('pendingFin'))} (${n.finPend.length})</b>
          ${n.finPend.map((d) => `
            <div class="notif-item warn">
              <div style="min-width:0;">
                <b>${K.esc(d.docNo)} · ${K.esc(d.supplier)}</b>
                <div class="muted-sm">${K.esc(d.branch)} · ${K.esc(K.fmtDateDisplay(d.date))}</div>
              </div>
              <button type="button" class="btn amber sm" onclick="Kora.ui.closeModal();KoraTrade.openApproveFinModal('${K.escJs(d.id)}')">${K.esc(K.t('approveFin'))}</button>
            </div>`).join('')}
        </div>`);
    }

    if (n.payables.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--rose);">${K.esc(K.t('executePay'))} (${n.payables.length})</b>
          ${n.payables.map((c) => `
            <div class="notif-item rose">
              <div style="min-width:0;">
                <b>${K.esc(c.party)} (${K.esc(c.docNo)})</b>
                <div class="muted-sm">${K.esc(K.fmtMoney(c.approvedAmt || (c.total - c.paid)))}</div>
              </div>
              <button type="button" class="btn emerald sm" onclick="Kora.ui.closeModal();KoraTrade.openCreditActionModal('${K.escJs(c.id)}','pay')">${K.esc(K.t('executePay'))}</button>
            </div>`).join('')}
        </div>`);
    }

    if (n.leaves.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--amber);">${K.esc(K.L('የፍቃድ ጥያቄዎች', 'Leave Requests'))} (${n.leaves.length})</b>
          ${n.leaves.map((lv) => `
            <div class="notif-item warn">
              <div style="min-width:0;">
                <b>${K.esc(lv.userName)} · ${K.esc(lv.kind)} (${lv.days}${K.esc(K.L('ቀ', 'd'))})</b>
                <div class="muted-sm">${K.esc(K.fmtDateDisplay(lv.fromDate))} ➔ ${K.esc(K.fmtDateDisplay(lv.toDate))}</div>
              </div>
              <button type="button" class="btn teal sm" onclick="Kora.ui.closeModal();Kora.ui.openSetup('approvals')">${K.esc(K.t('confirm'))}</button>
            </div>`).join('')}
        </div>`);
    }

    if (n.approvals.length) {
      secs.push(`
        <div class="sub-card">
          <b style="color:var(--primary);">${K.esc(K.t('mApprovals'))} (${n.approvals.length})</b>
          ${n.approvals.map((a) => `
            <div class="notif-item cyan">
              <div style="min-width:0;">
                <b>${K.esc(a.itemName)} (${K.fmtNum(a.sysBal)} ➔ ${K.fmtNum(a.counted)})</b>
                <div class="muted-sm">${K.esc(a.branch)} · ${K.esc(a.requestedBy)}</div>
              </div>
              <button type="button" class="btn teal sm" onclick="Kora.ui.closeModal();Kora.ui.openSetup('approvals')">${K.esc(K.t('confirm'))}</button>
            </div>`).join('')}
        </div>`);
    }

    K.ui?.openModal(
      K.t('notifTitle'),
      secs.length ? secs.join('') : `<div class="sub-card" style="text-align:center;color:var(--muted);padding:24px;">${K.esc(K.t('noNotifs'))}</div>`,
      `<button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`
    );
  }

  // ---------------------------------------------------------------------------
  // 2. Dashboard (Overview, Finance Preview + Bank Transfers, Stock, Analytics)
  // ---------------------------------------------------------------------------
  function renderDashboard(sub, root) {
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    if (sub === 'fin') {
      const f = K.computeFinancialSummary(br);
      const negProfStyle = f.netProfit < 0 ? 'color:var(--rose);' : '';
      root.innerHTML = `
        <div class="card-row">
          <b>${K.esc(K.t('sFinReport'))} · ${K.esc(br === 'all' ? K.t('allBranches') : br)}</b>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${K.hasPerm('banks') && K.state.banks.length >= 2 ? `<button type="button" class="btn muted sm" onclick="KoraTrade.openBankTransferModal()">⇄ ${K.esc(K.L('የባንክ ዝውውር', 'Transfer'))}</button>` : ''}
            <button type="button" class="btn teal sm" onclick="KoraGrid.open('finance','cashflow')">${K.ico('table', 'ic-xs')}<span>${K.esc(K.t('openGrid'))}</span></button>
            ${K.hasPerm('profit') ? `<button type="button" class="btn primary sm" onclick="KoraGrid.open('finance','pnl')">${K.esc(K.L('ትርፍ / ኪሳራ', 'P&L'))}</button>` : ''}
          </div>
        </div>
        <div class="kpi-grid">
          <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.t('cashVal'))}</span><span class="kpi-val${priv}">${K.hasPerm('banks') ? K.esc(K.fmtMoney(f.cashEnd)) : K.esc(K.t('hiddenVal'))}</span></div>
          <div class="kpi ${f.netProfit < 0 ? 'rose' : 'emerald'}"><span class="kpi-lbl">${K.esc(K.t('netProfit'))}</span><span class="kpi-val${priv}" style="${negProfStyle}">${K.hasPerm('profit') ? K.esc(K.fmtMoney(f.netProfit)) : K.esc(K.t('hiddenVal'))}</span></div>
          <div class="kpi primary"><span class="kpi-lbl">${K.esc(K.t('receivable'))}</span><span class="kpi-val${priv}">${K.esc(K.fmtMoney(f.recTot))}</span></div>
          <div class="kpi rose"><span class="kpi-lbl">${K.esc(K.t('payable'))}</span><span class="kpi-val${priv}">${K.hasPerm('banks') ? K.esc(K.fmtMoney(f.payTot)) : K.esc(K.t('hiddenVal'))}</span></div>
        </div>
        ${K.hasPerm('banks') ? `
          <div class="card">
            <div class="card-row"><b>${K.esc(K.t('mBanks'))}</b><button type="button" class="btn muted sm" onclick="KoraGrid.open('finance','banks')">${K.ico('table', 'ic-xs')}</button></div>
            <div class="tbl-wrap">
              <table class="tbl">
                <thead><tr><th>${K.esc(K.t('mBanks'))}</th><th class="num">${K.esc(K.L('መነሻ', 'Open'))}</th><th class="num">${K.esc(K.L('ገቢ', 'In'))}</th><th class="num">${K.esc(K.L('ወጪ', 'Out'))}</th><th class="num">${K.esc(K.L('ቀሪ', 'Bal'))}</th></tr></thead>
                <tbody>
                  ${f.banks.filter((b) => !q || `${b.name} ${b.acc}`.toLowerCase().includes(q)).map((b) => `
                    <tr>
                      <td><b>${K.esc(b.name)}</b><div class="muted-sm mono">${K.esc(b.acc || '-')}</div></td>
                      <td class="num${priv}">${K.fmtNum(b.opening)}</td>
                      <td class="num${priv}" style="color:${b.inflow > 0 ? 'var(--emerald)' : 'var(--muted)'};">${fmtSignedFlow(b.inflow, '+')}</td>
                      <td class="num${priv}" style="color:${b.outflow > 0 ? 'var(--rose)' : 'var(--muted)'};">${fmtSignedFlow(b.outflow, '-')}</td>
                      <td class="num${priv}" style="font-weight:900;color:var(--teal);">${K.esc(K.fmtMoney(b.ending))}</td>
                    </tr>`).join('')}
                </tbody>
              </table>
            </div>
          </div>` : ''}`;
      return;
    }

    if (sub === 'stock') {
      renderStockSummaryView(root);
      return;
    }

    if (sub === 'analytics') {
      renderSmartAnalytics(root);
      return;
    }

    // Overview Tab
    const f = K.computeFinancialSummary(br);
    const n = collectNotifications();
    const canBanks = K.hasPerm('banks');
    const canCost = K.hasPerm('costPrice');
    const canProfit = K.hasPerm('profit');
    const negProfStyle = f.netProfit < 0 ? 'color:var(--rose);' : '';

    const showHeroWorth = canBanks && canCost && canProfit;
    root.innerHTML = `
      <div class="hero-card">
        <div class="hero-top">
          <div>
            <div class="hero-lbl">${K.esc(showHeroWorth ? K.t('netWorth') : K.t('stockVal'))}</div>
            <div class="hero-val${priv}">${showHeroWorth ? K.esc(K.fmtMoney(f.netWorth)) : (canCost ? K.esc(K.fmtMoney(f.stockCost)) : `${K.fmtNum(f.stockUnits)} ${K.esc(K.L('ፍሬ', 'units'))}`)}</div>
          </div>
          <span class="pill teal">${K.esc(K.fmtDateDisplay(K.todayEatIso()))}</span>
        </div>
        <div class="hero-meta">
          <div class="hero-stat">
            <span class="hero-stat-l">${K.esc(K.t('cashVal'))}</span>
            <span class="hero-stat-v${priv}" style="color:var(--teal-ink);">${canBanks ? K.esc(K.fmtMoney(f.cashEnd)) : K.esc(K.t('hiddenVal'))}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-l">${K.esc(K.t('stockVal'))}</span>
            <span class="hero-stat-v${priv}">${canCost ? K.esc(K.fmtMoney(f.stockCost)) : `${K.fmtNum(f.stockUnits)} · ${K.state.inventory.length}`}</span>
          </div>
          <div class="hero-stat">
            <span class="hero-stat-l">${K.esc(K.t('netProfit'))}</span>
            <span class="hero-stat-v${priv}" style="color:${f.netProfit < 0 ? 'var(--rose-ink)' : 'var(--emerald-ink)'};">${canProfit ? K.esc(K.fmtMoney(f.netProfit)) : K.esc(K.t('hiddenVal'))}</span>
          </div>
        </div>
        ${canBanks ? `
          <div class="card-row muted-sm" style="padding-top:2px;">
            <span class="${priv}">${K.esc(K.L('ተሰብሳቢ', 'Receivable'))}: <b class="mono" style="color:var(--emerald-ink);">+${K.fmtNum(f.recTot)}</b></span>
            <span class="${priv}">${K.esc(K.L('ተከፋይ', 'Payable'))}: <b class="mono" style="color:var(--rose-ink);">-${K.fmtNum(f.payTot)}</b></span>
          </div>` : ''}
      </div>

      ${n.total > 0 ? `
        <div class="card" style="border-color:var(--amber);">
          <div class="card-row">
            <b style="color:var(--amber);display:inline-flex;align-items:center;gap:6px;">${K.ico('bell', 'ic-sm')}<span>${K.esc(K.t('notifTitle'))} (${n.total})</span></b>
            <button type="button" class="btn amber sm" onclick="KoraTrade.openNotificationCenter()">${K.esc(K.L('ክፈት', 'Open'))}</button>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${n.loads.length ? `<span class="pill teal">${K.esc(K.t('pendingLoad'))}: ${n.loads.length}</span>` : ''}
            ${n.inbound.length ? `<span class="pill amber">${K.esc(K.t('pendingInbound'))}: ${n.inbound.length}</span>` : ''}
            ${n.transfers.length ? `<span class="pill primary">${K.esc(K.t('inTransit'))}: ${n.transfers.length}</span>` : ''}
            ${n.finPend.length ? `<span class="pill amber">${K.esc(K.t('pendingFin'))}: ${n.finPend.length}</span>` : ''}
            ${n.payables.length ? `<span class="pill rose">${K.esc(K.t('executePay'))}: ${n.payables.length}</span>` : ''}
            ${n.approvals.length ? `<span class="pill primary">${K.esc(K.t('mApprovals'))}: ${n.approvals.length}</span>` : ''}
          </div>
        </div>` : ''}

      ${global.KoraIntel ? global.KoraIntel.renderSmartInsightsCardHtml() : ''}

      <div class="card">
        <b style="font-size:13px;">${K.esc(K.L('ፈጣን ሥራዎች', 'Quick Actions'))}</b>
        <div class="quick-grid">
          ${K.hasPerm('sellPrice') ? `<button type="button" class="qa-tile" onclick="KoraTrade.openSaleModal()"><span class="qa-ico teal">${K.ico('plus', 'ic-sm')}</span><span>${K.esc(K.t('newSale'))}</span></button>` : ''}
          ${(K.hasPerm('costPrice') || K.hasPerm('banks')) ? `<button type="button" class="qa-tile" onclick="KoraTrade.openPurchaseModal()"><span class="qa-ico primary">${K.ico('plus', 'ic-sm')}</span><span>${K.esc(K.t('newPurchase'))}</span></button>` : ''}
          <button type="button" class="qa-tile" onclick="KoraGrid.open('stock','daily')"><span class="qa-ico emerald">${K.ico('table', 'ic-sm')}</span><span>${K.esc(K.L('የክምችት ሠንጠረዥ', 'Stock Sheet'))}</span></button>
          ${(K.hasPerm('banks') || K.hasPerm('sellPrice')) ? `<button type="button" class="qa-tile" onclick="KoraGrid.open('finance','cashflow')"><span class="qa-ico amber">${K.ico('bank', 'ic-sm')}</span><span>${K.esc(K.L('የሂሳብ ሠንጠረዥ', 'Finance Sheet'))}</span></button>` : ''}
        </div>
      </div>

      ${canBanks ? `
        <div class="card">
          <div class="card-row"><b>${K.esc(K.t('mBanks'))}</b><span class="pill teal${priv}">${K.esc(K.fmtMoney(f.cashEnd))}</span></div>
          <div class="tbl-wrap">
            <table class="tbl">
              <thead><tr><th>${K.esc(K.t('mBanks'))}</th><th class="num">${K.esc(K.L('መነሻ', 'Open'))}</th><th class="num">${K.esc(K.L('ገቢ', 'In'))}</th><th class="num">${K.esc(K.L('ወጪ', 'Out'))}</th><th class="num">${K.esc(K.L('ቀሪ', 'Ending'))}</th></tr></thead>
              <tbody>
                ${f.banks.filter((b) => !q || `${b.name} ${b.acc}`.toLowerCase().includes(q)).map((b) => `
                  <tr>
                    <td><b>${K.esc(b.name)}</b></td>
                    <td class="num${priv}">${K.fmtNum(b.opening)}</td>
                    <td class="num${priv}" style="color:${b.inflow > 0 ? 'var(--emerald)' : 'var(--muted)'};">${fmtSignedFlow(b.inflow, '+')}</td>
                    <td class="num${priv}" style="color:${b.outflow > 0 ? 'var(--rose)' : 'var(--muted)'};">${fmtSignedFlow(b.outflow, '-')}</td>
                    <td class="num${priv}" style="font-weight:900;">${K.esc(K.fmtMoney(b.ending))}</td>
                  </tr>`).join('')}
              </tbody>
            </table>
          </div>
        </div>` : ''}`;
  }

  function openBankTransferModal() {
    if (!K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    if ((K.state.banks || []).length < 2) { K.ui?.toast(K.L('ቢያንስ 2 ባንክ/ካዝና ያስፈልጋል', 'Need at least 2 accounts'), 'warn'); return; }
    K.ui?.openModal(K.L('የባንክ / ካዝና ዝውውር', 'Internal Account Transfer'), `
      <div class="sub-card">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ከ (ወጪ)', 'From'))}</label><select id="btFrom" class="sel sm">${K.state.banks.map((b, i) => `<option value="${K.esc(b.name)}" ${i === 0 ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select></div>
          <div><label class="lbl">${K.esc(K.L('ወደ (ገቢ)', 'To'))}</label><select id="btTo" class="sel sm">${K.state.banks.map((b, i) => `<option value="${K.esc(b.name)}" ${i === 1 ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select></div>
        </div>
        <label class="lbl">${K.esc(K.L('መጠን', 'Amount'))}</label>
        <input id="btAmt" type="number" min="1" step="any" class="inp sm mono" placeholder="0">
        <input id="btNote" class="inp sm" placeholder="${K.esc(K.t('notePh'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraTrade.saveBankTransfer()">${K.esc(K.t('confirm'))}</button>`);
  }

  function saveBankTransfer() {
    if (!K.hasPerm('banks')) return;
    const fromBank = document.getElementById('btFrom')?.value || '';
    const toBank = document.getElementById('btTo')?.value || '';
    const amount = K.round2(Math.max(0, Number(document.getElementById('btAmt')?.value || 0)));
    const note = (document.getElementById('btNote')?.value || '').trim();
    if (!fromBank || !toBank || fromBank === toBank || amount <= 0) {
      K.ui?.toast(K.L('ሁለት የተለያዩ ሂሳቦች እና ትክክለኛ መጠን ያስገቡ', 'Select two different accounts and valid amount'), 'err');
      return;
    }
    const today = K.todayEatIso();
    const lockBr = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    if (lockBr && K.isDateLocked(lockBr, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const docNo = K.nextDocSeq('BTF');
    const btId = 'bt_' + K.uuid();
    K.state.bankTransfers.unshift({
      id: btId, docNo, fromBank, toBank, amount, note,
      status: 'valid', date: K.todayEatIso(), createdTs: Date.now(), by: K.curUser().name
    });
    const fromBankId = K.getBankIdByName(fromBank);
    const toBankId = K.getBankIdByName(toBank);
    if (fromBankId && toBankId) {
      K.api.enqueueCloudOp('rpc_post_bank_transfer', {
        p_from_bank_id: fromBankId, p_to_bank_id: toBankId, p_amount: amount, p_note: note, p_idempotency_key: btId
      }, null, `BTF: ${docNo}`);
    }
    K.logAudit('BANK_TRANSFER', docNo, `${fromBank} ➔ ${toBank}: ${K.fmtMoney(amount)}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function renderStockSummaryView(root) {
    const periods = [['DAILY', K.t('pDaily')], ['WEEK', K.t('pWeek')], ['LAST_WEEK', K.t('pLastWeek')], ['MONTH', K.t('pMonth')], ['ALL', K.t('pAll')]];
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const rows = K.computePeriodStockRows(K.state.stockPeriod || 'DAILY', br)
      .filter((r) => !q || `${r.name} ${r.category} ${r.zoneCode || ''}`.toLowerCase().includes(q))
      .sort((a, b) => (a.category || '').localeCompare(b.category || '') || K.compareItemsSmart(a.name, b.name, a.category || ''));

    const activeBr = K.state.branches.find((b) => b.name === br) || K.state.branches[0];
    const lowLim = Number(activeBr?.lowLimit ?? 20);

    root.innerHTML = `
      <div class="card-row">
        <div class="chip-row">
          ${periods.map(([k, lbl]) => `<button type="button" class="f-chip ${K.state.stockPeriod === k ? 'on' : ''}" onclick="Kora.state.stockPeriod='${k}';Kora.saveState();Kora.ui.renderView();">${K.esc(lbl)}</button>`).join('')}
        </div>
        <button type="button" class="btn teal sm" onclick="KoraGrid.open('stock','${(K.state.stockPeriod || 'daily').toLowerCase()}')">${K.ico('table', 'ic-xs')}<span>${K.esc(K.t('openGrid'))}</span></button>
      </div>
      <div class="card" style="padding:0;overflow:hidden;">
        <div class="tbl-wrap">
          <table class="tbl">
            <thead>
              <tr>
                <th>${K.esc(K.L('ዕቃ', 'Item'))}</th>
                <th class="num">${K.esc(K.L('መነሻ', 'Open'))}</th>
                <th class="num">+</th>
                <th class="num">−</th>
                <th class="num">${K.esc(K.L('ቀሪ', 'Bal'))}</th>
              </tr>
            </thead>
            <tbody>
              ${rows.map((r) => {
                const cls = r.curQty <= 0 ? 'r-zero' : (r.curQty <= lowLim ? 'r-low' : '');
                return `
                  <tr class="${cls}" onclick="KoraAdmin.openItemModal('${K.escJs(r.id)}')">
                    <td>
                      <b>${K.esc(r.name)}</b>
                      <div class="muted-sm">${K.esc(r.category)} · ${K.esc(r.zoneCode || '-')}${r.resQty > 0 ? ` · ${K.L('የተያዘ', 'Res')}:${K.fmtNum(r.resQty)}` : ''}</div>
                    </td>
                    <td class="num">${K.fmtNum(r.openQ)}</td>
                    <td class="num" style="color:var(--emerald);">${r.inQ > 0 ? '+' + K.fmtNum(r.inQ) : '0'}</td>
                    <td class="num" style="color:var(--rose);">${r.outQ > 0 ? '-' + K.fmtNum(r.outQ) : '0'}</td>
                    <td class="num" style="font-weight:900;">${K.fmtNum(r.curQty)} ${K.esc(K.getUnitLabel(r))}</td>
                  </tr>`;
              }).join('') || `<tr><td colspan="5" style="text-align:center;padding:18px;color:var(--muted);">${K.esc(K.t('noData'))}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // 3. Smart Analytics (Local + Cloud with branchUuid, Transfer-Excluded Burn)
  // ---------------------------------------------------------------------------
  function computeLocalAnalytics() {
    const cfg = K.state.analyticsCfg || { windowDays: 30, leadDays: 7, coverDays: 21 };
    const win = Math.max(7, Math.min(365, Number(cfg.windowDays || 30)));
    const lead = Math.max(1, Math.min(90, Number(cfg.leadDays || 7)));
    const cover = Math.max(3, Math.min(180, Number(cfg.coverDays || 21)));
    const br = K.state.branchScope;
    const cutoffIso = K.todayEatIso(-win);
    const today = K.todayEatIso();
    const canCost = K.hasPerm('costPrice'), canSell = K.hasPerm('sellPrice'), canProfit = K.hasPerm('profit'), canBanks = K.hasPerm('banks');

    const outMap = {};
    (K.state.warehouseLedger || []).forEach((r) => {
      if (r.status !== 'valid' || r.type !== 'OUT' || r.reason === 'TRANSFER_OUT') return;
      if (br !== 'all' && r.branch !== br) return;
      if (r.date && r.date < cutoffIso) return;
      outMap[String(r.itemId)] = (outMap[String(r.itemId)] || 0) + Number(r.outQty || 0);
    });

    const revMap = {};
    (K.state.salesLedger || []).forEach((s) => {
      if (s.status !== 'valid') return;
      if (br !== 'all' && s.branch !== br) return;
      if (s.date && s.date < cutoffIso) return;
      const k = String(s.itemId);
      if (!revMap[k]) revMap[k] = { rev: 0, prof: 0, directQty: 0 };
      revMap[k].rev += Number(s.total || 0);
      revMap[k].prof += Number(s.profit || 0);
      if (s.isDirect) revMap[k].directQty += Number(s.orderedQty ?? s.qty ?? 0);
    });

    const items = K.state.inventory.map((it) => {
      const k = String(it.id);
      const stock = K.getAvailableStock(it, br);
      const outQty = K.round4((outMap[k] || 0) + (revMap[k]?.directQty || 0));
      const burn = Number((outQty / win).toFixed(3));
      const daysLeft = burn > 0 ? Math.min(3650, Number((stock / burn).toFixed(1))) : null;
      const suggest = Math.max(0, Math.ceil(burn * (lead + cover) - stock));
      let urgency = 'OK';
      if ((daysLeft !== null && daysLeft <= lead) || (stock <= 0 && outQty > 0)) urgency = 'CRITICAL';
      else if (daysLeft !== null && daysLeft <= lead + 7) urgency = 'SOON';
      const velocity = outQty <= 0 && stock > 0 ? 'DEAD' : (burn >= 2 ? 'FAST' : (burn >= 0.4 ? 'MEDIUM' : (outQty > 0 ? 'SLOW' : 'IDLE')));
      return {
        item_id: it.id, name: it.name, unit: K.getUnitLabel(it), zone: it.zoneCode || '-',
        current_qty: stock, out_qty: outQty, daily_burn: burn, days_left: daysLeft,
        suggested_qty: suggest, urgency, velocity, expiry_date: it.expiry || '',
        landed_cost: Number(it.landedCost || 0), revenue: revMap[k]?.rev || 0, profit: revMap[k]?.prof || 0
      };
    });

    const totRev = items.reduce((a, b) => a + b.revenue, 0);
    let cum = 0;
    items.slice().sort((a, b) => b.revenue - a.revenue).forEach((it) => {
      cum += it.revenue;
      const share = totRev > 0 ? cum / totRev : 1;
      it.abc_tier = totRev <= 0 ? 'C' : (share <= 0.75 ? 'A' : (share <= 0.93 ? 'B' : 'C'));
    });

    const reorder = items.filter((x) => x.suggested_qty > 0 && (x.urgency === 'CRITICAL' || x.urgency === 'SOON'))
      .sort((a, b) => Number(b.urgency === 'CRITICAL') - Number(a.urgency === 'CRITICAL') || (a.days_left ?? 9999) - (b.days_left ?? 9999))
      .map((r) => ({ ...r, est_budget: canCost ? Math.round(r.suggested_qty * r.landed_cost) : null }));
    const fast = items.filter((x) => x.out_qty > 0).sort((a, b) => b.out_qty - a.out_qty).slice(0, 15)
      .map((r) => ({ ...r, abc_tier: canSell ? r.abc_tier : null, revenue: canSell ? r.revenue : null, profit: canProfit ? r.profit : null }));
    const dead = items.filter((x) => x.velocity === 'DEAD').sort((a, b) => (b.current_qty * b.landed_cost) - (a.current_qty * a.landed_cost)).slice(0, 20)
      .map((r) => ({ ...r, locked_capital: canCost ? Math.round(r.current_qty * r.landed_cost) : null }));

    let creditRisk = null;
    if (canBanks || canSell) {
      let b0 = 0, b31 = 0, b61 = 0;
      const topOver = [];
      (K.state.creditLedger || []).forEach((c) => {
        if (c.status === 'void' || c.type !== 'receivable') return;
        if (br !== 'all' && c.branch && c.branch !== br) return;
        const bal = Math.max(0, Number(c.total || 0) - Number(c.paid || 0));
        if (bal <= 0 || !c.dueDate || c.dueDate >= today) return;
        const ov = Math.max(1, Math.floor((new Date(today) - new Date(c.dueDate)) / 86400000));
        if (ov <= 30) b0 += bal; else if (ov <= 60) b31 += bal; else b61 += bal;
        topOver.push({ doc_no: c.docNo, party: c.party, balance: bal, overdue_days: ov });
      });
      topOver.sort((a, b) => b.overdue_days - a.overdue_days || b.balance - a.balance);
      creditRisk = { overdue_0_30: b0, overdue_31_60: b31, overdue_61_plus: b61, top_overdue: topOver.slice(0, 10) };
    }

    return {
      summary: {
        critical_reorder_count: items.filter((x) => x.urgency === 'CRITICAL').length,
        dead_stock_count: dead.length,
        total_reorder_budget: canCost ? reorder.reduce((a, b) => a + Number(b.est_budget || 0), 0) : null,
        dead_stock_capital: canCost ? dead.reduce((a, b) => a + Number(b.locked_capital || 0), 0) : null
      },
      reorder_forecast: reorder, fast_movers: fast, dead_stock: dead, credit_risk: creditRisk
    };
  }

  async function renderSmartAnalytics(root) {
    const cfg = K.state.analyticsCfg || { windowDays: 30, leadDays: 7, coverDays: 21 };
    let data = computeLocalAnalytics();
    if (K.api.getToken() && navigator.onLine) {
      if (global.KoraUX) root.innerHTML = global.KoraUX.skeletonHtml(4);
      try {
        const live = await K.api.getSmartAnalytics({
          branchId: getBranchUuidByName(K.state.branchScope),
          windowDays: cfg.windowDays, leadDays: cfg.leadDays, coverDays: cfg.coverDays
        });
        if (live && live.success) data = live;
      } catch {}
    }

    const s = data.summary || {};
    const priv = K.state.privacyBlur ? ' priv-blur' : '';
    const cr = data.credit_risk;

    root.innerHTML = `
      <div class="card">
        <div class="grid-3">
          <div>
            <label class="lbl">${K.esc(K.L('ጊዜ (ቀን)', 'Window (d)'))}</label>
            <select class="sel" onchange="Kora.state.analyticsCfg.windowDays=Number(this.value);Kora.saveState();Kora.ui.renderView();">
              ${[7, 14, 30, 60, 90].map((d) => `<option value="${d}" ${Number(cfg.windowDays) === d ? 'selected' : ''}>${d}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('መድረሻ (ቀን)', 'Lead (d)'))}</label>
            <input type="number" min="1" max="90" class="inp mono" value="${cfg.leadDays}" onchange="Kora.state.analyticsCfg.leadDays=Math.max(1,Math.min(90,Number(this.value||7)));Kora.saveState();Kora.ui.renderView();">
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('ሽፋን (ቀን)', 'Cover (d)'))}</label>
            <input type="number" min="3" max="180" class="inp mono" value="${cfg.coverDays}" onchange="Kora.state.analyticsCfg.coverDays=Math.max(3,Math.min(180,Number(this.value||21)));Kora.saveState();Kora.ui.renderView();">
          </div>
        </div>
      </div>
      <div class="kpi-grid">
        <div class="kpi rose"><span class="kpi-lbl">${K.esc(K.L('አስቸኳይ መልሶ-ግዢ', 'Critical Reorders'))}</span><span class="kpi-val">${K.fmtNum(s.critical_reorder_count)}</span></div>
        <div class="kpi primary"><span class="kpi-lbl">${K.esc(K.L('የመልሶ-ግዢ በጀት', 'Reorder Budget'))}</span><span class="kpi-val${priv}">${s.total_reorder_budget !== null ? K.esc(K.fmtMoney(s.total_reorder_budget)) : K.esc(K.t('hiddenVal'))}</span></div>
        <div class="kpi amber"><span class="kpi-lbl">${K.esc(K.L('ያልተንቀሳቀሱ', 'Dead Stock'))}</span><span class="kpi-val">${K.fmtNum(s.dead_stock_count)}</span></div>
        <div class="kpi"><span class="kpi-lbl">${K.esc(K.L('የቆመ ካፒታል', 'Tied Capital'))}</span><span class="kpi-val${priv}">${s.dead_stock_capital !== null ? K.esc(K.fmtMoney(s.dead_stock_capital)) : K.esc(K.t('hiddenVal'))}</span></div>
      </div>

      <div class="card">
        <b style="color:var(--teal);">${K.esc(K.L('የመልሶ-ግዢ ትንበያ', 'Reorder Forecast'))}</b>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead><tr><th>${K.esc(K.L('ዕቃ', 'Item'))}</th><th class="num">${K.esc(K.L('ቀሪ', 'Stock'))}</th><th class="num">${K.esc(K.L('ቀን ቀረው', 'Days'))}</th><th class="num">${K.esc(K.L('ይገዛ', 'Order'))}</th></tr></thead>
            <tbody>
              ${(data.reorder_forecast || []).map((r) => `
                <tr>
                  <td><b>${K.esc(r.name)}</b><div class="muted-sm">${K.esc(r.zone)} · ${r.daily_burn}/d</div></td>
                  <td class="num">${K.fmtNum(r.current_qty)} ${K.esc(r.unit)}</td>
                  <td class="num"><span class="pill ${r.urgency === 'CRITICAL' ? 'rose' : 'amber'}">${r.days_left !== null ? r.days_left + 'd' : '!'}</span></td>
                  <td class="num" style="color:var(--teal);font-weight:900;">+${K.fmtNum(r.suggested_qty)}</td>
                </tr>`).join('') || `<tr><td colspan="4" style="text-align:center;color:var(--emerald);padding:12px;">${K.esc(K.t('allHealthy'))}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <b style="color:var(--emerald);">${K.esc(K.L('ፈጣን ተንቀሳቃሽ (ABC)', 'Fast Movers (ABC)'))}</b>
        <div class="tbl-wrap">
          <table class="tbl">
            <thead><tr><th>${K.esc(K.L('ዕቃ', 'Item'))}</th><th class="num">${K.esc(K.L('የወጣ', 'Out'))}</th><th class="num">ABC</th>${K.hasPerm('profit') ? `<th class="num">${K.esc(K.L('ትርፍ', 'Profit'))}</th>` : ''}</tr></thead>
            <tbody>
              ${(data.fast_movers || []).map((r) => `
                <tr>
                  <td><b>${K.esc(r.name)}</b></td>
                  <td class="num" style="color:var(--emerald);font-weight:900;">${K.fmtNum(r.out_qty)} ${K.esc(r.unit)}</td>
                  <td class="num"><span class="pill ${r.abc_tier === 'A' ? 'emerald' : 'teal'}">${K.esc(r.abc_tier || '-')}</span></td>
                  ${K.hasPerm('profit') ? `<td class="num${priv}" style="color:var(--emerald);">+${K.esc(K.fmtMoney(r.profit || 0))}</td>` : ''}
                </tr>`).join('') || `<tr><td colspan="4" style="text-align:center;color:var(--muted);padding:12px;">${K.esc(K.t('noData'))}</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>

      ${cr ? `
        <div class="card">
          <b style="color:var(--amber);">${K.esc(K.L('የዱቤ ዕድሜ ትንተና', 'Credit Aging Risk'))}</b>
          <div class="grid-3">
            <div class="kpi amber"><span class="kpi-lbl">1–30d</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(cr.overdue_0_30))}</span></div>
            <div class="kpi rose"><span class="kpi-lbl">31–60d</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(cr.overdue_31_60))}</span></div>
            <div class="kpi rose"><span class="kpi-lbl">60d+</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(cr.overdue_61_plus))}</span></div>
          </div>
        </div>` : ''}`;
  }

  // ---------------------------------------------------------------------------
  // 4. Trade Views (Grouped Sales + Proforma + White Receipt, Purchases, Credit, Shifts)
  // ---------------------------------------------------------------------------
  function renderTrade(sub, root) {
    const br = K.state.branchScope;
    const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
    const priv = K.state.privacyBlur ? ' priv-blur' : '';
    const fSig = `${sub}|${br}|${q}`;
    if (fSig !== lastTradeFilterSig) {
      lastTradeFilterSig = fSig;
      tradeListLimit[sub] = 50;
    }

    if (sub === 'sales') {
      const grpMap = new Map();
      (K.state.salesLedger || []).slice().reverse().forEach((s) => {
        if (br !== 'all' && s.branch !== br) return;
        if (!grpMap.has(s.invNo)) {
          grpMap.set(s.invNo, {
            invNo: s.invNo, branchDoc: s.branchDoc, customer: s.customer, branch: s.branch,
            date: s.date, status: s.status, payments: s.payments || [], total: 0, profit: 0, lines: []
          });
        }
        const g = grpMap.get(s.invNo);
        g.total = K.round2(g.total + Number(s.total || 0));
        g.profit = K.round2(g.profit + Number(s.profit || 0));
        if ((!g.payments || !g.payments.length) && s.payments?.length) g.payments = s.payments;
        g.lines.push(s);
      });

      const list = Array.from(grpMap.values()).filter((g) => {
        if (!q) return true;
        const itemsTxt = g.lines.map((l) => l.itemName).join(' ');
        return `${g.invNo} ${g.branchDoc || ''} ${g.customer} ${itemsTxt}`.toLowerCase().includes(q);
      });
      const qtnCnt = (K.state.quotations || []).filter((x) => !x.converted).length;

      root.innerHTML = `
        <div class="card-row">
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            <button type="button" class="btn teal sm" onclick="KoraTrade.openSaleModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newSale'))}</span></button>
            <button type="button" class="btn muted sm" onclick="KoraTrade.openProformaCenter()">${K.ico('form', 'ic-xs')}<span>${K.esc(K.L('ፕሮፎርማ', 'Proforma'))}${qtnCnt ? ` (${qtnCnt})` : ''}</span></button>
          </div>
          <span class="pill">${K.fmtNum(list.length)}</span>
        </div>
        <div class="cards-grid">
          ${list.slice(0, tradeListLimit.sales || 50).map((g) => {
            const isV = g.lines.every((l) => l.status === 'void');
            const hasPend = !isV && g.lines.some((l) => l.fulfillmentStatus === 'PENDING_LOAD' || l.fulfillmentStatus === 'PARTIAL');
            const isPart = !isV && g.lines.some((l) => l.fulfillmentStatus === 'PARTIAL');
            const stLbl = isV ? K.t('voidWord') : (isPart ? K.t('partialLoad') : (hasPend ? K.t('pendingLoad') : K.t('loadedDone')));
            const stCls = isV ? 'rose' : (hasPend ? 'amber' : 'emerald');
            const payTxt = (g.payments || []).map((p) => `${p.method}: ${K.fmtNum(p.amount)}`).join(' · ');
            return `
              <div class="card" style="${isV ? 'opacity:0.6;border-color:var(--rose);' : ''}">
                <div class="card-row">
                  <b class="mono" style="color:var(--teal);">${K.esc(g.invNo)}</b>
                  <span class="pill ${stCls}">${K.esc(stLbl)}</span>
                </div>
                <b>${K.esc(g.customer)}</b>
                <div class="muted-sm">${g.lines.map((l) => `${K.esc(l.itemName)} × ${K.fmtNum(l.qty)} ${K.esc(l.unit)}`).join(' · ')}</div>
                <div class="card-row">
                  <b class="mono${priv}" style="font-size:14px;">${K.esc(K.fmtMoney(g.total))}</b>
                  ${K.hasPerm('profit') && !isV ? `<span class="pill emerald${priv}">+${K.esc(K.fmtMoney(g.profit))}</span>` : ''}
                </div>
                <div class="muted-sm">${K.esc(payTxt)} · ${K.esc(K.fmtDateDisplay(g.date))}</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  ${hasPend ? `<button type="button" class="btn teal sm" onclick="KoraTrade.openLoadSaleModal('${K.escJs(g.invNo)}')">${K.esc(K.t('loadNow'))}</button>` : ''}
                  ${hasPend ? `<button type="button" class="btn muted sm" onclick="KoraTrade.queueSaleToTally('${K.escJs(g.invNo)}')">${K.ico('tally', 'ic-xs')}</button>` : ''}
                  <button type="button" class="btn muted sm" onclick="KoraTrade.openSaleReceiptModal('${K.escJs(g.invNo)}')" title="${K.esc(K.L('ደረሰኝ / PDF', 'Receipt / PDF'))}">${K.ico('printer', 'ic-xs')}</button>
                  ${K.hasPerm('editVoid') ? `<button type="button" class="btn sm ${isV ? 'primary' : 'danger'}" onclick="KoraTrade.toggleSaleVoid('${K.escJs(g.invNo)}')">${K.esc(isV ? K.t('unvoidWord') : K.t('voidWord'))}</button>` : ''}
                </div>
              </div>`;
          }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', K.hasPerm('sellPrice') ? `<button type="button" class="btn teal sm" onclick="KoraTrade.openSaleModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newSale'))}</span></button>` : '') : K.esc(K.t('noData'))}</div>`}
          ${list.length > (tradeListLimit.sales || 50) ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraTrade.loadMoreTrade('sales')">${K.esc(K.L(`ተጨማሪ አሳይ (${Math.min(list.length, tradeListLimit.sales || 50)}/${list.length})`, `Load More (${Math.min(list.length, tradeListLimit.sales || 50)}/${list.length})`))}</button>` : ''}
        </div>`;
      return;
    }

    if (sub === 'purchases') {
      const finPend = (K.hasPerm('costPrice') || K.hasPerm('banks'))
        ? (K.state.pendingFinanceDeliveries || []).filter((d) => d.status === 'PENDING_FINANCE' && (br === 'all' || d.branch === br))
        : [];
      const list = (K.state.purchasesLedger || []).slice().reverse().filter((p) => {
        if (br !== 'all' && p.branch !== br) return false;
        if (q && !`${p.purNo} ${p.supplier} ${p.itemName}`.toLowerCase().includes(q)) return false;
        return true;
      });

      root.innerHTML = `
        <div class="card-row">
          <button type="button" class="btn primary sm" onclick="KoraTrade.openPurchaseModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newPurchase'))}</span></button>
          <span class="pill">${K.fmtNum(list.length)}</span>
        </div>
        ${finPend.length ? `
          <div class="card" style="border-color:var(--amber);">
            <b style="color:var(--amber);">${K.esc(K.t('pendingFin'))} (${finPend.length})</b>
            ${finPend.map((d) => `
              <div class="notif-item warn">
                <div style="min-width:0;">
                  <b>${K.esc(d.docNo)} · ${K.esc(d.supplier)}</b>
                  <div class="muted-sm">${K.esc(d.branch)} · ${(d.items || []).map((x) => `${K.esc(x.name)} (${K.fmtNum(x.qty)})`).join('፣ ')}</div>
                </div>
                <button type="button" class="btn amber sm" onclick="KoraTrade.openApproveFinModal('${K.escJs(d.id)}')">${K.esc(K.t('approveFin'))}</button>
              </div>`).join('')}
          </div>` : ''}
        <div class="cards-grid">
          ${list.slice(0, tradeListLimit.purchases || 50).map((p) => {
            const isV = p.status === 'void';
            const stCls = isV ? 'rose' : (p.status === 'pending' ? 'amber' : 'emerald');
            const stLbl = isV ? K.t('voidWord') : (p.status === 'pending' ? K.t('pendingInbound') : p.branch);
            return `
            <div class="card" style="${isV ? 'opacity:0.6;border-color:rgba(244,63,94,0.4);' : ''}">
              <div class="card-row">
                <b class="mono" style="color:var(--primary);">${K.esc(p.purNo)}</b>
                <span class="pill ${stCls}">${K.esc(stLbl)}</span>
              </div>
              <b>${K.esc(p.supplier)}</b>
              <div class="muted-sm">${K.esc(p.itemName)} · ${K.fmtNum(p.qty)} ${K.esc(p.unit)}</div>
              <div class="card-row">
                <b class="mono${priv}">${K.esc(K.fmtMoney(p.total))}</b>
                ${K.hasPerm('costPrice') ? `<span class="pill${priv}">${K.esc(K.t('costPrice'))}: ${K.fmtNum(p.landedUnit)}</span>` : ''}
              </div>
              <div class="muted-sm">${K.esc((p.payments || []).map((x) => `${x.method}: ${K.fmtNum(x.amount)}`).join(' · '))} · ${K.esc(K.fmtDateDisplay(p.date))}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;">
                ${p.status === 'pending' ? `<button type="button" class="btn emerald sm" onclick="KoraTrade.receivePendingPurchase('${K.escJs(p.id)}')">${K.esc(K.t('receiveNow'))}</button>` : ''}
                ${K.hasPerm('editVoid') ? `<button type="button" class="btn sm ${isV ? 'soft-primary' : 'danger'}" onclick="KoraTrade.togglePurchaseVoid('${K.escJs(p.purNo)}')">${K.esc(isV ? K.t('unvoidWord') : K.t('voidWord'))}</button>` : ''}
              </div>
            </div>`;
          }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', `<button type="button" class="btn primary sm" onclick="KoraTrade.openPurchaseModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newPurchase'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
          ${list.length > (tradeListLimit.purchases || 50) ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraTrade.loadMoreTrade('purchases')">${K.esc(K.L(`ተጨማሪ አሳይ (${Math.min(list.length, tradeListLimit.purchases || 50)}/${list.length})`, `Load More (${Math.min(list.length, tradeListLimit.purchases || 50)}/${list.length})`))}</button>` : ''}
        </div>`;
      return;
    }

    if (sub === 'shifts') {
      renderShiftsView(root);
      return;
    }

    // Credit Tab
    const canBanks = K.hasPerm('banks');
    const canCollect = canBanks || K.hasPerm('pay') || K.hasPerm('sellPrice');
    const today = K.todayEatIso();
    const list = (K.state.creditLedger || []).filter((c) => {
      if (c.status === 'void') return false;
      if (c.type === 'payable' && !canBanks) return false;
      if (br !== 'all' && c.branch && c.branch !== br) return false;
      if (q && !`${c.docNo} ${c.party} ${c.items || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
    const recTot = list.filter((c) => c.type === 'receivable').reduce((a, c) => a + Math.max(0, c.total - c.paid), 0);
    const payTot = list.filter((c) => c.type === 'payable').reduce((a, c) => a + Math.max(0, c.total - c.paid), 0);

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.t('receivable'))}</span><span class="kpi-val${priv}">${K.esc(K.fmtMoney(recTot))}</span></div>
        <div class="kpi rose"><span class="kpi-lbl">${K.esc(K.t('payable'))}</span><span class="kpi-val${priv}">${canBanks ? K.esc(K.fmtMoney(payTot)) : K.esc(K.t('hiddenVal'))}</span></div>
      </div>
      <div class="card-row">
        <button type="button" class="btn amber sm" onclick="KoraTrade.openCreditModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newCredit'))}</span></button>
        <span class="pill">${K.fmtNum(list.length)}</span>
      </div>
      <div class="cards-grid">
        ${list.slice(0, tradeListLimit.credit || 50).map((c) => {
          const rem = K.round2(Math.max(0, c.total - c.paid));
          const isOver = rem > 0 && c.dueDate && c.dueDate < today;
          const isRec = c.type === 'receivable';
          return `
            <div class="card" style="${isOver ? 'border-color:var(--rose);' : ''}">
              <div class="card-row">
                <span class="pill ${isRec ? 'emerald' : 'amber'}">${K.esc(isRec ? K.t('receivable') : K.t('payable'))}</span>
                <span class="pill ${rem === 0 ? 'teal' : (isOver ? 'rose' : '')}">${K.esc(rem === 0 ? K.t('paidDone') : (isOver ? K.t('overdue') : K.fmtDateDisplay(c.dueDate)))}</span>
              </div>
              <b>${K.esc(c.party)} <small class="mono muted-sm">(${K.esc(c.docNo)})</small></b>
              <div class="muted-sm">${K.esc(c.items || '-')}${c.ftRef ? ` · FT: ${K.esc(c.ftRef)}` : ''}</div>
              <div class="card-row mono" style="font-size:12px;">
                <span class="${priv}">${K.esc(K.t('paidAmt'))}: ${K.fmtNum(c.paid)}</span>
                <b class="${priv}" style="color:${rem > 0 ? 'var(--amber)' : 'var(--emerald)'};">${K.esc(K.t('remainingAmt'))}: ${K.esc(K.fmtMoney(rem))}</b>
              </div>
              ${rem > 0 ? `
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  ${isRec && canCollect ? `<button type="button" class="btn teal sm" onclick="KoraTrade.openCreditActionModal('${K.escJs(c.id)}','collect')">${K.esc(K.t('collectPay'))}</button>` : ''}
                  ${!isRec && K.hasPerm('approve') && c.status !== 'approved' ? `<button type="button" class="btn amber sm" onclick="KoraTrade.openCreditActionModal('${K.escJs(c.id)}','approve')">${K.esc(K.t('approvePay'))}</button>` : ''}
                  ${!isRec && K.hasPerm('pay') && c.status === 'approved' ? `<button type="button" class="btn emerald sm" onclick="KoraTrade.openCreditActionModal('${K.escJs(c.id)}','pay')">${K.esc(K.t('executePay'))}</button>` : ''}
                  ${isRec ? `<button type="button" class="btn muted sm" onclick="KoraTrade.remindCreditParty('${K.escJs(c.id)}')">${K.esc(K.t('remind'))}</button>` : ''}
                </div>` : ''}
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', `<button type="button" class="btn amber sm" onclick="KoraTrade.openCreditModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.t('newCredit'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
        ${list.length > (tradeListLimit.credit || 50) ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraTrade.loadMoreTrade('credit')">${K.esc(K.L(`ተጨማሪ አሳይ (${Math.min(list.length, tradeListLimit.credit || 50)}/${list.length})`, `Load More (${Math.min(list.length, tradeListLimit.credit || 50)}/${list.length})`))}</button>` : ''}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // 4B. White-Paper Receipt Preview & Print (Always Crisp White Paper!)
  // ---------------------------------------------------------------------------
  function buildSaleReceiptHtml(invNo) {
    const lines = (K.state.salesLedger || []).filter((s) => s.invNo === invNo);
    if (!lines.length) return '';
    const h = lines[0];
    const sub = K.round2(lines.reduce((a, l) => a + (Number(l.total || 0) - Number(l.vatAmt || 0)), 0));
    const vat = K.round2(lines.reduce((a, l) => a + Number(l.vatAmt || 0), 0));
    const grand = K.round2(lines.reduce((a, l) => a + Number(l.total || 0), 0));
    const pays = lines.flatMap((l) => l.payments || []);
    return `
      <div style="background:#ffffff;color:#0f172a;border:1px solid #cbd5e1;border-radius:10px;padding:14px;font-family:system-ui,Arial,sans-serif;">
        <div style="text-align:center;border-bottom:1.5px dashed #94a3b8;padding-bottom:8px;margin-bottom:8px;">
          <div style="font-size:16px;font-weight:900;color:#0f172a;">${K.esc(K.getOrgName())}</div>
          <div style="font-size:11px;color:#475569;">${K.esc(K.L('የሽያጭ ደረሰኝ', 'SALES RECEIPT'))}</div>
        </div>
        <div style="font-size:11.5px;color:#334155;display:flex;justify-content:space-between;margin-bottom:4px;">
          <span><b>${K.esc(K.t('docNo'))}:</b> ${K.esc(invNo)}</span>
          <span>${K.esc(K.fmtDateDisplay(h.date))}</span>
        </div>
        <div style="font-size:11.5px;color:#334155;margin-bottom:8px;">
          <b>${K.esc(K.t('customer'))}:</b> ${K.esc(h.customer || '-')} · ${K.esc(h.branch || '')}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;color:#0f172a;">
          <thead>
            <tr style="border-top:1px solid #94a3b8;border-bottom:1px solid #94a3b8;background:#f8fafc;">
              <th style="text-align:left;padding:5px 4px;color:#0f172a;">${K.esc(K.L('ዕቃ', 'Item'))}</th>
              <th style="text-align:right;padding:5px 4px;color:#0f172a;">${K.esc(K.t('qty'))}</th>
              <th style="text-align:right;padding:5px 4px;color:#0f172a;">${K.esc(K.L('ድምር', 'Amount'))}</th>
            </tr>
          </thead>
          <tbody>
            ${lines.map((l) => `
              <tr style="border-bottom:1px dashed #cbd5e1;">
                <td style="padding:5px 4px;color:#0f172a;">${K.esc(l.itemName)}</td>
                <td style="text-align:right;padding:5px 4px;color:#0f172a;font-family:monospace;">${K.fmtNum(l.qty)} ${K.esc(l.unit)}</td>
                <td style="text-align:right;padding:5px 4px;color:#0f172a;font-family:monospace;">${K.fmtNum(l.total)}</td>
              </tr>`).join('')}
          </tbody>
        </table>
        <div style="margin-top:8px;border-top:1.5px solid #0f172a;padding-top:6px;font-size:12px;color:#0f172a;">
          ${vat > 0 ? `<div style="display:flex;justify-content:space-between;"><span>${K.esc(K.L('ንዑስ ድምር', 'Subtotal'))}</span><span style="font-family:monospace;">${K.esc(K.fmtMoney(sub))}</span></div>` : ''}
          ${vat > 0 ? `<div style="display:flex;justify-content:space-between;"><span>VAT (${K.state.vatRate || 15}%)</span><span style="font-family:monospace;">${K.esc(K.fmtMoney(vat))}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between;font-weight:900;font-size:14px;margin-top:2px;">
            <span>${K.esc(K.L('ጠቅላላ ድምር', 'Grand Total'))}</span>
            <span style="font-family:monospace;">${K.esc(K.fmtMoney(grand))}</span>
          </div>
          ${pays.length ? `<div style="font-size:10.5px;color:#475569;margin-top:5px;">${K.esc(K.t('splitPay'))}: ${K.esc(pays.map((p) => `${p.method} ${K.fmtNum(p.amount)}`).join(' · '))}</div>` : ''}
        </div>
      </div>`;
  }

  function openSaleReceiptModal(invNo) {
    const html = buildSaleReceiptHtml(invNo);
    if (!html) return;
    K.ui?.openModal(`${K.L('ደረሰኝ', 'Receipt')} · ${invNo}`, html, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>
      <button type="button" class="btn soft-primary" onclick="Kora.ui.closeModal();KoraComm?.openSaleShare?.('${K.escJs(invNo)}')">${K.ico('share', 'ic-xs')}<span>${K.esc(K.L('አጋራ / ላክ', 'Share / Export'))}</span></button>
      <button type="button" class="btn teal" onclick="KoraTrade.printSaleReceipt('${K.escJs(invNo)}')">${K.ico('printer', 'ic-xs')}<span>${K.esc(K.t('print'))}</span></button>`);
  }

  function printSaleReceipt(invNo) {
    const html = buildSaleReceiptHtml(invNo);
    if (!html) return;
    K.ui?.printHtml?.(html, invNo);
  }

  // ---------------------------------------------------------------------------
  // 4C. Proforma / Quotations -> 1-Tap Sale Conversion
  // ---------------------------------------------------------------------------
  function openProformaCenter() {
    const list = (K.state.quotations || []).slice();
    const body = `
      <button type="button" class="btn teal sm" style="width:100%;" onclick="KoraTrade.openProformaModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አዲስ ፕሮፎርማ አዘጋጅ', 'New Proforma Invoice'))}</span></button>
      ${list.map((pf) => `
        <div class="sub-card">
          <div class="card-row">
            <b class="mono" style="color:var(--teal);">${K.esc(pf.qtnNo)}</b>
            <span class="pill ${pf.converted ? 'emerald' : 'amber'}">${K.esc(pf.converted ? K.L('ወደ ሽያጭ ተቀይሯል', 'Converted') : K.L('በመጠባበቅ ላይ', 'Pending'))}</span>
          </div>
          <b>${K.esc(pf.customer || K.L('ደንበኛ', 'Customer'))}</b>
          <div class="muted-sm">${(pf.lines || []).map((l) => `${K.esc(l.itemName)} × ${K.fmtNum(l.qty)} ${K.esc(l.unitLabel || '')}`).join(' · ')}</div>
          <div class="card-row">
            <b class="mono">${K.esc(K.fmtMoney(pf.grandTotal || 0))}</b>
            <span class="muted-sm">${K.esc(K.fmtDateDisplay(pf.date))}</span>
          </div>
          <div style="display:flex;gap:5px;flex-wrap:wrap;">
            ${!pf.converted ? `<button type="button" class="btn teal sm" style="flex:1;" onclick="KoraTrade.convertProformaToSale('${K.escJs(pf.id)}')">➔ ${K.esc(K.L('ወደ ሽያጭ ቀይር', 'Convert to Sale'))}</button>` : ''}
            <button type="button" class="btn muted sm" onclick="KoraTrade.printProforma('${K.escJs(pf.id)}')">${K.ico('printer', 'ic-xs')}</button>
            <button type="button" class="btn danger sm" onclick="KoraTrade.delProforma('${K.escJs(pf.id)}')">${K.ico('trash', 'ic-xs')}</button>
          </div>
        </div>`).join('') || `<div class="sub-card" style="text-align:center;color:var(--muted);padding:18px;">${K.esc(K.t('noData'))}</div>`}`;

    K.ui?.openModal(K.L('ፕሮፎርማ (የዋጋ ማቅረቢያ)', 'Proforma Invoices'), body, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  function openProformaModal() {
    if (!K.state.inventory.length) { K.ui?.toast(K.L('መጀመሪያ ዕቃ ይመዝግቡ', 'Add an item first'), 'warn'); return; }
    const it = K.state.inventory[0];
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    proformaDraft = {
      qtnNo: 'QTN-' + (Number(K.state.docCounters?.QTN || 100) + 1),
      customer: '', validDays: 7, note: '',
      lines: [{ itemId: it.id, branch: br, qty: 1, unitFactor: 1, unitLabel: K.getUnitLabel(it), price: Number(it.sellPrice || 0) }]
    };
    renderProformaModal();
  }

  function calcProformaTotals() {
    const subC = (proformaDraft?.lines || []).reduce((a, l) => a + Math.round(Number(l.qty || 0) * toCents(l.price)), 0);
    const vatC = K.state.cfg.vat ? Math.round(subC * (Number(K.state.vatRate || 0) / 100)) : 0;
    return { sub: fromCents(subC), vat: fromCents(vatC), grand: fromCents(subC + vatC) };
  }

  function renderProformaModal() {
    const tot = calcProformaTotals();
    const custOpts = (K.state.customers || []).map((c) => `<option value="${K.esc(c.name)}">`).join('');
    const linesHtml = proformaDraft.lines.map((l, idx) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      const hasSub = it && Number(it.packSize || 1) > 1;
      return `
        <div class="sub-card">
          <div class="card-row">
            <button type="button" class="btn muted sm" style="flex:1;justify-content:flex-start;" onclick="KoraTrade.pickProformaItem(${idx})">${K.esc(it ? it.name : K.t('pickItemTitle'))}</button>
            ${hasSub ? `
              <select class="sel sm" style="width:94px;" onchange="KoraTrade.setProformaUnit(${idx},this.value)">
                <option value="main" ${l.unitFactor === 1 ? 'selected' : ''}>${K.esc(K.getUnitLabel(it))}</option>
                <option value="sub" ${l.unitFactor < 1 ? 'selected' : ''}>${K.esc(K.getSubUnitLabel(it))}</option>
              </select>` : ''}
            ${proformaDraft.lines.length > 1 ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraTrade.remProformaLine(${idx})">${K.ico('close', 'ic-xs')}</button>` : ''}
          </div>
          <div class="grid-2">
            <input type="number" min="0.01" step="any" class="inp sm mono" value="${l.qty}" placeholder="${K.esc(K.t('qty'))}" oninput="KoraTrade.setProformaNum(${idx},'qty',this.value)">
            <input type="number" min="0" step="any" class="inp sm mono" value="${l.price}" placeholder="${K.esc(K.t('unitPrice'))}" oninput="KoraTrade.setProformaNum(${idx},'price',this.value)">
          </div>
        </div>`;
    }).join('');

    K.ui?.openModal(K.L('አዲስ ፕሮፎርማ', 'New Proforma'), `
      <div class="grid-2">
        <div><label class="lbl">${K.esc(K.t('docNo'))}</label><input class="inp sm mono" value="${K.esc(proformaDraft.qtnNo)}" oninput="KoraTrade.setProformaMeta('qtnNo',this.value)"></div>
        <div><label class="lbl">${K.esc(K.t('customer'))}</label><input class="inp sm" list="koraPfCustDL" value="${K.esc(proformaDraft.customer)}" oninput="KoraTrade.setProformaMeta('customer',this.value)"><datalist id="koraPfCustDL">${custOpts}</datalist></div>
      </div>
      ${linesHtml}
      <button type="button" class="btn muted sm" onclick="KoraTrade.addProformaLine()">+ ${K.esc(K.t('addItemRow'))}</button>
      <div class="sub-card">
        <div class="card-row"><span class="muted-sm">${K.esc(K.L('ጠቅላላ (ክምችት አይቀንስም)', 'Total (Stock untouched)'))}</span><b id="pfTotBadge" class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(tot.grand))}</b></div>
        <input class="inp sm" value="${K.esc(proformaDraft.note)}" placeholder="${K.esc(K.t('notePh'))}" oninput="KoraTrade.setProformaMeta('note',this.value)">
      </div>`, `
      <button type="button" class="btn muted" onclick="KoraTrade.openProformaCenter()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraTrade.saveProforma()">${K.esc(K.t('save'))}</button>`);
  }

  function saveProforma() {
    if (!proformaDraft || !proformaDraft.lines.length) return;
    const tot = calcProformaTotals();
    if (tot.grand <= 0) return;
    const qtnNo = (proformaDraft.qtnNo || '').trim() || K.nextDocSeq('QTN');
    const qN = K.docNumInt(qtnNo);
    if (qN > Number(K.state.docCounters.QTN || 0)) K.state.docCounters.QTN = qN;
    const lines = proformaDraft.lines.map((l) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      return { ...l, itemName: it ? it.name : '-', total: fromCents(Math.round(Number(l.qty || 0) * toCents(l.price))) };
    });
    K.state.quotations.unshift({
      id: 'qtn_' + K.uuid(), qtnNo, customer: (proformaDraft.customer || '').trim() || '-',
      note: (proformaDraft.note || '').trim(), lines,
      subtotal: tot.sub, vatAmt: tot.vat, grandTotal: tot.grand,
      converted: false, date: K.todayEatIso(), by: K.curUser().name
    });
    proformaDraft = null;
    K.logAudit('PROFORMA_NEW', qtnNo, `${K.fmtMoney(tot.grand)}`);
    K.saveState(); K.ui?.toast(K.t('savedOk'), 'ok');
    openProformaCenter();
  }

  function convertProformaToSale(qtnId) {
    if (!K.hasPerm('sellPrice')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const pf = (K.state.quotations || []).find((x) => K.sameId(x.id, qtnId));
    if (!pf || !pf.lines?.length) return;
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const bank = K.state.banks[0]?.name || K.t('creditMethod');
    saleDraft = {
      invNo: 'INV-' + (Number(K.state.docCounters?.INV || 1001) + 1),
      customer: pf.customer === '-' ? '' : pf.customer,
      direct: false, needsDispatch: false, dropoff: '',
      dueDate: K.todayEatIso(14),
      fromProformaId: pf.id,
      lines: pf.lines.map((l) => ({
        itemId: l.itemId, branch: l.branch || br, qty: Number(l.qty || 1),
        unitFactor: Number(l.unitFactor || 1), unitLabel: l.unitLabel || '', price: Number(l.price || 0)
      })),
      payments: [{ method: bank, amount: 0 }]
    };
    saleDraft.payments[0].amount = calcSaleTotals().grand;
    renderSaleModal();
  }

  function printProforma(qtnId) {
    const pf = (K.state.quotations || []).find((x) => K.sameId(x.id, qtnId));
    if (!pf) return;
    const html = `
      <div style="background:#fff;color:#0f172a;padding:20px;font-family:system-ui,Arial,sans-serif;">
        <h2 style="margin:0 0 4px;">${K.esc(K.getOrgName())} — ${K.esc(K.L('ፕሮፎርማ / የዋጋ ማቅረቢያ', 'PROFORMA INVOICE'))}</h2>
        <div style="font-size:12px;color:#475569;margin-bottom:14px;">${K.esc(K.t('docNo'))}: <b>${K.esc(pf.qtnNo)}</b> · ${K.esc(K.fmtDateDisplay(pf.date))} · ${K.esc(K.t('customer'))}: <b>${K.esc(pf.customer)}</b></div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px;">
          <thead><tr style="background:#f1f5f9;"><th style="border:1px solid #cbd5e1;padding:7px;text-align:left;">${K.esc(K.L('ዕቃ', 'Item'))}</th><th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.t('qty'))}</th><th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.t('unitPrice'))}</th><th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.L('ድምር', 'Amount'))}</th></tr></thead>
          <tbody>${(pf.lines || []).map((l) => `<tr><td style="border:1px solid #cbd5e1;padding:7px;">${K.esc(l.itemName)}</td><td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.fmtNum(l.qty)} ${K.esc(l.unitLabel || '')}</td><td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.fmtNum(l.price)}</td><td style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.fmtNum(l.total)}</td></tr>`).join('')}</tbody>
        </table>
        <div style="text-align:right;margin-top:12px;font-size:15px;font-weight:900;">${K.esc(K.L('ጠቅላላ ድምር', 'Grand Total'))}: ${K.esc(K.fmtMoney(pf.grandTotal))}</div>
        ${pf.note ? `<p style="font-size:11.5px;color:#475569;">${K.esc(pf.note)}</p>` : ''}
      </div>`;
    K.ui?.printHtml?.(html, pf.qtnNo);
  }

  // ---------------------------------------------------------------------------
  // 5. Sales Modal (Exact 0.01 Cent Accounting, Sub-Unit, Stacked PIN Override)
  // ---------------------------------------------------------------------------
  function openSaleModal() {
    if (!K.hasPerm('sellPrice')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    if (!K.state.inventory.length) {
      K.ui?.toast(K.L('መጀመሪያ ቢያንስ 1 ዕቃ ይመዝግቡ', 'Add at least 1 item first'), 'warn');
      return;
    }
    const it = K.state.inventory[0];
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const bank = K.state.banks[0]?.name || K.t('creditMethod');
    saleDraft = {
      invNo: 'INV-' + (Number(K.state.docCounters?.INV || 1001) + 1),
      customer: '', direct: false, needsDispatch: false, dropoff: '',
      dueDate: K.todayEatIso(14),
      lines: [{ itemId: it.id, branch: br, qty: 1, unitFactor: 1, unitLabel: K.getUnitLabel(it), price: Number(it.sellPrice || 0) }],
      payments: [{ method: bank, amount: 0 }]
    };
    saleDraft.payments[0].amount = calcSaleTotals().grand;
    renderSaleModal();
  }

  function calcSaleTotals() {
    const subCents = (saleDraft?.lines || []).reduce((a, l) => a + Math.round(Number(l.qty || 0) * toCents(l.price)), 0);
    const vatCents = K.state.cfg.vat ? Math.round(subCents * (Number(K.state.vatRate || 0) / 100)) : 0;
    const grandCents = subCents + vatCents;
    const paidCents = (saleDraft?.payments || []).reduce((a, p) => a + toCents(p.amount), 0);
    return {
      sub: fromCents(subCents),
      vat: fromCents(vatCents),
      grand: fromCents(grandCents),
      paid: fromCents(paidCents),
      rem: fromCents(grandCents - paidCents)
    };
  }

  function syncFirstSalePay() {
    if (!saleDraft || saleDraft.payments.length !== 1) return;
    const grand = calcSaleTotals().grand;
    saleDraft.payments[0].amount = grand;
    const inp = document.getElementById('salePayInp_0');
    if (inp && document.activeElement !== inp) inp.value = String(grand);
  }

  function updateSaleBadges() {
    const tot = calcSaleTotals();
    const b = document.getElementById('saleTotBadge'), r = document.getElementById('saleRemBadge');
    const mBtn = document.getElementById('saleMatchBtn');
    if (b) b.textContent = K.fmtMoney(tot.grand);
    if (r) {
      r.textContent = `${K.t('unallocated')}: ${K.fmtNum(tot.rem)}`;
      r.style.color = Math.abs(tot.rem) <= 0.01 ? 'var(--emerald)' : 'var(--rose)';
    }
    if (mBtn) mBtn.style.display = Math.abs(tot.rem) > 0.01 ? 'inline-flex' : 'none';
    saleDraft?.lines.forEach((l, i) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      const warnEl = document.getElementById(`saleFloorWarn_${i}`);
      if (warnEl && it) {
        const flr = K.round4(Number(it.floorPrice || 0) * Number(l.unitFactor || 1));
        warnEl.style.display = (flr > 0 && Number(l.price) < flr) ? 'block' : 'none';
      }
    });
  }

  function renderSaleModal() {
    const tot = calcSaleTotals();
    const payOpts = [...K.state.banks.map((b) => b.name), K.t('creditMethod')];
    const custOpts = (K.state.customers || []).map((c) => `<option value="${K.esc(c.name)}">`).join('');

    const linesHtml = saleDraft.lines.map((l, idx) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      const hasSub = it && Number(it.packSize || 1) > 1;
      const flr = it ? K.round4(Number(it.floorPrice || 0) * Number(l.unitFactor || 1)) : 0;
      const lowFloor = flr > 0 && Number(l.price) < flr;
      return `
        <div class="sub-card">
          <div class="card-row">
            <button type="button" class="btn muted sm" style="flex:1;justify-content:flex-start;" onclick="KoraTrade.pickSaleItem(${idx})">${K.esc(it ? it.name : K.t('pickItemTitle'))}</button>
            ${hasSub ? `
              <select class="sel sm" style="width:94px;" onchange="KoraTrade.setSaleUnitMode(${idx},this.value)">
                <option value="main" ${l.unitFactor === 1 ? 'selected' : ''}>${K.esc(K.getUnitLabel(it))}</option>
                <option value="sub" ${l.unitFactor < 1 ? 'selected' : ''}>${K.esc(K.getSubUnitLabel(it))}</option>
              </select>` : `<span class="pill">${K.esc(l.unitLabel || (it ? K.getUnitLabel(it) : ''))}</span>`}
            ${saleDraft.lines.length > 1 ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraTrade.remSaleLine(${idx})">${K.ico('close', 'ic-xs')}</button>` : ''}
          </div>
          <div class="grid-3">
            <select class="sel sm" onchange="KoraTrade.setSaleBranch(${idx},this.value)" ${saleDraft.direct ? 'disabled' : ''}>
              ${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${l.branch === b.name ? 'selected' : ''}>${K.esc(b.name)} (${K.fmtNum(K.getAvailableStock(it, b.name))})</option>`).join('')}
            </select>
            <input type="number" min="0.01" step="any" class="inp sm mono" value="${l.qty}" placeholder="${K.esc(K.t('qty'))}" oninput="KoraTrade.setSaleNum(${idx},'qty',this.value)">
            <input type="number" min="0" step="any" class="inp sm mono" value="${l.price}" placeholder="${K.esc(K.t('unitPrice'))}" oninput="KoraTrade.setSaleNum(${idx},'price',this.value)">
          </div>
          <div id="saleFloorWarn_${idx}" style="display:${lowFloor ? 'block' : 'none'};font-size:10.5px;color:var(--rose);font-weight:900;">${K.esc(K.t('errFloor'))} (${K.fmtNum(flr)})</div>
        </div>`;
    }).join('');

    const paysHtml = saleDraft.payments.map((p, idx) => `
      <div style="display:grid;grid-template-columns:1fr 112px auto;gap:5px;align-items:center;">
        <select class="sel sm" onchange="KoraTrade.setSalePayMethod(${idx},this.value)">
          ${payOpts.map((m) => `<option value="${K.esc(m)}" ${p.method === m ? 'selected' : ''}>${K.esc(m)}</option>`).join('')}
        </select>
        <input id="salePayInp_${idx}" type="number" min="0" step="any" class="inp sm mono" value="${p.amount}" oninput="KoraTrade.setSalePayAmt(${idx},this.value)">
        ${saleDraft.payments.length > 1 ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraTrade.remSalePay(${idx})">${K.ico('close', 'ic-xs')}</button>` : '<span></span>'}
      </div>`).join('');

    const hasCredit = saleDraft.payments.some((p) => isCreditMethod(p.method));
    const customSalesHtml = typeof K.renderCustomFieldsHtml === 'function' ? K.renderCustomFieldsHtml('sales', saleDraft.customFields || {}, 'sl_cf_') : '';

    K.ui?.openModal(K.t('newSale'), `
      <div class="grid-2">
        <div><label class="lbl">${K.esc(K.t('docNo'))}</label><input class="inp sm mono" value="${K.esc(saleDraft.invNo)}" oninput="KoraTrade.setSaleMeta('invNo',this.value)"></div>
        <div><label class="lbl">${K.esc(K.t('customer'))}</label><input class="inp sm" list="koraCustDL" value="${K.esc(saleDraft.customer)}" oninput="KoraTrade.setSaleMeta('customer',this.value)"><datalist id="koraCustDL">${custOpts}</datalist></div>
      </div>
      <div class="grid-2">
        ${K.state.cfg.crossDock ? `<label class="chk-row"><input type="checkbox" ${saleDraft.direct ? 'checked' : ''} onchange="KoraTrade.toggleSaleFlag('direct',this.checked)"><span>${K.esc(K.t('directDelivery'))}</span></label>` : '<span></span>'}
        ${K.state.cfg.modDispatch ? `<label class="chk-row"><input type="checkbox" ${saleDraft.needsDispatch ? 'checked' : ''} onchange="KoraTrade.toggleSaleFlag('needsDispatch',this.checked)"><span>${K.esc(K.t('needsDispatch'))}</span></label>` : '<span></span>'}
      </div>
      ${saleDraft.needsDispatch ? `<input class="inp sm" value="${K.esc(saleDraft.dropoff)}" placeholder="${K.esc(K.t('dropoff'))}" oninput="KoraTrade.setSaleMeta('dropoff',this.value)">` : ''}
      ${linesHtml}
      <button type="button" class="btn muted sm" onclick="KoraTrade.addSaleLine()">+ ${K.esc(K.t('addItemRow'))}</button>
      ${customSalesHtml}
      <div class="sub-card">
        <div class="card-row"><b style="color:var(--teal);">${K.esc(K.t('splitPay'))}</b><span id="saleTotBadge" class="pill teal">${K.esc(K.fmtMoney(tot.grand))}</span></div>
        ${paysHtml}
        <div class="card-row" style="font-size:11px;">
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn ghost sm" onclick="KoraTrade.addSalePayRow()">+ ${K.esc(K.t('addPayRow'))}</button>
            <button id="saleMatchBtn" type="button" class="btn teal sm" style="display:${Math.abs(tot.rem) > 0.01 ? 'inline-flex' : 'none'};" onclick="KoraTrade.matchSalePay()">${K.esc(K.L('አመጣጥን', 'Match'))}</button>
          </div>
          <span id="saleRemBadge" class="mono" style="font-weight:900;color:${Math.abs(tot.rem) <= 0.01 ? 'var(--emerald)' : 'var(--rose)'};">${K.esc(K.t('unallocated'))}: ${K.fmtNum(tot.rem)}</span>
        </div>
        ${hasCredit ? `<div><label class="lbl">${K.esc(K.t('dueDate'))}</label><input type="date" class="inp sm" value="${K.esc(saleDraft.dueDate)}" onchange="KoraTrade.setSaleMeta('dueDate',this.value)"></div>` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraTrade.submitSale(this)">${K.esc(K.t('completeSale'))}</button>`);
  }

  function submitSale(btn) {
    if (!K.hasPerm('sellPrice')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    if (!saleDraft || !saleDraft.lines.length) return;
    if (typeof K.readCustomFields === 'function') {
      saleDraft.customFields = K.readCustomFields('sales', 'sl_cf_');
    }
    const today = K.todayEatIso();
    const tot = calcSaleTotals();
    if (tot.grand <= 0) { K.ui?.toast(K.t('errPayMismatch'), 'err'); return; }
    // Exact 0.01 tolerance (eliminates 1-Birr phantom discrepancy)
    if (Math.abs(tot.rem) > 0.01) { K.ui?.toast(K.t('errPayMismatch'), 'err'); return; }

    const needMap = {};
    let needsOwnerPin = false;
    let warnReason = '';

    for (const l of saleDraft.lines) {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      if (!it || Number(l.qty || 0) <= 0) { K.ui?.toast(K.t('errStock'), 'err'); return; }
      if (!saleDraft.direct) {
        if (K.isDateLocked(l.branch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
        const k = `${l.branch}|${it.id}`;
        needMap[k] = (needMap[k] || 0) + K.round4(Number(l.qty) * Number(l.unitFactor || 1));
      }
      const flr = K.round4(Number(it.floorPrice || 0) * Number(l.unitFactor || 1));
      if (flr > 0 && Number(l.price) < flr && !K.isOwner()) { needsOwnerPin = true; warnReason = K.t('errFloor'); }
    }

    if (!saleDraft.direct) {
      for (const [k, need] of Object.entries(needMap)) {
        const [brName, itId] = k.split('|');
        const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
        const avail = K.getAvailableStock(it, brName);
        if (need > avail + 0.0001) {
          K.ui?.toast(`${K.t('errStock')}: ${it?.name || ''} (${K.fmtNum(avail)})`, 'err');
          return;
        }
      }
    }

    const creditAmt = saleDraft.payments.filter((p) => isCreditMethod(p.method)).reduce((a, p) => a + Number(p.amount || 0), 0);
    const custName = (saleDraft.customer || '').trim();
    if (creditAmt > 0) {
      if (!custName || custName === '-') { K.ui?.toast(K.t('errNeedCustomer'), 'err'); return; }
      if (!K.isOwner()) {
        const custObj = (K.state.customers || []).find((c) => c.name.toLowerCase() === custName.toLowerCase());
        const used = K.state.creditLedger.filter((c) => c.status !== 'void' && c.type === 'receivable' && c.party.toLowerCase() === custName.toLowerCase())
          .reduce((a, c) => a + Math.max(0, c.total - c.paid), 0);
        const hasOver = K.state.creditLedger.some((c) => c.status !== 'void' && c.type === 'receivable' && c.party.toLowerCase() === custName.toLowerCase() && c.total > c.paid && c.dueDate && c.dueDate < today);
        if (hasOver) { needsOwnerPin = true; warnReason = K.t('errOverdue'); }
        else if (custObj && custObj.creditLimit > 0 && (used + creditAmt) > custObj.creditLimit) { needsOwnerPin = true; warnReason = K.t('errCreditLimit'); }
      }
    }

    if (needsOwnerPin) {
      K.ui?.toast(warnReason, 'warn');
      K.ui?.verifyPin(true, () => commitSaleNow(btn));
      return;
    }
    commitSaleNow(btn);
  }

  function commitSaleNow(btn) {
    K.ui?.withBusy(btn, async () => {
      const today = K.todayEatIso();
      const nowTs = Date.now();
      const tot = calcSaleTotals();
      const firstBr = saleDraft.lines[0].branch;
      const invNo = (saleDraft.invNo || '').trim() || K.nextDocSeq('INV');
      const brDoc = K.nextBranchDoc(firstBr);
      const custName = (saleDraft.customer || '').trim() || '-';
      const vatRate = K.state.cfg.vat ? Number(K.state.vatRate || 0) / 100 : 0;

      const invN = K.docNumInt(invNo);
      if (invN > Number(K.state.docCounters.INV || 0)) K.state.docCounters.INV = invN;

      let vatCentsAllocated = 0;
      const totalVatCents = toCents(tot.vat);
      const names = [];
      saleDraft.lines.forEach((l, idx) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
        if (!it) return;
        names.push(it.name);
        const baseQty = K.round4(Number(l.qty) * Number(l.unitFactor || 1));
        const lineSubCents = Math.round(Number(l.qty) * toCents(l.price));
        const isLast = idx === saleDraft.lines.length - 1;
        const lineVatCents = vatRate > 0
          ? (isLast ? (totalVatCents - vatCentsAllocated) : Math.round(lineSubCents * vatRate))
          : 0;
        vatCentsAllocated += lineVatCents;
        const lineSub = fromCents(lineSubCents);
        const lineVat = fromCents(lineVatCents);
        const lineTot = fromCents(lineSubCents + lineVatCents);
        const lineCost = K.round2(baseQty * Number(it.landedCost || 0));
        const lineProfit = K.round2(lineSub - lineCost);

        K.state.salesLedger.push({
          id: 'sl_' + K.uuid(),
          invNo, branchDoc: brDoc, customer: custName, branch: l.branch,
          itemId: it.id, itemName: it.name, qty: Number(l.qty),
          orderedQty: baseQty, dispatchedQty: saleDraft.direct ? baseQty : 0,
          unit: l.unitLabel || K.getUnitLabel(it), unitFactor: Number(l.unitFactor || 1),
          unitPrice: Number(l.price), vatAmt: lineVat, total: lineTot,
          cost: Number(it.landedCost || 0), profit: lineProfit,
          payments: idx === 0 ? saleDraft.payments.map((p) => ({ ...p, amount: K.round2(p.amount) })) : [],
          customFields: saleDraft.customFields || {},
          status: 'valid', isDirect: Boolean(saleDraft.direct),
          fulfillmentStatus: saleDraft.direct ? 'COMPLETED' : 'PENDING_LOAD',
          date: today, createdTs: nowTs, recordedBy: K.curUser().name
        });
      });

      const creditAmt = K.round2(saleDraft.payments.filter((p) => isCreditMethod(p.method)).reduce((a, p) => a + Number(p.amount || 0), 0));
      if (creditAmt > 0) {
        K.state.creditLedger.unshift({
          id: 'cr_' + K.uuid(), docNo: invNo, branch: firstBr, party: custName, type: 'receivable',
          items: names.join(', '), total: tot.grand, paid: K.round2(Math.max(0, tot.grand - creditAmt)),
          dueDate: saleDraft.dueDate || K.todayEatIso(14), status: 'open', approvedAmt: 0, approvedBank: '', ftRef: ''
        });
      }

      if (saleDraft.fromProformaId) {
        const pf = (K.state.quotations || []).find((q) => K.sameId(q.id, saleDraft.fromProformaId));
        if (pf) { pf.converted = true; pf.convertedInvNo = invNo; }
      }

      if (saleDraft.needsDispatch) {
        const brObj = K.state.branches.find((b) => b.name === firstBr) || K.state.branches[0];
        K.state.dispatchOrders.unshift({
          id: 'dsp_' + K.uuid(), orderNo: K.nextDocSeq('DSP'), invNo,
          item: names.join(', '), qty: String(saleDraft.lines.length),
          pickup: firstBr, dropoff: (saleDraft.dropoff || '').trim() || custName,
          fee: 0, fuelCost: 0, driverCost: 0, status: 'open', driver: '', plate: '',
          pickupLat: brObj?.lat || 8.9125, pickupLng: brObj?.lng || 38.7652,
          dropLat: (brObj?.lat || 8.985) + 0.018, dropLng: (brObj?.lng || 38.765) + 0.015,
          otp: String(1000 + Math.floor(Math.random() * 9000)), date: today
        });
      }

      const cloudItems = saleDraft.lines.map((l) => ({
        item_id: K.isUuid(l.itemId) ? l.itemId : null,
        branch_id: K.getBranchIdByName(l.branch || firstBr),
        qty: Number(l.qty || 0),
        unit_factor: Math.max(0.0001, Number(l.unitFactor || 1)),
        unit_label: l.unitLabel || '',
        unit_price: Number(l.price || 0),
        remark: l.remark || ''
      })).filter((x) => x.item_id && x.branch_id && x.qty > 0);
      const cloudPays = saleDraft.payments.map((p) => {
        const isCr = isCreditMethod(p.method);
        return { bank_id: isCr ? null : K.getBankIdByName(p.method), is_credit: isCr, amount: K.round2(p.amount) };
      });
      if (cloudItems.length) {
        K.api.enqueueCloudOp('rpc_post_sale_v2', {
          p_doc_no: invNo, p_customer: custName, p_is_direct: Boolean(saleDraft.direct),
          p_needs_dispatch: Boolean(saleDraft.needsDispatch), p_dropoff: (saleDraft.dropoff || '').trim(),
          p_items: cloudItems, p_payments: cloudPays, p_due_date: saleDraft.dueDate || null,
          p_idempotency_key: `sale:${invNo}:${nowTs}`
        }, 'sale_posted', `${K.t('sSales')}: ${invNo}`);
      }
      K.logAudit('SALE_POSTED', invNo, `${custName} · ${K.fmtMoney(tot.grand)}`);
      K.saveState();
      K.ui?.closeModal();
      saleDraft = null;
      K.ui?.renderAll();
      K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  // Atomic Invoice Void / Restore (Aggregated Stock Check + cashLedger Sync + Chain Recalc)
  function toggleSaleVoid(invNo) {
    if (!K.isOwner() && !K.hasPerm('editVoid')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const lines = (K.state.salesLedger || []).filter((s) => s.invNo === invNo);
    if (!lines.length) return;
    if (K.isDateLocked(lines[0].branch, lines[0].date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const makeVoid = lines.some((l) => l.status === 'valid');

    K.ui?.verifyPin(!makeVoid, () => {
      if (!makeVoid) {
        // Aggregate required stock across ALL lines of same branch+item before restoring
        const needMap = {};
        lines.forEach((l) => {
          const disp = Number(l.dispatchedQty || 0);
          if (disp > 0 && !l.isDirect) {
            const k = `${l.branch}|${l.itemId}`;
            needMap[k] = K.round4((needMap[k] || 0) + disp);
          }
        });
        for (const [k, need] of Object.entries(needMap)) {
          const [brName, itId] = k.split('|');
          const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
          if (it && K.getAvailableStock(it, brName) < need - 0.0001) {
            K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err');
            return;
          }
        }
      }

      const today = K.todayEatIso();
      const touchedChains = new Set();
      lines.forEach((l) => {
        l.status = makeVoid ? 'void' : 'valid';
        const disp = Number(l.dispatchedQty || 0);
        if (disp > 0 && !l.isDirect) {
          const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
          if (it) {
            if (!it.branchStock) it.branchStock = {};
            const prev = Number(it.branchStock[l.branch] || 0);
            const next = K.round4(makeVoid ? prev + disp : Math.max(0, prev - disp));
            it.branchStock[l.branch] = next;
            touchedChains.add(`${l.branch}|${it.id}`);
            K.state.warehouseLedger.push({
              id: 'wl_' + K.uuid(),
              docNo: l.branchDoc || invNo, type: makeVoid ? 'IN' : 'OUT', status: 'valid',
              branch: l.branch, itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it),
              loc: it.zoneCode || 'A-01', openBal: prev,
              inQty: makeVoid ? disp : 0, outQty: makeVoid ? 0 : disp, endBal: next,
              party: l.customer, ref: makeVoid ? `VOID ${invNo}` : `RESTORE ${invNo}`, date: today
            });
          }
        }
      });

      touchedChains.forEach((k) => {
        const [brName, itId] = k.split('|');
        K.mod.ops?.recalcBranchItemChain?.(itId, brName);
      });

      // Sync linked creditLedger AND cashLedger collections atomically
      (K.state.creditLedger || []).forEach((c) => {
        if (c.docNo === invNo) c.status = makeVoid ? 'void' : (c.paid >= c.total - 0.01 ? 'settled' : 'open');
      });
      (K.state.cashLedger || []).forEach((tx) => {
        if (tx.docNo === invNo) tx.status = makeVoid ? 'void' : 'valid';
      });

      if (makeVoid) {
        (K.state.gatePasses || []).forEach((g) => { if (g.docNo === invNo && g.status === 'ISSUED') g.status = 'VOIDED'; });
        K.state.dispatchOrders = (K.state.dispatchOrders || []).filter((o) => !(o.invNo === invNo && o.status === 'open'));
        K.state.tally.tickets = (K.state.tally.tickets || []).filter((tk) => tk.linkedSaleInv !== invNo);
      }

      K.logAudit(makeVoid ? 'VOID_SALE' : 'RESTORE_SALE', invNo, lines[0].customer);
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Sale Fulfillment / Partial Loading + Gate Pass Issuance
  // ---------------------------------------------------------------------------
  function getLoadableLines(invNo) {
    const me = K.curUser();
    const effBr = (me?.branch && me.branch !== 'all') ? me.branch : K.state.branchScope;
    return (K.state.salesLedger || []).filter((s) =>
      s.invNo === invNo && s.status === 'valid' &&
      (s.fulfillmentStatus === 'PENDING_LOAD' || s.fulfillmentStatus === 'PARTIAL') &&
      (effBr === 'all' || s.branch === effBr)
    );
  }

  function queueSaleToTally(invNo) {
    const lines = getLoadableLines(invNo);
    if (!lines.length) { K.ui?.toast(K.t('noData'), 'warn'); return; }
    const head = lines[0];
    let tk = (K.state.tally.tickets || []).find((x) => x.linkedSaleInv === invNo && x.branch === head.branch);
    const items = lines.map((s) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, s.itemId));
      const rem = K.round4(Math.max(0, Number(s.orderedQty ?? s.qty) - Number(s.dispatchedQty ?? 0)));
      return { lineKey: String(s.id), itemId: s.itemId, saleLineId: s.id, name: s.itemName, unit: K.getUnitLabel(it), loc: it?.zoneCode || 'A-01', target: rem, strokes: [] };
    }).filter((x) => x.target > 0);

    if (tk) {
      tk.items = items;
      tk.activeItemKey = items[0]?.lineKey || '';
      tk.activeItemId = items[0]?.itemId || '';
    } else {
      tk = {
        id: 'tk_' + K.uuid(), dir: 'OUT', docNo: head.branchDoc || invNo,
        party: head.customer, branch: head.branch, linkedSaleInv: invNo,
        activeItemKey: items[0]?.lineKey || '', activeItemId: items[0]?.itemId || '', items
      };
      K.state.tally.tickets.push(tk);
    }
    K.state.tally.activeTicketId = tk.id;
    K.state.activeSubTab.tally = 'tickets';
    K.saveState();
    K.ui?.switchMainTab('tally');
    K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openLoadSaleModal(invNo) {
    const lines = getLoadableLines(invNo);
    if (!lines.length) return;
    const head = lines[0];
    K.ui?.openModal(`${K.t('loadNow')} · ${head.branchDoc || invNo}`, `
      <div class="sub-card">
        <div class="card-row"><b>${K.esc(head.customer)}</b><span class="pill teal">${K.esc(head.branch)}</span></div>
        <div class="grid-2">
          <input id="ldDrv" class="inp sm" placeholder="${K.esc(K.t('driver'))}">
          <input id="ldPlt" class="inp sm mono" placeholder="${K.esc(K.t('plate'))}">
        </div>
      </div>
      <div class="sub-card">
        ${lines.map((s) => {
          const rem = K.round4(Math.max(0, Number(s.orderedQty ?? s.qty) - Number(s.dispatchedQty ?? 0)));
          return `
            <div class="card-row" style="padding:4px 0;border-bottom:1px dashed var(--border);">
              <div style="min-width:0;"><b>${K.esc(s.itemName)}</b><div class="muted-sm">${K.esc(K.t('remQty'))}: ${K.fmtNum(rem)}</div></div>
              <input type="number" min="0" max="${rem}" step="any" class="inp sm mono ld-qty" data-sale-id="${K.esc(s.id)}" style="width:82px;" value="${rem}">
            </div>`;
        }).join('')}
      </div>
      <div class="sub-card">
        <div class="card-row"><span class="lbl">${K.esc(K.L('ፊርማ', 'Signature'))}</span><button type="button" class="btn ghost sm" onclick="Kora.ui.clearSig('ldSigPad')">${K.esc(K.t('clear'))}</button></div>
        <canvas id="ldSigPad" class="sig-pad"></canvas>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraTrade.confirmLoadSale('${K.escJs(invNo)}',this)">${K.esc(K.t('confirm'))}</button>`);
    setTimeout(() => K.ui?.initSigPad('ldSigPad'), 60);
  }

  function confirmLoadSale(invNo, btn) {
    const qtyMap = {};
    document.querySelectorAll('.ld-qty').forEach((el) => {
      qtyMap[String(el.dataset.saleId)] = Math.max(0, Number(el.value || 0));
    });
    const driver = (document.getElementById('ldDrv')?.value || '').trim();
    const plate = (document.getElementById('ldPlt')?.value || '').trim();
    const sigId = K.storeAttachment(K.ui?.readSig('ldSigPad') || '');
    fulfillSaleLines(invNo, qtyMap, driver, plate, sigId, btn);
  }

  function fulfillSaleLines(invNo, qtyMap, driver, plate, sigId, btn) {
    const lines = getLoadableLines(invNo);
    if (!lines.length) return false;
    const today = K.todayEatIso();
    let loadedAny = false;
    const byBranch = {};

    for (const s of lines) {
      const rem = K.round4(Math.max(0, Number(s.orderedQty ?? s.qty) - Number(s.dispatchedQty ?? 0)));
      const req = Math.min(rem, Math.max(0, Number(qtyMap[String(s.id)] || 0)));
      if (req <= 0) continue;
      if (K.isDateLocked(s.branch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return false; }
      const it = K.state.inventory.find((x) => K.sameId(x.id, s.itemId));
      if (!it) continue;
      const curBal = K.getItemStock(it, s.branch);
      if (req > curBal + 0.0001) { K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err'); return false; }

      if (!it.branchStock) it.branchStock = {};
      const nextBal = K.round4(Math.max(0, curBal - req));
      it.branchStock[s.branch] = nextBal;
      s.dispatchedQty = K.round4(Number(s.dispatchedQty || 0) + req);
      s.fulfillmentStatus = s.dispatchedQty >= Number(s.orderedQty ?? s.qty) - 0.0001 ? 'COMPLETED' : 'PARTIAL';
      loadedAny = true;

      K.state.warehouseLedger.push({
        id: 'wl_' + K.uuid(),
        docNo: s.branchDoc || invNo, type: 'OUT', status: 'valid', branch: s.branch,
        itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
        openBal: curBal, inQty: 0, outQty: req, endBal: nextBal,
        party: s.customer, ref: `${invNo}${driver ? ' · ' + driver : ''}${plate ? ' / ' + plate : ''}`,
        sigRef: sigId || '', date: today
      });

      if (!byBranch[s.branch]) byBranch[s.branch] = [];
      byBranch[s.branch].push({ name: it.name, qty: req, unit: K.getUnitLabel(it) });
    }

    if (!loadedAny) { K.ui?.toast(K.t('noData'), 'warn'); return false; }

    Object.entries(byBranch).forEach(([brName, items]) => {
      const passCode = String(1000 + Math.floor(Math.random() * 9000));
      K.state.gatePasses.unshift({
        id: 'gp_' + K.uuid(),
        passNo: K.nextDocSeq('GP'), passCode, docNo: invNo,
        party: lines[0].customer, branch: brName, driver, plate,
        items, status: 'ISSUED', sigRef: sigId || '', date: today
      });
    });

    K.logAudit('SALE_DISPATCH', invNo, `${lines[0].customer} (${Object.keys(byBranch).join(', ')})`);
    K.saveState();
    K.ui?.closeModal();
    K.ui?.renderAll();
    K.ui?.toast(K.t('savedOk'), 'ok');
    return true;
  }

  // ---------------------------------------------------------------------------
  // 7. Purchases (Multi-Unit Engine + Exact Base-Unit WAC + Supplier Approval)
  // ---------------------------------------------------------------------------
  function openPurchaseModal() {
    if (!K.hasPerm('costPrice') && !K.hasPerm('sellPrice') && !K.hasPerm('banks')) {
      K.ui?.toast(K.t('hiddenVal'), 'err'); return;
    }
    if (!K.state.inventory.length) { K.ui?.toast(K.L('መጀመሪያ ዕቃ ይመዝግቡ', 'Add an item first'), 'warn'); return; }
    const it = K.state.inventory[0];
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const bank = K.state.banks[0]?.name || K.t('creditMethod');
    const defCost = Number(it.landedCost || 100);
    purDraft = {
      purNo: 'PUR-' + (Number(K.state.docCounters?.PUR || 2001) + 1),
      supplier: K.state.suppliers[0]?.name || '',
      branch: br, freight: 0, labor: 0, dueDate: K.todayEatIso(15),
      lines: [{ itemId: it.id, qty: 10, unitFactor: 1, unitLabel: K.getUnitLabel(it), unitCost: defCost, sellPrice: Number(it.sellPrice || K.round2(defCost * 1.15)) }],
      payments: [{ method: bank, amount: 0 }]
    };
    purDraft.payments[0].amount = calcPurTotals().grand;
    renderPurModal();
  }

  function calcPurTotals() {
    const baseQtySum = K.round4((purDraft?.lines || []).reduce((a, l) => a + Number(l.qty || 0) * Number(l.unitFactor || 1), 0));
    const subCents = (purDraft?.lines || []).reduce((a, l) => a + Math.round(Number(l.qty || 0) * toCents(l.unitCost)), 0);
    const extraCents = toCents(purDraft?.freight) + toCents(purDraft?.labor);
    const grandCents = subCents + extraCents;
    const paidCents = (purDraft?.payments || []).reduce((a, p) => a + toCents(p.amount), 0);
    const extraPerBase = baseQtySum > 0 ? fromCents(extraCents) / baseQtySum : 0;
    return {
      qtySum: baseQtySum,
      sub: fromCents(subCents),
      extra: fromCents(extraCents),
      grand: fromCents(grandCents),
      extraPerBase,
      paid: fromCents(paidCents),
      rem: fromCents(grandCents - paidCents)
    };
  }

  function syncFirstPurPay() {
    if (!purDraft || purDraft.payments.length !== 1) return;
    const grand = calcPurTotals().grand;
    purDraft.payments[0].amount = grand;
    const inp = document.getElementById('purPayInp_0');
    if (inp && document.activeElement !== inp) inp.value = String(grand);
  }

  function updatePurBadges() {
    const tot = calcPurTotals();
    const b = document.getElementById('purTotBadge'), r = document.getElementById('purRemBadge');
    const mBtn = document.getElementById('purMatchBtn');
    if (b) b.textContent = K.fmtMoney(tot.grand);
    if (r) {
      r.textContent = `${K.t('unallocated')}: ${K.fmtNum(tot.rem)}`;
      r.style.color = Math.abs(tot.rem) <= 0.01 ? 'var(--emerald)' : 'var(--rose)';
    }
    if (mBtn) mBtn.style.display = Math.abs(tot.rem) > 0.01 ? 'inline-flex' : 'none';
  }

  function renderPurModal() {
    const tot = calcPurTotals();
    const payOpts = [...K.state.banks.map((b) => b.name), K.t('creditMethod')];
    const supOpts = (K.state.suppliers || []).map((s) => `<option value="${K.esc(s.name)}">`).join('');

    const linesHtml = purDraft.lines.map((l, idx) => {
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
      const hasSub = it && Number(it.packSize || 1) > 1;
      return `
        <div class="sub-card">
          <div class="card-row">
            <button type="button" class="btn muted sm" style="flex:1;justify-content:flex-start;" onclick="KoraTrade.pickPurItem(${idx})">${K.esc(it ? it.name : K.t('pickItemTitle'))}</button>
            ${hasSub ? `
              <select class="sel sm" style="width:94px;" onchange="KoraTrade.setPurUnitMode(${idx},this.value)">
                <option value="main" ${l.unitFactor === 1 ? 'selected' : ''}>${K.esc(K.getUnitLabel(it))}</option>
                <option value="sub" ${l.unitFactor < 1 ? 'selected' : ''}>${K.esc(K.getSubUnitLabel(it))}</option>
              </select>` : `<span class="pill">${K.esc(l.unitLabel || (it ? K.getUnitLabel(it) : ''))}</span>`}
            ${purDraft.lines.length > 1 ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraTrade.remPurLine(${idx})">${K.ico('close', 'ic-xs')}</button>` : ''}
          </div>
          <div class="grid-3">
            <div><label class="lbl">${K.esc(K.t('qty'))}</label><input type="number" min="0.01" step="any" class="inp sm mono" value="${l.qty}" oninput="KoraTrade.setPurNum(${idx},'qty',this.value)"></div>
            <div><label class="lbl">${K.esc(K.t('costPrice'))}</label><input type="number" min="0" step="any" class="inp sm mono" value="${l.unitCost}" oninput="KoraTrade.setPurNum(${idx},'unitCost',this.value)"></div>
            <div><label class="lbl">${K.esc(K.t('unitPrice'))}</label><input type="number" min="0" step="any" class="inp sm mono" value="${l.sellPrice}" oninput="KoraTrade.setPurNum(${idx},'sellPrice',this.value)"></div>
          </div>
        </div>`;
    }).join('');

    const paysHtml = purDraft.payments.map((p, idx) => `
      <div style="display:grid;grid-template-columns:1fr 112px auto;gap:5px;align-items:center;">
        <select class="sel sm" onchange="KoraTrade.setPurPayMethod(${idx},this.value)">
          ${payOpts.map((m) => `<option value="${K.esc(m)}" ${p.method === m ? 'selected' : ''}>${K.esc(m)}</option>`).join('')}
        </select>
        <input id="purPayInp_${idx}" type="number" min="0" step="any" class="inp sm mono" value="${p.amount}" oninput="KoraTrade.setPurPayAmt(${idx},this.value)">
        ${purDraft.payments.length > 1 ? `<button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraTrade.remPurPay(${idx})">${K.ico('close', 'ic-xs')}</button>` : '<span></span>'}
      </div>`).join('');

    const hasCredit = purDraft.payments.some((p) => isCreditMethod(p.method));
    const customPurHtml = typeof K.renderCustomFieldsHtml === 'function' ? K.renderCustomFieldsHtml('purchase', purDraft.customFields || {}, 'pr_cf_') : '';

    K.ui?.openModal(K.t('newPurchase'), `
      <div class="grid-3">
        <div><label class="lbl">${K.esc(K.t('docNo'))}</label><input class="inp sm mono" value="${K.esc(purDraft.purNo)}" oninput="KoraTrade.setPurMeta('purNo',this.value)"></div>
        <div><label class="lbl">${K.esc(K.t('supplier'))}</label><input class="inp sm" list="koraSupDL" value="${K.esc(purDraft.supplier)}" oninput="KoraTrade.setPurMeta('supplier',this.value)"><datalist id="koraSupDL">${supOpts}</datalist></div>
        <div><label class="lbl">${K.esc(K.t('mBranches'))}</label><select class="sel sm" onchange="KoraTrade.setPurMeta('branch',this.value)">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${purDraft.branch === b.name ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select></div>
      </div>
      ${linesHtml}
      <button type="button" class="btn muted sm" onclick="KoraTrade.addPurLine()">+ ${K.esc(K.t('addItemRow'))}</button>
      <div class="grid-2">
        <div><label class="lbl">${K.esc(K.t('transportCost'))}</label><input type="number" min="0" step="any" class="inp sm mono" value="${purDraft.freight}" oninput="KoraTrade.setPurExtra('freight',this.value)"></div>
        <div><label class="lbl">${K.esc(K.t('laborCost'))}</label><input type="number" min="0" step="any" class="inp sm mono" value="${purDraft.labor}" oninput="KoraTrade.setPurExtra('labor',this.value)"></div>
      </div>
      ${customPurHtml}
      <div class="sub-card">
        <div class="card-row"><b style="color:var(--primary);">${K.esc(K.t('splitPay'))}</b><span id="purTotBadge" class="pill primary">${K.esc(K.fmtMoney(tot.grand))}</span></div>
        ${paysHtml}
        <div class="card-row" style="font-size:11px;">
          <div style="display:flex;gap:5px;">
            <button type="button" class="btn ghost sm" onclick="KoraTrade.addPurPayRow()">+ ${K.esc(K.t('addPayRow'))}</button>
            <button id="purMatchBtn" type="button" class="btn primary sm" style="display:${Math.abs(tot.rem) > 0.01 ? 'inline-flex' : 'none'};" onclick="KoraTrade.matchPurPay()">${K.esc(K.L('አመጣጥን', 'Match'))}</button>
          </div>
          <span id="purRemBadge" class="mono" style="font-weight:900;color:${Math.abs(tot.rem) <= 0.01 ? 'var(--emerald)' : 'var(--rose)'};">${K.esc(K.t('unallocated'))}: ${K.fmtNum(tot.rem)}</span>
        </div>
        ${hasCredit ? `<div><label class="lbl">${K.esc(K.t('dueDate'))}</label><input type="date" class="inp sm" value="${K.esc(purDraft.dueDate)}" onchange="KoraTrade.setPurMeta('dueDate',this.value)"></div>` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn primary" onclick="KoraTrade.submitPurchase(this)">${K.esc(K.t('completePurchase'))}</button>`);
  }

  function submitPurchase(btn) {
    if (!K.hasPerm('costPrice') && !K.hasPerm('sellPrice') && !K.hasPerm('banks')) {
      K.ui?.toast(K.t('hiddenVal'), 'err'); return;
    }
    if (!purDraft || !purDraft.lines.length) return;
    if (typeof K.readCustomFields === 'function') {
      purDraft.customFields = K.readCustomFields('purchase', 'pr_cf_');
    }
    const today = K.todayEatIso();
    if (K.isDateLocked(purDraft.branch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const tot = calcPurTotals();
    if (tot.qtySum <= 0 || Math.abs(tot.rem) > 0.01) { K.ui?.toast(K.t('errPayMismatch'), 'err'); return; }

    K.ui?.withBusy(btn, async () => {
      const nowTs = Date.now();
      const purNo = (purDraft.purNo || '').trim() || K.nextDocSeq('PUR');
      const purN = K.docNumInt(purNo);
      if (purN > Number(K.state.docCounters.PUR || 0)) K.state.docCounters.PUR = purN;
      const brDoc = K.nextBranchDoc(purDraft.branch);
      const supName = (purDraft.supplier || '').trim() || '-';
      const names = [];

      purDraft.lines.forEach((l, idx) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
        if (!it || Number(l.qty || 0) <= 0) return;
        names.push(it.name);
        const uf = Math.max(0.0001, Number(l.unitFactor || 1));
        const baseQty = K.round4(Number(l.qty) * uf);
        // Convert selected-unit cost to base-unit landed cost so inventory WAC stays exact!
        const baseUnitCost = Number(l.unitCost || 0) / uf;
        const baseLandedUnit = K.round2(baseUnitCost + tot.extraPerBase);
        const baseSellPrice = K.round2(Number(l.sellPrice || it.sellPrice) / uf);
        const lineTot = K.round2(baseQty * baseLandedUnit);

        K.state.purchasesLedger.push({
          id: 'pl_' + K.uuid(), purNo, branchDoc: brDoc, supplier: supName,
          branch: purDraft.branch, itemId: it.id, itemName: it.name,
          qty: Number(l.qty), baseQty, unitFactor: uf,
          unit: l.unitLabel || K.getUnitLabel(it), unitCost: Number(l.unitCost || 0),
          freight: idx === 0 ? Number(purDraft.freight || 0) : 0,
          labor: idx === 0 ? Number(purDraft.labor || 0) : 0,
          landedUnit: baseLandedUnit, sellPrice: baseSellPrice,
          total: lineTot,
          payments: idx === 0 ? purDraft.payments.map((p) => ({ ...p, amount: K.round2(p.amount) })) : [],
          customFields: purDraft.customFields || {},
          status: 'pending', date: today, createdTs: nowTs
        });
      });

      const crAmt = K.round2(purDraft.payments.filter((p) => isCreditMethod(p.method)).reduce((a, p) => a + Number(p.amount || 0), 0));
      if (crAmt > 0) {
        K.state.creditLedger.unshift({
          id: 'cr_' + K.uuid(), docNo: purNo, branch: purDraft.branch, party: supName, type: 'payable',
          items: names.join(', '), total: tot.grand, paid: K.round2(Math.max(0, tot.grand - crAmt)),
          dueDate: purDraft.dueDate || K.todayEatIso(15), status: 'open', approvedAmt: 0, approvedBank: '', ftRef: ''
        });
      }

      const purBranchId = K.getBranchIdByName(purDraft.branch);
      const purCloudItems = purDraft.lines.map((l) => ({
        item_id: K.isUuid(l.itemId) ? l.itemId : null,
        qty: K.round4(Number(l.qty || 0) * Math.max(0.0001, Number(l.unitFactor || 1))),
        unit_cost: K.round2(Number(l.unitCost || 0) / Math.max(0.0001, Number(l.unitFactor || 1))),
        sell_price: K.round2(Number(l.sellPrice || 0) / Math.max(0.0001, Number(l.unitFactor || 1)))
      })).filter((x) => x.item_id && x.qty > 0);
      const purCloudPays = purDraft.payments.map((p) => {
        const isCr = isCreditMethod(p.method);
        return { bank_id: isCr ? null : K.getBankIdByName(p.method), is_credit: isCr, amount: K.round2(p.amount) };
      });
      if (purBranchId && purCloudItems.length) {
        K.api.enqueueCloudOp('rpc_post_purchase', {
          p_doc_no: purNo, p_supplier: supName, p_branch_id: purBranchId,
          p_freight: Number(purDraft.freight || 0), p_labor: Number(purDraft.labor || 0),
          p_items: purCloudItems, p_payments: purCloudPays, p_due_date: purDraft.dueDate || null,
          p_idempotency_key: `pur:${purNo}:${nowTs}`
        }, null, `${K.t('sPurchases')}: ${purNo}`);
      }
      K.logAudit('PURCHASE_POSTED', purNo, `${supName} · ${K.fmtMoney(tot.grand)}`);
      K.saveState(); K.ui?.closeModal(); purDraft = null; K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  // Atomic Purchase Void / Restore (Stock Check + Ledger Reversal + Credit/Cash Sync)
  function togglePurchaseVoid(purNo) {
    if (!K.isOwner() && !K.hasPerm('editVoid')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const lines = (K.state.purchasesLedger || []).filter((p) => p.purNo === purNo);
    if (!lines.length) return;
    if (K.isDateLocked(lines[0].branch, lines[0].date)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const makeVoid = lines.some((l) => l.status !== 'void');

    K.ui?.verifyPin(!makeVoid, () => {
      if (makeVoid) {
        // Verify enough available stock exists before reversing received purchase lines
        const needMap = {};
        lines.forEach((l) => {
          if (l.status === 'received') {
            const qty = K.round4(Number(l.baseQty ?? (Number(l.qty || 0) * Number(l.unitFactor || 1))));
            const k = `${l.branch}|${l.itemId}`;
            needMap[k] = K.round4((needMap[k] || 0) + qty);
          }
        });
        for (const [k, need] of Object.entries(needMap)) {
          const [brName, itId] = k.split('|');
          const it = K.state.inventory.find((x) => K.sameId(x.id, itId));
          if (it && K.getAvailableStock(it, brName) < need - 0.0001) {
            K.ui?.toast(`${K.t('errStock')}: ${it.name}`, 'err');
            return;
          }
        }
      }

      const today = K.todayEatIso();
      const touchedChains = new Set();
      lines.forEach((l) => {
        const qty = K.round4(Number(l.baseQty ?? (Number(l.qty || 0) * Number(l.unitFactor || 1))));
        const wasReceived = makeVoid ? (l.status === 'received') : (l.prevStatus === 'received');
        if (makeVoid) {
          l.prevStatus = l.status;
          l.status = 'void';
        } else {
          l.status = l.prevStatus || 'pending';
        }
        if (wasReceived && qty > 0) {
          const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId));
          if (it) {
            if (!it.branchStock) it.branchStock = {};
            const prev = Number(it.branchStock[l.branch] || 0);
            const next = K.round4(makeVoid ? Math.max(0, prev - qty) : prev + qty);
            it.branchStock[l.branch] = next;
            touchedChains.add(`${l.branch}|${it.id}`);
            K.state.warehouseLedger.push({
              id: 'wl_' + K.uuid(),
              docNo: l.branchDoc || purNo, type: makeVoid ? 'OUT' : 'IN', status: 'valid',
              branch: l.branch, itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it),
              loc: it.zoneCode || 'A-01', openBal: prev,
              inQty: makeVoid ? 0 : qty, outQty: makeVoid ? qty : 0, endBal: next,
              party: l.supplier, ref: makeVoid ? `VOID ${purNo}` : `RESTORE ${purNo}`, date: today
            });
          }
        }
      });

      touchedChains.forEach((k) => {
        const [brName, itId] = k.split('|');
        K.mod.ops?.recalcBranchItemChain?.(itId, brName);
      });

      (K.state.creditLedger || []).forEach((c) => {
        if (c.docNo === purNo) c.status = makeVoid ? 'void' : (c.paid >= c.total - 0.01 ? 'settled' : 'open');
      });
      (K.state.cashLedger || []).forEach((tx) => {
        if (tx.docNo === purNo) tx.status = makeVoid ? 'void' : 'valid';
      });

      if (K.isUuid(lines[0]?.cloudDocId)) {
        K.api.enqueueCloudOp('rpc_toggle_document_void', { p_document_id: lines[0].cloudDocId, p_void: makeVoid }, null, `${makeVoid ? 'VOID' : 'RESTORE'} ${purNo}`);
      }
      K.logAudit(makeVoid ? 'VOID_PURCHASE' : 'RESTORE_PURCHASE', purNo, lines[0].supplier);
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    });
  }

  function receivePendingPurchase(purId, btn = null) {
    const run = async () => {
      const p = (K.state.purchasesLedger || []).find((x) => K.sameId(x.id, purId));
      if (!p || p.status !== 'pending') return;
      const today = K.todayEatIso();
      if (K.isDateLocked(p.branch, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
      const it = K.state.inventory.find((x) => K.sameId(x.id, p.itemId));
      if (!it) return;

      const addBaseQty = K.round4(Number(p.baseQty ?? (Number(p.qty || 0) * Number(p.unitFactor || 1))));
      if (!it.branchStock) it.branchStock = {};
      const openBal = K.getItemStock(it, p.branch);
      if (Number(p.landedUnit || 0) > 0) it.landedCost = K.computeWAC(it, addBaseQty, p.landedUnit);
      if (Number(p.sellPrice || 0) > 0) it.sellPrice = Number(p.sellPrice);
      const endBal = K.round4(openBal + addBaseQty);
      it.branchStock[p.branch] = endBal;
      p.status = 'received';

      K.state.warehouseLedger.push({
        id: 'wl_' + K.uuid(), docNo: p.branchDoc || p.purNo, type: 'IN', status: 'valid',
        branch: p.branch, itemId: it.id, itemName: it.name, unit: K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
        openBal, inQty: addBaseQty, outQty: 0, endBal, party: p.supplier, ref: p.purNo, date: today
      });

      K.logAudit('PURCHASE_RECEIVED', p.purNo, `${it.name} +${addBaseQty} (WAC: ${it.landedCost})`);
      K.saveState(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
    };
    if (K.ui?.withBusy) K.ui.withBusy(btn, run);
    else run();
  }

  function openApproveFinModal(delId) {
    if (!K.hasPerm('costPrice') && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const d = (K.state.pendingFinanceDeliveries || []).find((x) => K.sameId(x.id, delId));
    if (!d || d.status !== 'PENDING_FINANCE') return;
    finApproveDraft = { id: d.id, freight: 0, labor: 0, bank: K.state.banks[0]?.name || K.t('creditMethod'), dueDate: K.todayEatIso(15) };
    const payOpts = [...K.state.banks.map((b) => b.name), K.t('creditMethod')];

    K.ui?.openModal(`${K.t('approveFin')} · ${d.docNo}`, `
      <div class="sub-card">
        <b>${K.esc(d.supplier)}</b>
        <div class="muted-sm">${K.esc(d.branch)} · ${K.esc(K.fmtDateDisplay(d.date))}${d.fiscalNo ? ` · Fiscal: ${K.esc(d.fiscalNo)}` : ''}</div>
      </div>
      <div class="sub-card">
        ${(d.items || []).map((x, i) => {
          const it = K.state.inventory.find((z) => K.sameId(z.id, x.itemId));
          return `
            <div style="display:grid;grid-template-columns:1fr 84px 84px;gap:5px;align-items:center;padding:3px 0;">
              <div style="min-width:0;font-size:11.5px;font-weight:800;">${K.esc(x.name)}<div class="muted-sm">× ${K.fmtNum(x.qty)}</div></div>
              <input type="number" min="0" step="any" class="inp sm mono af-cost" data-idx="${i}" value="${Number(it?.landedCost || 0)}" placeholder="${K.esc(K.t('costPrice'))}">
              <input type="number" min="0" step="any" class="inp sm mono af-sell" data-idx="${i}" value="${Number(it?.sellPrice || 0)}" placeholder="${K.esc(K.t('unitPrice'))}">
            </div>`;
        }).join('')}
      </div>
      <div class="grid-2">
        <div><label class="lbl">${K.esc(K.t('transportCost'))}</label><input id="afFr" type="number" min="0" class="inp sm mono" value="0"></div>
        <div><label class="lbl">${K.esc(K.t('laborCost'))}</label><input id="afLb" type="number" min="0" class="inp sm mono" value="0"></div>
      </div>
      <div class="grid-2">
        <div><label class="lbl">${K.esc(K.t('splitPay'))}</label><select id="afPay" class="sel sm">${payOpts.map((m) => `<option value="${K.esc(m)}">${K.esc(m)}</option>`).join('')}</select></div>
        <div><label class="lbl">${K.esc(K.t('dueDate'))}</label><input id="afDue" type="date" class="inp sm" value="${K.esc(finApproveDraft.dueDate)}"></div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn amber" onclick="KoraTrade.confirmApproveFin('${K.escJs(d.id)}')">${K.esc(K.t('approveFin'))}</button>`);
  }

  function confirmApproveFin(delId) {
    if (!K.hasPerm('costPrice') && !K.hasPerm('banks')) return;
    const d = (K.state.pendingFinanceDeliveries || []).find((x) => K.sameId(x.id, delId));
    if (!d || d.status !== 'PENDING_FINANCE') return;
    const freight = Math.max(0, Number(document.getElementById('afFr')?.value || 0));
    const labor = Math.max(0, Number(document.getElementById('afLb')?.value || 0));
    const method = document.getElementById('afPay')?.value || K.t('creditMethod');
    const dueDate = document.getElementById('afDue')?.value || K.todayEatIso(15);
    const costs = Array.from(document.querySelectorAll('.af-cost')).map((el) => Math.max(0, Number(el.value || 0)));
    const sells = Array.from(document.querySelectorAll('.af-sell')).map((el) => Math.max(0, Number(el.value || 0)));

    const qtySum = (d.items || []).reduce((a, x) => a + Number(x.qty || 0), 0);
    const extraPer = qtySum > 0 ? (freight + labor) / qtySum : 0;
    let grand = 0;
    let firstPl = null;
    const nowTs = Date.now();

    (d.items || []).forEach((x, i) => {
      const it = K.state.inventory.find((z) => K.sameId(z.id, x.itemId));
      const landed = K.round2((costs[i] || 0) + extraPer);
      const lineTot = K.round2(Number(x.qty || 0) * landed);
      grand = K.round2(grand + lineTot);
      if (it && landed > 0) {
        const curTot = K.getItemStock(it, 'all');
        const oldQty = Math.max(0, curTot - Number(x.qty || 0));
        const oldCost = Number(it.landedCost || 0);
        it.landedCost = (oldQty > 0 && oldCost > 0 && curTot > 0)
          ? K.round2(((oldQty * oldCost) + (Number(x.qty) * landed)) / curTot)
          : landed;
        if (sells[i] > 0) it.sellPrice = sells[i];
      }
      const pl = {
        id: 'pl_' + K.uuid(), purNo: d.docNo, branchDoc: d.docNo, supplier: d.supplier,
        branch: d.branch, itemId: x.itemId, itemName: x.name, qty: Number(x.qty), baseQty: Number(x.qty),
        unitFactor: 1, unit: x.unit || '', unitCost: costs[i] || 0,
        freight: i === 0 ? freight : 0, labor: i === 0 ? labor : 0,
        landedUnit: landed, sellPrice: sells[i] || 0, total: lineTot,
        payments: i === 0 ? [{ method, amount: grand }] : [], status: 'received', date: d.date, createdTs: nowTs
      };
      if (i === 0) firstPl = pl;
      K.state.purchasesLedger.push(pl);
    });

    if (firstPl && firstPl.payments?.length) firstPl.payments[0].amount = grand;

    if (isCreditMethod(method) && grand > 0) {
      K.state.creditLedger.unshift({
        id: 'cr_' + K.uuid(), docNo: d.docNo, branch: d.branch, party: d.supplier, type: 'payable',
        items: (d.items || []).map((x) => x.name).join(', '), total: grand, paid: 0,
        dueDate, status: 'open', approvedAmt: 0, approvedBank: '', ftRef: ''
      });
    }

    d.status = 'COMPLETED';
    K.logAudit('FINANCE_APPROVED', d.docNo, `${d.supplier} · ${K.fmtMoney(grand)}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 8. Credit Modals (cashLedger Accounting + Global FT Deduplication)
  // ---------------------------------------------------------------------------
  function openCreditModal() {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    K.ui?.openModal(K.t('newCredit'), `
      <div class="sub-card">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ዓይነት', 'Type'))}</label>
            <select id="crType" class="sel sm">
              <option value="receivable">${K.esc(K.t('receivable'))}</option>
              ${K.hasPerm('banks') ? `<option value="payable">${K.esc(K.t('payable'))}</option>` : ''}
            </select>
          </div>
          <div><label class="lbl">${K.esc(K.t('mBranches'))}</label>
            <select id="crBr" class="sel sm">${K.state.branches.map((b) => `<option value="${K.esc(b.name)}" ${b.name === br ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
          </div>
        </div>
        <input id="crParty" class="inp sm" placeholder="${K.esc(K.t('party'))}">
        <input id="crItems" class="inp sm" placeholder="${K.esc(K.L('ምክንያት / ዕቃዎች', 'Description / Items'))}">
        <div class="grid-2">
          <input id="crTot" type="number" min="1" step="any" class="inp sm mono" placeholder="${K.esc(K.L('መጠን', 'Amount'))}">
          <input id="crDue" type="date" class="inp sm" value="${K.esc(K.todayEatIso(14))}">
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn amber" onclick="KoraTrade.saveNewCredit()">${K.esc(K.t('save'))}</button>`);
  }

  function saveNewCredit() {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('banks')) return;
    const type = document.getElementById('crType')?.value || 'receivable';
    if (type === 'payable' && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const party = (document.getElementById('crParty')?.value || '').trim();
    const total = K.round2(Math.max(0, Number(document.getElementById('crTot')?.value || 0)));
    if (!party || total <= 0) { K.ui?.toast(K.t('errNeedCustomer'), 'warn'); return; }
    const docNo = K.nextDocSeq('CRD');
    K.state.creditLedger.unshift({
      id: 'cr_' + K.uuid(), docNo,
      branch: document.getElementById('crBr')?.value || K.state.branches[0]?.name || '',
      party, type,
      items: (document.getElementById('crItems')?.value || '').trim() || '-',
      total, paid: 0, dueDate: document.getElementById('crDue')?.value || K.todayEatIso(14),
      status: 'open', approvedAmt: 0, approvedBank: '', ftRef: ''
    });
    K.logAudit('CREDIT_CREATED', docNo, `${party} · ${K.fmtMoney(total)}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openCreditActionModal(id, action) {
    const c = (K.state.creditLedger || []).find((x) => K.sameId(x.id, id));
    if (!c) return;
    const rem = K.round2(Math.max(0, c.total - c.paid));
    if (rem <= 0) return;
    const title = action === 'collect' ? K.t('collectPay') : (action === 'approve' ? K.t('approvePay') : K.t('executePay'));
    const defAmt = action === 'pay' ? Math.min(rem, Number(c.approvedAmt || rem)) : rem;

    K.ui?.openModal(`${title} · ${c.party}`, `
      <div class="sub-card">
        <div class="card-row"><span>${K.esc(c.docNo)}</span><b class="mono">${K.esc(K.fmtMoney(rem))}</b></div>
        <label class="lbl">${K.esc(K.L('መጠን', 'Amount'))}</label>
        <input id="caAmt" type="number" min="1" max="${rem}" step="any" class="inp sm mono" value="${defAmt}" ${action === 'pay' ? 'readonly' : ''}>
        <label class="lbl">${K.esc(K.t('mBanks'))}</label>
        <select id="caBank" class="sel sm">${K.state.banks.map((b) => `<option value="${K.esc(b.name)}" ${b.name === c.approvedBank ? 'selected' : ''}>${K.esc(b.name)}</option>`).join('')}</select>
        ${action !== 'approve' ? `<label class="lbl">FT / Ref</label><input id="caFt" class="inp sm mono" placeholder="FT260123456">` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraTrade.confirmCreditAction('${K.escJs(c.id)}','${action}')">${K.esc(K.t('confirm'))}</button>`);
  }

  function confirmCreditAction(id, action) {
    const c = (K.state.creditLedger || []).find((x) => K.sameId(x.id, id));
    if (!c) return;
    const rem = K.round2(Math.max(0, c.total - c.paid));
    const amt = K.round2(Math.min(rem, Math.max(0, Number(document.getElementById('caAmt')?.value || 0))));
    const bank = document.getElementById('caBank')?.value || K.state.banks[0]?.name || '';
    const ft = (document.getElementById('caFt')?.value || '').trim().toUpperCase();
    if (amt <= 0) return;

    if (ft) {
      const dupCr = K.state.creditLedger.some((x) => !K.sameId(x.id, id) && String(x.ftRef || '').trim().toUpperCase() === ft);
      const dupFt = (K.state.ftRefs || []).some((x) => String(x.refNo || '').trim().toUpperCase() === ft);
      if (dupCr || dupFt) { K.ui?.toast(K.t('errDupFt'), 'err'); return; }
    }

    const today = K.todayEatIso();
    const lockBr = c.branch || (K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || ''));
    if (action !== 'approve' && lockBr && K.isDateLocked(lockBr, today)) { K.ui?.toast(K.t('errPeriodLocked'), 'err'); return; }
    const nowTs = Date.now();
    if (action === 'approve') {
      if (!K.hasPerm('approve')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      c.status = 'approved'; c.approvedAmt = amt; c.approvedBank = bank;
      K.logAudit('CREDIT_APPROVE', c.docNo, `${c.party} · ${K.fmtMoney(amt)}`);
    } else if (action === 'pay') {
      if (!K.hasPerm('pay') || c.status !== 'approved') { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      const payAmt = K.round2(Math.min(rem, Number(c.approvedAmt || amt)));
      c.paid = K.round2(c.paid + payAmt);
      if (ft) c.ftRef = ft;
      c.approvedAmt = 0;
      c.status = c.paid >= c.total - 0.01 ? 'settled' : 'open';
      K.state.cashLedger.unshift({
        id: 'tx_' + K.uuid(), docNo: c.docNo, dir: 'OUT', bank: c.approvedBank || bank,
        branch: c.branch || '', party: c.party, amount: payAmt, ftRef: ft,
        note: `${K.t('executePay')}: ${c.party}`, status: 'valid', date: today, createdTs: nowTs, recordedBy: K.curUser().name
      });
      if (ft) K.state.ftRefs.unshift({ id: 'ft_' + K.uuid(), refNo: ft, bank: c.approvedBank || bank, amount: payAmt, party: c.party, date: today, by: K.curUser().name });
      K.logAudit('CREDIT_PAY', c.docNo, `${c.party} · ${K.fmtMoney(payAmt)}`);
    } else if (action === 'collect') {
      if (!K.hasPerm('banks') && !K.hasPerm('pay') && !K.hasPerm('sellPrice')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      c.paid = K.round2(c.paid + amt);
      if (ft) c.ftRef = ft;
      c.status = c.paid >= c.total - 0.01 ? 'settled' : 'open';
      K.state.cashLedger.unshift({
        id: 'tx_' + K.uuid(), docNo: c.docNo, dir: 'IN', bank,
        branch: c.branch || '', party: c.party, amount: amt, ftRef: ft,
        note: `${K.t('collectPay')}: ${c.party}`, status: 'valid', date: today, createdTs: nowTs, recordedBy: K.curUser().name
      });
      if (ft) K.state.ftRefs.unshift({ id: 'ft_' + K.uuid(), refNo: ft, bank, amount: amt, party: c.party, date: today, by: K.curUser().name });
      K.logAudit('CREDIT_COLLECT', c.docNo, `${c.party} · ${K.fmtMoney(amt)}`);
    }

    if (K.isUuid(c.id)) {
      K.api.enqueueCloudOp('rpc_credit_action', {
        p_credit_id: c.id, p_action: String(action || '').toUpperCase(),
        p_amount: amt, p_bank_id: K.getBankIdByName(action === 'pay' ? (c.approvedBank || bank) : bank),
        p_ft_ref: ft || ''
      }, null, `${action.toUpperCase()}: ${c.docNo}`);
    }
    K.saveState(); K.ui?.closeModal(); K.ui?.renderAll(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function remindCreditParty(id) {
    if (global.KoraComm?.openCreditShare) { global.KoraComm.openCreditShare(id); return; }
    const c = (K.state.creditLedger || []).find((x) => K.sameId(x.id, id));
    if (!c) return;
    const rem = K.round2(Math.max(0, c.total - c.paid));
    const msg = `${K.getOrgName()} — ${K.L('የዱቤ ማስታወሻ', 'Payment Reminder')}\n${K.t('customer')}: ${c.party}\n${K.t('docNo')}: ${c.docNo}\n${K.t('remainingAmt')}: ${K.fmtMoney(rem)}\n${K.t('dueDate')}: ${K.fmtDateDisplay(c.dueDate)}`;
    if (navigator.share) { navigator.share({ text: msg }).catch(() => {}); return; }
    navigator.clipboard?.writeText(msg).then(() => K.ui?.toast(K.t('copy') + ' ✓', 'ok')).catch(() => K.ui?.toast(msg));
  }

  // ---------------------------------------------------------------------------
  // 9. Cashier Shifts (Timestamp-Isolated Cash vs Bank Reconciliation)
  // ---------------------------------------------------------------------------
  function computeShiftCashStats(shift) {
    const openedTs = Number(shift.openedTs || 0);
    const inShiftWindow = (rec) => {
      if (rec.createdTs && openedTs > 0) return Number(rec.createdTs) >= openedTs;
      return String(rec.date || '') >= String(shift.date || '');
    };
    let salesCash = 0, salesBank = 0, cashIn = 0, cashOut = 0, expCash = 0;

    (K.state.salesLedger || []).forEach((s) => {
      if (s.status !== 'valid' || !inShiftWindow(s)) return;
      if (shift.userName && s.recordedBy && s.recordedBy !== shift.userName) return;
      (s.payments || []).forEach((p) => {
        if (isCreditMethod(p.method)) return;
        if (isCashBank(p.method)) salesCash += Number(p.amount || 0);
        else salesBank += Number(p.amount || 0);
      });
    });
    (K.state.cashLedger || []).forEach((tx) => {
      if (tx.status === 'void' || !inShiftWindow(tx) || !isCashBank(tx.bank)) return;
      if (shift.userName && tx.recordedBy && tx.recordedBy !== shift.userName) return;
      if (tx.dir === 'IN') cashIn += Number(tx.amount || 0);
      else cashOut += Number(tx.amount || 0);
    });
    (K.state.expensesLedger || []).forEach((e) => {
      if (e.status === 'void' || !inShiftWindow(e) || !isCashBank(e.bank)) return;
      expCash += Number(e.amount || 0);
    });
    const expected = K.round2(Number(shift.openingCash || 0) + salesCash + cashIn - cashOut - expCash);
    return {
      salesCash: K.round2(salesCash),
      salesBank: K.round2(salesBank),
      cashIn: K.round2(cashIn),
      expCash: K.round2(expCash + cashOut),
      expected
    };
  }

  function renderShiftsView(root) {
    const me = K.curUser();
    const openSh = (K.state.shifts || []).find((s) => s.status === 'OPEN' && K.sameId(s.userId, me.id));
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    root.innerHTML = `
      <div class="card" style="border-color:${openSh ? 'var(--emerald)' : 'var(--border-strong)'};">
        <div class="card-row">
          <b>${K.esc(openSh ? K.L('ንቁ የገንዘብ ፈረቃ', 'Active Cashier Shift') : K.t('sShifts'))}</b>
          ${openSh
            ? `<button type="button" class="btn danger sm" onclick="KoraTrade.openCloseShiftModal()">${K.esc(K.t('closeShift'))}</button>`
            : `<button type="button" class="btn emerald sm" onclick="KoraTrade.openStartShiftModal()">+ ${K.esc(K.t('openShift'))}</button>`}
        </div>
        ${openSh ? (() => {
          const st = computeShiftCashStats(openSh);
          return `
            <div class="kpi-grid">
              <div class="kpi"><span class="kpi-lbl">${K.esc(K.L('መነሻ ጥሬ ገንዘብ', 'Opening Cash'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(openSh.openingCash))}</span></div>
              <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('የጥሬ ሽያጭ', 'Cash Sales'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(st.salesCash))}</span></div>
              <div class="kpi primary"><span class="kpi-lbl">${K.esc(K.L('በባንክ የተሸጠ', 'Bank Sales'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(st.salesBank))}</span></div>
              <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('የሚጠበቅ ካዝና', 'Expected Cash'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(st.expected))}</span></div>
            </div>`;
        })() : `<div class="muted-sm">${K.esc(K.L('ፈረቃ በመክፈት የቀኑን ጥሬ ገንዘብ ሚዛን ይቆጣጠሩ።', 'Open a shift to track daily cash drawer reconciliation.'))}</div>`}
      </div>
      <div class="cards-grid">
        ${(K.state.shifts || []).filter((s) => s.status === 'CLOSED').slice(0, 15).map((s) => `
          <div class="card">
            <div class="card-row"><b>${K.esc(s.userName)} · ${K.esc(s.branch)}</b><span class="pill ${Math.abs(s.variance) <= 0.01 ? 'emerald' : 'rose'}">${s.variance >= 0 ? '+' : ''}${K.fmtNum(s.variance)}</span></div>
            <div class="muted-sm">${K.esc(K.fmtDateDisplay(s.date))} · ${K.esc(K.L('የተቆጠረ', 'Counted'))}: ${K.esc(K.fmtMoney(s.countedCash))} / ${K.esc(K.fmtMoney(s.expectedCash))}</div>
          </div>`).join('')}
      </div>`;
  }

  function openStartShiftModal() {
    const me = K.curUser();
    if ((K.state.shifts || []).some((s) => s.status === 'OPEN' && K.sameId(s.userId, me.id))) {
      K.ui?.toast(K.L('ንቁ ፈረቃ አስቀድሞ ተከፍቷል', 'An active shift is already open'), 'warn');
      return;
    }
    K.ui?.openModal(K.t('openShift'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('የካዝና መነሻ ጥሬ ገንዘብ', 'Opening Cash Amount'))}</label>
        <input id="shOpenAmt" type="number" min="0" step="any" class="inp mono" value="0">
        <input id="shOpenNote" class="inp sm" placeholder="${K.esc(K.t('notePh'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn emerald" onclick="KoraTrade.confirmStartShift()">${K.esc(K.t('confirm'))}</button>`);
  }

  function confirmStartShift() {
    const me = K.curUser();
    if ((K.state.shifts || []).some((s) => s.status === 'OPEN' && K.sameId(s.userId, me.id))) return;
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
    const amt = K.round2(Math.max(0, Number(document.getElementById('shOpenAmt')?.value || 0)));
    const note = (document.getElementById('shOpenNote')?.value || '').trim();
    K.state.shifts.unshift({
      id: 'sh_' + K.uuid(), userId: me.id, userName: me.name, branch: br,
      openingCash: amt, status: 'OPEN', note, date: K.todayEatIso(), openedTs: Date.now()
    });
    K.logAudit('SHIFT_OPEN', me.name, K.fmtMoney(amt));
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  function openCloseShiftModal() {
    const me = K.curUser();
    const sh = (K.state.shifts || []).find((s) => s.status === 'OPEN' && K.sameId(s.userId, me.id));
    if (!sh) return;
    const st = computeShiftCashStats(sh);
    K.ui?.openModal(K.t('closeShift'), `
      <div class="sub-card">
        <div class="card-row"><span>${K.esc(K.L('የሚጠበቅ ካዝና', 'Expected Cash'))}</span><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(st.expected))}</b></div>
        <label class="lbl">${K.esc(K.L('በእጅ የተቆጠረ ጥሬ ገንዘብ', 'Physical Counted Cash'))}</label>
        <input id="shCloseAmt" type="number" min="0" step="any" class="inp mono" value="${st.expected}">
        <input id="shCloseNote" class="inp sm" placeholder="${K.esc(K.t('notePh'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn danger" onclick="KoraTrade.confirmCloseShift()">${K.esc(K.t('closeShift'))}</button>`);
  }

  function confirmCloseShift() {
    const me = K.curUser();
    const sh = (K.state.shifts || []).find((s) => s.status === 'OPEN' && K.sameId(s.userId, me.id));
    if (!sh) return;
    const st = computeShiftCashStats(sh);
    const counted = K.round2(Math.max(0, Number(document.getElementById('shCloseAmt')?.value || 0)));
    sh.expectedCash = st.expected;
    sh.countedCash = counted;
    sh.variance = K.round2(counted - st.expected);
    sh.status = 'CLOSED';
    sh.closedAt = K.nowEatTime();
    sh.note = (document.getElementById('shCloseNote')?.value || sh.note || '').trim();
    K.logAudit('SHIFT_CLOSE', me.name, `Var: ${sh.variance}`);
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // Public API
  const KoraTrade = {
    collectNotifications, openNotificationCenter,
    renderDashboard, renderTrade,
    loadMoreTrade(sub) { tradeListLimit[sub] = (tradeListLimit[sub] || 50) + 50; K.vib(10); K.ui?.renderView(); },
    openBankTransferModal, saveBankTransfer,
    openSaleReceiptModal, printSaleReceipt,
    openProformaCenter, openProformaModal, saveProforma, convertProformaToSale, printProforma,
    delProforma(id) {
      K.state.quotations = (K.state.quotations || []).filter((q) => !K.sameId(q.id, id));
      K.saveState(); openProformaCenter();
    },
    setProformaMeta(k, v) { if (proformaDraft) proformaDraft[k] = v; },
    setProformaUnit(idx, mode) {
      const l = proformaDraft?.lines[idx]; if (!l) return;
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId)); if (!it) return;
      const ps = Math.max(1, Number(it.packSize || 1));
      if (mode === 'sub') { l.unitFactor = 1 / ps; l.unitLabel = K.getSubUnitLabel(it); l.price = K.round2(Number(it.sellPrice || 0) / ps); }
      else { l.unitFactor = 1; l.unitLabel = K.getUnitLabel(it); l.price = Number(it.sellPrice || 0); }
      renderProformaModal();
    },
    setProformaNum(idx, key, val) {
      if (!proformaDraft?.lines[idx]) return;
      proformaDraft.lines[idx][key] = Math.max(0, Number(val || 0));
      const b = document.getElementById('pfTotBadge');
      if (b) b.textContent = K.fmtMoney(calcProformaTotals().grand);
    },
    pickProformaItem(idx) {
      K.ui?.openPicker((itemId) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
        if (!it || !proformaDraft?.lines[idx]) return;
        proformaDraft.lines[idx].itemId = it.id;
        proformaDraft.lines[idx].unitFactor = 1;
        proformaDraft.lines[idx].unitLabel = K.getUnitLabel(it);
        proformaDraft.lines[idx].price = Number(it.sellPrice || 0);
        renderProformaModal();
      });
    },
    addProformaLine() {
      const it = K.state.inventory[0]; if (!it || !proformaDraft) return;
      const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
      proformaDraft.lines.push({ itemId: it.id, branch: br, qty: 1, unitFactor: 1, unitLabel: K.getUnitLabel(it), price: Number(it.sellPrice || 0) });
      renderProformaModal();
    },
    remProformaLine(idx) { if (proformaDraft && proformaDraft.lines.length > 1) { proformaDraft.lines.splice(idx, 1); renderProformaModal(); } },

    openSaleModal, submitSale, toggleSaleVoid,
    setSaleMeta(k, v) { if (saleDraft) saleDraft[k] = v; },
    toggleSaleFlag(k, v) { if (saleDraft) { saleDraft[k] = Boolean(v); renderSaleModal(); } },
    setSaleBranch(idx, v) { if (saleDraft?.lines[idx]) { saleDraft.lines[idx].branch = v; } },
    setSaleUnitMode(idx, mode) {
      const l = saleDraft?.lines[idx]; if (!l) return;
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId)); if (!it) return;
      const ps = Math.max(1, Number(it.packSize || 1));
      if (mode === 'sub') { l.unitFactor = 1 / ps; l.unitLabel = K.getSubUnitLabel(it); l.price = K.round2(Number(it.sellPrice || 0) / ps); }
      else { l.unitFactor = 1; l.unitLabel = K.getUnitLabel(it); l.price = Number(it.sellPrice || 0); }
      syncFirstSalePay(); renderSaleModal();
    },
    setSaleNum(idx, key, val) {
      if (!saleDraft?.lines[idx]) return;
      saleDraft.lines[idx][key] = Math.max(0, Number(val || 0));
      syncFirstSalePay(); updateSaleBadges();
    },
    pickSaleItem(idx) {
      K.ui?.openPicker((itemId) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
        if (!it || !saleDraft?.lines[idx]) return;
        saleDraft.lines[idx].itemId = it.id;
        saleDraft.lines[idx].unitFactor = 1;
        saleDraft.lines[idx].unitLabel = K.getUnitLabel(it);
        saleDraft.lines[idx].price = Number(it.sellPrice || 0);
        syncFirstSalePay(); renderSaleModal();
      });
    },
    addSaleLine() {
      const it = K.state.inventory[0]; if (!it || !saleDraft) return;
      const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches[0]?.name || '');
      saleDraft.lines.push({ itemId: it.id, branch: br, qty: 1, unitFactor: 1, unitLabel: K.getUnitLabel(it), price: Number(it.sellPrice || 0) });
      syncFirstSalePay(); renderSaleModal();
    },
    remSaleLine(idx) { if (saleDraft && saleDraft.lines.length > 1) { saleDraft.lines.splice(idx, 1); syncFirstSalePay(); renderSaleModal(); } },
    setSalePayMethod(idx, v) { if (saleDraft?.payments[idx]) { saleDraft.payments[idx].method = v; renderSaleModal(); } },
    setSalePayAmt(idx, v) { if (saleDraft?.payments[idx]) { saleDraft.payments[idx].amount = Math.max(0, Number(v || 0)); updateSaleBadges(); } },
    matchSalePay() {
      if (!saleDraft || !saleDraft.payments.length) return;
      const last = saleDraft.payments.length - 1;
      const otherCents = saleDraft.payments.slice(0, last).reduce((a, p) => a + toCents(p.amount), 0);
      const grandCents = toCents(calcSaleTotals().grand);
      saleDraft.payments[last].amount = Math.max(0, fromCents(grandCents - otherCents));
      renderSaleModal();
    },
    addSalePayRow() {
      if (!saleDraft) return;
      const tot = calcSaleTotals();
      saleDraft.payments.push({ method: K.state.banks[1]?.name || K.t('creditMethod'), amount: Math.max(0, tot.rem) });
      renderSaleModal();
    },
    remSalePay(idx) { if (saleDraft && saleDraft.payments.length > 1) { saleDraft.payments.splice(idx, 1); renderSaleModal(); } },

    queueSaleToTally, openLoadSaleModal, confirmLoadSale, fulfillSaleLines,
    openPurchaseModal, submitPurchase, togglePurchaseVoid, receivePendingPurchase,
    setPurMeta(k, v) { if (purDraft) purDraft[k] = v; },
    setPurExtra(k, v) { if (purDraft) { purDraft[k] = Math.max(0, Number(v || 0)); syncFirstPurPay(); updatePurBadges(); } },
    setPurUnitMode(idx, mode) {
      const l = purDraft?.lines[idx]; if (!l) return;
      const it = K.state.inventory.find((x) => K.sameId(x.id, l.itemId)); if (!it) return;
      const ps = Math.max(1, Number(it.packSize || 1));
      if (mode === 'sub') {
        l.unitFactor = 1 / ps; l.unitLabel = K.getSubUnitLabel(it);
        l.unitCost = K.round2(Number(it.landedCost || 0) / ps);
        l.sellPrice = K.round2(Number(it.sellPrice || 0) / ps);
      } else {
        l.unitFactor = 1; l.unitLabel = K.getUnitLabel(it);
        l.unitCost = Number(it.landedCost || 0);
        l.sellPrice = Number(it.sellPrice || 0);
      }
      syncFirstPurPay(); renderPurModal();
    },
    setPurNum(idx, k, v) { if (purDraft?.lines[idx]) { purDraft.lines[idx][k] = Math.max(0, Number(v || 0)); syncFirstPurPay(); updatePurBadges(); } },
    pickPurItem(idx) {
      K.ui?.openPicker((itemId) => {
        const it = K.state.inventory.find((x) => K.sameId(x.id, itemId));
        if (!it || !purDraft?.lines[idx]) return;
        purDraft.lines[idx].itemId = it.id;
        purDraft.lines[idx].unitFactor = 1;
        purDraft.lines[idx].unitLabel = K.getUnitLabel(it);
        purDraft.lines[idx].unitCost = Number(it.landedCost || 0);
        purDraft.lines[idx].sellPrice = Number(it.sellPrice || 0);
        syncFirstPurPay(); renderPurModal();
      });
    },
    addPurLine() {
      const it = K.state.inventory[0]; if (!it || !purDraft) return;
      purDraft.lines.push({ itemId: it.id, qty: 10, unitFactor: 1, unitLabel: K.getUnitLabel(it), unitCost: Number(it.landedCost || 0), sellPrice: Number(it.sellPrice || 0) });
      syncFirstPurPay(); renderPurModal();
    },
    remPurLine(idx) { if (purDraft && purDraft.lines.length > 1) { purDraft.lines.splice(idx, 1); syncFirstPurPay(); renderPurModal(); } },
    setPurPayMethod(idx, v) { if (purDraft?.payments[idx]) { purDraft.payments[idx].method = v; renderPurModal(); } },
    setPurPayAmt(idx, v) { if (purDraft?.payments[idx]) { purDraft.payments[idx].amount = Math.max(0, Number(v || 0)); updatePurBadges(); } },
    matchPurPay() {
      if (!purDraft || !purDraft.payments.length) return;
      const last = purDraft.payments.length - 1;
      const otherCents = purDraft.payments.slice(0, last).reduce((a, p) => a + toCents(p.amount), 0);
      const grandCents = toCents(calcPurTotals().grand);
      purDraft.payments[last].amount = Math.max(0, fromCents(grandCents - otherCents));
      renderPurModal();
    },
    addPurPayRow() { if (purDraft) { purDraft.payments.push({ method: K.t('creditMethod'), amount: Math.max(0, calcPurTotals().rem) }); renderPurModal(); } },
    remPurPay(idx) { if (purDraft && purDraft.payments.length > 1) { purDraft.payments.splice(idx, 1); renderPurModal(); } },

    openApproveFinModal, confirmApproveFin,
    openCreditModal, saveNewCredit, openCreditActionModal, confirmCreditAction, remindCreditParty,
    openStartShiftModal, confirmStartShift, openCloseShiftModal, confirmCloseShift,
    clearDrafts() { saleDraft = null; purDraft = null; finApproveDraft = null; proformaDraft = null; }
  };

  K.mod.trade = KoraTrade;
  global.KoraTrade = KoraTrade;
})(window);
