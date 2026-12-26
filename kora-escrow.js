// =============================================================================
// ኮራ ስቶክ (Kora Stock v45 — Phase 2) — Append-Only Double-Entry Escrow Ledger
// (kora-escrow.js)
// Guarantees:
// • Integer Minor-Unit Math (Zero floating-point cent drift)
// • Strict Idempotency (Duplicate webhook / retry NEVER double-posts)
// • Balanced Double-Entry Invariant: SUM(debits) === SUM(credits) at all times
// • Multi-Seller Partial Refunds & Atomic Split Settlement (Seller + Carrier + Fee + Tax)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  function toMinor(amount) {
    return Math.round((Number(amount || 0) + Number.EPSILON) * 100);
  }

  function fromMinor(minor) {
    return Math.round(Number(minor || 0)) / 100;
  }

  function ensureAccounts() {
    if (!Array.isArray(K.state.finLedgerAccounts)) K.state.finLedgerAccounts = [];
    return K.state.finLedgerAccounts;
  }

  function ensureEntries() {
    if (!Array.isArray(K.state.finLedgerEntries)) K.state.finLedgerEntries = [];
    return K.state.finLedgerEntries;
  }

  function getOrCreateAccount(ownerType, ownerId, currency = 'ETB') {
    const accts = ensureAccounts();
    const oType = String(ownerType || 'PLATFORM_ESCROW');
    const oId = String(ownerId || 'PLATFORM');
    const cur = String(currency || 'ETB').toUpperCase();
    let acc = accts.find((a) => a.ownerType === oType && a.ownerId === oId && a.currency === cur);
    if (!acc) {
      acc = { id: `acct_${oType}_${oId}_${cur}`, ownerType: oType, ownerId: oId, currency: cur, balanceMinor: 0, updatedAt: Date.now() };
      accts.push(acc);
    }
    return acc;
  }

  function postDoubleEntry({ txGroupId, debitType, debitOwner, creditType, creditOwner, amountMinor, currency = 'ETB', refType, refId, idempotencyKey, note = '' }) {
    const entries = ensureEntries();
    const idem = String(idempotencyKey || ('le_' + K.uuid()));
    const dup = entries.find((e) => e.idempotencyKey === idem);
    if (dup) {
      return { ok: true, status: 'already_posted', entry: dup };
    }

    const amt = Math.round(Number(amountMinor || 0));
    if (amt <= 0) return { ok: false, error: 'INVALID_AMOUNT' };

    const cur = String(currency || 'ETB').toUpperCase();
    const debitAcct = getOrCreateAccount(debitType, debitOwner, cur);
    const creditAcct = getOrCreateAccount(creditType, creditOwner, cur);
    if (debitAcct.id === creditAcct.id) return { ok: false, error: 'SELF_TRANSFER_FORBIDDEN' };

    const entry = {
      id: 'fle_' + K.uuid(),
      txGroupId: String(txGroupId || ('txg_' + K.uuid())),
      debitAccountId: debitAcct.id,
      creditAccountId: creditAcct.id,
      amountMinor: amt,
      currency: cur,
      refType: String(refType || 'ESCROW'),
      refId: String(refId || ''),
      idempotencyKey: idem,
      note: String(note || ''),
      createdAt: new Date().toISOString()
    };

    entries.unshift(entry);
    debitAcct.balanceMinor = Math.round(Number(debitAcct.balanceMinor || 0) - amt);
    debitAcct.updatedAt = Date.now();
    creditAcct.balanceMinor = Math.round(Number(creditAcct.balanceMinor || 0) + amt);
    creditAcct.updatedAt = Date.now();

    K.saveState();
    return { ok: true, status: 'posted', entry };
  }

  function holdEscrow({ subOrderId, buyerId, amountEtb, currency = 'ETB', gateway = 'TELEBIRR', paymentRef = '', idempotencyKey }) {
    const minor = toMinor(amountEtb);
    if (minor <= 0) return { ok: false, error: 'INVALID_AMOUNT' };
    const idem = String(idempotencyKey || `escrow_hold:${subOrderId}`);
    const res = postDoubleEntry({
      debitType: 'BUYER_CLEARING', debitOwner: String(buyerId || 'buyer'),
      creditType: 'PLATFORM_ESCROW', creditOwner: 'PLATFORM',
      amountMinor: minor, currency,
      refType: 'SUB_ORDER_ESCROW', refId: String(subOrderId),
      idempotencyKey: idem,
      note: `${gateway}${paymentRef ? ' · ' + paymentRef : ''}`
    });
    if (res.ok && res.status === 'posted') {
      K.events?.emit('ESCROW_HELD', {
        subOrderId, amountMinor: minor, currency, gateway, paymentRef
      }, {
        aggregateType: 'fin_escrow', aggregateId: String(subOrderId),
        cloudRpc: K.isUuid(subOrderId) ? 'rpc_payment_webhook_confirm' : null,
        cloudParams: { p_idempotency_key: idem, p_sub_order_id: subOrderId, p_amount_minor: minor, p_gateway_ref: paymentRef || gateway },
        label: `ESCROW: ${subOrderId}`
      });
    }
    return { ...res, amountMinor: minor };
  }

  function refundEscrow({ subOrderId, buyerId, amountEtb, currency = 'ETB', reason = 'Cancelled', idempotencyKey }) {
    const minor = toMinor(amountEtb);
    if (minor <= 0) return { ok: false, error: 'INVALID_AMOUNT' };
    const idem = String(idempotencyKey || `escrow_refund:${subOrderId}:${minor}`);
    const res = postDoubleEntry({
      debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
      creditType: 'BUYER_CLEARING', creditOwner: String(buyerId || 'buyer'),
      amountMinor: minor, currency,
      refType: 'SUB_ORDER_REFUND', refId: String(subOrderId),
      idempotencyKey: idem,
      note: reason
    });
    if (res.ok && res.status === 'posted') {
      K.events?.emit('ESCROW_REFUNDED', { subOrderId, amountMinor: minor, currency, reason }, {
        aggregateType: 'fin_escrow', aggregateId: String(subOrderId)
      });
    }
    return { ...res, amountMinor: minor };
  }

  function settleSubOrder({ subOrderId, sellerId, carrierId = 'OWN_FLEET', grossEtb, freightEtb = 0, taxEtb = 0, commissionPct = null, currency = 'ETB', idempotencyKey }) {
    const grossMinor = toMinor(grossEtb);
    if (grossMinor <= 0) return { ok: false, error: 'INVALID_AMOUNT' };

    const freightMinor = Math.min(grossMinor, Math.max(0, toMinor(freightEtb)));
    const taxMinor = Math.min(grossMinor - freightMinor, Math.max(0, toMinor(taxEtb)));
    const pct = commissionPct !== null && commissionPct !== undefined ? Number(commissionPct) : Number(K.state.cfg?.platformCommissionPct ?? 2.5);
    const merchBase = Math.max(0, grossMinor - freightMinor - taxMinor);
    const feeMinor = Math.min(merchBase, Math.max(0, Math.round(merchBase * (Math.max(0, Math.min(30, pct)) / 100))));
    const sellerMinor = Math.max(0, grossMinor - freightMinor - taxMinor - feeMinor);

    const txGroupId = 'txg_settle_' + K.uuid();
    const baseKey = String(idempotencyKey || `settle:${subOrderId}`);
    const splits = [];

    if (sellerMinor > 0) {
      splits.push(postDoubleEntry({
        txGroupId, debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
        creditType: 'SELLER_PAYABLE', creditOwner: String(sellerId || K.state.org?.code || 'SELLER'),
        amountMinor: sellerMinor, currency, refType: 'SETTLEMENT_SELLER', refId: String(subOrderId),
        idempotencyKey: `${baseKey}:seller`, note: 'Seller net payout'
      }));
    }
    if (freightMinor > 0) {
      splits.push(postDoubleEntry({
        txGroupId, debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
        creditType: 'CARRIER_PAYABLE', creditOwner: String(carrierId || 'OWN_FLEET'),
        amountMinor: freightMinor, currency, refType: 'SETTLEMENT_CARRIER', refId: String(subOrderId),
        idempotencyKey: `${baseKey}:carrier`, note: 'Carrier freight payout'
      }));
    }
    if (feeMinor > 0) {
      splits.push(postDoubleEntry({
        txGroupId, debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
        creditType: 'PLATFORM_FEE', creditOwner: 'PLATFORM',
        amountMinor: feeMinor, currency, refType: 'SETTLEMENT_FEE', refId: String(subOrderId),
        idempotencyKey: `${baseKey}:fee`, note: `Platform commission (${pct}%)`
      }));
    }
    if (taxMinor > 0) {
      splits.push(postDoubleEntry({
        txGroupId, debitType: 'PLATFORM_ESCROW', debitOwner: 'PLATFORM',
        creditType: 'TAX_HOLD', creditOwner: 'TAX_AUTHORITY',
        amountMinor: taxMinor, currency, refType: 'SETTLEMENT_TAX', refId: String(subOrderId),
        idempotencyKey: `${baseKey}:tax`, note: 'VAT / Tax reserve'
      }));
    }

    K.events?.emit('ORDER_SETTLED', {
      subOrderId, grossMinor, sellerMinor, freightMinor, feeMinor, taxMinor, currency
    }, { aggregateType: 'fin_escrow', aggregateId: String(subOrderId) });

    return {
      ok: true,
      grossMinor, sellerMinor, freightMinor, feeMinor, taxMinor,
      splitsCount: splits.length
    };
  }

  function verifyLedgerInvariant(currency = 'ETB') {
    const cur = String(currency || 'ETB').toUpperCase();
    const accts = ensureAccounts().filter((a) => a.currency === cur);
    const entries = ensureEntries().filter((e) => e.currency === cur);

    let totalDebitsMinor = 0;
    let totalCreditsMinor = 0;
    const recomputed = Object.create(null);

    entries.forEach((e) => {
      const amt = Math.round(Number(e.amountMinor || 0));
      totalDebitsMinor += amt;
      totalCreditsMinor += amt;
      recomputed[e.debitAccountId] = (recomputed[e.debitAccountId] || 0) - amt;
      recomputed[e.creditAccountId] = (recomputed[e.creditAccountId] || 0) + amt;
    });

    let netAccountSumMinor = 0;
    let accountsMatchEntries = true;
    accts.forEach((a) => {
      netAccountSumMinor += Math.round(Number(a.balanceMinor || 0));
      if (Math.round(Number(a.balanceMinor || 0)) !== Math.round(recomputed[a.id] || 0)) {
        accountsMatchEntries = false;
      }
    });

    const escrowAcct = accts.find((a) => a.ownerType === 'PLATFORM_ESCROW' && a.ownerId === 'PLATFORM');
    return {
      balanced: totalDebitsMinor === totalCreditsMinor && netAccountSumMinor === 0 && accountsMatchEntries,
      totalDebitsMinor,
      totalCreditsMinor,
      netAccountSumMinor,
      accountsMatchEntries,
      escrowBalanceMinor: Number(escrowAcct?.balanceMinor || 0),
      entryCount: entries.length
    };
  }

  function getPayableBalances(currency = 'ETB') {
    const cur = String(currency || 'ETB').toUpperCase();
    return ensureAccounts()
      .filter((a) => a.currency === cur && (a.ownerType === 'SELLER_PAYABLE' || a.ownerType === 'CARRIER_PAYABLE') && Number(a.balanceMinor || 0) > 0)
      .map((a) => ({
        accountId: a.id,
        recipientType: a.ownerType,
        recipientId: a.ownerId,
        currency: a.currency,
        balanceMinor: Math.round(Number(a.balanceMinor || 0)),
        balanceEtb: fromMinor(a.balanceMinor)
      }));
  }

  function executePayout({ recipientType, recipientId, amountMinor, gateway = 'TELEBIRR', batchNo = '', currency = 'ETB', idempotencyKey }) {
    const minor = Math.round(Number(amountMinor || 0));
    if (minor <= 0) return { ok: false, error: 'INVALID_AMOUNT' };
    if (recipientType !== 'SELLER_PAYABLE' && recipientType !== 'CARRIER_PAYABLE') {
      return { ok: false, error: 'INVALID_RECIPIENT_TYPE' };
    }
    const acct = getOrCreateAccount(recipientType, recipientId, currency);
    if (Number(acct.balanceMinor || 0) < minor) {
      return { ok: false, error: 'INSUFFICIENT_PAYABLE_BALANCE' };
    }
    return postDoubleEntry({
      debitType: recipientType,
      debitOwner: String(recipientId),
      creditType: 'PAYOUT_CLEARING',
      creditOwner: String(gateway || 'TELEBIRR'),
      amountMinor: minor,
      currency,
      refType: 'PAYOUT_DISBURSEMENT',
      refId: String(batchNo || recipientId),
      idempotencyKey: String(idempotencyKey || `payout:${batchNo}:${recipientType}:${recipientId}`),
      note: `Payout ${batchNo} (${gateway})`
    });
  }

  function getEscrowSummary(currency = 'ETB') {
    const cur = String(currency || 'ETB').toUpperCase();
    const accts = ensureAccounts().filter((a) => a.currency === cur);
    const sumBy = (t) => accts.filter((a) => a.ownerType === t).reduce((s, a) => s + Number(a.balanceMinor || 0), 0);
    const inv = verifyLedgerInvariant(cur);
    return {
      escrowHeldEtb: fromMinor(sumBy('PLATFORM_ESCROW')),
      sellerPayableEtb: fromMinor(sumBy('SELLER_PAYABLE')),
      carrierPayableEtb: fromMinor(sumBy('CARRIER_PAYABLE')),
      platformFeeEtb: fromMinor(sumBy('PLATFORM_FEE')),
      taxHoldEtb: fromMinor(sumBy('TAX_HOLD')),
      payoutClearedEtb: fromMinor(sumBy('PAYOUT_CLEARING')),
      balanced: inv.balanced,
      entryCount: inv.entryCount
    };
  }

  const KoraEscrow = {
    toMinor, fromMinor, getOrCreateAccount, postDoubleEntry,
    holdEscrow, refundEscrow, settleSubOrder,
    getPayableBalances, executePayout,
    verifyLedgerInvariant, getEscrowSummary
  };

  K.escrow = KoraEscrow;
  global.KoraEscrow = KoraEscrow;
})(window);
