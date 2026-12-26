// =============================================================================
// ኮራ ስቶክ (Kora Stock v54) — Smart Discovery, Bilingual Search & Ranking Engine
// (kora-discovery-engine.js)
// • Multi-Signal Configurable Ranking (30% Relevance/Affinity + 25% Stock/Trust +
//   20% Time-Decayed Velocity + 15% Price/Deal + 10% 72h Fair Cold-Start)
// • Bilingual Amharic <-> English Synonyms + Damerau-Levenshtein Fuzzy Search
// • Zero Dead-Ends Fallback + 1-Tap Custom RFQ Bridge
// • Role-Aware Carousels (Buyer: For You, Recently Viewed, FBT, Hot Deals; Broker: Earn Picks)
// • Debounced/Batched Behavioral Signal Tracker (zero UI jank, offline-safe)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;
  const SIGNALS_KEY = 'korastock_user_signals_v54';
  const METRICS_KEY = 'korastock_listing_metrics_v54';
  const WEIGHTS_KEY = 'korastock_ranking_weights_v54';

  const DEFAULT_WEIGHTS = {
    DEFAULT_BUYER: {
      wRelevance: 0.30,
      wStockTrust: 0.25,
      wEngagement: 0.20,
      wPriceDeal: 0.15,
      wColdStart: 0.10,
      decayHalfLifeDays: 7,
      coldStartHours: 72,
      oosMultiplier: 0.20
    },
    BROKER_HIGH_CONVERT: {
      wRelevance: 0.15,
      wStockTrust: 0.25,
      wEngagement: 0.30,
      wPriceDeal: 0.25,
      wColdStart: 0.05,
      decayHalfLifeDays: 5,
      coldStartHours: 72,
      oosMultiplier: 0.15
    }
  };

  const SIGNAL_WEIGHTS = {
    view: 1.0,
    search: 2.0,
    share: 3.5,
    cart: 4.0,
    rfq: 6.0,
    order: 10.0
  };

  // Bidirectional Amharic <-> English Industry Synonym Groups
  const SYNONYM_GROUPS = [
    ['angle', 'አንግል', 'angle iron', 'l-bar'],
    ['steel', 'iron', 'metal', 'ብረት', 'rebar', 'ፌሮ'],
    ['pipe', 'd-pipe', 'tube', 'ቱቦ', 'rhs', 'shs', 'hollow'],
    ['sheet', 'plate', 'ላሜራ', 'lamera'],
    ['flat', 'ጠፍጣፋ', 'flat bar'],
    ['ltz', '38 l', 'profile', 'ፕሮፋይል'],
    ['cement', 'ሲሚንቶ', 'siminto', 'opc', 'ppc'],
    ['carton', 'ካርቶን', 'box', 'pack'],
    ['piece', 'pcs', 'ፍሬ', 'unit'],
    ['oil', 'ዘይት', 'cooking oil'],
    ['sugar', 'ስኳር', 'sukar'],
    ['flour', 'ዱቄት', 'duket'],
    ['beverage', 'drink', 'መጠጥ', 'water', 'soda'],
    ['pharma', 'medicine', 'መድሀኒት', 'medical']
  ];

  const SYNONYM_MAP = (() => {
    const m = new Map();
    SYNONYM_GROUPS.forEach((grp) => {
      const lower = grp.map((x) => x.toLowerCase());
      lower.forEach((term) => {
        const existing = m.get(term) || new Set();
        lower.forEach((other) => { if (other !== term) existing.add(other); });
        m.set(term, existing);
      });
    });
    return m;
  })();

  let pendingBatch = [];
  let flushTimer = null;

  // ===========================================================================
  // 1. CONFIGURABLE WEIGHTS & STORAGE HELPERS
  // ===========================================================================
  function getWeights(profileKey = 'DEFAULT_BUYER') {
    const key = profileKey === 'BROKER_HIGH_CONVERT' ? 'BROKER_HIGH_CONVERT' : 'DEFAULT_BUYER';
    const saved = K?.readJson?.(WEIGHTS_KEY, null) || {};
    return { ...DEFAULT_WEIGHTS[key], ...(saved[key] || {}) };
  }

  function setWeights(profileKey, partial = {}) {
    const key = profileKey === 'BROKER_HIGH_CONVERT' ? 'BROKER_HIGH_CONVERT' : 'DEFAULT_BUYER';
    const next = { ...getWeights(key), ...partial };
    const sum = next.wRelevance + next.wStockTrust + next.wEngagement + next.wPriceDeal + next.wColdStart;
    if (Math.abs(sum - 1) > 0.01 && sum > 0) {
      next.wRelevance = +(next.wRelevance / sum).toFixed(4);
      next.wStockTrust = +(next.wStockTrust / sum).toFixed(4);
      next.wEngagement = +(next.wEngagement / sum).toFixed(4);
      next.wPriceDeal = +(next.wPriceDeal / sum).toFixed(4);
      next.wColdStart = +(1 - (next.wRelevance + next.wStockTrust + next.wEngagement + next.wPriceDeal)).toFixed(4);
    }
    const all = K?.readJson?.(WEIGHTS_KEY, {}) || {};
    all[key] = next;
    K?.writeJson?.(WEIGHTS_KEY, all);
    return next;
  }

  function readSignalStore() {
    const def = { recentViews: [], catAffinity: {}, recentSearches: [], signals: [] };
    const raw = K?.readJson?.(SIGNALS_KEY, null);
    return raw && typeof raw === 'object' ? { ...def, ...raw } : def;
  }

  function writeSignalStore(obj) {
    K?.writeJson?.(SIGNALS_KEY, obj);
  }

  function readMetricsStore() {
    const raw = K?.readJson?.(METRICS_KEY, null);
    return raw && typeof raw === 'object' ? raw : {};
  }

  function writeMetricsStore(obj) {
    K?.writeJson?.(METRICS_KEY, obj);
  }

  // ===========================================================================
  // 2. LIGHTWEIGHT DEBOUNCED / BATCHED BEHAVIORAL TRACKER
  // ===========================================================================
  function timeDecayFactor(ageMs, halfLifeDays = 7) {
    const days = Math.max(0, Number(ageMs || 0) / 86400000);
    return Math.exp((-Math.LN2 * days) / Math.max(0.5, Number(halfLifeDays || 7)));
  }

  function trackSignal({ signalType = 'view', listingId = '', category = '', queryText = '' } = {}) {
    const type = String(signalType || 'view').toLowerCase();
    if (!SIGNAL_WEIGHTS[type]) return false;

    const now = Date.now();
    const wt = SIGNAL_WEIGHTS[type];
    const lid = String(listingId || '').trim();
    const cat = String(category || '').trim();
    const q = String(queryText || '').trim();

    // 1. Update local personal profile in O(1)
    const store = readSignalStore();
    if (cat) {
      const prev = store.catAffinity[cat] || { score: 0, ts: now };
      const decayed = prev.score * timeDecayFactor(now - (prev.ts || now), 14);
      store.catAffinity[cat] = { score: +(decayed + wt).toFixed(3), ts: now };
    }
    if (type === 'view' && lid) {
      store.recentViews = [lid, ...store.recentViews.filter((x) => x !== lid)].slice(0, 20);
    }
    if (type === 'search' && q.length >= 2) {
      store.recentSearches = [q, ...store.recentSearches.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, 12);
    }
    store.signals.unshift({ type, lid, cat, q, wt, ts: now });
    if (store.signals.length > 200) store.signals.length = 200;
    writeSignalStore(store);

    // 2. Update local listing engagement velocity with exponential time-decay
    if (lid) {
      const metrics = readMetricsStore();
      const m = metrics[lid] || { views: 0, carts: 0, rfqs: 0, shares: 0, orders: 0, velocity: 0, lastTs: now };
      const halfLife = getWeights('DEFAULT_BUYER').decayHalfLifeDays;
      m.velocity = +(m.velocity * timeDecayFactor(now - (m.lastTs || now), halfLife) + wt).toFixed(4);
      if (type === 'view') m.views++;
      else if (type === 'cart') m.carts++;
      else if (type === 'rfq') m.rfqs++;
      else if (type === 'share') m.shares++;
      else if (type === 'order') m.orders++;
      m.lastTs = now;
      metrics[lid] = m;
      writeMetricsStore(metrics);
    }

    // 3. Buffer for debounced cloud batch flush (zero UI frame blocking)
    pendingBatch.push({
      signal_type: type,
      listing_id: K?.isUuid?.(lid) ? lid : null,
      category: cat,
      query_text: q
    });
    if (pendingBatch.length >= 12) {
      flushSignalBatch();
    } else if (!flushTimer && typeof setTimeout === 'function') {
      flushTimer = setTimeout(() => { flushTimer = null; flushSignalBatch(); }, 4000);
    }
    return true;
  }

  async function flushSignalBatch() {
    if (!pendingBatch.length) return { ok: true, flushed: 0 };
    const batch = pendingBatch.splice(0, 50);
    const token = K?.api?.getToken?.();
    if (!token || !navigator?.onLine || !K?.api?.callRpc) {
      return { ok: true, flushed: 0, localOnly: batch.length };
    }
    try {
      const res = await K.api.callRpc('rpc_ingest_user_signals_batch', {
        p_token: token,
        p_events: batch
      });
      return { ok: Boolean(res?.success), flushed: res?.ingested || batch.length };
    } catch {
      return { ok: false, flushed: 0 };
    }
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && pendingBatch.length) flushSignalBatch();
    });
  }

  // ===========================================================================
  // 3. BILINGUAL FUZZY SEARCH + SYNONYMS (AMHARIC + ENGLISH)
  // ===========================================================================
  function damerauLevenshtein(a, b, maxDist = 2) {
    const la = a.length, lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (la === 0) return lb;
    if (lb === 0) return la;
    let prev2 = new Array(lb + 1).fill(0);
    let prev = new Array(lb + 1);
    let curr = new Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;
    for (let i = 1; i <= la; i++) {
      curr[0] = i;
      let rowMin = i;
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= lb; j++) {
        const cb = b.charCodeAt(j - 1);
        const cost = ca === cb ? 0 : 1;
        let val = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        if (i > 1 && j > 1 && ca === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === cb) {
          val = Math.min(val, prev2[j - 2] + 1);
        }
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      const tmp = prev2; prev2 = prev; prev = curr; curr = tmp;
    }
    return prev[lb];
  }

  function expandTokenSynonyms(token) {
    const t = String(token || '').trim().toLowerCase();
    if (!t) return [];
    const out = new Set([t]);
    const direct = SYNONYM_MAP.get(t);
    if (direct) direct.forEach((s) => out.add(s));
    return Array.from(out);
  }

  function bilingualRelevanceScore(query, haystack) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return 1.0;
    const h = String(haystack || '').toLowerCase();
    if (!h) return 0;
    if (h.includes(q)) return h.startsWith(q) ? 1.0 : 0.92;

    const qTokens = q.split(/[\s\-_/×,]+/).filter(Boolean);
    const hTokens = h.split(/[\s\-_/×,·]+/).filter(Boolean);
    if (!qTokens.length) return 1.0;

    let sumScore = 0;
    for (const qt of qTokens) {
      const variants = expandTokenSynonyms(qt);
      let best = 0;
      for (const v of variants) {
        const isSyn = v !== qt;
        const mult = isSyn ? 0.90 : 1.0;
        if (h.includes(v)) {
          best = Math.max(best, 0.92 * mult);
          if (!isSyn) break;
          continue;
        }
        const maxErr = v.length >= 5 ? 2 : (v.length >= 3 ? 1 : 0);
        for (const ht of hTokens) {
          if (ht === v) { best = Math.max(best, 1.0 * mult); break; }
          if (ht.startsWith(v) || ht.includes(v)) { best = Math.max(best, 0.86 * mult); continue; }
          if (maxErr > 0) {
            const d = damerauLevenshtein(v, ht, maxErr);
            if (d <= maxErr) best = Math.max(best, (d === 1 ? 0.74 : 0.58) * mult);
          }
        }
      }
      if (best === 0) return 0;
      sumScore += best;
    }
    return +(sumScore / qTokens.length).toFixed(4);
  }

  // ===========================================================================
  // 4. MULTI-SIGNAL RANKING ENGINE (30% + 25% + 20% + 15% + 10%)
  // ===========================================================================
  function computeCategoryAvgPrices(items) {
    const sums = new Map();
    const cnts = new Map();
    (items || []).forEach((it) => {
      const cat = String(it.category || '-').trim();
      const pr = Number(it.basePrice || 0);
      if (pr > 0) {
        sums.set(cat, (sums.get(cat) || 0) + pr);
        cnts.set(cat, (cnts.get(cat) || 0) + 1);
      }
    });
    const avg = new Map();
    sums.forEach((s, cat) => avg.set(cat, s / (cnts.get(cat) || 1)));
    return avg;
  }

  function scoreListing(item, ctx) {
    const { query, weights, catAvgMap, signalStore, metricsStore, maxAffinity, nowMs } = ctx;
    const cat = String(item.category || '-').trim();

    // 1. Relevance & Personal Affinity (30%)
    const rawAff = signalStore.catAffinity?.[cat];
    const decayedAff = rawAff ? rawAff.score * timeDecayFactor(nowMs - (rawAff.ts || nowMs), 14) : 0;
    const normAff = maxAffinity > 0 ? Math.min(1, decayedAff / maxAffinity) : 0;
    const queryRel = query ? bilingualRelevanceScore(query, item._searchText || `${item.title} ${cat} ${item.seller}`) : 0;
    const sRelevance = query
      ? Math.min(1, queryRel * 0.80 + normAff * 0.20)
      : (decayedAff > 0 ? Math.min(1, 0.25 + normAff * 0.75) : 0.35);

    // 2. Stock & Trust Health (25%)
    const qty = Number(item.stockStatus?.qty ?? item.stock ?? 0);
    const inStockPart = qty > 15 ? 0.55 : (qty > 0 ? 0.38 : 0.04);
    const onTimeRate = Math.max(0, Math.min(100, Number(item.trust?.onTimeRate ?? 96))) / 100;
    const escrowPart = item.trust?.tradeAssurance !== false ? 0.20 : 0.05;
    const sStockTrust = Math.min(1, inStockPart + onTimeRate * 0.25 + escrowPart);

    // 3. Engagement Velocity with Time-Decay (20%)
    const m = metricsStore[item.id] || null;
    const decayedVel = m ? m.velocity * timeDecayFactor(nowMs - (m.lastTs || nowMs), weights.decayHalfLifeDays) : 0;
    const sEngagement = Math.min(1, Math.log(1 + Math.max(0, decayedVel)) / Math.log(51));

    // 4. Price & Deal Appeal (15%) — Tiered bulk discount + below category average
    const baseP = Number(item.basePrice || 0);
    const bestTierP = (item.tiers || []).reduce((mn, t) => Math.min(mn, Number(t.unitPrice || Infinity)), Infinity);
    let tierBonus = 0.10;
    if (baseP > 0 && bestTierP < baseP) {
      tierBonus = Math.min(0.60, ((baseP - bestTierP) / baseP) * 2.6);
    }
    const avgP = catAvgMap.get(cat) || 0;
    let marketPriceBonus = 0.10;
    if (avgP > 0 && baseP > 0 && baseP <= avgP) {
      marketPriceBonus = Math.min(0.40, ((avgP - baseP) / avgP) * 1.2 + 0.15);
    }
    const sPriceDeal = Math.min(1, tierBonus + marketPriceBonus);

    // 5. Fair Cold-Start Boost (10%) — First 72 hours linear exploration boost
    const createdAt = Number(item.createdAt || item.updatedAt || 0);
    let sColdStart = 0;
    if (createdAt > 0 && weights.coldStartHours > 0) {
      const ageHrs = Math.max(0, (nowMs - createdAt) / 3600000);
      if (ageHrs <= weights.coldStartHours) {
        sColdStart = Math.max(0, 1 - ageHrs / weights.coldStartHours);
      }
    }

    // Weighted Composite + Out-of-Stock Demotion Multiplier
    const rawScore =
      sRelevance * weights.wRelevance +
      sStockTrust * weights.wStockTrust +
      sEngagement * weights.wEngagement +
      sPriceDeal * weights.wPriceDeal +
      sColdStart * weights.wColdStart;

    const oosMult = qty <= 0 ? weights.oosMultiplier : 1.0;
    const finalScore = +((rawScore * oosMult) * 100).toFixed(2);

    return {
      queryRel,
      finalScore,
      breakdown: {
        relevance: +sRelevance.toFixed(3),
        stockTrust: +sStockTrust.toFixed(3),
        engagement: +sEngagement.toFixed(3),
        priceDeal: +sPriceDeal.toFixed(3),
        coldStart: +sColdStart.toFixed(3)
      }
    };
  }

  function rankListings(items, { query = '', roleMode = 'BUYER', nowMs = Date.now(), weightsOverride = null } = {}) {
    const list = Array.isArray(items) ? items : [];
    const profileKey = roleMode === 'BROKER' ? 'BROKER_HIGH_CONVERT' : 'DEFAULT_BUYER';
    const weights = weightsOverride ? { ...getWeights(profileKey), ...weightsOverride } : getWeights(profileKey);
    const signalStore = readSignalStore();
    const metricsStore = readMetricsStore();
    const catAvgMap = computeCategoryAvgPrices(list);

    let maxAffinity = 0;
    Object.values(signalStore.catAffinity || {}).forEach((rec) => {
      const v = Number(rec?.score || 0) * timeDecayFactor(nowMs - (rec?.ts || nowMs), 14);
      if (v > maxAffinity) maxAffinity = v;
    });

    const q = String(query || '').trim();
    const ctx = { query: q, weights, catAvgMap, signalStore, metricsStore, maxAffinity, nowMs };
    const matched = [];
    const allScored = [];

    for (const item of list) {
      const sc = scoreListing(item, ctx);
      const decorated = { ...item, _score: sc.finalScore, _queryRel: sc.queryRel, _rankBreakdown: sc.breakdown };
      allScored.push(decorated);
      if (!q || sc.queryRel > 0) matched.push(decorated);
    }

    matched.sort((a, b) => (b._score - a._score) || (Number(b.stockStatus?.qty || 0) - Number(a.stockStatus?.qty || 0)));

    // Zero Dead-Ends: When search yields 0 exact/synonym/fuzzy matches, surface closest fallback items!
    let isFallback = false;
    let fallbackItems = [];
    if (q && matched.length === 0 && allScored.length > 0) {
      isFallback = true;
      const qTokens = q.toLowerCase().split(/[\s\-_/×,]+/).filter(Boolean);
      fallbackItems = allScored
        .map((it) => {
          const hay = String(it._searchText || it.title || '').toLowerCase();
          let charSim = 0;
          for (const qt of qTokens) {
            if (qt.length >= 2 && hay.includes(qt.slice(0, 2))) charSim += 15;
          }
          return { ...it, _fbScore: charSim + it._score };
        })
        .sort((a, b) => b._fbScore - a._fbScore)
        .slice(0, 6);
    }

    return {
      items: matched,
      isFallback,
      fallbackItems,
      suggestRfq: isFallback,
      profileKey
    };
  }

  // ===========================================================================
  // 5. ROLE-AWARE SMART CAROUSELS (BUYER + BROKER)
  // ===========================================================================
  function getFrequentlyBoughtTogether(anchorItem, allItems, limit = 6) {
    if (!anchorItem || !Array.isArray(allItems)) return [];
    const coCounts = new Map();
    const orders = K?.state?.mktSubOrders || [];

    // Mine local co-occurrences from marketplace sub-orders
    orders.forEach((sub) => {
      const ids = (sub.lines || []).map((l) => String(l.listingId || l.itemId || '')).filter(Boolean);
      const hasAnchor = ids.some((id) => id === String(anchorItem.id) || id === String(anchorItem.itemId));
      if (hasAnchor) {
        ids.forEach((id) => {
          if (id !== String(anchorItem.id) && id !== String(anchorItem.itemId)) {
            coCounts.set(id, (coCounts.get(id) || 0) + 1);
          }
        });
      }
    });

    const candidates = allItems
      .filter((x) => !K?.sameId?.(x.id, anchorItem.id) && Number(x.stockStatus?.qty ?? x.stock ?? 0) > 0)
      .map((x) => {
        const co = (coCounts.get(String(x.id)) || 0) + (x.itemId ? (coCounts.get(String(x.itemId)) || 0) : 0);
        const sameCat = x.category && x.category === anchorItem.category ? 1 : 0;
        const sameSeller = x.seller && x.seller === anchorItem.seller ? 0.5 : 0;
        return { ...x, _fbtScore: co * 10 + sameCat * 3 + sameSeller };
      })
      .filter((x) => x._fbtScore > 0)
      .sort((a, b) => b._fbtScore - a._fbtScore);

    return candidates.slice(0, limit);
  }

  function getCarousels(allItems, { roleMode = 'BUYER', anchorItem = null } = {}) {
    const items = Array.isArray(allItems) ? allItems : [];
    const signalStore = readSignalStore();
    const metricsStore = readMetricsStore();

    // 1. For You (Top multi-signal personalized picks)
    const forYou = rankListings(items, { roleMode: 'BUYER' }).items.slice(0, 8);

    // 2. Recently Viewed
    const byId = new Map(items.map((x) => [String(x.id), x]));
    const recentlyViewed = (signalStore.recentViews || [])
      .map((id) => byId.get(String(id)))
      .filter(Boolean)
      .slice(0, 8);

    // 3. Hot Wholesale Deals (Largest bulk tier discount %)
    const hotWholesaleDeals = items
      .map((x) => {
        const baseP = Number(x.basePrice || 0);
        const bestP = (x.tiers || []).reduce((mn, t) => Math.min(mn, Number(t.unitPrice || Infinity)), Infinity);
        const discPct = baseP > 0 && bestP < baseP ? +(((baseP - bestP) / baseP) * 100).toFixed(1) : 0;
        return { ...x, _discountPct: discPct, _bestBulkPrice: bestP };
      })
      .filter((x) => x._discountPct > 0 && Number(x.stockStatus?.qty ?? x.stock ?? 0) > 0)
      .sort((a, b) => b._discountPct - a._discountPct)
      .slice(0, 8);

    // 4. Frequently Bought Together (for PDP or anchored item)
    const frequentlyBoughtTogether = anchorItem ? getFrequentlyBoughtTogether(anchorItem, items, 6) : [];

    // 5. Broker High-Convert Earn Picks (Commission × Velocity × In-Stock)
    const highConvertEarnPicks = items
      .filter((x) => x.allowBrokers && Number(x.commissionValue || 0) > 0)
      .map((x) => {
        const baseP = Number(x.basePrice || 0);
        const estComm = x.commissionType === 'FIXED_UNIT'
          ? Number(x.commissionValue || 0)
          : (baseP * Number(x.commissionValue || 0)) / 100;
        const vel = Number(metricsStore[x.id]?.velocity || 0);
        const inStock = Number(x.stockStatus?.qty ?? x.stock ?? 0) > 0 ? 1 : 0.15;
        const earnScore = +(estComm * (1 + Math.log(1 + vel)) * inStock).toFixed(2);
        return { ...x, _earnScore: earnScore, _estUnitComm: +estComm.toFixed(2) };
      })
      .sort((a, b) => b._earnScore - a._earnScore)
      .slice(0, 8);

    return {
      roleMode,
      forYou,
      recentlyViewed,
      frequentlyBoughtTogether,
      hotWholesaleDeals,
      highConvertEarnPicks
    };
  }

  const KoraDiscovery = {
    DEFAULT_WEIGHTS,
    SIGNAL_WEIGHTS,
    SYNONYM_GROUPS,
    getWeights,
    setWeights,
    trackSignal,
    flushSignalBatch,
    expandTokenSynonyms,
    bilingualRelevanceScore,
    rankListings,
    getFrequentlyBoughtTogether,
    getCarousels,
    getPendingBatchCount() { return pendingBatch.length; }
  };

  if (K) K.discovery = KoraDiscovery;
  global.KoraDiscovery = KoraDiscovery;
})(typeof window !== 'undefined' ? window : globalThis);
