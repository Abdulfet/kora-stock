// =============================================================================
// ኮራ ስቶክ (Kora Stock v56) — Proactive Intelligence & Smart Retention Engine
// (kora-intelligence.js)
// • 1. Predictive Restock (7d/30d Weighted Burn Rate -> "በ4 ቀን ውስጥ ያልቃል — አሁኑኑ እዘዝ")
// • 2. Smart Dube / Credit Health Score (0-100, Low/Medium/High Risk + Suggested Limit)
// • 3. High-Intent Recovery (Abandoned Cart + Unanswered RFQ polite reminders)
// • 4. Anti-Spam & Fatigue Governance: Daily Cap (<=3/day), Quiet Hours (9 PM–7 AM EAT),
//      and Adaptive Fatigue Backoff when user dismisses/ignores alerts
// • Clean Flat "Smart Insights" Dashboard Card (Zero Neon Glow, Privacy Blur, 44px Targets)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;
  const PREFS_KEY = 'korastock_intel_prefs_v56';
  const LOG_KEY = 'korastock_intel_log_v56';

  const DEFAULT_PREFS = {
    dailyCap: 3,           // Max 2–3 proactive alerts/day
    quietStartHour: 21,    // 9:00 PM EAT
    quietEndHour: 7,       // 7:00 AM EAT
    mutedCategories: [],
    categoryBackoff: {}    // { RESTOCK: { ignores: 0, level: 0, cooldownHrs: 24, nextOkAt: 0 } }
  };

  let activeTab = 'ALL';   // 'ALL' | 'RESTOCK' | 'CREDIT_HEALTH' | 'RECOVERY'
  let cssInjected = false;

  // ===========================================================================
  // 1. ANTI-SPAM GOVERNANCE (QUIET HOURS EAT, DAILY CAP & ADAPTIVE BACKOFF)
  // ===========================================================================
  function getPrefs() {
    const raw = K?.readJson?.(PREFS_KEY, null);
    return raw && typeof raw === 'object'
      ? { ...DEFAULT_PREFS, ...raw, categoryBackoff: { ...(raw.categoryBackoff || {}) } }
      : { ...DEFAULT_PREFS, categoryBackoff: {} };
  }

  function savePrefs(next) {
    K?.writeJson?.(PREFS_KEY, next);
    return next;
  }

  function getDeliveryLog() {
    const raw = K?.readJson?.(LOG_KEY, null);
    return Array.isArray(raw) ? raw : [];
  }

  function saveDeliveryLog(list) {
    K?.writeJson?.(LOG_KEY, (list || []).slice(0, 200));
  }

  function getEatHour(nowMs = Date.now()) {
    // Africa/Addis_Ababa is strictly UTC+3 year-round (no DST)
    const eatDate = new Date(Number(nowMs) + 3 * 3600000);
    return eatDate.getUTCHours();
  }

  function getEatDateIso(nowMs = Date.now()) {
    return new Date(Number(nowMs) + 3 * 3600000).toISOString().slice(0, 10);
  }

  function isQuietHours(nowMs = Date.now(), prefsOverride = null) {
    const p = prefsOverride || getPrefs();
    const start = Number(p.quietStartHour ?? 21);
    const end = Number(p.quietEndHour ?? 7);
    if (start === end) return false;
    const hr = getEatHour(nowMs);
    return start > end ? (hr >= start || hr < end) : (hr >= start && hr < end);
  }

  function getSentCountToday(nowMs = Date.now()) {
    const today = getEatDateIso(nowMs);
    return getDeliveryLog().filter((x) => x.dayEat === today && (x.status === 'SENT' || x.status === 'QUEUED')).length;
  }

  function canDispatchProactive(category, insightKey, nowMs = Date.now()) {
    const p = getPrefs();
    const cat = String(category || 'RESTOCK').toUpperCase();

    if ((p.mutedCategories || []).includes(cat)) {
      return { allowed: false, reason: 'CATEGORY_MUTED' };
    }
    if (isQuietHours(nowMs, p)) {
      return { allowed: false, reason: 'SUPPRESSED_QUIET', quietWindow: `${p.quietStartHour}:00–${p.quietEndHour}:00 EAT` };
    }
    const sentToday = getSentCountToday(nowMs);
    if (sentToday >= Number(p.dailyCap || 3)) {
      return { allowed: false, reason: 'SUPPRESSED_CAP', sentToday, dailyCap: p.dailyCap };
    }
    const bo = p.categoryBackoff?.[cat];
    if (bo && Number(bo.nextOkAt || 0) > nowMs) {
      return { allowed: false, reason: 'SUPPRESSED_BACKOFF', backoffLevel: bo.level, cooldownHrs: bo.cooldownHrs, nextOkAt: bo.nextOkAt };
    }
    const log = getDeliveryLog();
    const dup = log.find((x) => x.insightKey === insightKey && (nowMs - Number(x.ts || 0)) < 24 * 3600000);
    if (dup) {
      return { allowed: false, reason: 'DEDUPED_24H' };
    }
    return { allowed: true, sentToday, remainingToday: Math.max(0, Number(p.dailyCap || 3) - sentToday) };
  }

  function recordProactiveDispatch({ insightKey, category, title = '' }, nowMs = Date.now()) {
    const gate = canDispatchProactive(category, insightKey, nowMs);
    if (!gate.allowed) return { ok: false, ...gate };
    const log = getDeliveryLog();
    log.unshift({
      id: 'idlv_' + (K?.uuid?.() || nowMs),
      insightKey,
      category: String(category || 'RESTOCK').toUpperCase(),
      title,
      status: 'SENT',
      dayEat: getEatDateIso(nowMs),
      ts: nowMs
    });
    saveDeliveryLog(log);
    return { ok: true, sentToday: gate.sentToday + 1, remainingToday: Math.max(0, gate.remainingToday - 1) };
  }

  // Adaptive Fatigue Backoff:
  // • 2 consecutive Dismiss/Ignore -> Level 1 (72h cooldown)
  // • 3+ consecutive Dismiss/Ignore -> Level 2 (168h / 7-day cooldown)
  // • Acted -> Resets ignores & backoff to Level 0 immediately!
  function recordFeedback({ insightKey, category, action = 'DISMISSED' }, nowMs = Date.now()) {
    const cat = String(category || 'RESTOCK').toUpperCase();
    const act = String(action || 'DISMISSED').toUpperCase();
    const p = getPrefs();
    const cur = p.categoryBackoff[cat] || { ignores: 0, level: 0, cooldownHrs: 24, nextOkAt: 0 };

    if (act === 'ACTED') {
      p.categoryBackoff[cat] = { ignores: 0, level: 0, cooldownHrs: 24, nextOkAt: 0 };
    } else {
      const ignores = Number(cur.ignores || 0) + 1;
      const level = ignores >= 3 ? 2 : (ignores >= 2 ? 1 : 0);
      const cooldownHrs = level === 2 ? 168 : (level === 1 ? 72 : 24);
      p.categoryBackoff[cat] = {
        ignores,
        level,
        cooldownHrs,
        nextOkAt: nowMs + cooldownHrs * 3600000
      };
    }
    savePrefs(p);

    const log = getDeliveryLog();
    log.unshift({
      id: 'ifb_' + (K?.uuid?.() || nowMs),
      insightKey: String(insightKey || cat),
      category: cat,
      status: act,
      dayEat: getEatDateIso(nowMs),
      ts: nowMs
    });
    saveDeliveryLog(log);

    K?.api?.enqueueCloudOp?.('rpc_record_insight_feedback', {
      p_insight_key: String(insightKey || cat),
      p_category: cat,
      p_action: act
    }, null, `INTEL_FB:${cat}:${act}`);

    return { ok: true, category: cat, action: act, backoff: p.categoryBackoff[cat] };
  }

  function isDismissedRecently(insightKey, nowMs = Date.now()) {
    return getDeliveryLog().some((x) =>
      x.insightKey === insightKey &&
      (x.status === 'DISMISSED' || x.status === 'SNOOZED') &&
      (nowMs - Number(x.ts || 0)) < 24 * 3600000
    );
  }

  // ===========================================================================
  // 2. TRIGGER 1 — PREDICTIVE RESTOCK (7d/30d Weighted Burn Rate)
  // ===========================================================================
  function computePredictiveRestock(nowMs = Date.now()) {
    if (!K?.state?.inventory?.length) return [];
    const br = K.state.branchScope || 'all';
    const cfg = K.state.analyticsCfg || { windowDays: 30, leadDays: 7, coverDays: 21 };
    const coverDays = Math.max(7, Number(cfg.coverDays || 21));
    const cut7 = getEatDateIso(nowMs - 7 * 86400000);
    const cut30 = getEatDateIso(nowMs - 30 * 86400000);

    const out7 = new Map();
    const out30 = new Map();
    const addOut = (id, qty, dt) => {
      const k = String(id);
      const q = Number(qty || 0);
      if (q <= 0) return;
      if (!dt || dt >= cut30) out30.set(k, (out30.get(k) || 0) + q);
      if (!dt || dt >= cut7) out7.set(k, (out7.get(k) || 0) + q);
    };

    (K.state.warehouseLedger || []).forEach((r) => {
      if (r.status !== 'valid' || r.type !== 'OUT' || r.reason === 'TRANSFER_OUT') return;
      if (br !== 'all' && r.branch !== br) return;
      addOut(r.itemId, r.outQty, r.date);
    });
    (K.state.salesLedger || []).forEach((s) => {
      if (s.status !== 'valid') return;
      if (br !== 'all' && s.branch !== br) return;
      // Include direct sales or sales not yet mirrored in warehouseLedger
      if (s.isDirect || !out30.has(String(s.itemId))) {
        addOut(s.itemId, s.orderedQty ?? s.qty, s.date);
      }
    });

    const results = [];
    for (const it of K.state.inventory) {
      const k = String(it.id);
      const b7 = (out7.get(k) || 0) / 7;
      const b30 = (out30.get(k) || 0) / 30;
      const dailyBurn = +(b7 * 0.65 + b30 * 0.35).toFixed(3);
      if (dailyBurn <= 0) continue;

      const avail = Number(K.getAvailableStock(it, br) || 0);
      const daysLeft = avail <= 0 ? 0 : +(avail / dailyBurn).toFixed(1);
      if (daysLeft > 10) continue;

      const unit = K.getUnitLabel(it);
      const suggestedQty = Math.max(1, Math.ceil(dailyBurn * coverDays - avail));
      const daysInt = Math.max(0, Math.round(daysLeft));
      const urgency = daysLeft <= 4.5 ? 'CRITICAL' : 'SOON';

      results.push({
        insightKey: `RESTOCK:${it.id}`,
        category: 'RESTOCK',
        urgency,
        priority: urgency === 'CRITICAL' ? 95 - Math.min(20, daysInt * 3) : 72 - Math.min(15, daysInt),
        itemId: it.id,
        itemName: it.name,
        unit,
        availableQty: avail,
        dailyBurn,
        weeklyBurn: +(dailyBurn * 7).toFixed(1),
        daysLeft,
        daysInt,
        suggestedQty,
        titleAm: daysInt === 0
          ? `${it.name} አልቋል — አሁኑኑ ${K.fmtNum(suggestedQty)} ${unit} እዘዝ`
          : `${it.name} በ${daysInt} ቀን ውስጥ ያልቃል — አሁኑኑ እዘዝ`,
        titleEn: daysInt === 0
          ? `${it.name} is out of stock — order ${K.fmtNum(suggestedQty)} ${unit} now`
          : `${it.name} runs out in ${daysInt} days — reorder now`,
        detailAm: `ቀሪ: ${K.fmtNum(avail)} ${unit} · አማካይ ሽያጭ: ${dailyBurn}/ቀን · የሚመከር ትዕዛዝ: ${K.fmtNum(suggestedQty)} ${unit}`,
        detailEn: `Left: ${K.fmtNum(avail)} ${unit} · Burn: ${dailyBurn}/day · Suggested order: ${K.fmtNum(suggestedQty)} ${unit}`
      });
    }
    return results.sort((a, b) => (a.daysLeft - b.daysLeft) || (b.dailyBurn - a.dailyBurn));
  }

  // ===========================================================================
  // 3. TRIGGER 2 — SMART DUBE / CREDIT HEALTH SCORE (Low / Medium / High Risk)
  // ===========================================================================
  function computeCreditHealthScores(nowMs = Date.now()) {
    if (!K?.state) return [];
    const todayIso = getEatDateIso(nowMs);
    const todayUtc = new Date(`${todayIso}T00:00:00Z`).getTime();
    const byParty = new Map();

    (K.state.creditLedger || []).forEach((c) => {
      if (!c || c.status === 'void' || c.type === 'payable') return;
      const party = String(c.party || '').trim();
      if (!party) return;
      if (!byParty.has(party)) {
        byParty.set(party, {
          party, totalCount: 0, settledCount: 0, onTimeSettled: 0, overdueCount: 0,
          totalVolume: 0, openBalance: 0, overdueBalance: 0, maxOverdueDays: 0, latestCreditId: c.id
        });
      }
      const g = byParty.get(party);
      const tot = Math.max(0, Number(c.total || 0));
      const paid = Math.max(0, Number(c.paid || 0));
      const rem = K.round2(Math.max(0, tot - paid));
      g.totalCount++;
      g.totalVolume = K.round2(g.totalVolume + tot);
      g.openBalance = K.round2(g.openBalance + rem);
      if (rem <= 0) {
        g.settledCount++;
        const paidLate = c.paidDate && c.dueDate && String(c.paidDate) > String(c.dueDate);
        if (!paidLate) g.onTimeSettled++;
      } else if (c.dueDate && String(c.dueDate) < todayIso) {
        g.overdueCount++;
        g.overdueBalance = K.round2(g.overdueBalance + rem);
        const dDue = new Date(`${String(c.dueDate).slice(0, 10)}T00:00:00Z`).getTime();
        const ovdDays = Number.isFinite(dDue) ? Math.max(1, Math.round((todayUtc - dDue) / 86400000)) : 1;
        if (ovdDays > g.maxOverdueDays) { g.maxOverdueDays = ovdDays; g.latestCreditId = c.id; }
      }
    });

    const out = [];
    byParty.forEach((g) => {
      const cust = (K.state.customers || []).find((x) => x.name === g.party);
      const curLimit = Number(cust?.creditLimit || 0);
      const avgTicket = g.totalVolume / Math.max(1, g.totalCount);
      const onTimePct = Math.round(((g.totalCount - g.overdueCount) / Math.max(1, g.totalCount)) * 100);
      const settleRatio = g.settledCount / Math.max(1, g.totalCount);
      const ovdShare = g.totalVolume > 0 ? g.overdueBalance / g.totalVolume : 0;

      // Health Score (0-100)
      let score = 20 + (onTimePct / 100) * 55 + settleRatio * 25;
      score -= Math.min(40, g.maxOverdueDays * 1.6);
      score -= Math.min(28, ovdShare * 40);
      if (curLimit > 0 && g.openBalance > curLimit) score -= 12;
      const healthScore = Math.max(5, Math.min(100, Math.round(score)));

      const riskTier = healthScore >= 75 && g.overdueCount === 0
        ? 'LOW'
        : (healthScore < 48 || g.maxOverdueDays >= 14 || ovdShare >= 0.40 ? 'HIGH' : 'MEDIUM');

      // Suggested Credit Limit (ETB rounded to nearest 1,000)
      const baseRef = curLimit > 0 ? Math.max(curLimit, avgTicket) : Math.max(20000, avgTicket);
      let rawSuggested = baseRef;
      if (riskTier === 'LOW') rawSuggested = Math.max(25000, baseRef * 1.25);
      else if (riskTier === 'MEDIUM') rawSuggested = Math.max(10000, baseRef * 0.80);
      else rawSuggested = Math.max(0, Math.min(baseRef * 0.35, Math.max(0, avgTicket * 0.40)));
      const suggestedLimitEtb = Math.round(rawSuggested / 1000) * 1000;

      const riskLabelAm = riskTier === 'HIGH' ? 'ከፍተኛ ስጋት' : (riskTier === 'MEDIUM' ? 'መካከለኛ ስጋት' : 'ዝቅተኛ ስጋት (ታማኝ)');
      const riskLabelEn = riskTier === 'HIGH' ? 'High Risk' : (riskTier === 'MEDIUM' ? 'Medium Risk' : 'Low Risk');

      out.push({
        insightKey: `CREDIT_HEALTH:${g.party}`,
        category: 'CREDIT_HEALTH',
        party: g.party,
        creditId: g.latestCreditId,
        healthScore,
        riskTier,
        onTimePct,
        openBalance: g.openBalance,
        overdueBalance: g.overdueBalance,
        maxOverdueDays: g.maxOverdueDays,
        currentLimitEtb: curLimit,
        suggestedLimitEtb,
        priority: riskTier === 'HIGH' ? 90 : (riskTier === 'MEDIUM' ? 68 : 42),
        titleAm: `${g.party} — ${riskLabelAm} (${healthScore}/100)`,
        titleEn: `${g.party} — ${riskLabelEn} (${healthScore}/100)`,
        detailAm: g.overdueBalance > 0
          ? `የዘገየ ዱቤ: ${K.fmtMoney(g.overdueBalance)} (${g.maxOverdueDays} ቀን) · የሚመከር ገደብ: ${K.fmtMoney(suggestedLimitEtb)}`
          : `በሰዓቱ ክፍያ: ${onTimePct}% · የሚመከር የዱቤ ገደብ: ${K.fmtMoney(suggestedLimitEtb)}`,
        detailEn: g.overdueBalance > 0
          ? `Overdue: ${K.fmtMoney(g.overdueBalance)} (${g.maxOverdueDays}d) · Suggested limit: ${K.fmtMoney(suggestedLimitEtb)}`
          : `On-time: ${onTimePct}% · Suggested credit limit: ${K.fmtMoney(suggestedLimitEtb)}`
      });
    });

    return out.sort((a, b) => (b.priority - a.priority) || (b.overdueBalance - a.overdueBalance));
  }

  // ===========================================================================
  // 4. TRIGGER 3 — HIGH-INTENT RECOVERY (Abandoned Cart + Unanswered RFQ)
  // ===========================================================================
  function computeHighIntentRecovery(nowMs = Date.now()) {
    if (!K?.state) return [];
    const out = [];

    // 1. Abandoned Market Cart
    const cart = Array.isArray(K.state.marketCart) ? K.state.marketCart : [];
    if (cart.length > 0) {
      const totalVal = K.round2(cart.reduce((s, x) => s + Number(x.qty || 0) * Number(x.bulkPrice || x.basePrice || 0), 0));
      const firstTitle = cart[0]?.title || K.L('ምርቶች', 'items');
      out.push({
        insightKey: `RECOVERY:CART:${cart.length}`,
        category: 'RECOVERY',
        recoveryType: 'ABANDONED_CART',
        priority: 76,
        itemCount: cart.length,
        estValueEtb: totalVal,
        titleAm: `በቅርጫት ውስጥ የተተዉ ${cart.length} ዕቃዎች አሉ`,
        titleEn: `${cart.length} item(s) waiting in your cart`,
        detailAm: `${firstTitle}${cart.length > 1 ? ` +${cart.length - 1}` : ''} (${K.fmtMoney(totalVal)}) — ክምችቱ ሳያልቅ በEscrow ያጠናቅቁ`,
        detailEn: `${firstTitle}${cart.length > 1 ? ` +${cart.length - 1}` : ''} (${K.fmtMoney(totalVal)}) — complete Escrow checkout before stock runs out`
      });
    }

    // 2. Unanswered / Pending RFQs (Older than 2 hours or expiring soon)
    (K.state.mktRfqs || []).forEach((r) => {
      if (!r || !['OPEN', 'COUNTERED'].includes(r.status)) return;
      if (r.expiresAt && nowMs > Number(r.expiresAt)) return;
      const ageHrs = Math.max(0, +((nowMs - Number(r.createdAt || nowMs)) / 3600000).toFixed(1));
      const val = K.round2(Number(r.baseQty || 1) * Number(r.offeredPriceEtb || r.targetPriceEtb || 0));
      const isCountered = r.status === 'COUNTERED';
      out.push({
        insightKey: `RECOVERY:RFQ:${r.id}`,
        category: 'RECOVERY',
        recoveryType: isCountered ? 'RFQ_COUNTER_PENDING' : 'RFQ_UNANSWERED',
        rfqId: r.id,
        priority: isCountered ? 82 : 74,
        estValueEtb: val,
        ageHrs,
        titleAm: isCountered ? `RFQ ${r.rfqNo} የዋጋ ምላሽ አግኝቷል` : `መልስ ያላገኘ RFQ ${r.rfqNo}`,
        titleEn: isCountered ? `RFQ ${r.rfqNo} has a supplier counter-offer` : `Unanswered RFQ ${r.rfqNo}`,
        detailAm: `${r.title} (${K.fmtMoney(val)}) — በትህትና ቀጥለው ድርድሩን ያጠናቅቁ`,
        detailEn: `${r.title} (${K.fmtMoney(val)}) — follow up to close this wholesale deal`
      });
    });

    return out.sort((a, b) => b.priority - a.priority);
  }

  // ===========================================================================
  // 5. UNIFIED SMART INSIGHTS AGGREGATOR (Role-Filtered + Backoff-Aware)
  // ===========================================================================
  function collectSmartInsights(nowMs = Date.now()) {
    const canFin = K?.hasPerm?.('sellPrice') || K?.hasPerm?.('banks');
    const prefs = getPrefs();
    const restock = computePredictiveRestock(nowMs);
    const credit = canFin ? computeCreditHealthScores(nowMs) : [];
    const recovery = computeHighIntentRecovery(nowMs);

    const filterVisible = (arr) => arr.filter((item) => {
      if (isDismissedRecently(item.insightKey, nowMs)) return false;
      const bo = prefs.categoryBackoff?.[item.category];
      if (bo && bo.level >= 2 && Number(bo.nextOkAt || 0) > nowMs) return false;
      return true;
    });

    const visRestock = filterVisible(restock);
    const visCredit = filterVisible(credit);
    const visRecovery = filterVisible(recovery);
    const all = [...visRestock, ...visCredit, ...visRecovery].sort((a, b) => b.priority - a.priority);

    return {
      all,
      restock: visRestock,
      credit: visCredit,
      recovery: visRecovery,
      governance: {
        dailyCap: prefs.dailyCap,
        sentToday: getSentCountToday(nowMs),
        remainingToday: Math.max(0, prefs.dailyCap - getSentCountToday(nowMs)),
        isQuietHours: isQuietHours(nowMs, prefs),
        quietStartHour: prefs.quietStartHour,
        quietEndHour: prefs.quietEndHour,
        categoryBackoff: prefs.categoryBackoff
      }
    };
  }

  // ===========================================================================
  // 6. CLEAN DASHBOARD "SMART INSIGHTS" CARD UI (Zero Neon Glow, Privacy Blur)
  // ===========================================================================
  function ensureIntelCss() {
    if (cssInjected || !document?.head) return;
    cssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraIntelCss';
    st.textContent = `
      .ki-card {
        background: var(--surface); border: 1px solid var(--border);
        border-radius: 16px; padding: 14px; display: flex; flex-direction: column; gap: 10px;
      }
      .ki-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ki-title-wrap { display: flex; align-items: center; gap: 7px; min-width: 0; }
      .ki-title { font-size: 14px; font-weight: 800; color: var(--text); letter-spacing: -0.01em; }
      .ki-meta-pill {
        font-size: 10.5px; font-weight: 700; color: var(--muted);
        padding: 3px 8px; border-radius: 999px; background: var(--surface-deep);
        border: 1px solid var(--border); font-variant-numeric: tabular-nums; white-space: nowrap;
      }
      .ki-tabs { display: flex; gap: 5px; overflow-x: auto; scrollbar-width: none; }
      .ki-tabs::-webkit-scrollbar { display: none; }
      .ki-tab {
        min-height: 32px; padding: 0 10px; border-radius: 8px;
        background: var(--surface-deep); border: 1px solid var(--border);
        color: var(--muted); font-size: 11.5px; font-weight: 700;
        cursor: pointer; white-space: nowrap; flex-shrink: 0;
      }
      .ki-tab.on { background: var(--teal); border-color: var(--teal); color: var(--btn-teal-clr, #fff); }
      .ki-list { display: flex; flex-direction: column; gap: 8px; }
      .ki-row {
        display: flex; align-items: flex-start; gap: 10px;
        padding: 11px 12px; border-radius: 12px;
        background: var(--surface-deep); border: 1px solid var(--border);
      }
      .ki-dot { width: 8px; height: 8px; border-radius: 999px; margin-top: 6px; flex-shrink: 0; }
      .ki-dot.rose { background: var(--rose); }
      .ki-dot.amber { background: var(--amber); }
      .ki-dot.emerald { background: var(--emerald); }
      .ki-dot.primary { background: var(--primary); }
      .ki-row-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 3px; }
      .ki-row-t { font-size: 13px; font-weight: 700; color: var(--text); line-height: 1.4; }
      .ki-row-d { font-size: 11.5px; color: var(--muted); line-height: 1.4; }
      .ki-row-acts { display: flex; align-items: center; gap: 6px; margin-top: 5px; flex-wrap: wrap; }
      .ki-cta {
        min-height: 34px; padding: 0 11px; border-radius: 8px;
        background: var(--surface); border: 1px solid var(--border-strong);
        color: var(--text); font-size: 11.5px; font-weight: 700; cursor: pointer;
        display: inline-flex; align-items: center; gap: 5px;
      }
      .ki-cta.primary { background: var(--teal); border-color: var(--teal); color: var(--btn-teal-clr, #fff); }
      .ki-dismiss {
        width: 34px; height: 34px; border-radius: 8px; flex-shrink: 0;
        background: transparent; border: 1px solid transparent; color: var(--muted);
        display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
      }
      .ki-dismiss:hover { background: var(--surface); border-color: var(--border); color: var(--text); }
    `;
    document.head.appendChild(st);
  }

  function buildInsightActionHtml(it) {
    const safeKey = K.escJs(it.insightKey);
    if (it.category === 'RESTOCK') {
      return `<button type="button" class="ki-cta primary" onclick="KoraIntel.actOnInsight('${safeKey}','RESTOCK','PURCHASE')">${K.esc(K.L('አሁኑኑ እዘዝ', 'Reorder Now'))}</button>`;
    }
    if (it.category === 'CREDIT_HEALTH') {
      const btnLbl = it.overdueBalance > 0 ? K.L('ማስታወሻ ላክ', 'Send Reminder') : K.L('ገደብ አዘምን', 'Apply Limit');
      const actType = it.overdueBalance > 0 ? `CREDIT_REMIND:${K.escJs(it.creditId || '')}` : `APPLY_LIMIT:${K.escJs(it.party)}:${it.suggestedLimitEtb}`;
      return `<button type="button" class="ki-cta primary" onclick="KoraIntel.actOnInsight('${safeKey}','CREDIT_HEALTH','${actType}')">${K.esc(btnLbl)}</button>`;
    }
    if (it.recoveryType === 'ABANDONED_CART') {
      return `<button type="button" class="ki-cta primary" onclick="KoraIntel.actOnInsight('${safeKey}','RECOVERY','OPEN_CART')">${K.esc(K.L('ቅርጫት ክፈት', 'Resume Checkout'))}</button>`;
    }
    return `<button type="button" class="ki-cta primary" onclick="KoraIntel.actOnInsight('${safeKey}','RECOVERY','OPEN_RFQS')">${K.esc(K.L('RFQ ክፈት', 'View RFQ'))}</button>`;
  }

  function renderSmartInsightsCardHtml() {
    if (!K) return '';
    ensureIntelCss();
    const data = collectSmartInsights();
    const g = data.governance;
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    const visibleList = activeTab === 'RESTOCK' ? data.restock
      : (activeTab === 'CREDIT_HEALTH' ? data.credit
        : (activeTab === 'RECOVERY' ? data.recovery : data.all));

    const statusBadge = g.isQuietHours
      ? `🌙 ${K.L('የጸጥታ ሰዓት', 'Quiet Hours')}`
      : `${K.L('ገደብ', 'Cap')} ${g.sentToday}/${g.dailyCap}`;

    const rowsHtml = visibleList.slice(0, 4).map((it) => {
      const dotCls = it.urgency === 'CRITICAL' || it.riskTier === 'HIGH' ? 'rose'
        : (it.urgency === 'SOON' || it.riskTier === 'MEDIUM' ? 'amber'
          : (it.riskTier === 'LOW' ? 'emerald' : 'primary'));
      const title = K.state.lang === 'en' ? it.titleEn : it.titleAm;
      const detail = K.state.lang === 'en' ? it.detailEn : it.detailAm;
      const maskCls = it.category === 'CREDIT_HEALTH' || it.category === 'RECOVERY' ? priv : '';
      return `
        <div class="ki-row">
          <span class="ki-dot ${dotCls}"></span>
          <div class="ki-row-body">
            <div class="ki-row-t">${K.esc(title)}</div>
            <div class="ki-row-d${maskCls}">${K.esc(detail)}</div>
            <div class="ki-row-acts">${buildInsightActionHtml(it)}</div>
          </div>
          <button type="button" class="ki-dismiss" aria-label="${K.esc(K.L('አልፈው', 'Dismiss'))}" title="${K.esc(K.L('አልፈው (ድግግሞሽ ይቀንሳል)', 'Dismiss (reduces frequency)'))}" onclick="KoraIntel.dismissInsight('${K.escJs(it.insightKey)}','${K.escJs(it.category)}')">✕</button>
        </div>`;
    }).join('');

    return `
      <section class="ki-card" aria-label="Smart Insights">
        <div class="ki-head">
          <div class="ki-title-wrap">
            <span style="color:var(--teal);display:inline-flex;">${K.ico('sparkles', 'ic-sm')}</span>
            <span class="ki-title">${K.esc(K.L('ብልጥ ጠቋሚዎች (Smart Insights)', 'Smart Insights'))}</span>
          </div>
          <div style="display:flex;align-items:center;gap:6px;">
            <span class="ki-meta-pill">${K.esc(statusBadge)}</span>
            <button type="button" class="icon-btn sm" aria-label="${K.esc(K.L('የማሳወቂያ ቅንብር', 'Alert Governance'))}" onclick="KoraIntel.openGovernanceModal()">${K.ico('settings', 'ic-xs')}</button>
          </div>
        </div>

        <div class="ki-tabs" role="tablist">
          <button type="button" class="ki-tab ${activeTab === 'ALL' ? 'on' : ''}" onclick="KoraIntel.setTab('ALL')">${K.esc(K.L('ሁሉም', 'All'))} (${data.all.length})</button>
          <button type="button" class="ki-tab ${activeTab === 'RESTOCK' ? 'on' : ''}" onclick="KoraIntel.setTab('RESTOCK')">${K.esc(K.L('መጋዘን', 'Restock'))} (${data.restock.length})</button>
          ${(K.hasPerm('sellPrice') || K.hasPerm('banks')) ? `<button type="button" class="ki-tab ${activeTab === 'CREDIT_HEALTH' ? 'on' : ''}" onclick="KoraIntel.setTab('CREDIT_HEALTH')">${K.esc(K.L('ዱቤ ስጋት', 'Credit Risk'))} (${data.credit.length})</button>` : ''}
          <button type="button" class="ki-tab ${activeTab === 'RECOVERY' ? 'on' : ''}" onclick="KoraIntel.setTab('RECOVERY')">${K.esc(K.L('ቅርጫት / RFQ', 'Recovery'))} (${data.recovery.length})</button>
        </div>

        <div class="ki-list">
          ${rowsHtml || `<div class="muted-sm" style="text-align:center;padding:12px 6px;">✓ ${K.esc(K.L('ሁሉም ክምችት፣ ዱቤ እና የገበያ ፍላጎት በጥሩ ሁኔታ ላይ ናቸው።', 'All stock levels, credit accounts & market intents look healthy.'))}</div>`}
        </div>
      </section>`;
  }

  function openGovernanceModal() {
    const p = getPrefs();
    const boEntries = Object.entries(p.categoryBackoff || {});
    K.ui?.openModal(K.L('የብልጥ ማሳወቂያ ቁጥጥር (Anti-Spam)', 'Smart Retention Governance'), `
      <div class="sub-card">
        <div class="grid-2">
          <div>
            <label class="lbl">${K.esc(K.L('የቀን ከፍተኛ ገደብ', 'Daily Cap / User'))}</label>
            <select id="kiCap" class="sel sm">${[1, 2, 3, 4, 5].map((n) => `<option value="${n}" ${Number(p.dailyCap) === n ? 'selected' : ''}>${n} / ${K.L('ቀን', 'day')}</option>`).join('')}</select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('የጸጥታ ሰዓት (EAT)', 'Quiet Hours (EAT)'))}</label>
            <select id="kiQuiet" class="sel sm">
              <option value="21-7" ${p.quietStartHour === 21 && p.quietEndHour === 7 ? 'selected' : ''}>9:00 PM – 7:00 AM</option>
              <option value="22-6" ${p.quietStartHour === 22 && p.quietEndHour === 6 ? 'selected' : ''}>10:00 PM – 6:00 AM</option>
              <option value="0-0"  ${p.quietStartHour === p.quietEndHour ? 'selected' : ''}>${K.esc(K.L('ጠፍቷል', 'Off'))}</option>
            </select>
          </div>
        </div>
        ${boEntries.length ? `
          <div style="margin-top:8px;padding-top:8px;border-top:1px solid var(--border);">
            <span class="lbl">${K.esc(K.L('ራስ-ሰር የድግግሞሽ ቅነሳ (Adaptive Backoff)', 'Adaptive Fatigue Backoff'))}</span>
            ${boEntries.map(([cat, b]) => `<div class="muted-sm mono">• ${K.esc(cat)}: Level ${b.level || 0} (${b.ignores || 0} ignores · ${b.cooldownHrs || 24}h cooldown)</div>`).join('')}
          </div>` : ''}
      </div>`, `
      <button type="button" class="btn muted" onclick="KoraIntel.resetBackoffUI()">${K.esc(K.L('Backoff አጽዳ', 'Reset Backoff'))}</button>
      <button type="button" class="btn teal" onclick="KoraIntel.saveGovernanceUI()">${K.esc(K.t('save'))}</button>`);
  }

  const KoraIntel = {
    DEFAULT_PREFS,
    getPrefs, savePrefs, isQuietHours, getSentCountToday,
    canDispatchProactive, recordProactiveDispatch, recordFeedback,
    computePredictiveRestock, computeCreditHealthScores, computeHighIntentRecovery,
    collectSmartInsights, renderSmartInsightsCardHtml, openGovernanceModal,
    setTab(t) { activeTab = t || 'ALL'; K?.vib?.(10); K?.ui?.renderView?.(); },
    dismissInsight(key, cat) {
      const res = recordFeedback({ insightKey: key, category: cat, action: 'DISMISSED' });
      K?.vib?.(10);
      K?.ui?.renderView?.();
      if (res.backoff.level >= 1) {
        K?.ui?.toast?.(K.L(`የ${cat} ማሳወቂያ ድግግሞሽ በራስ-ሰር ቀንሷል (${res.backoff.cooldownHrs}ሰ)`, `${cat} frequency auto-reduced (${res.backoff.cooldownHrs}h)`));
      }
    },
    actOnInsight(key, cat, actionCmd) {
      recordFeedback({ insightKey: key, category: cat, action: 'ACTED' });
      if (actionCmd === 'PURCHASE') { global.KoraTrade?.openPurchaseModal?.(); return; }
      if (actionCmd === 'OPEN_CART') { K.ui?.switchMainTab?.('market'); K.ui?.switchSubTab?.('cart'); return; }
      if (actionCmd === 'OPEN_RFQS') { K.ui?.switchMainTab?.('market'); K.ui?.switchSubTab?.('rfqs'); return; }
      if (actionCmd.startsWith('CREDIT_REMIND:')) {
        const cid = actionCmd.slice('CREDIT_REMIND:'.length);
        if (global.KoraComm?.openCreditShare) global.KoraComm.openCreditShare(cid);
        else global.KoraTrade?.remindCreditParty?.(cid);
        return;
      }
      if (actionCmd.startsWith('APPLY_LIMIT:')) {
        const [, party, limStr] = actionCmd.split(':');
        const cust = (K.state.customers || []).find((c) => c.name === party);
        if (cust) {
          cust.creditLimit = Number(limStr || cust.creditLimit || 0);
          K.saveState();
          K.ui?.toast?.(`${party}: ${K.fmtMoney(cust.creditLimit)} ✓`, 'ok');
          K.ui?.renderView?.();
        }
      }
    },
    saveGovernanceUI() {
      const p = getPrefs();
      p.dailyCap = Math.max(1, Math.min(5, Number(document.getElementById('kiCap')?.value || 3)));
      const [s, e] = String(document.getElementById('kiQuiet')?.value || '21-7').split('-').map(Number);
      p.quietStartHour = s; p.quietEndHour = e;
      savePrefs(p);
      K.ui?.closeModal?.(); K.ui?.renderView?.();
      K.ui?.toast?.(K.t('savedOk'), 'ok');
    },
    resetBackoffUI() {
      const p = getPrefs();
      p.categoryBackoff = {};
      savePrefs(p);
      saveDeliveryLog([]);
      K.ui?.closeModal?.(); K.ui?.renderView?.();
      K.ui?.toast?.(K.L('የድግግሞሽ ታሪክ ጸድቷል ✓', 'Backoff history cleared ✓'), 'ok');
    }
  };

  if (K) K.intel = KoraIntel;
  global.KoraIntel = KoraIntel;
})(typeof window !== 'undefined' ? window : globalThis);
