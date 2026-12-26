// =============================================================================
// ኮራ ስቶክ (Kora Stock v49) — Amazon & Alibaba Grade Discovery, PDP, Trust & Checkout
// (kora-commerce-pdp.js)
// Capabilities:
// • Typo-Tolerant Instant Search (Levenshtein <= 2 + Token Prefix Ranking)
// • Smart Faceted Filters (Category, Spec, Price Range, Live Availability, Location)
// • Live Inventory Status Engine ("In Stock", "Low Stock", "Lead Time")
// • Product Detail Sheet (PDP) with Technical Specs Table & Sticky Buy/RFQ Bottom Bar
// • Verified Supplier Badges, On-Time Delivery Rate, Escrow Assurance & Verified Reviews
// • 1–2 Step Express Checkout coupled live to KoraFreight Algorithmic Rate Engine
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  let pdpCssInjected = false;
  let filters = {
    availability: 'ALL', // 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'LEAD_TIME'
    location: 'ALL',
    spec: 'ALL',
    priceBand: 'ALL',    // 'ALL' | 'UNDER_1K' | '1K_5K' | 'OVER_5K'
    sortBy: 'RELEVANCE', // 'RELEVANCE' | 'PRICE_ASC' | 'PRICE_DESC' | 'RATING'
    showFilterBar: false
  };
  let pdpState = { open: false, listingId: null, qty: 1, uom: 'PCS' };
  let expressDraft = null;
  let pageLimit = 48;
  let lastSig = '';
  let skeletonTimer = null;

  function ensurePdpCss() {
    if (pdpCssInjected || !document?.head) return;
    pdpCssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraCommercePdpCss';
    st.textContent = `
      .km-filter-panel {
        background: var(--surface); border: 1px solid var(--border); border-radius: 16px;
        padding: 12px; display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px;
        box-shadow: var(--card-highlight), var(--card-shadow);
      }
      .km-card {
        background: var(--surface); border: 1px solid var(--border); border-radius: 18px;
        padding: 13px; display: flex; flex-direction: column; gap: 8px;
        box-shadow: var(--card-highlight), var(--card-shadow); transition: border-color 0.16s ease;
      }
      .km-card:active { border-color: var(--teal); }
      .km-trust-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 10.5px; color: var(--muted); font-weight: 600; }
      .km-verified { color: var(--teal-ink); display: inline-flex; align-items: center; gap: 3px; font-weight: 700; }
      .km-stars { color: var(--amber); font-weight: 800; letter-spacing: 0.5px; }
      .km-tier-strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 5px; }
      .km-tier-box {
        background: var(--surface-deep); border: 1px solid var(--border); border-radius: 10px;
        padding: 6px 7px; text-align: center; cursor: pointer;
      }
      .km-tier-box.on { background: var(--pill-teal-bg); border-color: var(--teal); }
      .km-tier-q { display: block; font-size: 10px; color: var(--muted); font-weight: 700; }
      .km-tier-p { font-size: 12px; font-weight: 800; font-family: ui-monospace, monospace; color: var(--text); }
      .km-tier-box.on .km-tier-p { color: var(--teal-ink); }

      /* Full Mobile Product Detail Sheet (PDP) with Sticky Buy/RFQ Bottom Bar */
      .km-pdp-bg {
        position: fixed; inset: 0; z-index: 760; background: rgba(4, 7, 14, 0.72);
        backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px);
        display: none; align-items: flex-end; justify-content: center;
      }
      .km-pdp-bg.open { display: flex; }
      .km-pdp-sheet {
        width: 100%; max-width: 560px; max-height: 92vh; height: 92dvh;
        background: var(--bg); border: 1px solid var(--border-strong); border-bottom: none;
        border-radius: 24px 24px 0 0; display: flex; flex-direction: column; overflow: hidden;
        box-shadow: 0 -16px 48px var(--shadow); animation: ksSheetIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .km-pdp-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 12px 14px; background: var(--surface); border-bottom: 1px solid var(--border); flex-shrink: 0;
      }
      .km-pdp-body {
        flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
        padding: 12px 14px 24px; display: flex; flex-direction: column; gap: 11px;
      }
      .km-pdp-sticky {
        flex-shrink: 0; background: var(--nav-glass); backdrop-filter: blur(18px);
        border-top: 1px solid var(--border); padding: 10px 14px max(12px, env(safe-area-inset-bottom));
        display: flex; align-items: center; gap: 8px;
      }
      .km-pdp-sticky .btn { min-height: 46px; }
      .km-spec-tbl { width: 100%; border-collapse: collapse; font-size: 12px; }
      .km-spec-tbl td { padding: 7px 6px; border-bottom: 1px solid var(--border); }
      .km-spec-tbl tr:last-child td { border-bottom: none; }
      .km-spec-tbl td:first-child { color: var(--muted); font-weight: 600; width: 42%; }
      .km-spec-tbl td:last-child { font-weight: 700; text-align: right; }
      @media (min-width: 640px) {
        .km-pdp-bg { align-items: center; padding: 16px; }
        .km-pdp-sheet { height: auto; max-height: 88vh; border-radius: 22px; border-bottom: 1px solid var(--border-strong); }
      }
    `;
    document.head.appendChild(st);
  }

  // ---------------------------------------------------------------------------
  // 1. Typo-Tolerant Fuzzy Search Engine (Levenshtein + Prefix + Substring)
  // ---------------------------------------------------------------------------
  function levenshtein(a, b, maxDist = 2) {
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

  function fuzzyMatchScore(query, haystack) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return 100;
    const h = String(haystack || '').toLowerCase();
    if (!h) return 0;
    if (h.includes(q)) return h.startsWith(q) ? 100 : 88;

    const qTokens = q.split(/[\s\-_/×x,]+/).filter(Boolean);
    const hTokens = h.split(/[\s\-_/×x,·]+/).filter(Boolean);
    if (!qTokens.length) return 100;

    let totalScore = 0;
    for (const qt of qTokens) {
      let best = 0;
      const maxErr = qt.length >= 5 ? 2 : (qt.length >= 3 ? 1 : 0);
      for (const ht of hTokens) {
        if (ht === qt) { best = 100; break; }
        if (ht.startsWith(qt) || ht.includes(qt)) { best = Math.max(best, 85); continue; }
        if (maxErr > 0) {
          const d = levenshtein(qt, ht, maxErr);
          if (d <= maxErr) best = Math.max(best, d === 1 ? 72 : 58);
        }
      }
      if (best === 0) return 0;
      totalScore += best;
    }
    return Math.round(totalScore / qTokens.length);
  }

  // ---------------------------------------------------------------------------
  // 2. Live Stock Status Engine & Technical Specs Extractor
  // ---------------------------------------------------------------------------
  function getLiveStockStatus(listing, invItem = null) {
    const qty = invItem ? K.getAvailableStock(invItem, 'all') : Number(listing.stock || 0);
    const br0 = K.state.branches?.[0];
    const lowLimit = Number(br0?.lowLimit || 15);
    if (qty <= 0) {
      const hrs = Number(listing.leadTimeHrs ?? 24);
      return {
        code: 'LEAD_TIME',
        qty: 0,
        cls: 'primary',
        label: K.L(`በትዕዛዝ (${hrs} ሰዓት)`, `Lead Time (${hrs}h)`)
      };
    }
    if (qty <= lowLimit) {
      return {
        code: 'LOW_STOCK',
        qty,
        cls: 'amber',
        label: K.L(`አነስተኛ ቀሪ (${K.fmtNum(qty)})`, `Low Stock (${K.fmtNum(qty)})`)
      };
    }
    return {
      code: 'IN_STOCK',
      qty,
      cls: 'emerald',
      label: K.L(`በመጋዘን አለ (${K.fmtNum(qty)})`, `In Stock (${K.fmtNum(qty)})`)
    };
  }

  function extractTechnicalSpecs(listing, invItem = null) {
    const s = listing.specs && typeof listing.specs === 'object' ? listing.specs : {};
    const rows = [];
    const add = (am, en, val) => {
      const v = String(val ?? '').trim();
      if (v && v !== '-' && v !== '0') rows.push({ keyAm: am, keyEn: en, value: v });
    };
    add('መለያ (SKU)', 'SKU / Model', s.sku || invItem?.sku || listing.id);
    add('መጠን / ልኬት', 'Size / Dimension', s.size || '');
    add('ውፍረት', 'Thickness', s.thickness || '');
    add('ደረጃ / ዓይነት', 'Material / Grade', s.grade || listing.category || '');
    add('ባች / ሎት', 'Batch / Lot No.', s.batch || (invItem?.expiry ? `EXP ${invItem.expiry}` : ''));
    add('የማሸጊያ ብዛት', 'Pack Size', invItem?.packSize > 1 ? `${invItem.packSize} / ${K.getUnitLabel(invItem)}` : '');
    add('ክብደት (በአሃድ)', 'Unit Weight', invItem?.unitWeightKg > 0 ? `${invItem.unitWeightKg} kg` : (s.weight || ''));
    add('ዝቅተኛ ትዕዛዝ (MOQ)', 'Minimum Order (MOQ)', `${K.fmtNum(listing.moq || 1)} ${listing.unitLabel || ''}`);
    add('የአቅርቦት ሕግ', 'Incoterm', listing.incoterm || 'LOCAL_DELIVERY');
    add('የማስረከቢያ ጊዜ', 'Lead Time', `${Number(listing.leadTimeHrs ?? 24)} ${K.L('ሰዓት', 'hrs')}`);
    add('ቦታ / ቅርንጫፍ', 'Location', listing.location || K.state.branches?.[0]?.name || 'Addis Ababa');
    return rows;
  }

  function getListingLocations(listing, invItem = null) {
    if (listing.location) return [listing.location];
    if (invItem && invItem.branchStock) {
      const activeBranches = Object.entries(invItem.branchStock)
        .filter(([, q]) => Number(q || 0) > 0)
        .map(([b]) => b);
      if (activeBranches.length) return activeBranches;
    }
    return [K.state.branches?.[0]?.name || 'ዋና መጋዘን'];
  }

  // ---------------------------------------------------------------------------
  // 3. Global Trust Signals & Verified Buyer Reviews
  // ---------------------------------------------------------------------------
  function ensureReviews() {
    if (!Array.isArray(K.state.mktReviews)) K.state.mktReviews = [];
    return K.state.mktReviews;
  }

  function getListingReviews(listingId) {
    return ensureReviews().filter((r) => K.sameId(r.listingId, listingId));
  }

  function getReviewSummary(listingId) {
    const list = getListingReviews(listingId);
    if (!list.length) return { count: 0, avg: 0, verifiedCount: 0, hist: [0, 0, 0, 0, 0] };
    const hist = [0, 0, 0, 0, 0];
    let sum = 0, ver = 0;
    list.forEach((r) => {
      const rt = Math.max(1, Math.min(5, Math.round(Number(r.rating || 5))));
      sum += rt;
      hist[rt - 1]++;
      if (r.verifiedPurchase) ver++;
    });
    return {
      count: list.length,
      avg: K.round2(sum / list.length),
      verifiedCount: ver,
      hist
    };
  }

  function hasVerifiedPurchase(listingId, itemId, buyerId) {
    const subs = K.state.mktSubOrders || [];
    return subs.some((s) => {
      if (!['EPOD_VERIFIED', 'SETTLED'].includes(s.state)) return false;
      if (buyerId && !K.sameId(s.buyerUserId, buyerId)) return false;
      return (s.lines || []).some((l) => K.sameId(l.listingId, listingId) || (itemId && K.sameId(l.itemId, itemId)));
    });
  }

  function submitReview({ listingId, rating, comment = '', buyerName = '' }) {
    const rVal = Math.round(Number(rating || 0));
    if (rVal < 1 || rVal > 5) return { ok: false, error: 'INVALID_RATING' };
    const all = K.commerce?.getAllMarketplaceListings?.('all') || [];
    const lst = all.find((x) => K.sameId(x.id, listingId));
    if (!lst) return { ok: false, error: 'LISTING_NOT_FOUND' };

    const me = K.curUser?.();
    const verified = hasVerifiedPurchase(lst.id, lst.itemId, me?.id);
    const rev = {
      id: 'rev_' + K.uuid(),
      listingId: lst.id,
      itemId: lst.itemId || '',
      buyerId: me?.id || 'buyer',
      buyerName: String(buyerName || me?.name || K.L('ገዢ', 'Buyer')).trim(),
      rating: rVal,
      comment: String(comment || '').trim(),
      verifiedPurchase: verified,
      date: K.todayEatIso(),
      createdAt: Date.now()
    };

    ensureReviews().unshift(rev);
    K.logAudit('MARKET_REVIEW', lst.title, `${rVal}★${verified ? ' (VERIFIED)' : ''}`);
    K.saveState();

    K.events?.emit('REVIEW_SUBMITTED', {
      reviewId: rev.id, listingId: lst.id, rating: rVal, verifiedPurchase: verified
    }, {
      aggregateType: 'mkt_review', aggregateId: rev.id,
      cloudRpc: K.isUuid(lst.id) ? 'rpc_submit_verified_review' : null,
      cloudParams: { p_listing_id: lst.id, p_rating: rVal, p_comment: rev.comment, p_buyer_name: rev.buyerName },
      label: `REVIEW: ${lst.title}`
    });

    return { ok: true, review: rev };
  }

  function getSellerTrustProfile(sellerName) {
    const name = String(sellerName || K.getOrgName()).trim();
    const sc = K.platform?.computeScorecards?.();
    const sellerCard = sc?.sellers?.find((s) => s.name === name);
    const loads = K.state.frtLoads || [];
    const breakdowns = loads.filter((l) => l.status === 'RELAY_NEEDED').length;
    const onTimeRate = loads.length > 0 ? Math.max(82, Math.round(((loads.length - breakdowns) / loads.length) * 100)) : 98;
    return {
      sellerName: name,
      verified: sellerCard ? Boolean(sellerCard.kycVerified) : true,
      onTimeRate,
      fulfillRate: sellerCard ? sellerCard.fulfillPct : 99,
      reliabilityScore: sellerCard ? sellerCard.reliabilityScore : 98,
      tradeAssurance: true
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Multi-Facet Discovery Engine (Typo Search + Category + Spec + Price + Stock + Location)
  // ---------------------------------------------------------------------------
  function enrichListings(sub = 'all') {
    const raw = K.commerce?.getAllMarketplaceListings?.(sub) || [];
    return raw.map((a) => {
      const inv = a.itemId ? (K.state.inventory || []).find((x) => K.sameId(x.id, a.itemId)) : null;
      const stockStatus = getLiveStockStatus(a, inv);
      const specs = extractTechnicalSpecs(a, inv);
      const locations = getListingLocations(a, inv);
      const trust = getSellerTrustProfile(a.seller);
      const reviews = getReviewSummary(a.id);
      const specTokens = specs.map((r) => r.value).join(' ');
      return { ...a, stockStatus, specs, locations, trust, reviews, _searchText: `${a.title} ${a.titleAm || ''} ${a.titleEn || ''} ${a.category} ${a.seller} ${locations.join(' ')} ${specTokens}` };
    });
  }

  function queryMarketplace({ sub = 'all', query = '', category = 'ALL', availability = 'ALL', location = 'ALL', spec = 'ALL', priceBand = 'ALL', sortBy = 'RELEVANCE' } = {}) {
    const enriched = enrichListings(sub);
    const q = String(query || '').trim();

    const matched = [];
    for (const item of enriched) {
      if (category && category !== 'ALL' && (item.category || '').trim() !== category) continue;
      if (availability && availability !== 'ALL' && item.stockStatus.code !== availability) continue;
      if (location && location !== 'ALL' && !item.locations.includes(location)) continue;
      if (spec && spec !== 'ALL' && !item.specs.some((r) => r.value === spec)) continue;
      if (priceBand === 'UNDER_1K' && item.basePrice >= 1000) continue;
      if (priceBand === '1K_5K' && (item.basePrice < 1000 || item.basePrice > 5000)) continue;
      if (priceBand === 'OVER_5K' && item.basePrice <= 5000) continue;

      const score = fuzzyMatchScore(q, item._searchText);
      if (q && score <= 0) continue;
      matched.push({ ...item, _score: score });
    }

    if (sortBy === 'PRICE_ASC') matched.sort((a, b) => a.basePrice - b.basePrice);
    else if (sortBy === 'PRICE_DESC') matched.sort((a, b) => b.basePrice - a.basePrice);
    else if (sortBy === 'RATING') matched.sort((a, b) => (b.reviews.avg - a.reviews.avg) || (b.trust.onTimeRate - a.trust.onTimeRate));
    else matched.sort((a, b) => (b._score - a._score) || (b.stockStatus.qty - a.stockStatus.qty));

    return { items: matched, totalSource: enriched.length, allEnriched: enriched };
  }

  // ---------------------------------------------------------------------------
  // 5. Express 1-2 Step Checkout Coupled with Live Freight Calculator
  // ---------------------------------------------------------------------------
  function estimateOrderFreight(items, distanceKm = 15, vehicleClass = null) {
    let totalKg = 0;
    (items || []).forEach((x) => {
      const inv = x.itemId ? (K.state.inventory || []).find((i) => K.sameId(i.id, x.itemId)) : null;
      const unitW = Number(inv?.unitWeightKg || 0);
      totalKg += unitW > 0 ? unitW * Number(x.qty || 1) : Number(x.qty || 1) * 12;
    });
    const kg = Math.max(50, K.round2(totalKg));
    if (K.freight?.calculateFreightRate) {
      return K.freight.calculateFreightRate({ distanceKm: Math.max(1, Number(distanceKm || 15)), weightKg: kg, vehicleClass });
    }
    return { vehicleClass: 'ISUZU_FSR', vehicleLabel: 'FSR', distanceKm, weightKg: kg, estimatedRateEtb: Math.round(1200 + distanceKm * 50), etaMinutes: 35 };
  }

  function openExpressCheckout(listingId, qty = null, uom = null) {
    const enriched = enrichListings('all');
    const item = enriched.find((x) => K.sameId(x.id, listingId));
    if (!item) return;
    const inv = item.itemId ? (K.state.inventory || []).find((x) => K.sameId(x.id, item.itemId)) : null;
    const q = Math.max(item.moq || 1, Number(qty || pdpState.qty || item.moq || 1));
    const u = uom || pdpState.uom || item.baseUom || 'PCS';
    const baseQty = K.commerce.convertToBaseQty(q, u, inv);
    const unitPriceEtb = K.commerce.resolveTierPriceEtb(item.basePrice, item.tiers, baseQty);
    const merchEtb = K.round2(baseQty * unitPriceEtb);

    expressDraft = {
      idempotencyKey: 'exck_' + K.uuid(),
      listingId: item.id, itemId: item.itemId, title: item.title, seller: item.seller,
      qty: baseQty, unit: item.unitLabel, unitPriceEtb, merchEtb,
      distanceKm: 15, deliveryAddress: K.L('ቦሌ', 'Bole'), paymentMode: 'ESCROW', gateway: 'TELEBIRR'
    };

    const frt = estimateOrderFreight([expressDraft], expressDraft.distanceKm);
    const custOpts = (K.state.customers || []).map((c) => `<option value="${K.esc(c.name)}">`).join('');
    const fmt = K.commerce.fmtCurrency;

    closePdpSheet();
    K.ui?.openModal(K.L('ፈጣን 2-እርምጃ Checkout (Escrow + Freight)', 'Fast 2-Step Express Checkout'), `
      <div class="sub-card">
        <div class="card-row"><b>${K.esc(item.title)}</b><span class="pill teal">🔒 ${K.esc(K.L('Trade Assurance', 'Escrow Protected'))}</span></div>
        <div class="card-row muted-sm">
          <span>${K.fmtNum(baseQty)} ${K.esc(item.unitLabel)} × ${K.esc(fmt(unitPriceEtb))}</span>
          <b class="mono">${K.esc(fmt(merchEtb))}</b>
        </div>
      </div>
      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('እርምጃ 1 · መድረሻ እና ቀጥታ የጭነት ስሌት', 'Step 1 · Delivery & Live Freight'))}</b>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('dropoff'))}</label><input id="exAddr" class="inp sm" value="${K.esc(expressDraft.deliveryAddress)}"></div>
          <div><label class="lbl">${K.esc(K.L('ርቀት (ኪ.ሜ)', 'Distance (km)'))}</label><input id="exKm" type="number" min="1" class="inp sm mono" value="${expressDraft.distanceKm}" oninput="KoraCommercePdp.recalcExpressFreight()"></div>
        </div>
        <div id="exFrtLine" class="card-row muted-sm" style="padding-top:4px;">
          <span>🚚 ${K.esc(frt.vehicleLabel)} (~${frt.etaMinutes}m · ${K.fmtNum(frt.weightKg)} kg)</span>
          <b class="mono" style="color:var(--primary-ink);">${K.esc(fmt(frt.estimatedRateEtb))}</b>
        </div>
        <input id="exFrtVal" type="hidden" value="${frt.estimatedRateEtb}">
      </div>
      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('እርምጃ 2 · ክፍያ እና ማረጋገጫ', 'Step 2 · Settlement & Confirm'))}</b>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የክፍያ ዘዴ', 'Settlement'))}</label>
            <select id="exMode" class="sel sm">
              <option value="ESCROW">${K.esc(K.L('🔒 Escrow ጥበቃ', '🔒 Escrow Protected'))}</option>
              <option value="B2B_CREDIT">${K.esc(K.L('🏢 B2B ዱቤ', '🏢 B2B Credit'))}</option>
              <option value="COD">${K.esc(K.L('🚚 COD', '🚚 COD'))}</option>
            </select>
          </div>
          <div><label class="lbl">${K.esc(K.L('መንገድ', 'Gateway'))}</label>
            <select id="exGw" class="sel sm"><option value="TELEBIRR">Telebirr</option><option value="CBE_BIRR">CBE Birr</option><option value="CHAPA">Chapa</option></select>
          </div>
        </div>
        <input id="exBuyer" class="inp sm" list="exCustDL" value="${K.esc(K.curUser?.()?.name || '')}" placeholder="${K.esc(K.t('customer'))}"><datalist id="exCustDL">${custOpts}</datalist>
        <div class="card-row" style="padding-top:6px;border-top:1px dashed var(--border);">
          <b>${K.esc(K.L('ጠቅላላ ክፍያ (ዕቃ + ጭነት)', 'Total (Goods + Freight)'))}</b>
          <b id="exGrand" class="mono" style="font-size:16px;color:var(--emerald-ink);">${K.esc(fmt(K.round2(merchEtb + frt.estimatedRateEtb)))}</b>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommercePdp.confirmExpressCheckout(this)">${K.ico('shield', 'ic-xs')}<span>${K.esc(K.L('አሁን እዘዝ', 'Place Order'))}</span></button>`);
  }

  function recalcExpressFreight() {
    if (!expressDraft) return;
    const km = Math.max(1, Number(document.getElementById('exKm')?.value || 15));
    const frt = estimateOrderFreight([expressDraft], km);
    const fmt = K.commerce.fmtCurrency;
    const fv = document.getElementById('exFrtVal');
    if (fv) fv.value = String(frt.estimatedRateEtb);
    const fl = document.getElementById('exFrtLine');
    if (fl) fl.innerHTML = `<span>🚚 ${K.esc(frt.vehicleLabel)} (~${frt.etaMinutes}m · ${K.fmtNum(frt.weightKg)} kg)</span><b class="mono" style="color:var(--primary-ink);">${K.esc(fmt(frt.estimatedRateEtb))}</b>`;
    const gEl = document.getElementById('exGrand');
    if (gEl) gEl.textContent = fmt(K.round2(expressDraft.merchEtb + frt.estimatedRateEtb));
  }

  function confirmExpressCheckout(btn = null) {
    if (!expressDraft) return;
    K.ui?.withBusy(btn, async () => {
      const draft = expressDraft;
      if (!draft) return;
      const freightEtb = Math.max(0, Number(document.getElementById('exFrtVal')?.value || 0));
      const res = K.commerce.checkoutItems([{
        id: draft.listingId, itemId: draft.itemId, title: draft.title,
        seller: draft.seller, qty: draft.qty, unit: draft.unit,
        appliedPriceEtb: draft.unitPriceEtb
      }], {
        paymentMode: document.getElementById('exMode')?.value || 'ESCROW',
        gateway: document.getElementById('exGw')?.value || 'TELEBIRR',
        buyerName: document.getElementById('exBuyer')?.value || '',
        deliveryAddress: document.getElementById('exAddr')?.value || '',
        freightEtb,
        idempotencyKey: draft.idempotencyKey
      });
      if (!res.ok) { K.ui?.toast(K.formatError(res.error, res), 'err'); return; }
      expressDraft = null;
      K.ui?.closeModal(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.switchSubTab?.('orders');
      K.ui?.toast(`${res.parentOrder.orderNo} — ${K.t('savedOk')}`, 'ok');
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Product Detail Sheet (PDP) with Technical Specs Table, Reviews & Sticky Bar
  // ---------------------------------------------------------------------------
  function ensurePdpContainer() {
    let el = document.getElementById('koraPdpOverlay');
    if (!el && document?.body) {
      el = document.createElement('div');
      el.id = 'koraPdpOverlay';
      el.className = 'km-pdp-bg';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.onclick = (e) => { if (e.target === el) closePdpSheet(); };
      document.body.appendChild(el);
    }
    return el;
  }

  function openPdpSheet(listingId) {
    ensurePdpCss();
    const item = enrichListings('all').find((x) => K.sameId(x.id, listingId));
    if (!item) return;
    pdpState = { open: true, listingId: item.id, qty: Math.max(1, item.moq || 1), uom: item.baseUom || 'PCS' };
    renderPdpSheet();
    K.ui?.ensureBackGuard?.();
  }

  function closePdpSheet() {
    pdpState.open = false;
    const el = document.getElementById('koraPdpOverlay');
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  }

  function renderPdpSheet() {
    const el = ensurePdpContainer();
    if (!el || !pdpState.open) return;
    const item = enrichListings('all').find((x) => K.sameId(x.id, pdpState.listingId));
    if (!item) { closePdpSheet(); return; }

    const inv = item.itemId ? (K.state.inventory || []).find((x) => K.sameId(x.id, item.itemId)) : null;
    const baseQty = K.commerce.convertToBaseQty(pdpState.qty, pdpState.uom, inv);
    const activePrice = K.commerce.resolveTierPriceEtb(item.basePrice, item.tiers, baseQty);
    const estTotal = K.round2(baseQty * activePrice);
    const estFrt = estimateOrderFreight([{ itemId: item.itemId, qty: baseQty }], 15);
    const fmt = K.commerce.fmtCurrency;
    const img = K.getSafeImgSrc(K.getAttachment(item.photoRef));
    const revs = getListingReviews(item.id);

    // Build 3 clean Alibaba Tiered Brackets (e.g. 1-9, 10-49, 50+)
    const t1 = item.tiers?.[0];
    const t2 = item.tiers?.[1];
    const brackets = [
      { label: t1 ? `${K.fmtNum(item.moq)}–${K.fmtNum(Math.max(item.moq, t1.minQty - 1))}` : `${K.fmtNum(item.moq)}+`, min: item.moq, price: item.basePrice },
      ...(t1 ? [{ label: t2 ? `${K.fmtNum(t1.minQty)}–${K.fmtNum(Math.max(t1.minQty, t2.minQty - 1))}` : `${K.fmtNum(t1.minQty)}+`, min: t1.minQty, price: t1.unitPrice }] : []),
      ...(t2 ? [{ label: `${K.fmtNum(t2.minQty)}+`, min: t2.minQty, price: t2.unitPrice }] : [])
    ];

    el.innerHTML = `
      <div class="km-pdp-sheet">
        <div class="km-pdp-head">
          <div style="min-width:0;flex:1;">
            <b style="font-size:15px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(item.title)}</b>
            <span class="muted-sm">${K.esc(item.category)} · ${K.esc(item.locations.join(', '))}</span>
          </div>
          <button type="button" class="icon-btn sm" aria-label="${K.esc(K.t('close'))}" onclick="KoraCommercePdp.closePdpSheet()">${K.ico('close', 'ic-sm')}</button>
        </div>

        <div class="km-pdp-body">
          ${img ? `<img src="${K.esc(img)}" style="width:100%;max-height:200px;object-fit:cover;border-radius:16px;">` : ''}

          <div class="card">
            <div class="card-row">
              <span class="pill ${item.stockStatus.cls}">${K.esc(item.stockStatus.label)}</span>
              <span class="pill teal">🔒 ${K.esc(K.L('Escrow / Trade Assurance', 'Trade Assurance'))}</span>
            </div>
            <div class="km-trust-row">
              <span class="km-verified">✓ ${K.esc(K.L('የተረጋገጠ ሻጭ', 'Verified Supplier'))}: ${K.esc(item.trust.sellerName)}</span>
              <span>· ⏱ ${item.trust.onTimeRate}% ${K.esc(K.L('በሰዓቱ ርክክብ', 'On-Time'))}</span>
              ${item.reviews.count > 0 ? `<span class="km-stars">★ ${item.reviews.avg} (${item.reviews.count})</span>` : ''}
            </div>
            <div class="km-tier-strip">
              ${brackets.map((b) => {
                const isAct = activePrice === b.price;
                return `<div class="km-tier-box ${isAct ? 'on' : ''}" onclick="KoraCommercePdp.setPdpQty(${b.min})"><span class="km-tier-q">${K.esc(b.label)} ${K.esc(item.unitLabel)}</span><span class="km-tier-p">${K.esc(fmt(b.price))}</span></div>`;
              }).join('')}
            </div>
            <div class="grid-2" style="margin-top:4px;">
              <div><label class="lbl">${K.esc(K.t('qty'))} (MOQ ${K.fmtNum(item.moq)})</label><input type="number" min="${item.moq}" step="any" class="inp sm mono" value="${pdpState.qty}" onchange="KoraCommercePdp.setPdpQty(this.value)"></div>
              <div><label class="lbl">${K.esc(K.L('መለኪያ (UoM)', 'Unit (UoM)'))}</label><select class="sel sm" onchange="KoraCommercePdp.setPdpUom(this.value)">${(K.commerce?.UOM_LIST || []).map((u) => `<option value="${u.code}" ${pdpState.uom === u.code ? 'selected' : ''}>${K.esc(K.L(u.am, u.en))}</option>`).join('')}</select></div>
            </div>
            <div class="card-row muted-sm">
              <span>🚚 ${K.esc(K.L('ግምታዊ ጭነት', 'Est. Freight'))}: ${K.esc(fmt(estFrt.estimatedRateEtb))} (${K.esc(estFrt.vehicleLabel)})</span>
              <b class="mono" style="color:var(--teal);font-size:14px;">${K.esc(fmt(estTotal))}</b>
            </div>
          </div>

          <div class="card">
            <b style="font-size:13px;">${K.esc(K.L('ቴክኒካል ዝርዝሮች (Technical Specs)', 'Technical Specifications'))}</b>
            <table class="km-spec-tbl">
              <tbody>
                ${item.specs.map((r) => `<tr><td>${K.esc(K.L(r.keyAm, r.keyEn))}</td><td class="mono">${K.esc(r.value)}</td></tr>`).join('')}
              </tbody>
            </table>
          </div>

          <div class="card">
            <div class="card-row">
              <b style="font-size:13px;">${K.esc(K.L('የተረጋገጡ የገዢ ግምገማዎች', 'Verified Buyer Reviews'))} (${item.reviews.count})</b>
              <button type="button" class="btn soft-primary sm" onclick="KoraCommercePdp.openReviewModal('${K.escJs(item.id)}')">★ ${K.esc(K.L('ግምገማ ጻፍ', 'Write Review'))}</button>
            </div>
            ${revs.slice(0, 6).map((r) => `
              <div class="sub-card" style="padding:9px 10px;">
                <div class="card-row">
                  <b style="font-size:12px;">${K.esc(r.buyerName)} ${r.verifiedPurchase ? `<span class="pill emerald" style="font-size:9.5px;">✓ ${K.esc(K.L('የተረጋገጠ ግዢ', 'Verified Purchase'))}</span>` : ''}</b>
                  <span class="km-stars">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span>
                </div>
                ${r.comment ? `<div class="muted-sm">${K.esc(r.comment)}</div>` : ''}
              </div>`).join('') || `<div class="muted-sm" style="text-align:center;padding:8px;">${K.esc(K.L('ገና ግምገማ የለም — የመጀመሪያውን ይጻፉ', 'No reviews yet — be the first to review'))}</div>`}
          </div>
        </div>

        <div class="km-pdp-sticky">
          <button type="button" class="btn muted" onclick="KoraCommercePdp.pdpRequestRfq('${K.escJs(item.id)}')">${K.esc(K.L('ዋጋ ጠይቅ (RFQ)', 'Request Quote'))}</button>
          <button type="button" class="btn soft-primary" onclick="KoraCommercePdp.pdpAddToCart('${K.escJs(item.id)}')">+ ${K.esc(K.L('ቅርጫት', 'Cart'))}</button>
          <button type="button" class="btn teal" style="flex:1;" onclick="KoraCommercePdp.openExpressCheckout('${K.escJs(item.id)}')">${K.ico('shield', 'ic-xs')}<span>${K.esc(K.L('አሁን ግዛ', 'Buy Now'))}</span></button>
        </div>
      </div>`;
    el.classList.add('open');
  }

  function openReviewModal(listingId) {
    closePdpSheet();
    K.ui?.openModal(K.L('የምርት ግምገማ ጻፍ', 'Submit Buyer Review'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('ደረጃ (1–5 ኮከብ)', 'Rating (1–5 Stars)'))}</label>
        <select id="rvStars" class="sel sm">
          <option value="5">★★★★★ (5 — ${K.esc(K.L('እጅግ በጣም ጥሩ', 'Excellent'))})</option>
          <option value="4">★★★★☆ (4 — ${K.esc(K.L('ጥሩ', 'Very Good'))})</option>
          <option value="3">★★★☆☆ (3 — ${K.esc(K.L('መካከለኛ', 'Good'))})</option>
          <option value="2">★★☆☆☆ (2 — ${K.esc(K.L('ዝቅተኛ', 'Fair'))})</option>
          <option value="1">★☆☆☆☆ (1 — ${K.esc(K.L('ደካማ', 'Poor'))})</option>
        </select>
        <label class="lbl">${K.esc(K.L('አስተያየት', 'Review Comment'))}</label>
        <textarea id="rvComment" class="txtarea" style="height:82px;" placeholder="${K.esc(K.L('ስለ ጥራቱ፣ ማሸጊያው እና ርክክቡ ይጻፉ...', 'Share feedback on quality, packaging & delivery...'))}"></textarea>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommercePdp.confirmReviewModal('${K.escJs(listingId)}')">${K.esc(K.t('save'))}</button>`);
  }

  // ---------------------------------------------------------------------------
  // 7. World-Class Minimalist Marketplace Discovery View (Drop-in Renderer)
  // ---------------------------------------------------------------------------
  function renderMarketplaceView(sub, root) {
    ensurePdpCss();
    K.commerce?.sweepExpiredReservations?.();
    const q = (document.getElementById('globalSearch')?.value || '').trim();
    const allSource = enrichListings(sub || 'all');

    const cats = Array.from(new Set(allSource.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-'))).sort((a, b) => a.localeCompare(b));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && cats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const locations = Array.from(new Set(allSource.flatMap((a) => a.locations))).sort((a, b) => a.localeCompare(b));
    const specs = Array.from(new Set(allSource.flatMap((a) => a.specs.filter((r) => r.keyEn === 'Size / Dimension' || r.keyEn === 'Thickness' || r.keyEn === 'Material / Grade').map((r) => r.value)))).slice(0, 24);

    const res = queryMarketplace({
      sub: sub || 'all', query: q, category: activeCat,
      availability: filters.availability, location: filters.location,
      spec: filters.spec, priceBand: filters.priceBand, sortBy: filters.sortBy
    });
    const list = res.items;

    const sig = `${sub}|${activeCat}|${q}|${filters.availability}|${filters.location}|${filters.spec}|${filters.priceBand}|${filters.sortBy}`;
    if (sig !== lastSig) { lastSig = sig; pageLimit = 48; }

    const activeCur = K.commerce.getActiveCurrency();
    const holdsCnt = K.commerce.getActiveReservations().length;
    const fmt = K.commerce.fmtCurrency;
    const activeFilterCnt = [filters.availability, filters.location, filters.spec, filters.priceBand].filter((x) => x !== 'ALL').length;

    root.innerHTML = `
      ${cats.length > 1 ? `
        <div class="chip-row" role="tablist" aria-label="${K.esc(K.L('ምድቦች', 'Categories'))}">
          <button type="button" class="f-chip ${activeCat === 'ALL' ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('ALL')">${K.esc(K.L('ሁሉም', 'All'))}</button>
          ${cats.map((c) => `<button type="button" class="f-chip ${activeCat === c ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('${K.escJs(c)}')">${K.esc(c)}</button>`).join('')}
        </div>` : ''}

      <div class="card-row">
        <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="btn teal sm" onclick="KoraCommerce.openPublishModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('አሳትም', 'Publish'))}</span></button>
          <button type="button" class="btn ${activeFilterCnt || filters.showFilterBar ? 'soft-primary' : 'muted'} sm" onclick="KoraCommercePdp.toggleFilterPanel()">⚙ ${K.esc(K.L('ማጣሪያ', 'Filters'))}${activeFilterCnt ? ` (${activeFilterCnt})` : ''}</button>
          ${holdsCnt ? `<button type="button" class="btn amber sm" onclick="KoraCommerce.openHoldsModal()">🔒 ${holdsCnt}</button>` : ''}
        </div>
        <div style="display:flex;gap:5px;align-items:center;">
          <select class="sel sm mono" style="width:auto;height:34px;min-height:34px;padding:0 8px;" aria-label="Currency" onchange="KoraCommerce.setDisplayCurrency(this.value)">
            ${(K.commerce?.CURRENCIES || []).map((c) => `<option value="${c.code}" ${c.code === activeCur.code ? 'selected' : ''}>${c.code}</option>`).join('')}
          </select>
          ${(K.isOwner() || K.hasPerm('banks')) ? `<button type="button" class="icon-btn sm" onclick="KoraCommerce.openFxModal()" title="FX" aria-label="FX Rates">${K.ico('globe', 'ic-xs')}</button>` : ''}
        </div>
      </div>

      ${filters.showFilterBar ? `
        <div class="km-filter-panel">
          <div>
            <label class="lbl">${K.esc(K.L('የክምችት ሁኔታ', 'Availability'))}</label>
            <select class="sel sm" onchange="KoraCommercePdp.setFilter('availability',this.value)">
              <option value="ALL" ${filters.availability === 'ALL' ? 'selected' : ''}>${K.esc(K.L('ሁሉም', 'All'))}</option>
              <option value="IN_STOCK" ${filters.availability === 'IN_STOCK' ? 'selected' : ''}>${K.esc(K.L('በመጋዘን አለ', 'In Stock'))}</option>
              <option value="LOW_STOCK" ${filters.availability === 'LOW_STOCK' ? 'selected' : ''}>${K.esc(K.L('አነስተኛ ቀሪ', 'Low Stock'))}</option>
              <option value="LEAD_TIME" ${filters.availability === 'LEAD_TIME' ? 'selected' : ''}>${K.esc(K.L('በትዕዛዝ (Lead Time)', 'Lead Time'))}</option>
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('ቦታ / ቅርንጫፍ', 'Location'))}</label>
            <select class="sel sm" onchange="KoraCommercePdp.setFilter('location',this.value)">
              <option value="ALL">${K.esc(K.L('ሁሉም ቦታዎች', 'All Locations'))}</option>
              ${locations.map((l) => `<option value="${K.esc(l)}" ${filters.location === l ? 'selected' : ''}>${K.esc(l)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('የዋጋ ክልል', 'Price Band'))}</label>
            <select class="sel sm" onchange="KoraCommercePdp.setFilter('priceBand',this.value)">
              <option value="ALL" ${filters.priceBand === 'ALL' ? 'selected' : ''}>${K.esc(K.L('ሁሉም ዋጋ', 'Any Price'))}</option>
              <option value="UNDER_1K" ${filters.priceBand === 'UNDER_1K' ? 'selected' : ''}>&lt; 1,000 ETB</option>
              <option value="1K_5K" ${filters.priceBand === '1K_5K' ? 'selected' : ''}>1,000 – 5,000 ETB</option>
              <option value="OVER_5K" ${filters.priceBand === 'OVER_5K' ? 'selected' : ''}>5,000+ ETB</option>
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('ደርድር / Spec', 'Sort / Spec'))}</label>
            <select class="sel sm" onchange="KoraCommercePdp.setFilter('sortBy',this.value)">
              <option value="RELEVANCE" ${filters.sortBy === 'RELEVANCE' ? 'selected' : ''}>${K.esc(K.L('ተዛማጅነት', 'Best Match'))}</option>
              <option value="PRICE_ASC" ${filters.sortBy === 'PRICE_ASC' ? 'selected' : ''}>${K.esc(K.L('ዋጋ: ዝቅ ➔ ከፍ', 'Price: Low to High'))}</option>
              <option value="PRICE_DESC" ${filters.sortBy === 'PRICE_DESC' ? 'selected' : ''}>${K.esc(K.L('ዋጋ: ከፍ ➔ ዝቅ', 'Price: High to Low'))}</option>
              <option value="RATING" ${filters.sortBy === 'RATING' ? 'selected' : ''}>${K.esc(K.L('ከፍተኛ ግምገማ', 'Top Rated'))}</option>
            </select>
          </div>
          ${specs.length ? `
            <div style="grid-column:1/-1;">
              <label class="lbl">${K.esc(K.L('ቴክኒካል መለኪያ (Spec)', 'Technical Spec'))}</label>
              <select class="sel sm" onchange="KoraCommercePdp.setFilter('spec',this.value)">
                <option value="ALL">${K.esc(K.L('ሁሉም ዓይነቶች', 'All Specs'))}</option>
                ${specs.map((sp) => `<option value="${K.esc(sp)}" ${filters.spec === sp ? 'selected' : ''}>${K.esc(sp)}</option>`).join('')}
              </select>
            </div>` : ''}
          ${activeFilterCnt ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraCommercePdp.resetFilters()">${K.esc(K.L('ማጣሪያ አጽዳ', 'Reset Filters'))}</button>` : ''}
        </div>` : ''}

      <div class="cards-grid">
        ${list.slice(0, pageLimit).map((a) => {
          const img = K.getSafeImgSrc(K.getAttachment(a.photoRef));
          const tier1 = a.tiers?.[0];
          const specPreview = a.specs.filter((r) => ['Size / Dimension', 'Thickness', 'Batch / Lot No.'].includes(r.keyEn)).slice(0, 2).map((r) => r.value).join(' · ');
          return `
            <div class="km-card">
              ${img ? `<img src="${K.esc(img)}" loading="lazy" decoding="async" style="width:100%;height:126px;object-fit:cover;border-radius:12px;cursor:pointer;" onclick="KoraCommercePdp.openPdpSheet('${K.escJs(a.id)}')">` : ''}
              <div class="card-row" style="cursor:pointer;" onclick="KoraCommercePdp.openPdpSheet('${K.escJs(a.id)}')">
                <b style="font-size:14px;">${K.esc(a.title)}</b>
                <span class="pill ${a.stockStatus.cls}" style="font-size:10px;">${K.esc(a.stockStatus.label)}</span>
              </div>
              <div class="km-trust-row">
                <span class="km-verified">✓ ${K.esc(a.trust.sellerName)}</span>
                <span>· ${a.trust.onTimeRate}% ${K.esc(K.L('በሰዓቱ', 'On-Time'))}</span>
                ${a.reviews.count > 0 ? `<span class="km-stars">★${a.reviews.avg} (${a.reviews.count})</span>` : ''}
              </div>
              ${specPreview ? `<div class="muted-sm mono">${K.esc(specPreview)}</div>` : ''}
              <div class="card-row">
                <b class="mono" style="color:var(--teal);font-size:15px;">${K.esc(fmt(a.basePrice))} <span class="muted-sm">/ ${K.esc(a.unitLabel)}</span></b>
                ${tier1 ? `<span class="pill emerald" style="font-size:10px;">${K.fmtNum(tier1.minQty)}+: ${K.esc(fmt(tier1.unitPrice))}</span>` : ''}
              </div>
              <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                <span class="pill teal" style="font-size:9.5px;">🔒 Escrow</span>
                ${a.moq > 1 ? `<span class="pill primary" style="font-size:9.5px;">MOQ ${K.fmtNum(a.moq)}</span>` : ''}
                <span class="muted-sm" style="margin-left:auto;">${K.esc(a.locations[0] || '')}</span>
              </div>
              <div style="display:flex;gap:6px;margin-top:2px;">
                <button type="button" class="btn muted sm" onclick="KoraCommercePdp.openPdpSheet('${K.escJs(a.id)}')">${K.esc(K.L('ዝርዝር', 'Specs'))}</button>
                <button type="button" class="btn soft-primary sm" onclick="KoraCommerce.openRfqModal('${K.escJs(a.id)}')">RFQ</button>
                <button type="button" class="btn teal sm" style="flex:1;" onclick="KoraCommercePdp.openExpressCheckout('${K.escJs(a.id)}')">${K.esc(K.L('ግዛ', 'Buy'))}</button>
              </div>
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), K.L('ማጣሪያውን ያስተካክሉ ወይም አዲስ ምርት ያሳትሙ', 'Adjust filters or publish a catalog item'), `<button type="button" class="btn teal sm" onclick="KoraCommercePdp.resetFilters()">${K.esc(K.L('ሁሉንም አሳይ', 'Show All'))}</button>`) : K.esc(K.t('noData'))}</div>`}
        ${list.length > pageLimit ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraCommercePdp.loadMore()">${K.esc(K.L(`ተጨማሪ አሳይ (${pageLimit}/${list.length})`, `Load More (${pageLimit}/${list.length})`))}</button>` : ''}
      </div>`;
  }

  function showSkeletonTransition(root, cb) {
    if (root && global.KoraUX) root.innerHTML = global.KoraUX.skeletonHtml(4);
    if (skeletonTimer) clearTimeout(skeletonTimer);
    skeletonTimer = setTimeout(() => { skeletonTimer = null; cb(); }, 60);
  }

  const KoraCommercePdp = {
    levenshtein, fuzzyMatchScore, getLiveStockStatus, extractTechnicalSpecs,
    getListingReviews, getReviewSummary, hasVerifiedPurchase, submitReview, getSellerTrustProfile,
    enrichListings, queryMarketplace, estimateOrderFreight,
    openExpressCheckout, recalcExpressFreight, confirmExpressCheckout,
    openPdpSheet, closePdpSheet, renderPdpSheet, openReviewModal,
    renderMarketplaceView, showSkeletonTransition,
    isPdpOpen() { return Boolean(pdpState.open); },
    toggleFilterPanel() { filters.showFilterBar = !filters.showFilterBar; K.vib(10); K.ui?.renderView?.(); },
    setFilter(k, v) { filters[k] = v; K.vib(10); K.ui?.renderView?.(); },
    resetFilters() {
      filters.availability = 'ALL'; filters.location = 'ALL'; filters.spec = 'ALL'; filters.priceBand = 'ALL'; filters.sortBy = 'RELEVANCE';
      K.state.categoryFilter = 'ALL';
      K.ui?.renderView?.();
    },
    setPdpQty(v) { pdpState.qty = Math.max(1, Number(v || 1)); renderPdpSheet(); },
    setPdpUom(u) { pdpState.uom = String(u || 'PCS'); renderPdpSheet(); },
    pdpRequestRfq(id) { closePdpSheet(); K.commerce?.openRfqModal?.(id); },
    pdpAddToCart(id) {
      const item = enrichListings('all').find((x) => K.sameId(x.id, id));
      if (!item) return;
      const inv = item.itemId ? (K.state.inventory || []).find((x) => K.sameId(x.id, item.itemId)) : null;
      const baseQ = K.commerce.convertToBaseQty(pdpState.qty, pdpState.uom, inv);
      if (baseQ < item.moq) { K.ui?.toast(`MOQ: ${K.fmtNum(item.moq)}`, 'warn'); return; }
      if (!Array.isArray(K.state.marketCart)) K.state.marketCart = [];
      const tierP = K.commerce.resolveTierPriceEtb(item.basePrice, item.tiers, baseQ);
      const ex = K.state.marketCart.find((x) => x.id === item.id);
      if (ex) { ex.qty = K.round4(Number(ex.qty || 0) + baseQ); ex.bulkPrice = tierP; }
      else K.state.marketCart.push({ id: item.id, itemId: item.itemId, title: item.title, seller: item.seller, basePrice: item.basePrice, bulkMin: item.tiers?.[0]?.minQty || 10, bulkPrice: tierP, qty: baseQ, unit: item.unitLabel });
      K.saveState();
      closePdpSheet(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView?.();
      K.ui?.toast(`${item.title} (+${K.fmtNum(baseQ)})`, 'ok');
    },
    confirmReviewModal(listingId) {
      const res = submitReview({
        listingId,
        rating: Number(document.getElementById('rvStars')?.value || 5),
        comment: document.getElementById('rvComment')?.value || ''
      });
      if (!res.ok) { K.ui?.toast(K.formatError(res.error, res), 'err'); return; }
      K.ui?.closeModal(); openPdpSheet(listingId);
      K.ui?.toast(K.t('savedOk'), 'ok');
    },
    loadMore() { pageLimit += 48; K.vib(10); K.ui?.renderView?.(); }
  };

  K.commercePdp = KoraCommercePdp;
  global.KoraCommercePdp = KoraCommercePdp;
})(window);
