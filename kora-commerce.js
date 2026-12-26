// =============================================================================
// ኮራ ስቶክ (Kora Stock v44 — Phase 1) — B2B/B2C Commerce Catalog Pro (kora-commerce.js)
// Covers:
// • Multi-Currency Engine (ETB, USD, EUR, KES, AED — Integer Minor-Unit Safe)
// • Multi-UoM Engine (PCS, PACK, CARTON, DOZEN, KG, QUINTAL, TON, 20ft/40ft Container)
// • 1-Tap Catalog Publish -> mktListings with Alibaba-Style Tiered Bulk Pricing & MOQ
// • Strict Margin Isolation (NEVER exposes landedCost or floorPrice in Market Views)
// • Atomic Zero-Oversell Stock Reservations (15-min TTL + Idempotency + Auto-Sweep)
// • Zero Breaking Changes: Feature-flagged via cfg.modCommercePro
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  const CURRENCIES = [
    { code: 'ETB', symbol: 'ብር', minor: 2, suffix: true },
    { code: 'USD', symbol: '$',  minor: 2, suffix: false },
    { code: 'EUR', symbol: '€',  minor: 2, suffix: false },
    { code: 'KES', symbol: 'KSh', minor: 2, suffix: false },
    { code: 'AED', symbol: 'AED', minor: 2, suffix: true }
  ];

  const UOM_LIST = [
    { code: 'PCS',      am: 'ፍሬ',          en: 'Piece',          dim: 'COUNT',     factor: 1 },
    { code: 'PACK',     am: 'ጥቅል',         en: 'Pack',           dim: 'COUNT',     factor: 1 },
    { code: 'CARTON',   am: 'ካርቶን',        en: 'Carton',         dim: 'COUNT',     factor: 1 },
    { code: 'DOZEN',    am: 'ደርዘን',        en: 'Dozen',          dim: 'COUNT',     factor: 12 },
    { code: 'KG',       am: 'ኪ.ግ',         en: 'Kilogram',       dim: 'WEIGHT',    factor: 1 },
    { code: 'QUINTAL',  am: 'ኩንታል',        en: 'Quintal',        dim: 'WEIGHT',    factor: 100 },
    { code: 'TON',      am: 'ቶን',          en: 'Metric Ton',     dim: 'WEIGHT',    factor: 1000 },
    { code: 'TEU_20FT', am: '20ft ኮንቴይነር',  en: '20ft Container', dim: 'CONTAINER', factor: 20 },
    { code: 'FEU_40FT', am: '40ft ኮንቴይነር',  en: '40ft Container', dim: 'CONTAINER', factor: 40 }
  ];

  const INCOTERMS = [
    { code: 'LOCAL_DELIVERY', am: 'ቀጥታ አቅርቦት', en: 'Local Delivery' },
    { code: 'EXW',            am: 'EXW (ከመጋዘን)', en: 'EXW (Ex Works)' },
    { code: 'FOB',            am: 'FOB (ወደብ)',   en: 'FOB (Port)' },
    { code: 'DDP',            am: 'DDP (ሙሉ ርክክብ)', en: 'DDP (Delivered)' }
  ];

  let mktPageLimit = 48;
  let lastMktSig = '';
  let orderCfgDraft = null;
  let checkoutDraftKey = '';

  // ---------------------------------------------------------------------------
  // 1. Multi-Currency & FX Helpers (Minor-Unit Safe)
  // ---------------------------------------------------------------------------
  function getFxRates() {
    if (!K.state.fxRates || typeof K.state.fxRates !== 'object') {
      K.state.fxRates = { ETB: 1, USD: 128, EUR: 138, KES: 0.99, AED: 34.85 };
    }
    return K.state.fxRates;
  }

  function getActiveCurrency() {
    const code = K.state.displayCurrency || 'ETB';
    return CURRENCIES.find((c) => c.code === code) || CURRENCIES[0];
  }

  function convertFromEtb(etbAmount, targetCode = null) {
    const cur = CURRENCIES.find((c) => c.code === (targetCode || K.state.displayCurrency || 'ETB')) || CURRENCIES[0];
    const rates = getFxRates();
    const rate = Math.max(0.0001, Number(rates[cur.code] || 1));
    const minor = Math.round((Number(etbAmount || 0) / rate + Number.EPSILON) * 100);
    return minor / 100;
  }

  function fmtCurrency(etbAmount, targetCode = null) {
    const cur = CURRENCIES.find((c) => c.code === (targetCode || K.state.displayCurrency || 'ETB')) || CURRENCIES[0];
    if (cur.code === 'ETB') return K.fmtMoney(etbAmount);
    const val = convertFromEtb(etbAmount, cur.code);
    const numStr = val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return cur.suffix ? `${numStr} ${cur.symbol}` : `${cur.symbol}${numStr}`;
  }

  function setDisplayCurrency(code) {
    if (!CURRENCIES.some((c) => c.code === code)) return;
    K.state.displayCurrency = code;
    K.saveState();
    K.events?.emit('CURRENCY_CHANGED', { currency: code }, { aggregateType: 'settings', aggregateId: code, persist: false });
    K.ui?.renderView?.();
  }

  // ---------------------------------------------------------------------------
  // 2. Multi-UoM & Freight Physics Conversion Engine
  // ---------------------------------------------------------------------------
  function getUomDef(code) {
    return UOM_LIST.find((u) => u.code === code) || UOM_LIST[0];
  }

  function getUomLabel(code) {
    const d = getUomDef(code);
    return K.L(d.am, d.en);
  }

  // Converts ordered qty in any UoM -> item's base stock units
  function convertToBaseQty(orderQty, uomCode, item) {
    const q = Math.max(0, Number(orderQty || 0));
    if (q <= 0) return 0;
    const u = getUomDef(uomCode);
    const packSz = Math.max(1, Number(item?.packSize || 1));
    const wtKg = Number(item?.unitWeightKg || 0);

    if (u.code === 'PCS' || u.code === 'PACK' || u.code === 'CARTON') {
      // Base unit is item's primary stock unit; sub-unit conversion uses packSize only when explicitly PCS on packed item
      if (u.code === 'PCS' && packSz > 1 && Number(item?.unitIdx || 0) !== 0) {
        return K.round4(q / packSz);
      }
      return K.round4(q);
    }
    if (u.code === 'DOZEN') return K.round4(q * 12);
    if (u.dim === 'WEIGHT') {
      const totalKg = q * u.factor;
      return wtKg > 0 ? K.round4(totalKg / wtKg) : K.round4(totalKg);
    }
    if (u.dim === 'CONTAINER') {
      // Standard container load defaults: 20ft=20 pallets/tons, 40ft=40 pallets/tons
      return K.round4(q * u.factor * packSz);
    }
    return K.round4(q * u.factor);
  }

  function estimateWeightKg(baseQty, item) {
    const wt = Math.max(0, Number(item?.unitWeightKg || 0));
    return wt > 0 ? K.round2(Number(baseQty || 0) * wt) : 0;
  }

  // ---------------------------------------------------------------------------
  // 3. Tiered Bulk Pricing & Safe Public Listing Projection (Zero Margin Leak!)
  // ---------------------------------------------------------------------------
  function resolveTierPriceEtb(basePriceEtb, tiers, qty) {
    const q = Math.max(0, Number(qty || 0));
    const base = Math.max(0, Number(basePriceEtb || 0));
    const sorted = (Array.isArray(tiers) ? tiers : [])
      .filter((t) => Number(t.minQty || 0) > 0 && Number(t.unitPrice || 0) >= 0)
      .sort((a, b) => Number(b.minQty) - Number(a.minQty));
    for (const t of sorted) {
      if (q >= Number(t.minQty)) return K.round2(Number(t.unitPrice));
    }
    return K.round2(base);
  }

  // Strictly projects ONLY public/B2B fields — NEVER includes landedCost or floorPrice!
  function buildSafeListingView(listing, invItem = null) {
    const avail = invItem ? K.getAvailableStock(invItem, 'all') : Number(listing.stock || 0);
    const basePrice = Math.max(0, Number(listing.basePrice ?? invItem?.sellPrice ?? 0));
    const tiers = Array.isArray(listing.tiers) && listing.tiers.length
      ? listing.tiers.map((t) => ({ minQty: Number(t.minQty || 1), unitPrice: K.round2(Number(t.unitPrice || basePrice)) }))
      : (basePrice > 0 ? [{ minQty: 10, unitPrice: K.round2(basePrice * 0.95) }, { minQty: 50, unitPrice: K.round2(basePrice * 0.9) }] : []);

    return {
      id: String(listing.id),
      itemId: String(listing.itemId || invItem?.id || ''),
      isPublished: Boolean(listing.isPublished),
      isCustomAd: Boolean(listing.isCustomAd),
      visibility: listing.visibility || 'PUBLIC_MARKET',
      title: K.state.lang === 'en' && listing.titleEn ? listing.titleEn : (listing.titleAm || listing.title || invItem?.name || '-'),
      category: listing.category || invItem?.category || '-',
      baseUom: listing.baseUom || 'PCS',
      unitLabel: listing.unitLabel || (invItem ? K.getUnitLabel(invItem) : getUomLabel(listing.baseUom || 'PCS')),
      moq: Math.max(1, Number(listing.moq || 1)),
      basePrice,
      tiers,
      incoterm: listing.incoterm || 'LOCAL_DELIVERY',
      leadTimeHrs: Number(listing.leadTimeHrs ?? 24),
      stock: K.round4(avail),
      seller: listing.seller || K.getOrgName(),
      location: listing.location || '',
      specs: listing.specs && typeof listing.specs === 'object' ? { ...listing.specs } : {},
      phone: listing.phone || '',
      telegram: listing.telegram || '',
      photoRef: listing.photoRef || '',
      photoUrl: listing.photoUrl || '',
      images: Array.isArray(listing.images) ? listing.images : [],
      allowBrokers: Boolean(listing.allowBrokers),
      commissionType: listing.commissionType === 'FIXED_UNIT' ? 'FIXED_UNIT' : 'PERCENT',
      commissionValue: Math.max(0, Number(listing.commissionValue || 0))
    };
  }

  function getAllMarketplaceListings(sub = 'all') {
    const published = Array.isArray(K.state.mktListings) ? K.state.mktListings : [];
    const pubByItemId = new Map();
    published.forEach((l) => { if (l && l.isActive !== false && l.itemId) pubByItemId.set(String(l.itemId), l); });

    const customAds = (K.state.marketAds || []).map((a) => buildSafeListingView({
      id: a.id, itemId: '', isCustomAd: true, isPublished: false, visibility: 'PUBLIC_MARKET',
      titleAm: a.title, category: a.category || K.L('ገበያ', 'Market'),
      basePrice: a.price, moq: 1,
      tiers: a.bulkPrice > 0 && a.bulkMin > 1 ? [{ minQty: a.bulkMin, unitPrice: a.bulkPrice }] : [],
      unitLabel: a.unit || K.t('units')[0], stock: a.stock, seller: a.seller || K.getOrgName(),
      phone: a.phone || '', telegram: a.telegram || '', photoRef: a.photoRef || ''
    }));

    const catalogList = sub === 'ads' ? [] : (K.state.inventory || []).map((it) => {
      const pub = pubByItemId.get(String(it.id));
      if (pub) return buildSafeListingView({ ...pub, isPublished: true }, it);
      return buildSafeListingView({
        id: 'inv_' + it.id, itemId: it.id, isPublished: false, visibility: 'PUBLIC_MARKET',
        titleAm: it.name, category: it.category || '-', basePrice: Number(it.sellPrice || 0),
        moq: 1, incoterm: 'LOCAL_DELIVERY', leadTimeHrs: 24
      }, it);
    });

    if (sub === 'ads') return customAds;
    if (sub === 'catalog') return catalogList;
    return [...customAds, ...catalogList];
  }

  // ---------------------------------------------------------------------------
  // 4. Atomic Zero-Oversell Stock Reservations (15-min TTL + Idempotency)
  // ---------------------------------------------------------------------------
  function ensureReservations() {
    if (!Array.isArray(K.state.stockReservations)) K.state.stockReservations = [];
    return K.state.stockReservations;
  }

  function sweepExpiredReservations(nowMs = Date.now()) {
    const list = ensureReservations();
    let changed = false;
    for (let i = 0; i < list.length; i++) {
      const r = list[i];
      if (r && r.status === 'ACTIVE' && Number(r.expiresAt || 0) <= nowMs) {
        r.status = 'EXPIRED';
        changed = true;
      }
    }
    if (changed) K.invalidateCaches?.();
    return changed;
  }

  function reserveStockAtomic({ idempotencyKey, itemId, branch, baseQty, ttlMinutes = 15, subOrderId = null }) {
    sweepExpiredReservations();
    const list = ensureReservations();
    const key = String(idempotencyKey || ('res_' + K.uuid()));
    const existing = list.find((r) => r.idempotencyKey === key);
    if (existing) {
      return { ok: true, status: 'already_reserved', reservation: existing };
    }

    const qty = K.round4(Math.max(0, Number(baseQty || 0)));
    if (qty <= 0) return { ok: false, error: 'INVALID_QTY' };

    const it = (K.state.inventory || []).find((x) => K.sameId(x.id, itemId));
    if (!it) return { ok: false, error: 'ITEM_NOT_FOUND' };

    const targetBr = branch && branch !== 'all'
      ? branch
      : (Object.entries(it.branchStock || {}).sort((a, b) => Number(b[1] || 0) - Number(a[1] || 0))[0]?.[0] || K.state.branches?.[0]?.name || '');

    const avail = K.getAvailableStock(it, targetBr);
    if (qty > avail + 0.0001) {
      return { ok: false, error: 'INSUFFICIENT_STOCK', available: avail };
    }

    const ttlMs = Math.max(1, Math.min(120, Number(ttlMinutes || 15))) * 60000;
    const rec = {
      id: 'hold_' + K.uuid(),
      idempotencyKey: key,
      itemId: it.id,
      itemName: it.name,
      branch: targetBr,
      subOrderId,
      buyerUserId: K.curUser?.()?.id || 'guest',
      reservedBaseQty: qty,
      status: 'ACTIVE',
      expiresAt: Date.now() + ttlMs,
      createdAt: Date.now()
    };
    list.unshift(rec);
    K.invalidateCaches?.();
    K.saveState();

    K.events?.emit('STOCK_RESERVED', {
      reservationId: rec.id, itemId: it.id, branch: targetBr, qty, expiresAt: rec.expiresAt
    }, {
      aggregateType: 'stock_reservation',
      aggregateId: rec.id,
      cloudRpc: (K.getBranchIdByName(targetBr) && K.isUuid(it.id)) ? 'rpc_reserve_stock_atomic' : null,
      cloudParams: { p_idempotency_key: key, p_branch_id: K.getBranchIdByName(targetBr), p_item_id: it.id, p_qty: qty, p_ttl_minutes: ttlMinutes },
      label: `HOLD: ${it.name} (${qty})`
    });

    return { ok: true, status: 'reserved', reservation: rec };
  }

  function releaseReservation(resId) {
    const list = ensureReservations();
    const rec = list.find((r) => K.sameId(r.id, resId));
    if (!rec || rec.status !== 'ACTIVE') return false;
    rec.status = 'RELEASED';
    K.invalidateCaches?.();
    K.saveState();
    K.events?.emit('STOCK_RELEASED', { reservationId: rec.id, itemId: rec.itemId, branch: rec.branch, qty: rec.reservedBaseQty }, {
      aggregateType: 'stock_reservation',
      aggregateId: rec.id,
      cloudRpc: K.isUuid(rec.id) ? 'rpc_release_stock_reservation' : null,
      cloudParams: { p_reservation_id: rec.id },
      label: `RELEASE: ${rec.itemName}`
    });
    return true;
  }

  function getActiveReservations() {
    sweepExpiredReservations();
    return ensureReservations().filter((r) => r.status === 'ACTIVE');
  }

  // ---------------------------------------------------------------------------
  // 5. Publish Catalog Item to Marketplace Pro Modal (Alibaba Tiered Pricing)
  // ---------------------------------------------------------------------------
  let pubDraftImages = [];

  function publishItemListing({ itemId, visibility = 'PUBLIC_MARKET', titleAm, titleEn = '', baseUom = 'PCS', moq = 1, basePrice = 0, incoterm = 'LOCAL_DELIVERY', leadTimeHrs = 24, tiers = [], specs = {}, location = '', images = null, allowBrokers = false, commissionType = 'PERCENT', commissionValue = 0 }) {
    const it = (K.state.inventory || []).find((x) => K.sameId(x.id, itemId));
    if (!it) return { ok: false, error: 'ITEM_NOT_FOUND' };
    if (!Array.isArray(K.state.mktListings)) K.state.mktListings = [];

    const cleanTiers = (Array.isArray(tiers) ? tiers : [])
      .map((t) => ({ minQty: Math.max(1, Number(t.minQty || 0)), unitPrice: K.round2(Math.max(0, Number(t.unitPrice || 0))) }))
      .filter((t) => t.minQty > 0 && t.unitPrice >= 0)
      .sort((a, b) => a.minQty - b.minQty);

    const price = K.round2(Math.max(0, Number(basePrice || it.sellPrice || 0)));
    const payload = {
      itemId: it.id,
      visibility: visibility === 'PRIVATE_B2B' ? 'PRIVATE_B2B' : 'PUBLIC_MARKET',
      titleAm: (titleAm || it.name || '').trim(),
      titleEn: (titleEn || '').trim(),
      category: it.category || '-',
      baseUom: getUomDef(baseUom).code,
      moq: Math.max(1, Number(moq || 1)),
      basePrice: price,
      incoterm: INCOTERMS.some((x) => x.code === incoterm) ? incoterm : 'LOCAL_DELIVERY',
      leadTimeHrs: Math.max(0, Number(leadTimeHrs ?? 24)),
      tiers: cleanTiers,
      specs: specs && typeof specs === 'object' ? {
        size: String(specs.size || '').trim(),
        thickness: String(specs.thickness || '').trim(),
        grade: String(specs.grade || '').trim(),
        batch: String(specs.batch || '').trim()
      } : {},
      location: String(location || '').trim(),
      allowBrokers: Boolean(allowBrokers),
      commissionType: commissionType === 'FIXED_UNIT' ? 'FIXED_UNIT' : 'PERCENT',
      commissionValue: Boolean(allowBrokers) ? K.round2(Math.max(0, Number(commissionValue || 0))) : 0,
      ...(Array.isArray(images) ? {
        images: images.slice(0, 5),
        photoRef: (images.find((x) => x.isCover) || images[0])?.photoRef || '',
        photoUrl: (images.find((x) => x.isCover) || images[0])?.publicUrl || ''
      } : {}),
      isActive: true,
      updatedAt: Date.now()
    };

    const existing = K.state.mktListings.find((l) => K.sameId(l.itemId, it.id));
    let listing;
    if (existing) {
      Object.assign(existing, payload);
      listing = existing;
    } else {
      listing = { id: 'lst_' + K.uuid(), ...payload };
      K.state.mktListings.unshift(listing);
    }

    K.logAudit('MARKET_PUBLISH', it.name, `${payload.visibility} · MOQ:${payload.moq}`);
    K.saveState();

    K.events?.emit('LISTING_PUBLISHED', {
      listingId: listing.id, itemId: it.id, visibility: payload.visibility, tiersCount: cleanTiers.length
    }, {
      aggregateType: 'mkt_listing',
      aggregateId: listing.id,
      cloudRpc: K.isUuid(it.id) ? 'rpc_publish_listing' : null,
      cloudParams: {
        p_item_id: it.id, p_title_am: payload.titleAm, p_title_en: payload.titleEn,
        p_category: payload.category, p_base_uom: payload.baseUom, p_moq: payload.moq,
        p_currency: 'ETB', p_base_price_minor: Math.round(price * 100),
        p_visibility: payload.visibility, p_incoterm: payload.incoterm, p_lead_time_hrs: payload.leadTimeHrs,
        p_specs: payload.specs || {}, p_location: payload.location || '',
        p_tiers: cleanTiers.map((t) => ({ min_qty: t.minQty, unit_price_minor: Math.round(t.unitPrice * 100) })),
        p_allow_brokers: payload.allowBrokers,
        p_commission_type: payload.commissionType,
        p_commission_value: payload.commissionValue
      },
      label: `PUBLISH: ${it.name}`
    });

    return { ok: true, listing: buildSafeListingView({ ...listing, isPublished: true }, it) };
  }

  function renderPubPhotosGrid() {
    const host = document.getElementById('pubPhotoGrid');
    if (!host) return;
    const slots = pubDraftImages.map((im, idx) => {
      const src = K.media?.resolveImageSrc?.(im) || K.getSafeImgSrc(im.publicUrl || K.getAttachment(im.photoRef));
      return `
        <div style="position:relative;aspect-ratio:1/1;border-radius:10px;overflow:hidden;border:${im.isCover ? '2px solid var(--teal)' : '1px solid var(--border)'};background:var(--surface-deep);">
          ${src ? `<img src="${K.esc(src)}" style="width:100%;height:100%;object-fit:cover;display:block;cursor:pointer;" onclick="KoraCommerce.setPubCoverPhoto(${idx})" title="${K.esc(K.L('ዋና ፎቶ አድርግ', 'Set as cover'))}">` : ''}
          ${im.isCover
            ? `<span style="position:absolute;left:4px;bottom:4px;background:var(--teal);color:#fff;font-size:9.5px;font-weight:700;padding:2px 6px;border-radius:6px;">${K.esc(K.L('ዋና', 'Cover'))}</span>`
            : `<button type="button" style="position:absolute;left:4px;bottom:4px;background:rgba(0,0,0,0.68);color:#fff;border:none;font-size:9.5px;font-weight:600;padding:2px 6px;border-radius:6px;cursor:pointer;" onclick="KoraCommerce.setPubCoverPhoto(${idx})">${K.esc(K.L('ዋና?', 'Cover'))}</button>`}
          <button type="button" aria-label="${K.esc(K.t('close'))}" style="position:absolute;top:4px;right:4px;width:24px;height:24px;border-radius:999px;border:none;background:rgba(15,23,42,0.85);color:#fff;font-size:13px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;cursor:pointer;" onclick="KoraCommerce.removePubPhoto(${idx})">×</button>
        </div>`;
    }).join('');
    host.innerHTML = slots || `<div class="muted-sm" style="grid-column:1/-1;text-align:center;padding:12px 6px;">${K.esc(K.L('እስከ 5 ፎቶ ከካሜራ ወይም ከጋለሪ ይምረጡ (ራስ-ሰር ~150KB ይጨመቃል)', 'Add up to 5 photos from Camera or Gallery (auto-compressed ~150KB)'))}</div>`;
    const cntEl = document.getElementById('pubPhotoCnt');
    if (cntEl) cntEl.textContent = `${pubDraftImages.length}/5`;
  }

  async function onPubPhotoPick(inputEl) {
    const files = Array.from(inputEl?.files || []);
    if (inputEl) inputEl.value = '';
    if (!files.length) return;
    const remaining = Math.max(0, 5 - pubDraftImages.length);
    if (remaining <= 0) { K.ui?.toast(K.L('ከፍተኛው 5 ፎቶ ብቻ ነው', 'Maximum 5 photos per product'), 'warn'); return; }

    K.ui?.toast(K.L('ፎቶ በመጨመቅ ላይ (~150KB)...', 'Compressing photos (~150KB)...'));
    const itemId = document.getElementById('pubItem')?.value || '';
    const existingListing = (K.state.mktListings || []).find((l) => K.sameId(l.itemId, itemId));

    for (const f of files.slice(0, remaining)) {
      try {
        const up = await K.media.uploadListingImage({
          listingId: existingListing?.id || '',
          file: f,
          isCover: pubDraftImages.length === 0
        });
        if (up.ok && up.image) {
          pubDraftImages.push({ ...up.image, isCover: pubDraftImages.length === 0, sortOrder: pubDraftImages.length });
        } else {
          K.ui?.toast(K.formatError(up.error) || up.error, 'err');
        }
      } catch (err) {
        K.ui?.toast(err?.message || 'Upload failed', 'err');
      }
    }
    renderPubPhotosGrid();
    K.ui?.toast(K.L('ፎቶ ተጨምሯል ✓', 'Photo added ✓'), 'ok');
  }

  function setPubCoverPhoto(idx) {
    pubDraftImages.forEach((im, i) => { im.isCover = (i === idx); });
    renderPubPhotosGrid();
  }

  function removePubPhoto(idx) {
    const rem = pubDraftImages.splice(idx, 1)[0];
    if (pubDraftImages.length && !pubDraftImages.some((im) => im.isCover)) pubDraftImages[0].isCover = true;
    pubDraftImages.forEach((im, i) => { im.sortOrder = i; });
    if (rem?.id && K.isUuid?.(rem.id)) {
      const itemId = document.getElementById('pubItem')?.value || '';
      const ex = (K.state.mktListings || []).find((l) => K.sameId(l.itemId, itemId));
      if (ex) K.media?.deleteListingImage?.({ listingId: ex.id, imageId: rem.id }).catch(() => {});
    }
    renderPubPhotosGrid();
  }

  function togglePubCommFields() {
    const on = Boolean(document.getElementById('pubAllowBrk')?.checked);
    const wrap = document.getElementById('pubCommWrap');
    if (wrap) wrap.style.display = on ? 'grid' : 'none';
  }

  function openPublishModal(preselectItemId = null) {
    if (!K.hasPerm('sellPrice') && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    if (!K.state.inventory?.length) { K.ui?.toast(K.t('noData'), 'warn'); return; }
    const it = preselectItemId
      ? (K.state.inventory.find((x) => K.sameId(x.id, preselectItemId)) || K.state.inventory[0])
      : K.state.inventory[0];
    const ex = (K.state.mktListings || []).find((l) => K.sameId(l.itemId, it.id));
    const baseP = Number(ex?.basePrice ?? it.sellPrice ?? 0);
    const t1 = ex?.tiers?.[0] || { minQty: 10, unitPrice: baseP > 0 ? K.round2(baseP * 0.95) : 0 };
    const t2 = ex?.tiers?.[1] || { minQty: 50, unitPrice: baseP > 0 ? K.round2(baseP * 0.9) : 0 };

    pubDraftImages = Array.isArray(ex?.images) && ex.images.length
      ? ex.images.map((im, i) => ({ ...im, sortOrder: i }))
      : (ex?.photoRef || ex?.photoUrl ? [{ id: 'cover_0', photoRef: ex.photoRef || '', publicUrl: ex.photoUrl || '', isCover: true, sortOrder: 0 }] : []);

    K.ui?.openModal(K.L('ወደ ገበያ አሳትም (B2B / B2C)', 'Publish to Market (B2B / B2C)'), `
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('ዕቃ ምረጥ', 'Select Catalog Item'))}</label>
        <select id="pubItem" class="sel sm" onchange="KoraCommerce.openPublishModal(this.value)">
          ${K.state.inventory.map((x) => `<option value="${K.esc(x.id)}" ${K.sameId(x.id, it.id) ? 'selected' : ''}>${K.esc(x.name)} (${K.fmtNum(K.getAvailableStock(x, 'all'))})</option>`).join('')}
        </select>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ርዕስ (አማርኛ)', 'Title (AM)'))}</label><input id="pubTAm" class="inp sm" value="${K.esc(ex?.titleAm || it.name)}"></div>
          <div><label class="lbl">${K.esc(K.L('ርዕስ (English)', 'Title (EN)'))}</label><input id="pubTEn" class="inp sm" value="${K.esc(ex?.titleEn || '')}" placeholder="Optional"></div>
        </div>
        <div class="grid-3">
          <div><label class="lbl">${K.esc(K.L('ዋጋ (ETB)', 'Base Price'))}</label><input id="pubPrice" type="number" min="0" step="any" class="inp sm mono" value="${baseP}"></div>
          <div><label class="lbl">${K.esc(K.L('ዝቅተኛ (MOQ)', 'MOQ'))}</label><input id="pubMoq" type="number" min="1" step="any" class="inp sm mono" value="${ex?.moq || 1}"></div>
          <div><label class="lbl">${K.esc(K.L('መለኪያ', 'UoM'))}</label><select id="pubUom" class="sel sm">${UOM_LIST.map((u) => `<option value="${u.code}" ${(ex?.baseUom || 'PCS') === u.code ? 'selected' : ''}>${K.esc(K.L(u.am, u.en))}</option>`).join('')}</select></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ዕይታ', 'Visibility'))}</label>
            <select id="pubVis" class="sel sm">
              <option value="PUBLIC_MARKET" ${(ex?.visibility || 'PUBLIC_MARKET') === 'PUBLIC_MARKET' ? 'selected' : ''}>${K.esc(K.L('ክፍት ገበያ (B2C + B2B)', 'Public Market (B2C/B2B)'))}</option>
              <option value="PRIVATE_B2B" ${ex?.visibility === 'PRIVATE_B2B' ? 'selected' : ''}>${K.esc(K.L('የግል B2B ደንበኞች ብቻ', 'Private B2B Only'))}</option>
            </select>
          </div>
          <div><label class="lbl">${K.esc(K.L('የአቅርቦት ሕግ', 'Incoterm'))}</label>
            <select id="pubInco" class="sel sm">${INCOTERMS.map((ic) => `<option value="${ic.code}" ${(ex?.incoterm || 'LOCAL_DELIVERY') === ic.code ? 'selected' : ''}>${K.esc(K.L(ic.am, ic.en))}</option>`).join('')}</select>
          </div>
        </div>
      </div>

      <div class="sub-card">
        <div class="card-row">
          <b style="font-size:12.5px;">${K.esc(K.L('የምርት ፎቶዎች (እስከ 5)', 'Product Photos (Max 5)'))}</b>
          <span id="pubPhotoCnt" class="mono muted-sm">${pubDraftImages.length}/5</span>
        </div>
        <div id="pubPhotoGrid" style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:8px 0;"></div>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
          <label class="btn muted sm" style="min-height:44px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;">
            ${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('ካሜራ', 'Camera'))}</span>
            <input type="file" accept="image/*" capture="environment" style="display:none;" onchange="KoraCommerce.onPubPhotoPick(this)">
          </label>
          <label class="btn soft-primary sm" style="min-height:44px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;">
            ${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ጋለሪ (Gallery)', 'Gallery'))}</span>
            <input type="file" accept="image/webp,image/jpeg,image/png" multiple style="display:none;" onchange="KoraCommerce.onPubPhotoPick(this)">
          </label>
        </div>
      </div>

      <div class="sub-card">
        <label class="chk-row" style="min-height:42px;">
          <input id="pubAllowBrk" type="checkbox" ${ex?.allowBrokers ? 'checked' : ''} onchange="KoraCommerce.togglePubCommFields()">
          <span style="font-weight:700;">${K.esc(K.L('ኮሚሽን ይፈቀድ (Allow Brokers / Share & Earn)', 'Allow Brokers & Commission'))}</span>
        </label>
        <div id="pubCommWrap" class="grid-2" style="display:${ex?.allowBrokers ? 'grid' : 'none'};margin-top:6px;">
          <div>
            <label class="lbl">${K.esc(K.L('የኮሚሽን ዓይነት', 'Commission Type'))}</label>
            <select id="pubCommType" class="sel sm">
              <option value="PERCENT" ${(ex?.commissionType || 'PERCENT') === 'PERCENT' ? 'selected' : ''}>${K.esc(K.L('በፐርሰንት (%)', 'Percentage (%)'))}</option>
              <option value="FIXED_UNIT" ${ex?.commissionType === 'FIXED_UNIT' ? 'selected' : ''}>${K.esc(K.L('ቋሚ ብር / ፍሬ (ETB)', 'Fixed ETB / Unit'))}</option>
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('የኮሚሽን መጠን', 'Commission Value'))}</label>
            <input id="pubCommVal" type="number" min="0" step="any" class="inp sm mono" value="${Number(ex?.commissionValue || 5)}">
          </div>
        </div>
      </div>

      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('የጅምላ ዋጋ ደረጃዎች (Tiered Pricing)', 'Bulk Price Tiers'))}</b>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ደረጃ 1 ዝቅተኛ ብዛት', 'Tier 1 Min Qty'))}</label><input id="pubT1Q" type="number" min="2" class="inp sm mono" value="${t1.minQty}"></div>
          <div><label class="lbl">${K.esc(K.L('ደረጃ 1 ዋጋ (ETB)', 'Tier 1 Price'))}</label><input id="pubT1P" type="number" min="0" step="any" class="inp sm mono" value="${t1.unitPrice}"></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ደረጃ 2 ዝቅተኛ ብዛት', 'Tier 2 Min Qty'))}</label><input id="pubT2Q" type="number" min="2" class="inp sm mono" value="${t2.minQty}"></div>
          <div><label class="lbl">${K.esc(K.L('ደረጃ 2 ዋጋ (ETB)', 'Tier 2 Price'))}</label><input id="pubT2P" type="number" min="0" step="any" class="inp sm mono" value="${t2.unitPrice}"></div>
        </div>
      </div>
      <div class="sub-card">
        <b style="font-size:12px;color:var(--teal);">${K.esc(K.L('ቴክኒካል ዝርዝሮች (Specs)', 'Technical Specs (B2B)'))}</b>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('መጠን / ልኬት', 'Size'))}</label><input id="pubSpSize" class="inp sm" value="${K.esc(ex?.specs?.size || '')}" placeholder="40×40mm"></div>
          <div><label class="lbl">${K.esc(K.L('ውፍረት', 'Thickness'))}</label><input id="pubSpThk" class="inp sm" value="${K.esc(ex?.specs?.thickness || '')}" placeholder="2.0mm"></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('ዓይነት / Grade', 'Grade'))}</label><input id="pubSpGrd" class="inp sm" value="${K.esc(ex?.specs?.grade || '')}" placeholder="Q235 / Grade A"></div>
          <div><label class="lbl">${K.esc(K.L('ባች / ሎት', 'Batch / Lot'))}</label><input id="pubSpBat" class="inp sm" value="${K.esc(ex?.specs?.batch || '')}" placeholder="LOT-2026"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.savePublishModal()">${K.esc(K.L('አሳትም', 'Publish'))}</button>`);
    renderPubPhotosGrid();
  }

  function savePublishModal() {
    const itemId = document.getElementById('pubItem')?.value || '';
    const tiers = [];
    const q1 = Number(document.getElementById('pubT1Q')?.value || 0), p1 = Number(document.getElementById('pubT1P')?.value || 0);
    const q2 = Number(document.getElementById('pubT2Q')?.value || 0), p2 = Number(document.getElementById('pubT2P')?.value || 0);
    if (q1 > 1 && p1 > 0) tiers.push({ minQty: q1, unitPrice: p1 });
    if (q2 > 1 && p2 > 0) tiers.push({ minQty: q2, unitPrice: p2 });

    const allowBrokers = Boolean(document.getElementById('pubAllowBrk')?.checked);
    const commissionType = document.getElementById('pubCommType')?.value || 'PERCENT';
    const commissionValue = Number(document.getElementById('pubCommVal')?.value || 0);

    const res = publishItemListing({
      itemId,
      titleAm: document.getElementById('pubTAm')?.value || '',
      titleEn: document.getElementById('pubTEn')?.value || '',
      basePrice: Number(document.getElementById('pubPrice')?.value || 0),
      moq: Number(document.getElementById('pubMoq')?.value || 1),
      baseUom: document.getElementById('pubUom')?.value || 'PCS',
      visibility: document.getElementById('pubVis')?.value || 'PUBLIC_MARKET',
      incoterm: document.getElementById('pubInco')?.value || 'LOCAL_DELIVERY',
      tiers,
      images: pubDraftImages.slice(0, 5),
      allowBrokers,
      commissionType,
      commissionValue,
      specs: {
        size: document.getElementById('pubSpSize')?.value || '',
        thickness: document.getElementById('pubSpThk')?.value || '',
        grade: document.getElementById('pubSpGrd')?.value || '',
        batch: document.getElementById('pubSpBat')?.value || ''
      }
    });
    if (!res.ok) { K.ui?.toast(K.formatError(res.error), 'err'); return; }
    K.ui?.closeModal(); K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  function openOrderConfigModal(listingId) {
    const all = getAllMarketplaceListings('all');
    const lst = all.find((x) => x.id === listingId);
    if (!lst) return;
    const inv = lst.itemId ? K.state.inventory.find((x) => K.sameId(x.id, lst.itemId)) : null;
    orderCfgDraft = { listingId: lst.id, itemId: lst.itemId, uom: lst.baseUom || 'PCS', qty: Math.max(1, lst.moq || 1) };

    const updatePreview = () => {
      const baseQ = convertToBaseQty(orderCfgDraft.qty, orderCfgDraft.uom, inv);
      const unitP = resolveTierPriceEtb(lst.basePrice, lst.tiers, baseQ);
      const totEtb = K.round2(baseQ * unitP);
      const wt = estimateWeightKg(baseQ, inv);
      const pEl = document.getElementById('ocPreview');
      if (pEl) {
        pEl.innerHTML = `
          <div class="card-row"><span>${K.esc(K.L('የተመረጠ ዋጋ', 'Applied Tier Price'))}</span><b class="mono" style="color:var(--teal);">${K.esc(fmtCurrency(unitP))}</b></div>
          <div class="card-row"><span>${K.esc(K.L('ጠቅላላ መጠን', 'Base Stock Qty'))}</span><b class="mono">${K.fmtNum(baseQ)} ${K.esc(lst.unitLabel)}${wt > 0 ? ` (~${K.fmtNum(wt)} kg)` : ''}</b></div>
          <div class="card-row"><b>${K.esc(K.L('ጠቅላላ ዋጋ', 'Estimated Total'))}</b><b class="mono" style="font-size:15px;color:var(--emerald-ink);">${K.esc(fmtCurrency(totEtb))}</b></div>`;
      }
    };

    K.ui?.openModal(lst.title, `
      <div class="sub-card">
        <div class="card-row">
          <span class="pill ${lst.stock > 0 ? 'emerald' : 'rose'}">${K.esc(K.L('የሚገኝ', 'Available'))}: ${K.fmtNum(lst.stock)} ${K.esc(lst.unitLabel)}</span>
          <span class="pill primary">MOQ: ${K.fmtNum(lst.moq)}</span>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('qty'))}</label><input id="ocQty" type="number" min="${lst.moq}" step="any" class="inp sm mono" value="${orderCfgDraft.qty}" oninput="KoraCommerce.onOrderCfgChange('qty',this.value)"></div>
          <div><label class="lbl">${K.esc(K.L('መለኪያ (UoM)', 'Unit of Measure'))}</label><select id="ocUom" class="sel sm" onchange="KoraCommerce.onOrderCfgChange('uom',this.value)">${UOM_LIST.map((u) => `<option value="${u.code}" ${orderCfgDraft.uom === u.code ? 'selected' : ''}>${K.esc(K.L(u.am, u.en))}</option>`).join('')}</select></div>
        </div>
        <div id="ocPreview" class="sub-card" style="margin-top:4px;"></div>
      </div>`, `
      ${lst.itemId ? `<button type="button" class="btn soft-primary" onclick="KoraCommerce.confirmOrderHold()">🔒 ${K.esc(K.L('15 ደቂቃ ያዝ (Hold)', 'Hold 15m'))}</button>` : `<button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>`}
      <button type="button" class="btn teal" onclick="KoraCommerce.confirmOrderToCart()">+ ${K.esc(K.L('ወደ ቅርጫት ጨምር', 'Add to Cart'))}</button>`);

    orderCfgDraft._refresh = updatePreview;
    updatePreview();
  }

  function confirmOrderHold() {
    if (!orderCfgDraft || !orderCfgDraft.itemId) return;
    const inv = K.state.inventory.find((x) => K.sameId(x.id, orderCfgDraft.itemId));
    const baseQ = convertToBaseQty(orderCfgDraft.qty, orderCfgDraft.uom, inv);
    const res = reserveStockAtomic({
      itemId: orderCfgDraft.itemId,
      branch: K.state.branchScope,
      baseQty: baseQ,
      ttlMinutes: 15
    });
    if (!res.ok) {
      K.ui?.toast(`${K.t('errStock')} (${K.fmtNum(res.available || 0)})`, 'err');
      return;
    }
    K.ui?.closeModal(); K.ui?.renderView?.();
    K.ui?.toast(K.L(`🔒 ${K.fmtNum(baseQ)} ለ15 ደቂቃ ተይዟል`, `🔒 Reserved ${K.fmtNum(baseQ)} for 15 min`), 'ok');
  }

  function confirmOrderToCart() {
    if (!orderCfgDraft) return;
    const all = getAllMarketplaceListings('all');
    const lst = all.find((x) => x.id === orderCfgDraft.listingId);
    if (!lst) return;
    const inv = lst.itemId ? K.state.inventory.find((x) => K.sameId(x.id, lst.itemId)) : null;
    const baseQ = convertToBaseQty(orderCfgDraft.qty, orderCfgDraft.uom, inv);
    if (baseQ < lst.moq) { K.ui?.toast(`MOQ: ${K.fmtNum(lst.moq)}`, 'warn'); return; }
    if (!Array.isArray(K.state.marketCart)) K.state.marketCart = [];
    const tierPrice = resolveTierPriceEtb(lst.basePrice, lst.tiers, baseQ);
    const ex = K.state.marketCart.find((x) => x.id === lst.id);
    if (ex) {
      ex.qty = K.round4(Number(ex.qty || 0) + baseQ);
      ex.bulkPrice = tierPrice;
    } else {
      K.state.marketCart.push({
        id: lst.id, itemId: lst.itemId, title: lst.title, seller: lst.seller || K.getOrgName(),
        basePrice: lst.basePrice, bulkMin: lst.tiers?.[0]?.minQty || 10, bulkPrice: tierPrice,
        qty: baseQ, unit: lst.unitLabel
      });
    }
    K.saveState();
    K.events?.emit('CART_UPDATED', { listingId: lst.id, qty: baseQ }, { aggregateType: 'cart', aggregateId: lst.id, persist: false });
    K.ui?.closeModal(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.renderView?.();
    K.ui?.toast(`${lst.title} (+${K.fmtNum(baseQ)})`, 'ok');
  }

  function openHoldsModal() {
    const holds = getActiveReservations();
    K.ui?.openModal(K.L('የተያዙ ክምችቶች (Active Stock Holds)', 'Active Stock Reservations'), `
      <div class="sub-card">
        ${holds.map((h) => {
          const minsLeft = Math.max(1, Math.ceil((Number(h.expiresAt) - Date.now()) / 60000));
          return `
            <div class="notif-item">
              <div style="min-width:0;flex:1;">
                <b>${K.esc(h.itemName)} · ${K.fmtNum(h.reservedBaseQty)}</b>
                <div class="muted-sm">${K.esc(h.branch)} · ⏱ ${minsLeft} ${K.esc(K.L('ደቂቃ ቀረው', 'min left'))}</div>
              </div>
              <button type="button" class="btn danger sm" onclick="KoraCommerce.releaseHoldUI('${K.escJs(h.id)}')">${K.esc(K.L('ልቀቅ', 'Release'))}</button>
            </div>`;
        }).join('') || `<div style="text-align:center;color:var(--muted);padding:16px;">${K.esc(K.t('noData'))}</div>`}
      </div>`, `
      <button type="button" class="btn muted" style="grid-column:span 2;" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>`);
  }

  function openFxModal() {
    if (!K.isOwner() && !K.hasPerm('banks')) { K.ui?.toast(K.t('hiddenVal'), 'err'); return; }
    const rates = getFxRates();
    K.ui?.openModal(K.L('የምንዛሬ ተመን (FX Rates ➔ ETB)', 'Exchange Rates (1 Unit = ETB)'), `
      <div class="sub-card">
        ${CURRENCIES.filter((c) => c.code !== 'ETB').map((c) => `
          <div class="card-row">
            <b>1 ${c.code} (${c.symbol})</b>
            <input id="fx_${c.code}" type="number" min="0.01" step="any" class="inp sm mono" style="width:118px;" value="${rates[c.code] || 1}">
          </div>`).join('')}
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.saveFxRates()">${K.esc(K.t('save'))}</button>`);
  }

  function saveFxRates() {
    const rates = getFxRates();
    CURRENCIES.filter((c) => c.code !== 'ETB').forEach((c) => {
      const v = Number(document.getElementById(`fx_${c.code}`)?.value || 0);
      if (v > 0) rates[c.code] = K.round4(v);
    });
    K.logAudit('FX_RATES_UPDATED', 'USD', String(rates.USD));
    K.saveState(); K.ui?.closeModal(); K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok');
  }

  // ---------------------------------------------------------------------------
  // 6B. Unified Order-to-Delivery State Machine, RFQ Negotiation & Multi-Seller Checkout
  // ---------------------------------------------------------------------------
  const VALID_TRANSITIONS = {
    DRAFT:             ['QUOTED_RFQ', 'CONFIRMED_ESCROW', 'CANCELLED'],
    QUOTED_RFQ:        ['CONFIRMED_ESCROW', 'CANCELLED'],
    CONFIRMED_ESCROW:  ['ASSIGNED', 'CANCELLED'],
    ASSIGNED:          ['IN_TRANSIT', 'CANCELLED'],
    IN_TRANSIT:        ['EPOD_VERIFIED', 'DISPUTED'],
    EPOD_VERIFIED:     ['SETTLED', 'DISPUTED'],
    DISPUTED:          ['SETTLED', 'CANCELLED', 'RETURN_IN_TRANSIT'],
    RETURN_IN_TRANSIT: ['CANCELLED'],
    SETTLED:           [],
    CANCELLED:         []
  };

  const STATE_META = {
    DRAFT:             { am: 'ረቂቅ',            en: 'Draft',           cls: '' },
    QUOTED_RFQ:        { am: 'የዋጋ ድርድር',      en: 'Quoted (RFQ)',    cls: 'primary' },
    CONFIRMED_ESCROW:  { am: 'የተረጋገጠ / Escrow', en: 'Confirmed/Escrow', cls: 'teal' },
    ASSIGNED:          { am: 'ሹፌር ተመድቧል',     en: 'Assigned',        cls: 'primary' },
    IN_TRANSIT:        { am: 'በጉዞ ላይ',         en: 'In Transit',      cls: 'amber' },
    EPOD_VERIFIED:     { am: 'e-POD ተረጋግጧል',   en: 'e-POD Verified',  cls: 'emerald' },
    SETTLED:           { am: 'ተከፍሎ ተዘግቷል',     en: 'Settled',         cls: 'emerald' },
    CANCELLED:         { am: 'ተሰርዟል',          en: 'Cancelled',       cls: 'rose' },
    DISPUTED:          { am: 'ክርክር (Dispute)',  en: 'Disputed',        cls: 'rose' },
    RETURN_IN_TRANSIT: { am: 'በመመለስ ላይ',       en: 'Returning',       cls: 'amber' }
  };

  function ensureRfqs() {
    if (!Array.isArray(K.state.mktRfqs)) K.state.mktRfqs = [];
    return K.state.mktRfqs;
  }

  function ensureParentOrders() {
    if (!Array.isArray(K.state.mktParentOrders)) K.state.mktParentOrders = [];
    return K.state.mktParentOrders;
  }

  function ensureSubOrders() {
    if (!Array.isArray(K.state.mktSubOrders)) K.state.mktSubOrders = [];
    return K.state.mktSubOrders;
  }

  function getOpenRfqCount() {
    const now = Date.now();
    return ensureRfqs().filter((r) => (r.status === 'OPEN' || r.status === 'COUNTERED') && Number(r.expiresAt || 0) > now).length;
  }

  function getActiveOrderCount() {
    return ensureSubOrders().filter((s) => !['SETTLED', 'CANCELLED'].includes(s.state)).length;
  }

  // ---- Alibaba-Style RFQ Negotiation ----
  function createRfq({ listingId, qty, uom = 'PCS', targetPriceEtb, note = '', validHours = 48 }) {
    const lst = getAllMarketplaceListings('all').find((x) => x.id === listingId);
    if (!lst) return { ok: false, error: 'LISTING_NOT_FOUND' };
    const inv = lst.itemId ? K.state.inventory.find((x) => K.sameId(x.id, lst.itemId)) : null;
    const baseQty = convertToBaseQty(qty, uom, inv);
    if (baseQty <= 0) return { ok: false, error: 'INVALID_QTY' };

    const target = K.round2(Math.max(0, Number(targetPriceEtb ?? resolveTierPriceEtb(lst.basePrice, lst.tiers, baseQty))));
    const rfqNo = K.nextDocSeq('RFQ');
    const hrs = Math.max(1, Math.min(168, Number(validHours || 48)));
    const me = K.curUser?.();
    const rfq = {
      id: 'rfq_' + K.uuid(),
      rfqNo,
      listingId: lst.id,
      itemId: lst.itemId || '',
      title: lst.title,
      seller: lst.seller || K.getOrgName(),
      buyerId: me?.id || 'buyer',
      buyerName: me?.name || K.L('ገዢ', 'Buyer'),
      reqQty: Number(qty),
      baseQty,
      uom,
      unitLabel: lst.unitLabel,
      listPriceEtb: lst.basePrice,
      targetPriceEtb: target,
      offeredPriceEtb: null,
      currency: K.state.displayCurrency || 'ETB',
      note: String(note || '').trim(),
      status: 'OPEN',
      expiresAt: Date.now() + hrs * 3600000,
      history: [{ by: me?.name || 'Buyer', role: 'BUYER', priceEtb: target, note: String(note || '').trim(), ts: Date.now() }],
      createdAt: Date.now()
    };
    ensureRfqs().unshift(rfq);
    K.logAudit('RFQ_CREATED', rfqNo, `${lst.title} × ${baseQty} @ ${target}`);
    K.saveState();
    K.discovery?.trackSignal?.({ signalType: 'rfq', listingId: lst.id, category: lst.category });
    K.events?.emit('RFQ_CREATED', { rfqId: rfq.id, rfqNo, listingId: lst.id, baseQty, targetPriceEtb: target }, {
      aggregateType: 'mkt_rfq', aggregateId: rfq.id, label: `RFQ: ${rfqNo}`
    });
    return { ok: true, rfq };
  }

  function counterRfq(rfqId, offeredPriceEtb, validHours = 48, note = '') {
    const rfq = ensureRfqs().find((x) => K.sameId(x.id, rfqId));
    if (!rfq) return { ok: false, error: 'NOT_FOUND' };
    if (!['OPEN', 'COUNTERED'].includes(rfq.status)) return { ok: false, error: 'RFQ_CLOSED' };
    const price = K.round2(Math.max(0, Number(offeredPriceEtb || 0)));
    if (price <= 0) return { ok: false, error: 'INVALID_PRICE' };
    rfq.offeredPriceEtb = price;
    rfq.status = 'COUNTERED';
    rfq.expiresAt = Date.now() + Math.max(1, Math.min(168, Number(validHours || 48))) * 3600000;
    rfq.history = rfq.history || [];
    rfq.history.push({ by: K.curUser?.()?.name || 'Seller', role: 'SELLER', priceEtb: price, note: String(note || '').trim(), ts: Date.now() });
    K.logAudit('RFQ_COUNTERED', rfq.rfqNo, `${K.fmtMoney(price)}`);
    K.saveState();
    K.events?.emit('RFQ_COUNTERED', { rfqId: rfq.id, rfqNo: rfq.rfqNo, offeredPriceEtb: price }, {
      aggregateType: 'mkt_rfq', aggregateId: rfq.id
    });
    return { ok: true, rfq };
  }

  function acceptRfq(rfqId, { paymentMode = 'ESCROW', gateway = 'TELEBIRR', buyerName = '', deliveryAddress = '', dueDate = '' } = {}) {
    const rfq = ensureRfqs().find((x) => K.sameId(x.id, rfqId));
    if (!rfq) return { ok: false, error: 'NOT_FOUND' };
    if (!['OPEN', 'COUNTERED'].includes(rfq.status)) return { ok: false, error: 'RFQ_CLOSED' };
    if (Date.now() > Number(rfq.expiresAt || 0)) {
      rfq.status = 'EXPIRED';
      K.saveState();
      return { ok: false, error: 'RFQ_EXPIRED' };
    }
    const agreedPrice = Number(rfq.offeredPriceEtb ?? rfq.targetPriceEtb ?? rfq.listPriceEtb);
    const ck = checkoutItems([{
      id: rfq.listingId, itemId: rfq.itemId, title: rfq.title, seller: rfq.seller,
      qty: rfq.baseQty, unit: rfq.unitLabel, appliedPriceEtb: agreedPrice
    }], {
      paymentMode, gateway, buyerName: buyerName || rfq.buyerName,
      deliveryAddress, dueDate, idempotencyKey: `rfq_accept:${rfq.id}`, fromRfqId: rfq.id
    });
    if (!ck.ok) return ck;
    rfq.status = 'ACCEPTED';
    rfq.convertedSubOrderId = ck.subOrders[0]?.id || '';
    K.saveState();
    return { ok: true, rfq, ...ck };
  }

  function rejectRfq(rfqId) {
    const rfq = ensureRfqs().find((x) => K.sameId(x.id, rfqId));
    if (!rfq || !['OPEN', 'COUNTERED'].includes(rfq.status)) return false;
    rfq.status = 'REJECTED';
    K.logAudit('RFQ_REJECTED', rfq.rfqNo, rfq.title);
    K.saveState();
    return true;
  }

  // ---- Amazon-Style Multi-Seller Split Checkout + Hybrid Escrow / B2B Credit / COD ----
  function checkoutItems(items, { paymentMode = 'ESCROW', gateway = 'TELEBIRR', buyerName = '', deliveryAddress = '', dueDate = '', freightEtb = 0, idempotencyKey = '', fromRfqId = '' } = {}) {
    const list = (Array.isArray(items) ? items : []).filter((x) => Number(x.qty || 0) > 0);
    if (!list.length) return { ok: false, error: 'EMPTY_CART' };

    const parents = ensureParentOrders();
    const idem = String(idempotencyKey || ('ck_' + K.uuid()));
    const dupParent = parents.find((p) => p.idempotencyKey === idem);
    if (dupParent) {
      const subs = ensureSubOrders().filter((s) => s.parentOrderId === dupParent.id);
      return { ok: true, status: 'already_checked_out', parentOrder: dupParent, subOrders: subs };
    }

    const mode = ['ESCROW', 'B2B_CREDIT', 'COD'].includes(paymentMode) ? paymentMode : 'ESCROW';
    const me = K.curUser?.();
    const buyerDisplay = String(buyerName || me?.name || K.L('የገበያ ደንበኛ', 'Market Buyer')).trim();
    const activeCur = getActiveCurrency().code;
    const fxSnapshot = Number(getFxRates()[activeCur] || 1);
    const br = K.state.branchScope !== 'all' ? K.state.branchScope : (K.state.branches?.[0]?.name || '');

    // 1. Group lines by Seller (Multi-Vendor Order Splitting)
    const bySeller = new Map();
    list.forEach((raw) => {
      const sellerKey = String(raw.seller || K.getOrgName()).trim();
      if (!bySeller.has(sellerKey)) bySeller.set(sellerKey, []);
      const price = raw.appliedPriceEtb !== undefined
        ? K.round2(Number(raw.appliedPriceEtb))
        : K.round2(Number((raw.bulkPrice > 0 && raw.qty >= (raw.bulkMin || 10)) ? raw.bulkPrice : raw.basePrice) || 0);
      bySeller.get(sellerKey).push({
        listingId: raw.id || '', itemId: raw.itemId || '', title: raw.title || '-',
        qty: K.round4(Number(raw.qty)), unit: raw.unit || K.t('units')[0],
        unitPriceEtb: price, lineTotalEtb: K.round2(Number(raw.qty) * price)
      });
    });

    // 2. B2B Credit Guard (Integrates with existing K.state.customers & K.state.creditLedger!)
    const totalMerch = K.round2(Array.from(bySeller.values()).flat().reduce((s, l) => s + l.lineTotalEtb, 0));
    const vatRate = K.state.cfg?.vat ? Number(K.state.vatRate || 0) / 100 : 0;
    const totalTax = K.round2(totalMerch * vatRate);
    const totalFreight = K.round2(Math.max(0, Number(freightEtb || 0)));
    const parentGrand = K.round2(totalMerch + totalTax + totalFreight);

    if (mode === 'B2B_CREDIT') {
      if (!buyerDisplay || buyerDisplay === '-') return { ok: false, error: 'BUYER_REQUIRED_FOR_CREDIT' };
      const custObj = (K.state.customers || []).find((c) => c.name.toLowerCase() === buyerDisplay.toLowerCase());
      if (custObj && Number(custObj.creditLimit || 0) > 0 && !K.isOwner()) {
        const used = (K.state.creditLedger || [])
          .filter((c) => c.status !== 'void' && c.type === 'receivable' && c.party.toLowerCase() === buyerDisplay.toLowerCase())
          .reduce((a, c) => a + Math.max(0, Number(c.total || 0) - Number(c.paid || 0)), 0);
        if (used + parentGrand > Number(custObj.creditLimit)) {
          return { ok: false, error: 'CREDIT_LIMIT_EXCEEDED', remainingLimit: Math.max(0, Number(custObj.creditLimit) - used) };
        }
      }
    }

    // 3. Atomic Stock Reservations (All-or-Nothing Rollback on insufficient stock)
    const createdHoldIds = [];
    for (const lines of bySeller.values()) {
      for (const ln of lines) {
        if (!ln.itemId) continue;
        const holdRes = reserveStockAtomic({
          idempotencyKey: `${idem}:hold:${ln.itemId}:${ln.qty}`,
          itemId: ln.itemId, branch: br, baseQty: ln.qty, ttlMinutes: 60
        });
        if (!holdRes.ok) {
          createdHoldIds.forEach((hid) => releaseReservation(hid));
          return { ok: false, error: holdRes.error || 'INSUFFICIENT_STOCK', item: ln.title, available: holdRes.available };
        }
        ln.reservationId = holdRes.reservation.id;
        createdHoldIds.push(holdRes.reservation.id);
      }
    }

    // 4. Create Parent Order + N Seller Sub-Orders
    const orderNo = K.nextDocSeq('ORD');
    const parentOrder = {
      id: 'pord_' + K.uuid(),
      orderNo,
      idempotencyKey: idem,
      buyerUserId: me?.id || 'buyer',
      buyerName: buyerDisplay,
      currency: activeCur,
      fxRateSnapshot: fxSnapshot,
      grandTotalEtb: parentGrand,
      paymentMode: mode,
      paymentGateway: mode === 'ESCROW' ? gateway : mode,
      deliveryAddress: String(deliveryAddress || '').trim(),
      timezone: 'Africa/Addis_Ababa',
      subOrderIds: [],
      date: K.todayEatIso(),
      createdAt: Date.now()
    };

    const subOrders = [];
    const sellerEntries = Array.from(bySeller.entries());
    const perSellerFreight = sellerEntries.length > 0 ? K.round2(totalFreight / sellerEntries.length) : 0;
    const commPct = Number(K.state.cfg?.platformCommissionPct ?? 2.5);

    sellerEntries.forEach(([sellerName, lines], idx) => {
      const subMerch = K.round2(lines.reduce((s, l) => s + l.lineTotalEtb, 0));
      const subTax = K.round2(subMerch * vatRate);
      const subFreight = idx === sellerEntries.length - 1 ? K.round2(totalFreight - perSellerFreight * idx) : perSellerFreight;
      const subGrand = K.round2(subMerch + subTax + subFreight);
      const subComm = K.round2(subMerch * (commPct / 100));
      const subNo = `${orderNo}-S${idx + 1}`;

      const sub = {
        id: 'sord_' + K.uuid(),
        subOrderNo: subNo,
        parentOrderId: parentOrder.id,
        parentOrderNo: orderNo,
        buyerUserId: parentOrder.buyerUserId,
        buyerName: buyerDisplay,
        sellerName,
        sellerOrgId: sellerName === K.getOrgName() ? (K.state.org?.code || 'KORA') : sellerName,
        branch: br,
        state: 'CONFIRMED_ESCROW',
        stateVersion: 1,
        paymentMode: mode,
        paymentGateway: mode === 'ESCROW' ? gateway : mode,
        currency: activeCur,
        fxRateSnapshot: fxSnapshot,
        subtotalEtb: subMerch,
        taxEtb: subTax,
        freightEtb: subFreight,
        commissionEtb: subComm,
        grandTotalEtb: subGrand,
        escrowHeldEtb: 0,
        deliveryAddress: parentOrder.deliveryAddress,
        fromRfqId: fromRfqId || '',
        lines,
        stateHistory: [{ state: 'CONFIRMED_ESCROW', by: buyerDisplay, ts: Date.now(), note: mode }],
        date: K.todayEatIso(),
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      // Link reservation -> subOrderId
      lines.forEach((ln) => {
        if (ln.reservationId) {
          const rObj = ensureReservations().find((r) => r.id === ln.reservationId);
          if (rObj) rObj.subOrderId = sub.id;
        }
      });

      // Hybrid Settlement Booking
      if (mode === 'ESCROW' && K.escrow) {
        const held = K.escrow.holdEscrow({
          subOrderId: sub.id, buyerId: sub.buyerUserId, amountEtb: subGrand,
          currency: 'ETB', gateway, paymentRef: subNo, idempotencyKey: `${idem}:escrow:${sub.id}`
        });
        if (held.ok) sub.escrowHeldEtb = subGrand;
      } else if (mode === 'B2B_CREDIT') {
        K.state.creditLedger.unshift({
          id: 'cr_' + K.uuid(), docNo: subNo, branch: br, party: buyerDisplay, type: 'receivable',
          items: lines.map((l) => l.title).join(', '), total: subGrand, paid: 0,
          dueDate: dueDate || K.todayEatIso(14), status: 'open', approvedAmt: 0, approvedBank: '', ftRef: ''
        });
      }

      K.affiliate?.recordPendingCommissionForSubOrder?.(sub);
      (lines || []).forEach((ln) => K.discovery?.trackSignal?.({ signalType: 'order', listingId: ln.listingId || ln.itemId || '', category: '' }));
      ensureSubOrders().unshift(sub);
      parentOrder.subOrderIds.push(sub.id);
      subOrders.push(sub);

      const ckBrId = K.getBranchIdByName(br);
      const ckOrgId = K.getCloudOrgId();
      const ckLines = lines.filter((l) => K.isUuid(l.itemId)).map((l) => ({
        listing_id: K.isUuid(l.listingId) ? l.listingId : null,
        item_id: l.itemId, title: l.title, qty: l.qty, uom: l.unit || 'PCS',
        unit_price_minor: Math.round(Number(l.unitPriceEtb || 0) * 100)
      }));
      K.events?.emit('ORDER_CONFIRMED', {
        parentOrderId: parentOrder.id, subOrderId: sub.id, subOrderNo: subNo,
        sellerName, grandTotalEtb: subGrand, paymentMode: mode
      }, {
        aggregateType: 'mkt_sub_order', aggregateId: sub.id,
        cloudRpc: (ckBrId && ckOrgId && ckLines.length) ? 'rpc_checkout_confirm' : null,
        cloudParams: {
          p_idempotency_key: `${idem}:${idx}`, p_order_no: subNo, p_branch_id: ckBrId,
          p_seller_org_id: ckOrgId, p_payment_mode: mode, p_currency: activeCur,
          p_fx_rate: fxSnapshot, p_freight_minor: Math.round(subFreight * 100),
          p_tax_minor: Math.round(subTax * 100),
          p_shipping_json: { buyer: buyerDisplay, address: parentOrder.deliveryAddress },
          p_lines: ckLines,
          p_ref_code: K.affiliate?.getActiveReferral?.()?.refCode || null
        },
        label: `ORDER: ${subNo}`
      });
    });

    parents.unshift(parentOrder);
    K.logAudit('MARKET_CHECKOUT', orderNo, `${subOrders.length} seller(s) · ${mode} · ${K.fmtMoney(parentGrand)}`);
    K.saveState();
    return { ok: true, status: 'confirmed', parentOrder, subOrders };
  }

  function checkoutCart(opts = {}) {
    const cart = Array.isArray(K.state.marketCart) ? K.state.marketCart.slice() : [];
    const res = checkoutItems(cart, opts);
    if (res.ok) {
      K.state.marketCart = [];
      K.saveState();
    }
    return res;
  }

  // ---- Deterministic State Machine Transition Engine ----
  function transitionSubOrder(subOrderId, nextState, { expectedVersion = null, carrierId = 'OWN_FLEET', note = '', partialRefundEtb = 0 } = {}) {
    const sub = ensureSubOrders().find((s) => K.sameId(s.id, subOrderId));
    if (!sub) return { ok: false, error: 'NOT_FOUND' };
    if (expectedVersion !== null && Number(sub.stateVersion) !== Number(expectedVersion)) {
      return { ok: false, error: 'CONCURRENT_MODIFICATION', currentVersion: sub.stateVersion };
    }

    const allowed = VALID_TRANSITIONS[sub.state] || [];
    if (!allowed.includes(nextState)) {
      return { ok: false, error: 'ILLEGAL_STATE_TRANSITION', from: sub.state, to: nextState };
    }

    const prevState = sub.state;

    // 1. Handle Side Effects by Target State
    if (nextState === 'CANCELLED') {
      (sub.lines || []).forEach((ln) => { if (ln.reservationId) releaseReservation(ln.reservationId); });
      if (sub.paymentMode === 'ESCROW' && Number(sub.escrowHeldEtb || 0) > 0 && K.escrow) {
        K.escrow.refundEscrow({
          subOrderId: sub.id, buyerId: sub.buyerUserId, amountEtb: sub.escrowHeldEtb,
          currency: 'ETB', reason: note || 'Order cancelled', idempotencyKey: `refund:${sub.id}:v${sub.stateVersion}`
        });
        sub.escrowHeldEtb = 0;
      } else if (sub.paymentMode === 'B2B_CREDIT') {
        (K.state.creditLedger || []).forEach((c) => { if (c.docNo === sub.subOrderNo) c.status = 'void'; });
      }
      K.affiliate?.voidCommissionForSubOrder?.(sub.id, note || 'ORDER_CANCELLED');
    } else if (nextState === 'IN_TRANSIT') {
      // Fulfill stock reservations & deduct physical stock on dispatch handover
      const today = K.todayEatIso();
      (sub.lines || []).forEach((ln) => {
        if (ln.reservationId) {
          const rObj = ensureReservations().find((r) => r.id === ln.reservationId);
          if (rObj && rObj.status === 'ACTIVE') rObj.status = 'FULFILLED';
        }
        if (ln.itemId && !ln.stockDeducted) {
          const it = K.state.inventory.find((x) => K.sameId(x.id, ln.itemId));
          if (it) {
            if (!it.branchStock) it.branchStock = {};
            const openBal = K.getItemStock(it, sub.branch);
            const endBal = K.round4(Math.max(0, openBal - Number(ln.qty || 0)));
            it.branchStock[sub.branch] = endBal;
            ln.stockDeducted = true;
            K.state.warehouseLedger.push({
              id: 'wl_' + K.uuid(), docNo: sub.subOrderNo, type: 'OUT', status: 'valid', branch: sub.branch,
              itemId: it.id, itemName: it.name, unit: ln.unit || K.getUnitLabel(it), loc: it.zoneCode || 'A-01',
              openBal, inQty: 0, outQty: Number(ln.qty || 0), endBal, party: sub.buyerName, ref: `MKT ${sub.parentOrderNo}`, date: today
            });
          }
        }
      });
      K.invalidateCaches?.();
    } else if (nextState === 'SETTLED') {
      if (sub.paymentMode === 'ESCROW' && Number(sub.escrowHeldEtb || 0) > 0 && K.escrow) {
        let settleGross = Number(sub.escrowHeldEtb);
        const refAmt = K.round2(Math.min(settleGross, Math.max(0, Number(partialRefundEtb || 0))));
        if (refAmt > 0) {
          K.escrow.refundEscrow({
            subOrderId: sub.id, buyerId: sub.buyerUserId, amountEtb: refAmt,
            currency: 'ETB', reason: note || 'Partial dispute refund', idempotencyKey: `partial_refund:${sub.id}`
          });
          settleGross = K.round2(settleGross - refAmt);
        }
        if (settleGross > 0) {
          K.escrow.settleSubOrder({
            subOrderId: sub.id, sellerId: sub.sellerOrgId, carrierId,
            grossEtb: settleGross, freightEtb: sub.freightEtb, taxEtb: sub.taxEtb,
            currency: 'ETB', idempotencyKey: `settle:${sub.id}`
          });
        }
        sub.escrowHeldEtb = 0;
      }
      K.affiliate?.settleCommissionForSubOrder?.(sub.id);
    } else if (nextState === 'DISPUTED') {
      sub.disputeReason = String(note || K.L('የጥራት ወይም የብዛት ልዩነት', 'Quality or quantity discrepancy'));
    }

    sub.state = nextState;
    sub.stateVersion = Number(sub.stateVersion || 1) + 1;
    sub.updatedAt = Date.now();
    sub.stateHistory = sub.stateHistory || [];
    sub.stateHistory.push({ state: nextState, by: K.curUser?.()?.name || '-', note: String(note || ''), ts: Date.now() });

    K.logAudit(`MKT_${nextState}`, sub.subOrderNo, `${prevState} ➔ ${nextState}`);
    K.saveState();

    K.events?.emit(`SUB_ORDER_${nextState}`, {
      subOrderId: sub.id, subOrderNo: sub.subOrderNo, from: prevState, to: nextState, stateVersion: sub.stateVersion
    }, {
      aggregateType: 'mkt_sub_order', aggregateId: sub.id,
      cloudRpc: K.isUuid(sub.id) ? 'rpc_transition_sub_order' : null,
      cloudParams: { p_sub_order_id: sub.id, p_expected_version: sub.stateVersion - 1, p_next_state: nextState, p_carrier_id: carrierId, p_note: note || null },
      label: `${sub.subOrderNo} ➔ ${nextState}`
    });

    return { ok: true, subOrder: sub };
  }

  // Bridge Confirmed Sub-Order directly to Warehouse Tally Focus Mode (1-Tap!)
  function sendSubOrderToTally(subOrderId) {
    const sub = ensureSubOrders().find((s) => K.sameId(s.id, subOrderId));
    if (!sub) return;
    const tkId = 'tk_' + K.uuid();
    const items = (sub.lines || []).filter((l) => l.itemId).map((l, idx) => ({
      lineKey: `so_${idx}_${l.itemId}`, itemId: l.itemId, name: l.title,
      unit: l.unit || '', loc: 'A-01', target: Number(l.qty || 0), strokes: []
    }));
    if (!items.length) { K.ui?.toast(K.t('noData'), 'warn'); return; }
    K.state.tally.tickets.push({
      id: tkId, dir: 'OUT', docNo: sub.subOrderNo, party: sub.buyerName, branch: sub.branch,
      linkedSubOrderId: sub.id, activeItemKey: items[0].lineKey, activeItemId: items[0].itemId, items
    });
    K.state.tally.activeTicketId = tkId;
    K.state.activeSubTab.tally = 'tickets';
    K.saveState();
    K.ui?.switchMainTab?.('tally');
    K.ui?.toast(`${sub.subOrderNo} ➔ ${K.t('tTally')}`, 'ok');
  }

  // ---- Modals & Tab Renderers for RFQ, Checkout Pro & Orders State Machine ----
  // Zero-Dead-End Custom RFQ Modal (when Buyer searches an unlisted product!)
  function openCustomRfqModal(prefillQuery = '') {
    const qTitle = String(prefillQuery || '').trim();
    K.ui?.openModal(K.L('ልዩ የዋጋ ጥያቄ (Custom RFQ)', 'Request Custom Quote (RFQ)'), `
      <div class="sub-card">
        <div class="muted-sm">${K.esc(K.L('የፈለጉት ምርት ዝርዝር ውስጥ ባይኖርም ፍላጎትዎን ይላኩ — ሻጮች ዋጋ ይመልሱልዎታል።', 'Tell suppliers what you need and receive wholesale quotes directly.'))}</div>
        <label class="lbl">${K.esc(K.L('የምርቱ ስም / ዝርዝር', 'Product Name / Spec'))}</label>
        <input id="crfqTitle" class="inp sm" value="${K.esc(qTitle)}" placeholder="${K.esc(K.L('ለምሳሌ: 40×40 አንግል ብረት 3mm', 'e.g. Angle Iron 40x40 3mm'))}">
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('qty'))}</label><input id="crfqQty" type="number" min="1" step="any" class="inp sm mono" value="20"></div>
          <div><label class="lbl">${K.esc(K.L('የሚፈልጉት ዋጋ (ETB)', 'Target Price (ETB)'))}</label><input id="crfqPrice" type="number" min="0" step="any" class="inp sm mono" value="0"></div>
        </div>
        <input id="crfqNote" class="inp sm" placeholder="${K.esc(K.L('የማስረከቢያ ቦታ ወይም ተጨማሪ መስፈርት...', 'Delivery location or specs...'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.submitCustomRfqModal()">${K.esc(K.L('RFQ ላክ', 'Submit RFQ'))}</button>`);
  }

  function submitCustomRfqModal() {
    const title = String(document.getElementById('crfqTitle')?.value || '').trim();
    if (!title) { K.ui?.toast(K.L('የምርቱን ስም ያስገቡ', 'Enter product name'), 'warn'); return; }
    const qty = Math.max(1, Number(document.getElementById('crfqQty')?.value || 1));
    const target = K.round2(Math.max(0, Number(document.getElementById('crfqPrice')?.value || 0)));
    const note = String(document.getElementById('crfqNote')?.value || '').trim();
    const rfqNo = K.nextDocSeq('RFQ');
    const me = K.curUser?.();
    const rfq = {
      id: 'rfq_' + K.uuid(), rfqNo, listingId: 'custom_' + K.uuid(), itemId: '', title,
      seller: K.L('ሁሉም የተረጋገጡ ሻጮች', 'Verified Suppliers'),
      buyerUserId: me?.id || 'buyer', buyerName: me?.name || K.L('ገዢ', 'Buyer'),
      qty, baseQty: qty, uom: 'PCS', unitLabel: K.L('ፍሬ', 'Pcs'),
      listPriceEtb: target, targetPriceEtb: target, offeredPriceEtb: null,
      status: 'OPEN', expiresAt: Date.now() + 72 * 3600000, note,
      history: [{ by: me?.name || 'Buyer', role: 'BUYER', priceEtb: target, note, ts: Date.now() }],
      createdAt: Date.now()
    };
    ensureRfqs().unshift(rfq);
    K.discovery?.trackSignal?.({ signalType: 'rfq', queryText: title });
    K.logAudit('CUSTOM_RFQ_CREATED', rfqNo, `${title} × ${qty}`);
    K.saveState();
    K.ui?.closeModal(); K.ui?.renderSubTabs?.(); K.ui?.switchSubTab?.('rfqs');
    K.ui?.toast(`${rfqNo} — ${K.t('savedOk')}`, 'ok');
  }

  function openRfqModal(listingId) {
    const lst = getAllMarketplaceListings('all').find((x) => x.id === listingId);
    if (!lst) return;
    const defQty = Math.max(lst.moq || 1, 10);
    const sugP = resolveTierPriceEtb(lst.basePrice, lst.tiers, defQty);
    K.ui?.openModal(`${K.L('የጅምላ ዋጋ ጥያቄ (RFQ)', 'Request for Quote (RFQ)')} · ${lst.title}`, `
      <div class="sub-card">
        <div class="card-row"><span class="muted-sm">${K.esc(lst.seller)}</span><span class="pill teal">${K.esc(fmtCurrency(lst.basePrice))} / ${K.esc(lst.unitLabel)}</span></div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('qty'))}</label><input id="rfqQty" type="number" min="${lst.moq || 1}" step="any" class="inp sm mono" value="${defQty}"></div>
          <div><label class="lbl">${K.esc(K.L('መለኪያ', 'UoM'))}</label><select id="rfqUom" class="sel sm">${UOM_LIST.map((u) => `<option value="${u.code}" ${(lst.baseUom || 'PCS') === u.code ? 'selected' : ''}>${K.esc(K.L(u.am, u.en))}</option>`).join('')}</select></div>
        </div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የሚፈልጉት ዋጋ (ETB)', 'Target Unit Price (ETB)'))}</label><input id="rfqTarget" type="number" min="0" step="any" class="inp sm mono" value="${sugP}"></div>
          <div><label class="lbl">${K.esc(K.L('የሚቆይበት ሰዓት', 'Valid (hrs)'))}</label><input id="rfqHrs" type="number" min="1" max="168" class="inp sm mono" value="48"></div>
        </div>
        <input id="rfqNote" class="inp sm" placeholder="${K.esc(K.L('የአቅርቦት ወይም የማሸጊያ መስፈርት...', 'Delivery or packaging terms...'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.submitRfqModal('${K.escJs(lst.id)}')">${K.esc(K.L('RFQ ላክ', 'Submit RFQ'))}</button>`);
  }

  function submitRfqModal(listingId) {
    const res = createRfq({
      listingId,
      qty: Number(document.getElementById('rfqQty')?.value || 1),
      uom: document.getElementById('rfqUom')?.value || 'PCS',
      targetPriceEtb: Number(document.getElementById('rfqTarget')?.value || 0),
      validHours: Number(document.getElementById('rfqHrs')?.value || 48),
      note: document.getElementById('rfqNote')?.value || ''
    });
    if (!res.ok) { K.ui?.toast(K.formatError(res.error, res), 'err'); return; }
    K.ui?.closeModal(); K.ui?.renderSubTabs?.(); K.ui?.switchSubTab?.('rfqs');
    K.ui?.toast(`${res.rfq.rfqNo} — ${K.t('savedOk')}`, 'ok');
  }

  function openCounterRfqModal(rfqId) {
    const r = ensureRfqs().find((x) => K.sameId(x.id, rfqId));
    if (!r) return;
    K.ui?.openModal(`${K.L('የዋጋ ምላሽ (Counter-Offer)', 'Send Counter-Offer')} · ${r.rfqNo}`, `
      <div class="sub-card">
        <b>${K.esc(r.title)} × ${K.fmtNum(r.baseQty)} ${K.esc(r.unitLabel)}</b>
        <div class="muted-sm">${K.esc(K.L('የገዢው ጥያቄ', 'Buyer Target'))}: <b class="mono">${K.esc(fmtCurrency(r.targetPriceEtb))}</b></div>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.L('የሻጭ ዋጋ (ETB)', 'Offered Price (ETB)'))}</label><input id="crPrice" type="number" min="1" step="any" class="inp sm mono" value="${r.offeredPriceEtb || r.targetPriceEtb}"></div>
          <div><label class="lbl">${K.esc(K.L('የሚቆይበት (ሰዓት)', 'Valid (hrs)'))}</label><input id="crHrs" type="number" min="1" max="168" class="inp sm mono" value="48"></div>
        </div>
        <input id="crNote" class="inp sm" placeholder="${K.esc(K.t('notePh'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn primary" onclick="KoraCommerce.confirmCounterRfq('${K.escJs(r.id)}')">${K.esc(K.L('ምላሽ ላክ', 'Send Offer'))}</button>`);
  }

  function openAcceptRfqModal(rfqId) {
    const r = ensureRfqs().find((x) => K.sameId(x.id, rfqId));
    if (!r) return;
    const agreed = Number(r.offeredPriceEtb ?? r.targetPriceEtb);
    const estTot = K.round2(agreed * Number(r.baseQty || 0));
    K.ui?.openModal(`${K.L('ድርድር አጽድቅና እዘዝ', 'Accept Quote & Order')} · ${r.rfqNo}`, `
      <div class="sub-card">
        <b>${K.esc(r.title)} × ${K.fmtNum(r.baseQty)} ${K.esc(r.unitLabel)}</b>
        <div class="card-row"><span>${K.esc(K.L('የተስማማ ዋጋ', 'Agreed Total'))}</span><b class="mono" style="color:var(--teal);">${K.esc(fmtCurrency(estTot))}</b></div>
        <label class="lbl">${K.esc(K.L('የክፍያ ዘዴ', 'Settlement Mode'))}</label>
        <select id="arMode" class="sel sm">
          <option value="ESCROW">${K.esc(K.L('Escrow ጥበቃ (Telebirr / CBE / Chapa)', 'Platform Escrow (Protected)'))}</option>
          <option value="B2B_CREDIT">${K.esc(K.L('B2B ዱቤ (Credit Limit)', 'Verified B2B Credit'))}</option>
          <option value="COD">${K.esc(K.L('በርክክብ ጊዜ (COD)', 'Cash on Delivery (COD)'))}</option>
        </select>
        <input id="arAddr" class="inp sm" placeholder="${K.esc(K.t('dropoff'))}">
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.confirmAcceptRfq('${K.escJs(r.id)}')">${K.esc(K.t('confirm'))}</button>`);
  }

  function openCheckoutModal() {
    const cart = Array.isArray(K.state.marketCart) ? K.state.marketCart : [];
    if (!cart.length) return;
    checkoutDraftKey = 'cartck_' + K.uuid();
    const grand = K.round2(cart.reduce((s, x) => s + Number(x.qty || 0) * ((x.bulkPrice > 0 && x.qty >= (x.bulkMin || 10)) ? x.bulkPrice : x.basePrice), 0));
    const custOpts = (K.state.customers || []).map((c) => `<option value="${K.esc(c.name)}">`).join('');

    K.ui?.openModal(K.L('ደህንነቱ የተጠበቀ ክፍያ (Escrow / B2B)', 'Secure Checkout (Escrow / B2B)'), `
      <div class="sub-card">
        <div class="card-row"><span>${cart.length} ${K.esc(K.L('ዕቃዎች', 'items'))}</span><b class="mono" style="color:var(--teal);font-size:15px;">${K.esc(fmtCurrency(grand))}</b></div>
        <label class="lbl">${K.esc(K.L('የክፍያ ሞዴል (Hybrid)', 'Settlement Mode'))}</label>
        <select id="ckMode" class="sel sm" onchange="document.getElementById('ckGwBox').style.display=this.value==='ESCROW'?'block':'none';document.getElementById('ckDueBox').style.display=this.value==='B2B_CREDIT'?'block':'none';">
          <option value="ESCROW">${K.esc(K.L('🔒 Escrow ጥበቃ (e-POD ሲረጋገጥ ይለቀቃል)', '🔒 Platform Escrow (Release on e-POD)'))}</option>
          <option value="B2B_CREDIT">${K.esc(K.L('🏢 B2B ዱቤ (Credit Ledger)', '🏢 Verified B2B Credit'))}</option>
          <option value="COD">${K.esc(K.L('🚚 በርክክብ ጊዜ ክፍያ (COD)', '🚚 Cash on Delivery (COD)'))}</option>
        </select>
        <div id="ckGwBox">
          <label class="lbl">${K.esc(K.L('የክፍያ መንገድ', 'Payment Gateway'))}</label>
          <select id="ckGw" class="sel sm">
            <option value="TELEBIRR">Telebirr</option>
            <option value="CBE_BIRR">CBE Birr / Bank</option>
            <option value="CHAPA">Chapa / Card</option>
          </select>
        </div>
        <div id="ckDueBox" style="display:none;">
          <label class="lbl">${K.esc(K.t('dueDate'))}</label>
          <input id="ckDue" type="date" class="inp sm" value="${K.esc(K.todayEatIso(14))}">
        </div>
        <label class="lbl">${K.esc(K.t('customer'))}</label>
        <input id="ckBuyer" class="inp sm" list="ckCustDL" value="${K.esc(K.curUser?.()?.name || '')}"><datalist id="ckCustDL">${custOpts}</datalist>
        <div class="grid-2">
          <div><label class="lbl">${K.esc(K.t('dropoff'))}</label><input id="ckAddr" class="inp sm" placeholder="${K.esc(K.L('ቦሌ / አድራሻ', 'Bole / Delivery Address'))}"></div>
          <div><label class="lbl">${K.esc(K.t('transportCost'))} (ETB)</label><input id="ckFrt" type="number" min="0" step="any" class="inp sm mono" value="${global.KoraCommercePdp ? global.KoraCommercePdp.estimateOrderFreight(cart, 15).estimatedRateEtb : 0}"></div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommerce.confirmCheckoutModal(this)">${K.ico('shield', 'ic-xs')}<span>${K.esc(K.L('ትዕዛዝ አረጋግጥ', 'Confirm Order'))}</span></button>`);
  }

  function confirmCheckoutModal(btn = null) {
    K.ui?.withBusy(btn, async () => {
      const res = checkoutCart({
        paymentMode: document.getElementById('ckMode')?.value || 'ESCROW',
        gateway: document.getElementById('ckGw')?.value || 'TELEBIRR',
        buyerName: document.getElementById('ckBuyer')?.value || '',
        deliveryAddress: document.getElementById('ckAddr')?.value || '',
        dueDate: document.getElementById('ckDue')?.value || K.todayEatIso(14),
        freightEtb: Number(document.getElementById('ckFrt')?.value || 0),
        idempotencyKey: checkoutDraftKey || ('cartck_' + K.uuid())
      });
      if (!res.ok) {
        K.ui?.toast(K.formatError(res.error, res), 'err');
        return;
      }
      checkoutDraftKey = '';
      K.ui?.closeModal(); K.ui?.renderBottomNav?.(); K.ui?.renderSubTabs?.(); K.ui?.switchSubTab?.('orders');
      K.ui?.toast(`${res.parentOrder.orderNo} (${res.subOrders.length}) — ${K.t('savedOk')}`, 'ok');
    });
  }

  function buildSubOrderInvoiceHtml(s) {
    return `
      <div style="background:#fff;color:#0f172a;padding:22px;font-family:system-ui,Arial,sans-serif;max-width:740px;margin:0 auto;">
        <div style="display:flex;justify-content:space-between;border-bottom:2.5px solid #0d9488;padding-bottom:10px;margin-bottom:14px;">
          <div>
            <div style="font-size:18px;font-weight:900;">${K.esc(s.sellerName)}</div>
            <div style="font-size:11px;color:#0d9488;font-weight:800;">${K.esc(K.L('የገበያ ንግድ ኢንቮይስ (COMMERCIAL INVOICE)', 'COMMERCIAL TAX INVOICE · TRADE ASSURANCE'))}</div>
          </div>
          <div style="text-align:right;font-family:monospace;font-size:12px;">
            <b>INV: ${K.esc(s.subOrderNo)}</b><br>
            ${K.esc(K.fmtDateDisplay(s.date))} · ${K.esc(s.currency)} (FX ${s.fxRateSnapshot})
          </div>
        </div>
        <div style="font-size:12px;margin-bottom:12px;display:flex;justify-content:space-between;">
          <div><b>${K.esc(K.L('ገዢ', 'Bill To'))}:</b> ${K.esc(s.buyerName)}<br><span style="color:#475569;">${K.esc(s.deliveryAddress || '-')}</span></div>
          <div style="text-align:right;"><b>${K.esc(K.L('ክፍያ', 'Settlement'))}:</b> ${K.esc(s.paymentMode)}<br><span style="color:#0d9488;font-weight:800;">${K.esc(s.state)}</span></div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12px;margin-bottom:12px;">
          <thead><tr style="background:#f1f5f9;">
            <th style="border:1px solid #cbd5e1;padding:7px;text-align:left;">${K.esc(K.L('ዕቃ', 'Item'))}</th>
            <th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.t('qty'))}</th>
            <th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.t('unitPrice'))}</th>
            <th style="border:1px solid #cbd5e1;padding:7px;text-align:right;">${K.esc(K.L('ድምር', 'Total'))}</th>
          </tr></thead>
          <tbody>
            ${(s.lines || []).map((l) => `<tr>
              <td style="border:1px solid #cbd5e1;padding:7px;">${K.esc(l.title)}</td>
              <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;font-family:monospace;">${K.fmtNum(l.qty)} ${K.esc(l.unit || '')}</td>
              <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;font-family:monospace;">${K.esc(fmtCurrency(l.unitPriceEtb, s.currency))}</td>
              <td style="border:1px solid #cbd5e1;padding:7px;text-align:right;font-family:monospace;">${K.esc(fmtCurrency(l.lineTotalEtb, s.currency))}</td>
            </tr>`).join('')}
          </tbody>
        </table>
        <div style="margin-left:auto;max-width:290px;font-size:12.5px;font-family:monospace;">
          <div style="display:flex;justify-content:space-between;padding:4px 0;"><span>Subtotal:</span><span>${K.esc(fmtCurrency(s.subtotalEtb, s.currency))}</span></div>
          ${s.taxEtb > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;"><span>VAT / Tax:</span><span>${K.esc(fmtCurrency(s.taxEtb, s.currency))}</span></div>` : ''}
          ${s.freightEtb > 0 ? `<div style="display:flex;justify-content:space-between;padding:4px 0;"><span>Freight:</span><span>${K.esc(fmtCurrency(s.freightEtb, s.currency))}</span></div>` : ''}
          <div style="display:flex;justify-content:space-between;padding:8px 0;border-top:2px solid #0f172a;font-size:15px;font-weight:900;color:#0f766e;">
            <span>GRAND TOTAL:</span><span>${K.esc(fmtCurrency(s.grandTotalEtb, s.currency))}</span>
          </div>
        </div>
      </div>`;
  }

  function printSubOrderInvoice(subOrderId) {
    const s = ensureSubOrders().find((x) => K.sameId(x.id, subOrderId));
    if (!s) return;
    K.ui?.printHtml?.(buildSubOrderInvoiceHtml(s), `Invoice_${s.subOrderNo}`);
  }

  function renderRfqsTab(root) {
    const list = ensureRfqs();
    const now = Date.now();
    root.innerHTML = `
      <div class="card-row">
        <b>${K.esc(K.L('የB2B ዋጋ ድርድሮች (RFQ)', 'B2B RFQ Negotiations'))}</b>
        <span class="pill primary">${list.length}</span>
      </div>
      <div class="cards-grid">
        ${list.map((r) => {
          const expired = (r.status === 'OPEN' || r.status === 'COUNTERED') && now > Number(r.expiresAt || 0);
          const st = expired ? 'EXPIRED' : r.status;
          const cls = st === 'ACCEPTED' ? 'emerald' : (st === 'COUNTERED' ? 'primary' : (st === 'REJECTED' || st === 'EXPIRED' ? 'rose' : 'amber'));
          return `
            <div class="card">
              <div class="card-row"><b class="mono" style="color:var(--teal);">${K.esc(r.rfqNo)}</b><span class="pill ${cls}">${K.esc(st)}</span></div>
              <b>${K.esc(r.title)} · ${K.fmtNum(r.baseQty)} ${K.esc(r.unitLabel)}</b>
              <div class="muted-sm">${K.esc(r.buyerName)} ➔ ${K.esc(r.seller)}</div>
              <div class="card-row mono" style="font-size:12px;">
                <span>${K.esc(K.L('የተጠየቀ', 'Target'))}: ${K.esc(fmtCurrency(r.targetPriceEtb))}</span>
                ${r.offeredPriceEtb ? `<b style="color:var(--emerald-ink);">${K.esc(K.L('ምላሽ', 'Offer'))}: ${K.esc(fmtCurrency(r.offeredPriceEtb))}</b>` : ''}
              </div>
              ${r.note ? `<div class="muted-sm">${K.esc(r.note)}</div>` : ''}
              ${(st === 'OPEN' || st === 'COUNTERED') ? `
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:2px;">
                  <button type="button" class="btn soft-primary sm" onclick="KoraCommerce.openCounterRfqModal('${K.escJs(r.id)}')">${K.esc(K.L('ዋጋ መልስ', 'Counter'))}</button>
                  <button type="button" class="btn teal sm" style="flex:1;" onclick="KoraCommerce.openAcceptRfqModal('${K.escJs(r.id)}')">${K.esc(K.L('ተቀበልና እዘዝ', 'Accept & Order'))}</button>
                  <button type="button" class="btn danger sm" onclick="KoraCommerce.rejectRfqUI('${K.escJs(r.id)}')">${K.ico('close', 'ic-xs')}</button>
                </div>` : ''}
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.L('ምንም የዋጋ ድርድር የለም', 'No RFQs yet'), K.L('ከገበያ ዕቃ ላይ RFQ በመንካት ድርድር ይጀምሩ', 'Start negotiating bulk pricing from any Market item')) : K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function renderOrdersTab(root) {
    const subs = ensureSubOrders();
    const escSum = K.escrow?.getEscrowSummary?.('ETB') || { escrowHeldEtb: 0, sellerPayableEtb: 0, platformFeeEtb: 0, balanced: true };
    const priv = K.state.privacyBlur ? ' priv-blur' : '';

    root.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi teal"><span class="kpi-lbl">${K.esc(K.L('Escrow የተያዘ', 'Escrow Held'))}</span><span class="kpi-val sm${priv}">${K.esc(fmtCurrency(escSum.escrowHeldEtb))}</span></div>
        <div class="kpi emerald"><span class="kpi-lbl">${K.esc(K.L('ለሻጭ የተለቀቀ', 'Seller Payouts'))}</span><span class="kpi-val sm${priv}">${K.esc(fmtCurrency(escSum.sellerPayableEtb))}</span></div>
      </div>
      <div class="card-row">
        <b>${K.esc(K.L('የገበያ ትዕዛዞች (Order-to-Delivery)', 'Marketplace Sub-Orders'))} (${subs.length})</b>
        <span class="pill ${escSum.balanced ? 'emerald' : 'rose'}">${escSum.balanced ? '✓ Double-Entry Balanced' : '! Check Ledger'}</span>
      </div>
      <div class="cards-grid">
        ${subs.map((s) => {
          const m = STATE_META[s.state] || STATE_META.DRAFT;
          const nextMap = {
            CONFIRMED_ESCROW: { st: 'ASSIGNED', lbl: K.L('ሹፌር መድብ', 'Assign Carrier') },
            ASSIGNED:         { st: 'IN_TRANSIT', lbl: K.L('ወደ ጉዞ አስወጣ', 'Dispatch Transit') },
            IN_TRANSIT:       { st: 'EPOD_VERIFIED', lbl: K.L('e-POD አረጋግጥ', 'Verify e-POD') },
            EPOD_VERIFIED:    { st: 'SETTLED', lbl: K.L('ክፍያ ልቀቅ (Settle)', 'Settle Escrow') }
          };
          const nx = nextMap[s.state];
          return `
            <div class="card" style="${s.state === 'CANCELLED' ? 'opacity:0.62;' : ''}">
              <div class="card-row">
                <b class="mono" style="color:var(--teal);">${K.esc(s.subOrderNo)}</b>
                <span class="pill ${m.cls}">${K.esc(K.L(m.am, m.en))}</span>
              </div>
              <div class="card-row">
                <b>${K.esc(s.buyerName)} ➔ ${K.esc(s.sellerName)}</b>
                <span class="pill primary" style="font-size:10px;">${K.esc(s.paymentMode)}</span>
              </div>
              <div class="muted-sm">${(s.lines || []).map((l) => `${K.esc(l.title)} × ${K.fmtNum(l.qty)} ${K.esc(l.unit)}`).join(' · ')}</div>
              <div class="card-row mono" style="font-size:12.5px;">
                <b class="${priv}">${K.esc(fmtCurrency(s.grandTotalEtb))}</b>
                ${s.escrowHeldEtb > 0 ? `<span class="pill teal${priv}">🔒 ${K.esc(fmtCurrency(s.escrowHeldEtb))}</span>` : `<span class="muted-sm">v${s.stateVersion}</span>`}
              </div>
              ${s.disputeReason ? `<div class="muted-sm" style="color:var(--rose-ink);">⚠ ${K.esc(s.disputeReason)}</div>` : ''}
              <div style="display:flex;gap:5px;flex-wrap:wrap;margin-top:2px;">
                ${nx ? `<button type="button" class="btn teal sm" style="flex:1;" onclick="KoraCommerce.transitionOrderUI('${K.escJs(s.id)}',${s.stateVersion},'${nx.st}')">➔ ${K.esc(nx.lbl)}</button>` : ''}
                ${(s.state === 'CONFIRMED_ESCROW' || s.state === 'ASSIGNED') ? `<button type="button" class="btn soft-primary sm" onclick="KoraCommerce.sendSubOrderToTally('${K.escJs(s.id)}')" title="${K.esc(K.t('sendToTally'))}">${K.ico('tally', 'ic-xs')}</button>` : ''}
                <button type="button" class="btn muted sm" onclick="KoraCommerce.printSubOrderInvoice('${K.escJs(s.id)}')" title="${K.esc(K.L('ኢንቮይስ አትም', 'Print Commercial Invoice'))}">${K.ico('printer', 'ic-xs')}</button>
                <button type="button" class="btn soft-primary sm" onclick="KoraComm?.openMarketOrderShare?.('${K.escJs(s.id)}')" title="${K.esc(K.L('አጋራ / ላክ', 'Share / Export'))}">${K.ico('share', 'ic-xs')}</button>
                ${(s.state === 'IN_TRANSIT' || s.state === 'EPOD_VERIFIED') ? `<button type="button" class="btn amber sm" onclick="KoraCommerce.transitionOrderUI('${K.escJs(s.id)}',${s.stateVersion},'DISPUTED')">${K.esc(K.L('ክርክር', 'Dispute'))}</button>` : ''}
                ${s.state === 'DISPUTED' ? `<button type="button" class="btn emerald sm" onclick="KoraCommerce.transitionOrderUI('${K.escJs(s.id)}',${s.stateVersion},'SETTLED')">${K.esc(K.L('ፍታ / Settle', 'Resolve'))}</button>` : ''}
                ${['DRAFT', 'QUOTED_RFQ', 'CONFIRMED_ESCROW', 'ASSIGNED', 'DISPUTED'].includes(s.state) ? `<button type="button" class="btn danger sm" onclick="KoraCommerce.transitionOrderUI('${K.escJs(s.id)}',${s.stateVersion},'CANCELLED')">${K.esc(K.t('cancel'))}</button>` : ''}
              </div>
            </div>`;
        }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.L('ምንም የገበያ ትዕዛዝ የለም', 'No marketplace orders yet'), K.L('ከቅርጫት ወይም ከRFQ ትዕዛዝ ሲፈጽሙ እዚህ ይታያል', 'Checkout from Cart or accept an RFQ to track orders here')) : K.esc(K.t('noData'))}</div>`}
      </div>`;
  }

  function renderCartPro(root) {
    const cart = Array.isArray(K.state.marketCart) ? K.state.marketCart : [];
    const linePrice = (x) => (x.bulkPrice > 0 && x.qty >= (x.bulkMin || 10)) ? x.bulkPrice : x.basePrice;
    const grand = K.round2(cart.reduce((s, x) => s + Number(x.qty || 0) * linePrice(x), 0));
    root.innerHTML = `
      <div class="card-row">
        <b>${K.esc(K.L('የገበያ ቅርጫት (Multi-Seller)', 'Market Cart'))}</b>
        <div style="display:flex;gap:5px;flex-wrap:wrap;">
          ${cart.length ? `<button type="button" class="btn muted sm" onclick="KoraAdmin.cartToProforma()">${K.ico('form', 'ic-xs')}<span>${K.esc(K.L('ፕሮፎርማ', 'Proforma'))}</span></button>` : ''}
          ${cart.length ? `<button type="button" class="btn teal sm" onclick="KoraCommerce.openCheckoutModal()">${K.ico('shield', 'ic-xs')}<span>${K.esc(K.L('ክፈል (Escrow/B2B)', 'Checkout'))}</span></button>` : ''}
        </div>
      </div>
      <div class="card">
        ${cart.map((x, idx) => `
          <div class="card-row" style="padding:6px 0;border-bottom:1px dashed var(--border);">
            <div style="min-width:0;flex:1;">
              <b>${K.esc(x.title)}</b>
              <div class="muted-sm mono">${K.esc(fmtCurrency(linePrice(x)))} × ${K.fmtNum(x.qty)} ${K.esc(x.unit || '')}${x.seller ? ` · ${K.esc(x.seller)}` : ''}</div>
            </div>
            <div style="display:flex;align-items:center;gap:4px;">
              <input type="number" min="1" class="inp sm mono" style="width:66px;" value="${x.qty}" onchange="KoraAdmin.setCartQtyInline(${idx},this.value)">
              <button type="button" class="icon-btn sm" style="color:var(--rose);" onclick="KoraAdmin.remCartItemInline(${idx})">${K.ico('close', 'ic-xs')}</button>
            </div>
          </div>`).join('') || (global.KoraUX ? global.KoraUX.emptyHtml(K.L('ቅርጫቱ ባዶ ነው', 'Cart is empty'), K.L('ከገበያ ዕቃዎችን ይጨምሩ', 'Add items from Market')) : `<div style="text-align:center;color:var(--muted);padding:20px;">${K.esc(K.t('noData'))}</div>`)}
        ${cart.length ? `
          <div class="card-row" style="padding-top:8px;">
            <b>${K.esc(K.L('ጠቅላላ ድምር', 'Total'))}</b>
            <b class="mono" style="color:var(--teal);font-size:15px;">${K.esc(fmtCurrency(grand))}</b>
          </div>` : ''}
      </div>`;
  }

  // ---------------------------------------------------------------------------
  // 7. Enhanced Commerce Pro Market Renderer (Plug-in Drop-in for Market Tab)
  // ---------------------------------------------------------------------------
  function renderMarket(sub, root) {
    if (!K.canAccessMainTab('market')) {
      root.innerHTML = `<div class="card" style="text-align:center;color:var(--rose);padding:24px;">${K.esc(K.t('hiddenVal'))}</div>`;
      return;
    }
    if (global.KoraCommercePdp) { global.KoraCommercePdp.renderMarketplaceView(sub || 'all', root); return; }
    if (sub === 'cart') { renderCartPro(root); return; }
    if (sub === 'rfqs') { renderRfqsTab(root); return; }
    if (sub === 'orders') { renderOrdersTab(root); return; }

    try {
      sweepExpiredReservations();
      const q = (document.getElementById('globalSearch')?.value || '').trim().toLowerCase();
      const source = getAllMarketplaceListings(sub || 'all');
      const mCats = Array.from(new Set(source.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-'))).sort((a, b) => a.localeCompare(b));
      const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && mCats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
      const all = source.filter((a) => (activeCat === 'ALL' || (a.category || '').trim() === activeCat) && (!q || `${a.title} ${a.category} ${a.seller}`.toLowerCase().includes(q)));

      const sig = `${sub}|${activeCat}|${q}`;
      if (sig !== lastMktSig) { lastMktSig = sig; mktPageLimit = 48; }
      const activeCur = getActiveCurrency();
      const holdsCnt = getActiveReservations().length;

      root.innerHTML = `
        ${mCats.length > 1 ? `
          <div class="chip-row" role="tablist" aria-label="${K.esc(K.L('ምድቦች', 'Categories'))}">
            <button type="button" class="f-chip ${activeCat === 'ALL' ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('ALL')">${K.esc(K.L('ሁሉም', 'All'))}</button>
            ${mCats.map((c) => `<button type="button" class="f-chip ${activeCat === c ? 'on' : ''}" onclick="Kora.ui.setCategoryFilter('${K.escJs(c)}')">${K.esc(c)}</button>`).join('')}
          </div>` : ''}

        <div class="card-row">
          <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
            <button type="button" class="btn teal sm" onclick="KoraCommerce.openPublishModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ወደ ገበያ አሳትም', 'Publish'))}</span></button>
            <button type="button" class="btn muted sm" onclick="KoraAdmin.openAdModal()">${K.ico('sparkles', 'ic-xs')}<span>${K.esc(K.L('ማስታወቂያ', 'Post Ad'))}</span></button>
            ${holdsCnt ? `<button type="button" class="btn amber sm" onclick="KoraCommerce.openHoldsModal()">🔒 ${holdsCnt}</button>` : ''}
          </div>
          <div style="display:flex;gap:5px;align-items:center;">
            <select class="sel sm mono" style="width:auto;height:34px;min-height:34px;padding:0 8px;" aria-label="Currency" onchange="KoraCommerce.setDisplayCurrency(this.value)">
              ${CURRENCIES.map((c) => `<option value="${c.code}" ${c.code === activeCur.code ? 'selected' : ''}>${c.code}</option>`).join('')}
            </select>
            ${(K.isOwner() || K.hasPerm('banks')) ? `<button type="button" class="icon-btn sm" onclick="KoraCommerce.openFxModal()" title="FX" aria-label="FX Rates">${K.ico('globe', 'ic-xs')}</button>` : ''}
          </div>
        </div>

        <div class="cards-grid">
          ${all.slice(0, mktPageLimit).map((a) => {
            const img = K.getSafeImgSrc(K.getAttachment(a.photoRef));
            const tiersHtml = (a.tiers || []).slice(0, 2).map((t) =>
              `<span class="pill emerald" style="font-size:10px;">${K.fmtNum(t.minQty)}+: ${K.esc(fmtCurrency(t.unitPrice))}</span>`
            ).join('');
            return `
              <div class="card">
                ${img ? `<img src="${K.esc(img)}" loading="lazy" decoding="async" style="width:100%;height:120px;object-fit:cover;border-radius:12px;">` : ''}
                <div class="card-row">
                  <b>${K.esc(a.title)}</b>
                  <span class="pill ${a.stock > 0 ? 'emerald' : 'rose'}">${a.stock > 0 ? K.fmtNum(a.stock) : '0'} ${K.esc(a.unitLabel)}</span>
                </div>
                <div class="card-row">
                  <b class="mono" style="color:var(--teal);font-size:14px;">${K.esc(fmtCurrency(a.basePrice))} / ${K.esc(a.unitLabel)}</b>
                  <span class="muted-sm">${K.esc(a.category)}</span>
                </div>
                <div style="display:flex;gap:4px;flex-wrap:wrap;align-items:center;">
                  ${a.isPublished ? `<span class="pill teal" style="font-size:10px;">${K.esc(a.visibility === 'PRIVATE_B2B' ? 'B2B' : 'B2B/B2C')}</span>` : ''}
                  ${a.moq > 1 ? `<span class="pill primary" style="font-size:10px;">MOQ ${K.fmtNum(a.moq)}</span>` : ''}
                  ${tiersHtml}
                </div>
                <div style="display:flex;gap:6px;margin-top:2px;">
                  <button type="button" class="btn soft-primary sm" onclick="KoraCommerce.openOrderConfigModal('${K.escJs(a.id)}')">+ ${K.esc(K.L('ቅርጫት', 'Order'))}</button>
                  <button type="button" class="btn muted sm" onclick="KoraCommerce.openRfqModal('${K.escJs(a.id)}')">RFQ</button>
                  <button type="button" class="btn soft-teal sm" style="flex:1;" onclick="KoraAdmin.shareAdOrder('${K.escJs(a.id)}')">${K.ico('send', 'ic-xs')}<span>${K.esc(K.L('ላክ', 'Share'))}</span></button>
                  ${a.isCustomAd && K.isOwner() ? `<button type="button" class="btn danger sm" onclick="KoraAdmin.delAd('${K.escJs(a.id)}')">${K.ico('trash', 'ic-xs')}</button>` : ''}
                </div>
              </div>`;
          }).join('') || `<div style="grid-column:1/-1;">${global.KoraUX ? global.KoraUX.emptyHtml(K.t('noData'), '', `<button type="button" class="btn teal sm" onclick="KoraCommerce.openPublishModal()">${K.ico('plus', 'ic-xs')}<span>${K.esc(K.L('ወደ ገበያ አሳትም', 'Publish'))}</span></button>`) : K.esc(K.t('noData'))}</div>`}
          ${all.length > mktPageLimit ? `<button type="button" class="btn muted sm" style="grid-column:1/-1;" onclick="KoraCommerce.loadMore()">${K.esc(K.L(`ተጨማሪ አሳይ (${mktPageLimit}/${all.length})`, `Load More (${mktPageLimit}/${all.length})`))}</button>` : ''}
        </div>`;
    } catch (err) {
      K.recordRuntimeError?.('commerce.render', err?.message || String(err));
      KoraAdmin?.renderMarket?.(sub, root);
    }
  }

  const KoraCommerce = {
    CURRENCIES, UOM_LIST, INCOTERMS,
    getFxRates, getActiveCurrency, convertFromEtb, fmtCurrency, setDisplayCurrency,
    getUomDef, getUomLabel, convertToBaseQty, estimateWeightKg,
    resolveTierPriceEtb, buildSafeListingView, getAllMarketplaceListings,
    sweepExpiredReservations, reserveStockAtomic, releaseReservation, getActiveReservations,
    publishItemListing, openPublishModal, savePublishModal, onPubPhotoPick, setPubCoverPhoto, removePubPhoto, togglePubCommFields,
    openOrderConfigModal, confirmOrderHold, confirmOrderToCart,
    onOrderCfgChange(k, v) {
      if (!orderCfgDraft) return;
      orderCfgDraft[k] = k === 'qty' ? Math.max(0.01, Number(v || 1)) : String(v || 'PCS');
      orderCfgDraft._refresh?.();
    },
    openHoldsModal,
    releaseHoldUI(id) { releaseReservation(id); openHoldsModal(); K.ui?.renderView?.(); },
    openFxModal, saveFxRates,
    VALID_TRANSITIONS, STATE_META,
    getOpenRfqCount, getActiveOrderCount,
    createRfq, counterRfq, acceptRfq, rejectRfq,
    checkoutItems, checkoutCart, transitionSubOrder, sendSubOrderToTally,
    openCustomRfqModal, submitCustomRfqModal, openRfqModal, submitRfqModal, openCounterRfqModal, openAcceptRfqModal, openCheckoutModal, confirmCheckoutModal,
    buildSubOrderInvoiceHtml, printSubOrderInvoice,
    confirmCounterRfq(id) {
      const r = counterRfq(id, document.getElementById('crPrice')?.value, document.getElementById('crHrs')?.value, document.getElementById('crNote')?.value);
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      K.ui?.closeModal(); K.ui?.renderSubTabs?.(); K.ui?.renderView?.(); K.ui?.toast(K.t('savedOk'), 'ok');
    },
    confirmAcceptRfq(id, btn = null) {
      K.ui?.withBusy(btn, async () => {
        const r = acceptRfq(id, { paymentMode: document.getElementById('arMode')?.value || 'ESCROW', deliveryAddress: document.getElementById('arAddr')?.value || '' });
        if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderSubTabs?.(); K.ui?.switchSubTab?.('orders'); K.ui?.toast(K.t('savedOk'), 'ok');
      });
    },
    rejectRfqUI(id) { rejectRfq(id); K.ui?.renderSubTabs?.(); K.ui?.renderView?.(); },
    transitionOrderUI(id, ver, nextSt) {
      const r = transitionSubOrder(id, nextSt, { expectedVersion: ver });
      if (!r.ok) { K.ui?.toast(K.formatError(r.error, r), 'err'); return; }
      K.ui?.renderAll?.(); K.ui?.toast(`${r.subOrder.subOrderNo} ➔ ${nextSt}`, 'ok');
    },
    loadMore() { mktPageLimit += 48; K.vib(10); K.ui?.renderView?.(); },
    renderRfqsTab, renderOrdersTab, renderCartPro,
    renderMarket
  };

  K.commerce = KoraCommerce;
  global.KoraCommerce = KoraCommerce;
})(window);
