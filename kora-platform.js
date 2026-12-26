// =============================================================================
// ኮራ ስቶክ (Kora Stock v47 — Phase 4) — Platform Hub: Automated Payout Batches,
// Dispute Resolution Center, Seller/Carrier Scorecards & Multi-Role Portal Switcher
// (kora-platform.js)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  const PORTALS = [
    { k: 'AUTO',    am: 'ራስ-ሰር (ERP + ሁሉም)', en: 'Auto (Full Workspace)', ico: 'dash' },
    { k: 'BUYER',   am: 'ገዢ (Buyer)',         en: 'Buyer Portal',          ico: 'market' },
    { k: 'SELLER',  am: 'ሻጭ (Seller)',        en: 'Seller Portal',         ico: 'trade' },
    { k: 'CARRIER', am: 'አጓጓዥ (Carrier)',     en: 'Carrier Portal',        ico: 'truck' },
    { k: 'ADMIN',   am: 'አስተዳዳሪ (Admin)',     en: 'Platform Admin',        ico: 'shield' }
  ];

  let platSub = 'payouts'; // 'payouts' | 'disputes' | 'scorecards' | 'portals'

  function ensurePayoutBatches() {
    if (!Array.isArray(K.state.finPayoutBatches)) K.state.finPayoutBatches = [];
    return K.state.finPayoutBatches;
  }

  function ensureDisputes() {
    if (!Array.isArray(K.state.mktDisputes)) K.state.mktDisputes = [];
    return K.state.mktDisputes;
  }

  // ---------------------------------------------------------------------------
  // 1. Automated Payout Batches (Sweeps SELLER_PAYABLE & CARRIER_PAYABLE -> Clearing)
  // ---------------------------------------------------------------------------
  function executePayoutBatch({ gateway = 'TELEBIRR', bankRef = '', currency = 'ETB', idempotencyKey = '' } = {}) {
    if (!K.isOwner() && !K.hasPerm('banks')) return { ok: false, error: 'FORBIDDEN' };
    if (!K.escrow) return { ok: false, error: 'ESCROW_MODULE_MISSING' };

    const batches = ensurePayoutBatches();
    const idem = String(idempotencyKey || ('pbatch_' + K.uuid()));
    const dup = batches.find((b) => b.idempotencyKey === idem);
    if (dup) return { ok: true, status: 'already_executed', batch: dup };

    const payables = K.escrow.getPayableBalances(currency);
    if (!payables.length) return { ok: false, error: 'NO_PAYABLE_BALANCES' };

    const batchNo = K.nextDocSeq('PAY');
    const items = [];
    let totalMinor = 0;

    for (const p of payables) {
      const res = K.escrow.executePayout({
        recipientType: p.recipientType,
        recipientId: p.recipientId,
        amountMinor: p.balanceMinor,
        gateway,
        batchNo,
        currency,
        idempotencyKey: `${idem}:${p.accountId}`
      });
      if (res.ok) {
        totalMinor += p.balanceMinor;
        items.push({
          recipientType: p.recipientType,
          recipientId: p.recipientId,
          amountMinor: p.balanceMinor,
          amountEtb: K.escrow.fromMinor(p.balanceMinor),
          entryId: res.entry?.id || '',
          status: 'PAID'
        });
      }
    }

    if (!items.length) return { ok: false, error: 'PAYOUT_FAILED' };

    const batch = {
      id: 'pb_' + K.uuid(),
      batchNo,
      idempotencyKey: idem,
      currency,
      gateway: String(gateway || 'TELEBIRR'),
      bankRef: String(bankRef || '').trim(),
      totalMinor,
      totalEtb: K.escrow.fromMinor(totalMinor),
      recipientCount: items.length,
      items,
      status: 'PAID',
      executedBy: K.curUser?.()?.name || 'Admin',
      date: K.todayEatIso(),
      createdAt: Date.now()
    };

    batches.unshift(batch);
    K.logAudit('PAYOUT_BATCH', batchNo, `${items.length} recipients · ${K.fmtMoney(batch.totalEtb)} (${batch.gateway})`);
    K.saveState();

    K.events?.emit('PAYOUT_BATCH_EXECUTED', {
      batchId: batch.id, batchNo, totalMinor, recipientCount: items.length, gateway: batch.gateway
    }, {
      aggregateType: 'fin_payout_batch',
      aggregateId: batch.id,
      cloudRpc: 'rpc_execute_payout_batch',
      cloudParams: { p_batch_no: batchNo, p_idempotency_key: idem, p_currency: currency, p_gateway: batch.gateway, p_bank_ref: batch.bankRef || null },
      label: `PAYOUT: ${batchNo}`
    });

    return { ok: true, status: 'executed', batch };
  }

  // ---------------------------------------------------------------------------
  // 2. Dispute Resolution Center (Evidence Audit + Atomic Partial Split)
  // ---------------------------------------------------------------------------
  function openDisputeForSubOrder(subOrderId, reason = '') {
    const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, subOrderId));
    if (!sub) return { ok: false, error: 'SUB_ORDER_NOT_FOUND' };

    const list = ensureDisputes();
    const existing = list.find((d) => K.sameId(d.subOrderId, sub.id) && (d.status === 'OPEN' || d.status === 'UNDER_REVIEW'));
    if (existing) return { ok: true, status: 'already_open', dispute: existing };

    // Gather linked freight load + e-POD evidence automatically
    const load = (K.state.frtLoads || []).find((l) => K.sameId(l.subOrderId, sub.id)) || null;
    const epod = load?.epodId ? (K.state.frtEpodRecords || []).find((e) => K.sameId(e.id, load.epodId)) : null;

    const caseNo = K.nextDocSeq('DSP_CASE');
    const dispute = {
      id: 'disp_' + K.uuid(),
      caseNo,
      subOrderId: sub.id,
      subOrderNo: sub.subOrderNo,
      buyerName: sub.buyerName,
      sellerName: sub.sellerName,
      sellerOrgId: sub.sellerOrgId,
      carrierId: load?.assignedCarrierId || 'OWN_FLEET',
      carrierName: load?.assignedDriver || '-',
      loadId: load?.id || null,
      epodId: epod?.id || null,
      escrowHeldEtb: Number(sub.escrowHeldEtb || 0),
      freightEtb: Number(sub.freightEtb || 0),
      reason: String(reason || sub.disputeReason || K.L('የርክክብ ልዩነት / ጉድለት', 'Delivery discrepancy / shortage')),
      evidence: {
        orderedLines: (sub.lines || []).map((l) => ({ title: l.title, qty: l.qty, unit: l.unit })),
        deliveredLines: epod?.deliveredLines || [],
        hasShortage: Boolean(epod?.hasShortage),
        geofenceFlagged: Boolean(epod?.geofenceFlagged),
        geoDistanceM: epod?.geoDistanceM ?? null,
        sigRef: epod?.sigRef || '',
        photoRef: epod?.photoRef || ''
      },
      status: 'OPEN',
      buyerRefundEtb: 0,
      sellerReleaseEtb: 0,
      carrierReleaseEtb: 0,
      resolutionNote: '',
      date: K.todayEatIso(),
      createdAt: Date.now(),
      resolvedAt: null
    };

    list.unshift(dispute);
    K.logAudit('DISPUTE_OPENED', caseNo, `${sub.subOrderNo} · ${dispute.reason}`);
    K.saveState();
    return { ok: true, status: 'opened', dispute };
  }

  function resolveDispute(disputeId, { buyerRefundEtb = 0, carrierReleaseEtb = 0, resolutionNote = '' } = {}) {
    if (!K.isOwner() && !K.hasPerm('approve')) return { ok: false, error: 'FORBIDDEN' };
    const disp = ensureDisputes().find((d) => K.sameId(d.id, disputeId));
    if (!disp || !['OPEN', 'UNDER_REVIEW'].includes(disp.status)) return { ok: false, error: 'DISPUTE_NOT_OPEN' };

    const sub = (K.state.mktSubOrders || []).find((s) => K.sameId(s.id, disp.subOrderId));
    if (!sub) return { ok: false, error: 'SUB_ORDER_NOT_FOUND' };

    const held = K.round2(Number(sub.escrowHeldEtb || 0));
    const refund = K.round2(Math.max(0, Number(buyerRefundEtb || 0)));
    const carrierAmt = K.round2(Math.max(0, Number(carrierReleaseEtb || 0)));
    if (refund + carrierAmt > held + 0.001) {
      return { ok: false, error: 'SPLIT_EXCEEDS_ESCROW', escrowHeldEtb: held };
    }

    const sellerAmt = K.round2(Math.max(0, held - refund - carrierAmt));
    const note = String(resolutionNote || K.L('በአስተዳዳሪ የተፈታ ክርክር', 'Resolved by Platform Admin')).trim();

    if (sub.paymentMode === 'ESCROW' && held > 0 && K.escrow) {
      if (refund > 0) {
        K.escrow.refundEscrow({
          subOrderId: sub.id, buyerId: sub.buyerUserId, amountEtb: refund,
          currency: 'ETB', reason: `${disp.caseNo}: ${note}`, idempotencyKey: `dispute_refund:${disp.id}`
        });
      }
      if (carrierAmt > 0) {
        K.escrow.postDoubleEntry({
          debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
          creditType: 'CARRIER_PAYABLE', creditOwner: String(disp.carrierId || 'OWN_FLEET'),
          amountMinor: K.escrow.toMinor(carrierAmt), currency: 'ETB',
          refType: 'DISPUTE_CARRIER', refId: disp.id,
          idempotencyKey: `dispute_carrier:${disp.id}`, note: `${disp.caseNo}: ${note}`
        });
      }
      if (sellerAmt > 0) {
        K.escrow.postDoubleEntry({
          debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
          creditType: 'SELLER_PAYABLE', creditOwner: String(sub.sellerOrgId || K.state.org?.code || 'SELLER'),
          amountMinor: K.escrow.toMinor(sellerAmt), currency: 'ETB',
          refType: 'DISPUTE_SELLER', refId: disp.id,
          idempotencyKey: `dispute_seller:${disp.id}`, note: `${disp.caseNo}: ${note}`
        });
      }
      sub.escrowHeldEtb = 0;
    }

    let nextDisputeStatus = 'RESOLVED_PARTIAL';
    let nextSubState = 'SETTLED';
    if (held > 0 && Math.abs(refund - held) < 0.01) {
      nextDisputeStatus = 'RESOLVED_REFUND';
      nextSubState = 'CANCELLED';
    } else if (refund === 0) {
      nextDisputeStatus = 'RESOLVED_RELEASE';
      nextSubState = 'SETTLED';
    }

    disp.status = nextDisputeStatus;
    disp.buyerRefundEtb = refund;
    disp.sellerReleaseEtb = sellerAmt;
    disp.carrierReleaseEtb = carrierAmt;
    disp.resolutionNote = note;
    disp.resolvedBy = K.curUser?.()?.name || 'Admin';
    disp.resolvedAt = Date.now();

    sub.state = nextSubState;
    sub.stateVersion = Number(sub.stateVersion || 1) + 1;
    sub.updatedAt = Date.now();
    sub.stateHistory = sub.stateHistory || [];
    sub.stateHistory.push({ state: nextSubState, by: disp.resolvedBy, note: `${disp.caseNo} (${nextDisputeStatus})`, ts: Date.now() });

    K.logAudit('DISPUTE_RESOLVED', disp.caseNo, `Refund:${refund} Seller:${sellerAmt} Carrier:${carrierAmt}`);
    K.saveState();

    K.events?.emit('DISPUTE_RESOLVED', {
      disputeId: disp.id, caseNo: disp.caseNo, status: nextDisputeStatus,
      buyerRefundEtb: refund, sellerReleaseEtb: sellerAmt, carrierReleaseEtb: carrierAmt
    }, {
      aggregateType: 'mkt_dispute', aggregateId: disp.id,
      cloudRpc: K.isUuid(disp.id) ? 'rpc_resolve_dispute_split' : null,
      cloudParams: {
        p_dispute_id: disp.id,
        p_buyer_refund_minor: K.escrow ? K.escrow.toMinor(refund) : Math.round(refund * 100),
        p_carrier_release_minor: K.escrow ? K.escrow.toMinor(carrierAmt) : Math.round(carrierAmt * 100),
        p_resolution_note: note
      },
      label: `RESOLVE: ${disp.caseNo}`
    });

    return { ok: true, dispute: disp, subOrder: sub };
  }

  // Auto-create Dispute case whenever any Sub-Order enters DISPUTED state!
  if (K.events && typeof K.events.on === 'function') {
    K.events.on('SUB_ORDER_DISPUTED', (ev) => {
      const sid = ev?.payload?.subOrderId;
      if (sid) openDisputeForSubOrder(sid);
    });
  }

  // ---------------------------------------------------------------------------
  // 3. Seller & Carrier Reliability Scorecards + KYC Verification Badges
  // ---------------------------------------------------------------------------
  function computeScorecards() {
    const subs = K.state.mktSubOrders || [];
    const loads = K.state.frtLoads || [];
    const epods = K.state.frtEpodRecords || [];
    const disputes = ensureDisputes();

    // Seller Scorecards
    const sellerMap = new Map();
    const ensureSeller = (name) => {
      const key = String(name || K.getOrgName()).trim();
      if (!sellerMap.has(key)) {
        sellerMap.set(key, { entityType: 'SELLER', entityId: key, name: key, kycVerified: true, total: 0, settled: 0, cancelled: 0, disputes: 0, gmvEtb: 0 });
      }
      return sellerMap.get(key);
    };
    ensureSeller(K.getOrgName());
    subs.forEach((s) => {
      const sc = ensureSeller(s.sellerName);
      sc.total++;
      if (s.state === 'SETTLED' || s.state === 'EPOD_VERIFIED') { sc.settled++; sc.gmvEtb = K.round2(sc.gmvEtb + Number(s.grandTotalEtb || 0)); }
      if (s.state === 'CANCELLED') sc.cancelled++;
      if (s.state === 'DISPUTED' || disputes.some((d) => K.sameId(d.subOrderId, s.id))) sc.disputes++;
    });

    const sellers = Array.from(sellerMap.values()).map((s) => {
      const fulfillPct = s.total > 0 ? Math.round(((s.total - s.cancelled) / s.total) * 100) : 100;
      const disputePct = s.total > 0 ? Math.round((s.disputes / s.total) * 100) : 0;
      const score = Math.max(0, Math.min(100, Math.round(fulfillPct * 0.65 + (100 - disputePct) * 0.35)));
      return { ...s, fulfillPct, disputePct, reliabilityScore: score };
    }).sort((a, b) => b.reliabilityScore - a.reliabilityScore);

    // Carrier Scorecards (Market/3PL Carriers + Own Fleet)
    K.freight?.ensureCarriers?.();
    const carriersList = (K.state.frtCarriers || []).map((c) => ({
      id: c.id, name: c.driverName, plate: c.plateNo, type: c.carrierType, kycVerified: Boolean(c.kycVerified), baseRating: Number(c.ratingAvg || 5)
    }));
    (K.state.fleet || []).forEach((f) => {
      if (!carriersList.some((c) => K.sameId(c.id, f.id))) {
        carriersList.push({ id: f.id, name: f.driver, plate: f.plate, type: 'OWN_FLEET', kycVerified: true, baseRating: 5 });
      }
    });

    const carriers = carriersList.map((c) => {
      const myLoads = loads.filter((l) => K.sameId(l.assignedCarrierId, c.id));
      const delivered = myLoads.filter((l) => l.status === 'DELIVERED');
      const breakdowns = myLoads.filter((l) => l.status === 'RELAY_NEEDED').length;
      const flaggedEpods = delivered.filter((l) => {
        const ep = epods.find((e) => K.sameId(e.id, l.epodId));
        return ep && (ep.geofenceFlagged || ep.hasShortage);
      }).length;
      const cleanDeliv = Math.max(0, delivered.length - flaggedEpods);
      const onTimePct = myLoads.length > 0 ? Math.round(((myLoads.length - breakdowns) / myLoads.length) * 100) : 100;
      const cleanPodPct = delivered.length > 0 ? Math.round((cleanDeliv / delivered.length) * 100) : 100;
      const score = Math.max(0, Math.min(100, Math.round(onTimePct * 0.55 + cleanPodPct * 0.45)));
      return {
        entityType: 'CARRIER', entityId: c.id, name: c.name, plate: c.plate, carrierType: c.type,
        kycVerified: c.kycVerified, totalTrips: myLoads.length, deliveredTrips: delivered.length,
        breakdowns, flaggedEpods, onTimePct, cleanPodPct, reliabilityScore: score
      };
    }).sort((a, b) => b.reliabilityScore - a.reliabilityScore);

    return { sellers, carriers };
  }

  function toggleCarrierKyc(carrierId) {
    if (!K.isOwner() && !K.hasPerm('approve')) return { ok: false, error: 'FORBIDDEN' };
    K.freight?.ensureCarriers?.();
    const car = (K.state.frtCarriers || []).find((c) => K.sameId(c.id, carrierId));
    if (!car) return { ok: false, error: 'CARRIER_NOT_FOUND' };
    car.kycVerified = !car.kycVerified;
    K.logAudit('CARRIER_KYC', car.driverName, car.kycVerified ? 'VERIFIED' : 'REVOKED');
    K.saveState();
    return { ok: true, carrier: car };
  }

  // ---------------------------------------------------------------------------
  // 4. Multi-Role Portal Switcher (RBAC-Safe Workspace Context Switching)
  // ---------------------------------------------------------------------------
  function getActivePortal() {
    return K.state.activePortal || 'AUTO';
  }

  function getAllowedPortals() {
    const me = K.curUser?.();
    if (!me) return ['AUTO'];
    if (K.isOwner()) return ['AUTO', 'BUYER', 'SELLER', 'CARRIER', 'ADMIN'];
    if (me.roleKey === 'accountant') return ['AUTO', 'SELLER', 'BUYER'];
    if (me.roleKey === 'sales') return ['AUTO', 'SELLER', 'BUYER'];
    if (me.roleKey === 'driver') return ['AUTO', 'CARRIER'];
    return ['AUTO', 'SELLER'];
  }

  function switchPortal(portalKey) {
    const target = String(portalKey || 'AUTO').toUpperCase();
    const allowed = getAllowedPortals();
    if (!allowed.includes(target)) {
      return { ok: false, error: 'PORTAL_FORBIDDEN' };
    }
    K.state.activePortal = target;
    if (target === 'BUYER') {
      K.state.activeMainTab = 'market';
      K.state.activeSubTab.market = 'all';
    } else if (target === 'SELLER') {
      K.state.activeMainTab = 'market';
      K.state.activeSubTab.market = 'orders';
    } else if (target === 'CARRIER') {
      K.state.activeMainTab = 'dispatch';
      K.state.activeSubTab.dispatch = 'board';
    } else if (target === 'ADMIN') {
      K.state.activeMainTab = 'setup:platform';
    } else {
      K.state.activeMainTab = 'dashboard';
    }
    K.saveState();
    K.events?.emit('PORTAL_SWITCHED', { portal: target }, { aggregateType: 'portal', aggregateId: target, persist: false });
    return { ok: true, portal: target };
  }

  function getHubBadgeCount() {
    const openDisputes = ensureDisputes().filter((d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW').length;
    const payables = K.escrow?.getPayableBalances?.('ETB')?.length || 0;
    return openDisputes + payables;
  }

  // ---------------------------------------------------------------------------
  // 5. Platform Control Hub UI (Payouts | Disputes | Scorecards | Portals & Scale)
  // ---------------------------------------------------------------------------
  function renderPlatformHub(root) {
    if (!K.isOwner() && !K.hasPerm('banks') && !K.hasPerm('approve')) {
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--rose);padding:24px;">${K.esc(K.t('hiddenVal'))}</div>`;
      return;
    }

    const esc = K.escrow?.getEscrowSummary?.('ETB') || { escrowHeldEtb: 0, sellerPayableEtb: 0, carrierPayableEtb: 0, platformFeeEtb: 0, payoutClearedEtb: 0, balanced: true };
    const payables = K.escrow?.getPayableBalances?.('ETB') || [];
    const batches = ensurePayoutBatches();
    const disputes = ensureDisputes();
    const openDispCnt = disputes.filter((d) => d.status === 'OPEN' || d.status === 'UNDER_REVIEW').length;
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    const tabs = [
      ['payouts',    `${K.L('ክፍያዎች (Payouts)', 'Payouts')}${payables.length ? ` (${payables.length})` : ''}`],
      ['disputes',   `${K.L('ክርክሮች (Disputes)', 'Disputes')}${openDispCnt ? ` (${openDispCnt})` : ''}`],
      ['scorecards', K.L('ውጤት (Scorecards)', 'Scorecards')],
      ['portals',    K.L('ፖርታል (Portals)', 'Portals')]
    ];

    let bodyHtml = '';

    if (platSub === 'payouts') {
      bodyHtml = `
        <div class="kpi-grid">
          <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('Escrow የተያዘ', 'Escrow Held'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(esc.escrowHeldEtb))}</span></div>
          <div class="kpi amber"><span class="kpi-lbl">${K.esc(K.L('የሚከፈል (Payables)', 'Due Payables'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(esc.sellerPayableEtb + esc.carrierPayableEtb))}</span></div>
          <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('የተከፈለ (Disbursed)', 'Disbursed'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(esc.payoutClearedEtb || 0))}</span></div>
          <div class="kpi primary"><span class="kpi-lbl">${K.esc(K.L('የፕላትፎርም ኮሚሽን', 'Platform Fee'))}</span><span class="kpi-val sm${priv}">${K.esc(K.fmtMoney(esc.platformFeeEtb))}</span></div>
        </div>
        <div class="card">
          <div class="card-row">
            <b>${K.esc(K.L('ለክፍያ ዝግጁ ሂሳቦች', 'Ready for Payout Batch'))} (${payables.length})</b>
            <span class="pill ${esc.balanced ? 'emerald' : 'rose'}">${esc.balanced ? '✓ Ledger Balanced' : '! Unbalanced'}</span>
          </div>
          ${payables.map((p) => `
            <div class="notif-item">
              <div><b>${K.esc(p.recipientId)}</b><div class="muted-sm">${K.esc(p.recipientType === 'SELLER_PAYABLE' ? K.L('ሻጭ', 'Seller') : K.L('አጓጓዥ', 'Carrier'))}</div></div>
              <b class="mono${priv}" style="color:var(--teal);">${K.esc(K.fmtMoney(p.balanceEtb))}</b>
            </div>`).join('') || `<div class="muted-sm" style="text-align:center;padding:10px;">${K.esc(K.L('ሁሉም ክፍያዎች ተከፍለዋል', 'All seller & carrier payables are settled'))}</div>`}
          ${payables.length ? `<button type="button" class="btn teal" onclick="KoraPlatform.openExecutePayoutModal()">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('Payout Batch አሁን ክፈል', 'Execute Payout Batch'))}</span></button>` : ''}
        </div>
        <div class="card">
          <b>${K.esc(K.L('የተከፈሉ Payout Batches', 'Disbursed Payout History'))} (${batches.length})</b>
          ${batches.map((b) => `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b class="mono" style="color:var(--emerald-ink);">${K.esc(b.batchNo)} · ${K.esc(b.gateway)}</b>
                <div class="muted-sm">${b.recipientCount} ${K.esc(K.L('ተቀባዮች', 'recipients'))} · ${K.esc(K.fmtDateDisplay(b.date))}${b.bankRef ? ` · ${K.esc(b.bankRef)}` : ''}</div>
              </div>
              <b class="mono${priv}">${K.esc(K.fmtMoney(b.totalEtb))}</b>
            </div>`).join('') || `<div class="muted-sm" style="text-align:center;padding:8px;">${K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (platSub === 'disputes') {
      bodyHtml = `
        <div class="cards-grid">
          ${disputes.map((d) => {
            const isOpen = d.status === 'OPEN' || d.status === 'UNDER_REVIEW';
            return `
              <div class="card" style="${isOpen ? 'border-color:rgba(244,63,94,0.45);' : 'opacity:0.78;'}">
                <div class="card-row">
                  <b class="mono" style="color:var(--rose-ink);">${K.esc(d.caseNo)} · ${K.esc(d.subOrderNo)}</b>
                  <span class="pill ${isOpen ? 'rose' : 'emerald'}">${K.esc(d.status)}</span>
                </div>
                <b>${K.esc(d.buyerName)} vs ${K.esc(d.sellerName)}</b>
                <div class="muted-sm">${K.esc(d.reason)}</div>
                <div style="display:flex;gap:5px;flex-wrap:wrap;">
                  <span class="pill teal mono${priv}">Escrow: ${K.esc(K.fmtMoney(d.escrowHeldEtb))}</span>
                  ${d.evidence?.hasShortage ? `<span class="pill rose">${K.esc(K.L('የብዛት ጉድለት', 'Shortage'))}</span>` : ''}
                  ${d.evidence?.geofenceFlagged ? `<span class="pill amber">GPS ${d.evidence.geoDistanceM}m</span>` : ''}
                </div>
                ${!isOpen ? `<div class="muted-sm mono">Refund: ${K.fmtNum(d.buyerRefundEtb)} · Seller: ${K.fmtNum(d.sellerReleaseEtb)} · Carrier: ${K.fmtNum(d.carrierReleaseEtb)}</div>` : ''}
                ${isOpen ? `<button type="button" class="btn teal sm" onclick="KoraPlatform.openResolveDisputeModal('${K.escJs(d.id)}')">${K.ico('shield', 'ic-xs')}<span>${K.esc(K.L('ማስረጃ እይና ፍታ', 'Inspect & Resolve'))}</span></button>` : ''}
              </div>`;
          }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.L('ምንም ክፍት ክርክር የለም', 'Zero open disputes'), K.L('ሁሉም ትዕዛዞች በሰላም እየተከናወኑ ነው', 'All orders are operating smoothly')) : K.esc(K.t('noData'))}</div>`}
        </div>`;
    } else if (platSub === 'scorecards') {
      const sc = computeScorecards();
      bodyHtml = `
        <div class="card">
          <b>${K.esc(K.L('የአጓጓዦች ብቃት እና KYC (Carrier Scorecards)', 'Carrier Scorecards & KYC'))}</b>
          ${sc.carriers.map((c) => `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(c.name)} <span class="muted-sm mono">(${K.esc(c.plate)})</span></b>
                <div class="muted-sm">On-Time: <b>${c.onTimePct}%</b> · Clean e-POD: <b>${c.cleanPodPct}%</b> · Trips: ${c.totalTrips}</div>
              </div>
              <div style="display:flex;gap:5px;align-items:center;">
                <span class="pill ${c.reliabilityScore >= 90 ? 'emerald' : (c.reliabilityScore >= 70 ? 'amber' : 'rose')} mono">${c.reliabilityScore}/100</span>
                ${c.carrierType !== 'OWN_FLEET' ? `<button type="button" class="btn sm ${c.kycVerified ? 'soft-teal' : 'amber'}" onclick="KoraPlatform.toggleKycUI('${K.escJs(c.entityId)}')">${c.kycVerified ? 'KYC ✓' : 'Verify'}</button>` : `<span class="pill teal">OWN</span>`}
              </div>
            </div>`).join('')}
        </div>
        <div class="card">
          <b>${K.esc(K.L('የሻጮች አፈጻጸም (Seller Scorecards)', 'Seller Scorecards'))}</b>
          ${sc.sellers.map((s) => `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(s.name)}</b>
                <div class="muted-sm">Fulfillment: <b>${s.fulfillPct}%</b> · Disputes: <b>${s.disputePct}%</b> · Orders: ${s.total}</div>
              </div>
              <span class="pill ${s.reliabilityScore >= 90 ? 'emerald' : 'amber'} mono">${s.reliabilityScore}/100</span>
            </div>`).join('')}
        </div>`;
    } else {
      const curP = getActivePortal();
      const allowed = getAllowedPortals();
      bodyHtml = `
        <div class="card">
          <b>${K.esc(K.L('የባለድርሻ ፖርታል መቀየሪያ (Multi-Role Portal Switcher)', 'Multi-Role Portal Switcher'))}</b>
          <div class="muted-sm">${K.esc(K.L('እንደ ገዢ፣ ሻጭ፣ አጓጓዥ ወይም አስተዳዳሪ የሥራ ገጹን በ1 ንክኪ ይቀይሩ።', 'Switch active workspace context with strict RBAC protection.'))}</div>
          <div class="quick-grid">
            ${PORTALS.filter((p) => allowed.includes(p.k)).map((p) => `
              <button type="button" class="qa-tile" style="${curP === p.k ? 'border-color:var(--teal);background:var(--pill-teal-bg);' : ''}" onclick="KoraPlatform.switchPortalUI('${p.k}')">
                <span class="qa-ico ${curP === p.k ? 'teal' : 'primary'}">${K.ico(p.ico, 'ic-sm')}</span>
                <span>${K.esc(K.L(p.am, p.en))}</span>
              </button>`).join('')}
          </div>
        </div>
        <div class="card">
          <b>${K.esc(K.L('ዓለም አቀፍ መስፋፋት እና ቁጥጥር (Global Scale)', 'Global Scale & Telemetry'))}</b>
          <div class="card-row muted-sm"><span>${K.esc(K.L('የOutbox Events ብዛት', 'Outbox Events'))}</span><b class="mono">${K.events?.getStats?.().total || 0}</b></div>
          <div class="card-row muted-sm"><span>${K.esc(K.L('የGPS Telemetry ሪከርዶች', 'GPS Telemetry Pings'))}</span><b class="mono">${(K.state.frtTelemetry || []).length}</b></div>
          <div class="card-row muted-sm"><span>${K.esc(K.L('የፕላትፎርም ኮሚሽን መጠን', 'Platform Commission %'))}</span><b class="mono">${Number(K.state.cfg?.platformCommissionPct ?? 2.5)}%</b></div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
            <button type="button" class="btn soft-primary sm" onclick="KoraCommerce.openFxModal()">${K.ico('globe', 'ic-xs')}<span>${K.esc(K.L('FX ምንዛሬ', 'FX Rates'))}</span></button>
            <button type="button" class="btn muted sm" onclick="Kora.ui.openSyncQueueModal()">${K.ico('cloud', 'ic-xs')}<span>Sync Queue</span></button>
          </div>
        </div>`;
    }

    root.innerHTML = `
      <div class="chip-row">
        ${tabs.map(([k, lbl]) => `<button type="button" class="f-chip ${platSub === k ? 'on' : ''}" onclick="KoraPlatform.setSub('${k}')">${K.esc(lbl)}</button>`).join('')}
      </div>
      ${bodyHtml}`;
  }

  function openExecutePayoutModal() {
    const payables = K.escrow?.getPayableBalances?.('ETB') || [];
    const tot = K.round2(payables.reduce((s, p) => s + p.balanceEtb, 0));
    K.ui?.openModal(K.L('Payout Batch ማስፈጸሚያ', 'Execute Automated Payout Batch'), `
      <div class="sub-card">
        <div class="card-row"><span>${payables.length} ${K.esc(K.L('ተቀባዮች', 'recipients'))}</span><b class="mono" style="color:var(--teal);font-size:15px;">${K.esc(K.fmtMoney(tot))}</b></div>
        <label class="lbl">${K.esc(K.L('የክፍያ ቻናል', 'Disbursement Gateway'))}</label>
        <select id="pbGw" class="sel sm">
          <option value="TELEBIRR">Telebirr Bulk Payout</option>
          <option value="CBE_BANK">CBE Bank Transfer</option>
          <option value="CHAPA_TRANSFER">Chapa Payout API</option>
        </select>
        <label class="lbl">${K.esc(K.L('የባንክ / FT ማጣቀሻ', 'Bank / FT Reference'))}</label>
        <input id="pbRef" class="inp sm mono" placeholder="FT2612...">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraPlatform.confirmExecutePayout()">${K.esc(K.L('ክፍያ ፈጽም', 'Disburse Now'))}</button>`);
  }

  function openResolveDisputeModal(disputeId) {
    const d = ensureDisputes().find((x) => K.sameId(x.id, disputeId));
    if (!d) return;
    const held = Number(d.escrowHeldEtb || 0);
    const sugCar = Math.min(held, Number(d.freightEtb || 0));
    const sugRef = K.round2(Math.max(0, (held - sugCar) * 0.25));
    const photo = K.getSafeImgSrc(K.getAttachment(d.evidence?.photoRef));

    K.ui?.openModal(`${K.L('ክርክር መፍቻ', 'Resolve Dispute')} · ${d.caseNo}`, `
      <div class="sub-card">
        <b>${K.esc(d.subOrderNo)} · ${K.esc(d.buyerName)} vs ${K.esc(d.sellerName)}</b>
        <div class="muted-sm">${K.esc(d.reason)}</div>
        ${(d.evidence?.deliveredLines || []).length ? `
          <div class="muted-sm mono">${d.evidence.deliveredLines.map((l) => `${K.esc(l.title)}: ${l.deliveredQty}/${l.expectedQty}`).join(' · ')}</div>` : ''}
        ${photo ? `<img src="${K.esc(photo)}" style="width:100%;max-height:140px;object-fit:cover;border-radius:10px;">` : ''}
        <div class="card-row"><span>Escrow Held</span><b class="mono" style="color:var(--teal);">${K.esc(K.fmtMoney(held))}</b></div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ለገዢ ተመላሽ (ETB)', 'Buyer Refund'))}</label><input id="drRef" type="number" min="0" max="${held}" step="any" class="inp sm mono" value="${sugRef}"></div>
          <div><label class="lbl">${K.esc(K.L('ለአጓጓዥ ክፍያ (ETB)', 'Carrier Release'))}</label><input id="drCar" type="number" min="0" max="${held}" step="any" class="inp sm mono" value="${sugCar}"></div>
        </div>
        <input id="drNote" class="inp sm" placeholder="${K.esc(K.L('የውሳኔ ምክንያት...', 'Resolution note...'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraPlatform.confirmResolveDispute('${K.escJs(d.id)}')">${K.esc(K.L('ውሳኔ አጽድቅ', 'Execute Split'))}</button>`);
  }

  const KoraPlatform = {
    PORTALS,
    executePayoutBatch, openDisputeForSubOrder, resolveDispute,
    computeScorecards, toggleCarrierKyc,
    getActivePortal, getAllowedPortals, switchPortal, getHubBadgeCount,
    renderPlatformHub,
    setSub(s) { platSub = s; K.vib(10); K.ui?.renderView?.(); },
    openExecutePayoutModal,
    confirmExecutePayout() {
      const gw = document.getElementById('pbGw')?.value || 'TELEBIRR';
      const ref = document.getElementById('pbRef')?.value || '';
      K.ui?.verifyPin?.(true, () => {
        const r = executePayoutBatch({ gateway: gw, bankRef: ref });
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderAll?.();
        K.ui?.toast(`${r.batch.batchNo} (${K.fmtMoney(r.batch.totalEtb)}) ✓`, 'ok');
      });
    },
    openResolveDisputeModal,
    confirmResolveDispute(id) {
      const r = resolveDispute(id, {
        buyerRefundEtb: Number(document.getElementById('drRef')?.value || 0),
        carrierReleaseEtb: Number(document.getElementById('drCar')?.value || 0),
        resolutionNote: document.getElementById('drNote')?.value || ''
      });
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderAll?.(); K.ui?.toast(`${r.dispute.caseNo} — ${r.dispute.status}`, 'ok');
    },
    toggleKycUI(carId) {
      const r = toggleCarrierKyc(carId);
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    switchPortalUI(portalKey) {
      const r = switchPortal(portalKey);
      if (!r.ok) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
      K.ui?.closeDrawer?.(); K.ui?.renderAll?.();
      K.ui?.toast(`${K.L('ፖርታል', 'Portal')}: ${r.portal}`, 'ok');
    }
  };

  K.platform = KoraPlatform;
  global.KoraPlatform = KoraPlatform;
})(window);
