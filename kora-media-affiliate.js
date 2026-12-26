// =============================================================================
// ኮራ ስቶክ (Kora Stock v52) — Product Media Pipeline & Affiliate/Broker Engine
// (kora-media-affiliate.js)
// • Client-Side Canvas Compression: Max 1080px, ~150KB target (WebP/JPEG, <=2MB cap)
// • Up to 5 Photos per listing (Camera/Gallery, Cover toggle, Reorder, Delete)
// • ?ref=BROKER_CODE URL Attribution Capture (30-day persistence)
// • Escrow-Synced Commission Lifecycle: PENDING -> AVAILABLE -> PAID | VOIDED
// • Anti-Fraud: Blocks Self-Referral & Same-Branch Collusion
// • One-Tap Share Kit (Web Share API with Photo + Telegram + WhatsApp + Copy Link)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora;
  if (!K) return;

  const MEDIA_FUNCTION = K.CONFIG?.NOTIFY_FUNCTION || 'kora-notify';
  const MAX_FILES_PER_LISTING = 5;
  const MAX_FILE_BYTES = 2 * 1024 * 1024;   // 2MB hard limit
  const TARGET_BYTES = 155 * 1024;          // ~150KB fast-network target
  const MAX_DIM = 1080;                     // Max 1080px edge
  const ALLOWED_MIMES = new Set(['image/webp', 'image/jpeg', 'image/png', 'image/jpg']);
  const REF_STORAGE_KEY = 'korastock_active_ref_v52';
  const REF_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  // ===========================================================================
  // 1. CLIENT-SIDE AUTO-COMPRESSION & 5-PHOTO MEDIA PIPELINE
  // ===========================================================================
  async function compressProductPhoto(file, maxDim = MAX_DIM, targetBytes = TARGET_BYTES) {
    if (!file) throw new Error('NO_FILE');
    const mime = String(file.type || '').toLowerCase();
    if (mime && !ALLOWED_MIMES.has(mime)) throw new Error('INVALID_MIME_TYPE');

    // Node/headless fallback or already tiny WebP
    if (typeof document === 'undefined' || typeof createImageBitmap !== 'function') {
      if (file.size > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
      return file;
    }

    const bitmap = await createImageBitmap(file);
    let width = bitmap.width || maxDim;
    let height = bitmap.height || maxDim;
    if (Math.max(width, height) > maxDim) {
      const ratio = maxDim / Math.max(width, height);
      width = Math.max(1, Math.round(width * ratio));
      height = Math.max(1, Math.round(height * ratio));
    }

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close?.();

    const encode = (outType, quality) =>
      new Promise((resolve) => canvas.toBlob((b) => resolve(b), outType, quality));

    // Try WebP first (best ~150KB quality), fallback to JPEG if browser lacks WebP encoder
    let outMime = 'image/webp';
    let blob = await encode('image/webp', 0.80);
    if (!blob || blob.type !== 'image/webp') {
      outMime = 'image/jpeg';
      blob = await encode('image/jpeg', 0.82);
    }

    // Progressive quality step-down to hit ~150KB target for slow networks
    const qualities = [0.68, 0.56, 0.45];
    for (const q of qualities) {
      if (blob && blob.size <= targetBytes) break;
      const next = await encode(outMime, q);
      if (next && next.size < (blob?.size || Infinity)) blob = next;
    }

    if (!blob || blob.size > MAX_FILE_BYTES) throw new Error('FILE_TOO_LARGE');
    const ext = outMime === 'image/webp' ? 'webp' : 'jpg';
    return new File([blob], `kora_prod_${Date.now()}.${ext}`, { type: outMime });
  }

  function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('READ_FAILED'));
      fr.readAsDataURL(file);
    });
  }

  function resolveImageSrc(imgObj) {
    if (!imgObj) return '';
    if (imgObj.publicUrl) {
      const safe = K.getSafeImgSrc(imgObj.publicUrl);
      if (safe) return safe;
    }
    if (imgObj.photoRef) {
      return K.getSafeImgSrc(K.getAttachment(imgObj.photoRef));
    }
    if (imgObj.dataUrl) {
      return K.getSafeImgSrc(imgObj.dataUrl);
    }
    return '';
  }

  function getListingGallery(listing) {
    const out = [];
    const seen = new Set();
    const pushIf = (src, meta = {}) => {
      if (!src || seen.has(src)) return;
      seen.add(src);
      out.push({ src, ...meta });
    };
    if (Array.isArray(listing?.images) && listing.images.length) {
      const sorted = [...listing.images].sort((a, b) => (b.isCover ? 1 : 0) - (a.isCover ? 1 : 0) || Number(a.sortOrder || 0) - Number(b.sortOrder || 0));
      sorted.forEach((im, idx) => {
        pushIf(resolveImageSrc(im), { id: im.id || `im_${idx}`, isCover: Boolean(im.isCover), sortOrder: idx, storagePath: im.storagePath || '' });
      });
    }
    if (listing?.photoUrl) pushIf(K.getSafeImgSrc(listing.photoUrl), { id: 'cover_url', isCover: out.length === 0, sortOrder: out.length });
    if (listing?.photoRef) pushIf(K.getSafeImgSrc(K.getAttachment(listing.photoRef)), { id: 'cover_ref', isCover: out.length === 0, sortOrder: out.length });
    return out.slice(0, MAX_FILES_PER_LISTING);
  }

  async function uploadListingImage({ listingId, file, isCover = false }) {
    const listing = (K.state.mktListings || []).find((x) => K.sameId(x.id, listingId));
    if (listing && Array.isArray(listing.images) && listing.images.length >= MAX_FILES_PER_LISTING) {
      return { ok: false, error: 'MAX_5_IMAGES_REACHED' };
    }

    let preparedFile;
    try {
      preparedFile = await compressProductPhoto(file);
    } catch (err) {
      return { ok: false, error: err?.message || 'IMAGE_PROCESS_FAILED' };
    }

    const token = K.api?.getToken?.();
    if (token && navigator?.onLine && K.isUuid?.(listingId) && typeof global.fetch === 'function') {
      try {
        const fd = new FormData();
        fd.append('action', 'upload_product_media');
        fd.append('token', token);
        fd.append('file', preparedFile, preparedFile.name);
        fd.append('listing_id', listingId);
        fd.append('is_cover', String(Boolean(isCover)));
        const res = await global.fetch(`${K.CONFIG.SUPABASE_URL}/functions/v1/${MEDIA_FUNCTION}`, {
          method: 'POST',
          headers: { apikey: K.CONFIG.SUPABASE_ANON_KEY, 'x-session-token': token },
          body: fd
        });
        const data = await res.json().catch(() => ({ success: false }));
        if (res.ok && data?.success) {
          const rec = {
            id: data.image_id,
            storagePath: data.storage_path || '',
            publicUrl: data.public_url || '',
            mimeType: preparedFile.type,
            sizeBytes: preparedFile.size,
            isCover: Boolean(isCover),
            sortOrder: Number(data.sort_order || 0)
          };
          if (listing) {
            if (!Array.isArray(listing.images)) listing.images = [];
            if (rec.isCover || listing.images.length === 0) {
              listing.images.forEach((im) => { im.isCover = false; });
              rec.isCover = true;
              listing.photoUrl = rec.publicUrl;
            }
            listing.images.push(rec);
            K.saveState();
          }
          return { ok: true, image: rec, cloud: true };
        }
      } catch {}
    }

    // Offline / Local-Mode fallback via IndexedDB Attachment Store
    const dataUrl = await fileToDataUrl(preparedFile);
    const attId = K.storeAttachment(dataUrl);
    const localRec = {
      id: 'img_' + K.uuid(),
      storagePath: '',
      publicUrl: '',
      photoRef: attId,
      mimeType: preparedFile.type,
      sizeBytes: preparedFile.size,
      isCover: Boolean(isCover),
      sortOrder: listing?.images?.length || 0
    };
    if (listing) {
      if (!Array.isArray(listing.images)) listing.images = [];
      if (localRec.isCover || listing.images.length === 0) {
        listing.images.forEach((im) => { im.isCover = false; });
        localRec.isCover = true;
        listing.photoRef = attId;
      }
      listing.images.push(localRec);
      K.saveState();
    }
    return { ok: true, image: localRec, cloud: false };
  }

  async function deleteListingImage({ listingId, imageId }) {
    const token = K.api?.getToken?.();
    if (token && navigator?.onLine && K.isUuid?.(imageId) && typeof global.fetch === 'function') {
      try {
        await global.fetch(`${K.CONFIG.SUPABASE_URL}/functions/v1/${MEDIA_FUNCTION}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', apikey: K.CONFIG.SUPABASE_ANON_KEY, 'x-session-token': token },
          body: JSON.stringify({ action: 'delete_product_media', token, image_id: imageId })
        });
      } catch {}
    }
    const listing = (K.state.mktListings || []).find((x) => K.sameId(x.id, listingId));
    if (listing && Array.isArray(listing.images)) {
      listing.images = listing.images.filter((im) => !K.sameId(im.id, imageId));
      if (listing.images.length && !listing.images.some((im) => im.isCover)) listing.images[0].isCover = true;
      listing.images.forEach((im, idx) => { im.sortOrder = idx; });
      const cover = listing.images.find((im) => im.isCover) || listing.images[0];
      listing.photoUrl = cover?.publicUrl || '';
      listing.photoRef = cover?.photoRef || '';
      K.saveState();
    }
    return { ok: true };
  }

  // ===========================================================================
  // 2. AFFILIATE / BROKER ENGINE (ATTRIBUTION, ANTI-FRAUD, ESCROW WALLET & SHARE KIT)
  // ===========================================================================
  function ensureBrokerState() {
    const me = K.curUser?.() || { id: 'u_guest', name: 'Broker', branch: 'all' };
    if (!K.state.brokerProfiles || typeof K.state.brokerProfiles !== 'object') K.state.brokerProfiles = {};
    if (!K.state.brokerProfiles[me.id]) {
      K.state.brokerProfiles[me.id] = {
        userId: me.id,
        displayName: me.name || 'Broker',
        branch: me.branch || 'all',
        brokerCode: 'BRK-' + K.uuid().replace(/-/g, '').slice(0, 6).toUpperCase(),
        pendingMinor: 0,
        availableMinor: 0,
        lifetimeMinor: 0,
        payoutMethod: 'TELEBIRR',
        payoutAccount: ''
      };
    }
    if (!Array.isArray(K.state.brokerLinks)) K.state.brokerLinks = [];
    if (!Array.isArray(K.state.commissionLedger)) K.state.commissionLedger = [];
    return K.state.brokerProfiles[me.id];
  }

  function captureReferralFromUrl(searchStr = null) {
    try {
      const qs = searchStr !== null ? String(searchStr) : String(global.location?.search || '');
      const sp = new URLSearchParams(qs);
      const ref = (sp.get('ref') || '').trim().toUpperCase();
      if (!ref) return getActiveReferral();
      const item = (sp.get('item') || '').trim();
      const payload = { refCode: ref, listingId: item || null, capturedAt: Date.now(), expiresAt: Date.now() + REF_TTL_MS };
      K.writeJson(REF_STORAGE_KEY, payload);

      // Increment local link clicks if present
      const localLink = (K.state.brokerLinks || []).find((l) => String(l.refCode || '').toUpperCase() === ref);
      if (localLink) { localLink.clicks = Number(localLink.clicks || 0) + 1; K.saveState(); }

      if (navigator?.onLine && K.api?.callRpc) {
        K.api.callRpc('rpc_track_broker_click', { p_ref_code: ref }).catch(() => {});
      }
      return payload;
    } catch {
      return null;
    }
  }

  function getActiveReferral() {
    const rec = K.readJson(REF_STORAGE_KEY, null);
    if (!rec || !rec.refCode) return null;
    if (Date.now() > Number(rec.expiresAt || 0)) { K.removeKey(REF_STORAGE_KEY); return null; }
    return rec;
  }

  function clearActiveReferral() { K.removeKey(REF_STORAGE_KEY); }

  function calculateCommissionAmount({ unitPriceEtb, qty = 1, commissionType = 'PERCENT', commissionValue = 0 }) {
    const val = Math.max(0, Number(commissionValue || 0));
    const q = Math.max(0, Number(qty || 0));
    const sub = K.round2(Math.max(0, Number(unitPriceEtb || 0)) * q);
    if (val <= 0 || q <= 0) return 0;
    if (commissionType === 'FIXED_UNIT') return K.round2(Math.min(sub * 0.5, val * q));
    return K.round2(sub * (Math.min(50, val) / 100));
  }

  function formatCommissionBadge(listing, fmtFn = null) {
    if (!listing?.allowBrokers || Number(listing?.commissionValue || 0) <= 0) return '';
    const fmt = fmtFn || K.commerce?.fmtCurrency || K.fmtMoney;
    if (listing.commissionType === 'FIXED_UNIT') {
      return `+${fmt(listing.commissionValue)} ${K.L('ኮሚሽን', 'Comm.')}`;
    }
    return `${K.fmtNum(listing.commissionValue)}% ${K.L('ኮሚሽን', 'Comm.')}`;
  }

  function buildShareUrl(refCode, listingId = '') {
    const origin = global.location?.origin && global.location.origin !== 'null' ? global.location.origin : 'https://abdulfet.github.io';
    const path = global.location?.pathname || '/kora-stock/';
    return `${origin}${path}?ref=${encodeURIComponent(refCode)}${listingId ? `&item=${encodeURIComponent(listingId)}` : ''}`;
  }

  function getOrCreateLocalShareLink(listingId) {
    const all = K.commerce?.getAllMarketplaceListings?.('all') || [];
    const lst = all.find((x) => K.sameId(x.id, listingId));
    if (!lst || !lst.allowBrokers || Number(lst.commissionValue || 0) <= 0) {
      return { ok: false, error: 'BROKERS_NOT_ENABLED' };
    }
    const prof = ensureBrokerState();
    let link = K.state.brokerLinks.find((l) => K.sameId(l.listingId, lst.id) && l.userId === prof.userId);
    if (!link) {
      const suffix = String(lst.id).replace(/[^a-z0-9]/gi, '').slice(-4).toUpperCase() || 'ITEM';
      link = {
        id: 'blk_' + K.uuid(),
        userId: prof.userId,
        brokerCode: prof.brokerCode,
        listingId: lst.id,
        title: lst.title,
        refCode: `${prof.brokerCode}-${suffix}`,
        commissionType: lst.commissionType || 'PERCENT',
        commissionValue: Number(lst.commissionValue || 0),
        clicks: 0,
        conversions: 0,
        totalEarnedMinor: 0,
        createdAt: Date.now()
      };
      K.state.brokerLinks.unshift(link);
      K.saveState();
    }
    return {
      ok: true,
      refCode: link.refCode,
      brokerCode: prof.brokerCode,
      shareUrl: buildShareUrl(link.refCode, lst.id),
      listing: lst,
      link
    };
  }

  async function getOrCreateShareLink(listingId) {
    if (K.api?.getToken?.() && navigator?.onLine && K.isUuid?.(listingId)) {
      try {
        const res = await K.api.callRpc('rpc_get_or_create_broker_link', {
          p_token: K.api.getToken(),
          p_listing_id: listingId
        });
        if (res?.success) {
          return {
            ok: true,
            refCode: res.ref_code,
            brokerCode: res.broker_code,
            shareUrl: buildShareUrl(res.ref_code, listingId),
            commissionType: res.commission_type,
            commissionValue: Number(res.commission_value || 0),
            clicks: res.clicks || 0,
            conversions: res.conversions || 0
          };
        }
        return { ok: false, error: res?.error || 'LINK_ERROR' };
      } catch {}
    }
    return getOrCreateLocalShareLink(listingId);
  }

  // Record Pending Commission on Checkout (Anti-Fraud: blocks self-referral!)
  function recordPendingCommissionForSubOrder(subOrder, explicitRefCode = null) {
    const refCode = String(explicitRefCode || getActiveReferral()?.refCode || '').trim().toUpperCase();
    if (!refCode || !subOrder) return { ok: false, skipped: 'NO_REF' };

    ensureBrokerState();
    const links = K.state.brokerLinks || [];
    const link = links.find((l) => String(l.refCode || '').toUpperCase() === refCode);
    const profMap = K.state.brokerProfiles || {};
    const prof = link
      ? profMap[link.userId]
      : Object.values(profMap).find((p) => String(p.brokerCode || '').toUpperCase() === refCode);

    if (!prof) return { ok: false, skipped: 'BROKER_NOT_FOUND' };

    // Anti-Fraud: Block Self-Referral (same userId)
    if (K.sameId(prof.userId, subOrder.buyerUserId)) {
      K.logAudit('BROKER_FRAUD_BLOCKED', subOrder.subOrderNo, `SELF_REFERRAL:${refCode}`);
      return { ok: false, error: 'ANTI_FRAUD_SELF_REFERRAL' };
    }

    const allListings = K.commerce?.getAllMarketplaceListings?.('all') || [];
    let commEtb = 0;
    let firstType = 'PERCENT';
    let firstVal = 0;
    let firstListingId = null;

    (subOrder.lines || []).forEach((ln) => {
      const lst = allListings.find((x) => K.sameId(x.id, ln.listingId) || (ln.itemId && K.sameId(x.itemId, ln.itemId)));
      if (lst && lst.allowBrokers && Number(lst.commissionValue || 0) > 0) {
        const c = calculateCommissionAmount({
          unitPriceEtb: ln.unitPriceEtb,
          qty: ln.qty,
          commissionType: lst.commissionType,
          commissionValue: lst.commissionValue
        });
        if (c > 0) {
          commEtb = K.round2(commEtb + c);
          if (!firstListingId) { firstListingId = lst.id; firstType = lst.commissionType; firstVal = lst.commissionValue; }
        }
      }
    });

    if (commEtb <= 0) return { ok: false, skipped: 'NO_COMMISSIONABLE_LINES' };
    const commMinor = Math.round(commEtb * 100);

    // Idempotency check
    if (K.state.commissionLedger.some((x) => K.sameId(x.subOrderId, subOrder.id))) {
      return { ok: true, status: 'already_recorded' };
    }

    const rec = {
      id: 'cml_' + K.uuid(),
      subOrderId: subOrder.id,
      subOrderNo: subOrder.subOrderNo,
      listingId: firstListingId,
      brokerUserId: prof.userId,
      buyerUserId: subOrder.buyerUserId,
      refCode,
      commissionType: firstType,
      commissionRate: firstVal,
      commissionMinor: commMinor,
      commissionEtb: commEtb,
      status: 'PENDING',
      createdAt: Date.now()
    };

    K.state.commissionLedger.unshift(rec);
    prof.pendingMinor = Number(prof.pendingMinor || 0) + commMinor;
    if (link) link.conversions = Number(link.conversions || 0) + 1;
    subOrder.brokerUserId = prof.userId;
    subOrder.brokerRefCode = refCode;
    subOrder.brokerCommissionEtb = commEtb;
    K.saveState();
    return { ok: true, record: rec };
  }

  // Release Pending -> Available Wallet on e-POD / SETTLED
  function settleCommissionForSubOrder(subOrderId) {
    ensureBrokerState();
    const rec = (K.state.commissionLedger || []).find((x) => K.sameId(x.subOrderId, subOrderId) && x.status === 'PENDING');
    if (!rec) return { ok: false, skipped: 'NO_PENDING_COMMISSION' };
    const prof = K.state.brokerProfiles?.[rec.brokerUserId];
    rec.status = 'AVAILABLE';
    rec.settledAt = Date.now();
    if (prof) {
      prof.pendingMinor = Math.max(0, Number(prof.pendingMinor || 0) - rec.commissionMinor);
      prof.availableMinor = Number(prof.availableMinor || 0) + rec.commissionMinor;
      prof.lifetimeMinor = Number(prof.lifetimeMinor || 0) + rec.commissionMinor;
    }
    const link = (K.state.brokerLinks || []).find((l) => l.userId === rec.brokerUserId && K.sameId(l.listingId, rec.listingId));
    if (link) link.totalEarnedMinor = Number(link.totalEarnedMinor || 0) + rec.commissionMinor;
    K.saveState();
    return { ok: true, record: rec };
  }

  // Auto-Void Pending Commission on CANCELLED / Refunded
  function voidCommissionForSubOrder(subOrderId, reason = 'ORDER_CANCELLED') {
    ensureBrokerState();
    const rec = (K.state.commissionLedger || []).find((x) => K.sameId(x.subOrderId, subOrderId) && x.status === 'PENDING');
    if (!rec) return { ok: false, skipped: 'NO_PENDING_COMMISSION' };
    const prof = K.state.brokerProfiles?.[rec.brokerUserId];
    rec.status = 'VOIDED';
    rec.voidReason = reason;
    if (prof) {
      prof.pendingMinor = Math.max(0, Number(prof.pendingMinor || 0) - rec.commissionMinor);
    }
    K.saveState();
    return { ok: true, record: rec };
  }

  function getWalletSnapshot() {
    const prof = ensureBrokerState();
    const myLinks = (K.state.brokerLinks || []).filter((l) => l.userId === prof.userId);
    const myRows = (K.state.commissionLedger || []).filter((r) => r.brokerUserId === prof.userId);
    return {
      profile: {
        brokerCode: prof.brokerCode,
        pendingEtb: K.round2(Number(prof.pendingMinor || 0) / 100),
        availableEtb: K.round2(Number(prof.availableMinor || 0) / 100),
        lifetimeEtb: K.round2(Number(prof.lifetimeMinor || 0) / 100),
        payoutMethod: prof.payoutMethod || 'TELEBIRR',
        payoutAccount: prof.payoutAccount || ''
      },
      links: myLinks,
      commissions: myRows
    };
  }

  async function requestBrokerPayout({ amountEtb, gateway = 'TELEBIRR', payoutAccount = '' }) {
    const amt = K.round2(Math.max(0, Number(amountEtb || 0)));
    const minor = Math.round(amt * 100);
    if (minor <= 0) return { ok: false, error: 'INVALID_AMOUNT' };

    const prof = ensureBrokerState();
    if (Number(prof.availableMinor || 0) < minor) return { ok: false, error: 'INSUFFICIENT_WALLET_BALANCE' };

    if (K.api?.getToken?.() && navigator?.onLine) {
      try {
        const res = await K.api.callRpc('rpc_request_broker_payout', {
          p_token: K.api.getToken(),
          p_amount_minor: minor,
          p_gateway: gateway,
          p_payout_account: payoutAccount,
          p_idempotency_key: `brk_pay:${K.uuid()}`
        });
        if (!res?.success) return { ok: false, error: res?.error || 'PAYOUT_FAILED' };
      } catch {}
    }

    prof.availableMinor = Math.max(0, Number(prof.availableMinor || 0) - minor);
    prof.payoutMethod = gateway;
    prof.payoutAccount = String(payoutAccount || '').trim();
    K.logAudit('BROKER_PAYOUT', prof.brokerCode, `${K.fmtMoney(amt)} via ${gateway}`);
    K.saveState();
    return { ok: true, amountEtb: amt, remainingEtb: K.round2(prof.availableMinor / 100) };
  }

  // ===========================================================================
  // 3. ONE-TAP SHARE KIT (Web Share API with Photo + Telegram + WhatsApp + Copy)
  // ===========================================================================
  function buildShareCaption(listing, shareUrl) {
    const fmt = K.commerce?.fmtCurrency || K.fmtMoney;
    const priceStr = `${fmt(listing.basePrice)} / ${listing.unitLabel}`;
    const tier1 = listing.tiers?.[0];
    const bulkLine = tier1 ? `
📦 ${K.L('ጅምላ', 'Bulk')} (${K.fmtNum(tier1.minQty)}+): ${fmt(tier1.unitPrice)}` : '';
    return `🔥 ${listing.title}
💰 ${priceStr}${bulkLine}
🛡️ ${K.L('በEscrow የተጠበቀ ግዢ', 'Escrow Protected')} · ${listing.seller}
👉 ${shareUrl}`;
  }

  async function dataUrlToShareFile(src, name = 'product.webp') {
    try {
      if (!src || typeof global.fetch !== 'function' || typeof File !== 'function') return null;
      const res = await global.fetch(src);
      const blob = await res.blob();
      return new File([blob], name, { type: blob.type || 'image/jpeg' });
    } catch {
      return null;
    }
  }

  async function openShareKit(listingId) {
    const all = K.commerce?.getAllMarketplaceListings?.('all') || [];
    const lst = all.find((x) => K.sameId(x.id, listingId));
    if (!lst) return;
    K.discovery?.trackSignal?.({ signalType: 'share', listingId: lst.id, category: lst.category });

    const res = await getOrCreateShareLink(lst.id);
    const shareUrl = res.ok ? res.shareUrl : buildShareUrl(ensureBrokerState().brokerCode, lst.id);
    const caption = buildShareCaption(lst, shareUrl);
    const commBadge = formatCommissionBadge(lst);
    const gallery = getListingGallery(lst);
    const coverSrc = gallery[0]?.src || '';
    const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(shareUrl)}&text=${encodeURIComponent(caption)}`;
    const waUrl = `https://wa.me/?text=${encodeURIComponent(caption)}`;

    K.ui?.openModal(K.L('ሼር አድርግና ኮሚሽን አግኝ', 'Share & Earn Kit'), `
      <div class="sub-card" style="display:flex;gap:12px;align-items:center;">
        ${coverSrc ? `<img src="${K.esc(coverSrc)}" style="width:64px;height:64px;border-radius:10px;object-fit:cover;flex-shrink:0;">` : `<div style="width:64px;height:64px;border-radius:10px;background:var(--surface-deep);display:flex;align-items:center;justify-content:center;flex-shrink:0;">${K.ico('box', 'ic-md')}</div>`}
        <div style="min-width:0;flex:1;">
          <b style="font-size:13.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(lst.title)}</b>
          <div class="muted-sm mono">${K.esc((K.commerce?.fmtCurrency || K.fmtMoney)(lst.basePrice))} / ${K.esc(lst.unitLabel)}</div>
          ${commBadge ? `<span class="pill emerald" style="font-size:10.5px;margin-top:4px;display:inline-flex;">${K.esc(commBadge)}</span>` : `<span class="muted-sm">${K.esc(K.L('የማጋሪያ ሊንክ', 'Direct share link'))}</span>`}
        </div>
      </div>
      <div class="sub-card">
        <label class="lbl">${K.esc(K.L('የእርስዎ ልዩ የኮሚሽን ሊንክ', 'Your Referral Link'))}</label>
        <input id="brkShareUrlInp" class="inp sm mono" readonly value="${K.esc(shareUrl)}" onclick="this.select()">
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <button type="button" class="btn teal" style="min-height:44px;grid-column:1/-1;" onclick="KoraAffiliate.triggerNativeShare('${K.escJs(lst.id)}','${K.escJs(shareUrl)}')">${K.ico('share', 'ic-sm')}<span>${K.esc(K.L('በአንድ ንክኪ አጋራ (ከፎቶ ጋር)', 'One-Tap Native Share'))}</span></button>
        <a class="btn muted" style="min-height:44px;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;" target="_blank" rel="noopener noreferrer" href="${K.esc(tgUrl)}">${K.ico('send', 'ic-xs')}<span>Telegram</span></a>
        <a class="btn muted" style="min-height:44px;text-decoration:none;display:inline-flex;align-items:center;justify-content:center;gap:6px;" target="_blank" rel="noopener noreferrer" href="${K.esc(waUrl)}">${K.ico('share', 'ic-xs')}<span>WhatsApp</span></a>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('close'))}</button>
      <button type="button" class="btn soft-primary" onclick="KoraAffiliate.copyShareLink('${K.escJs(shareUrl)}')">${K.esc(K.L('ሊንክ ቅዳ', 'Copy Link'))}</button>`);
  }

  async function triggerNativeShare(listingId, shareUrl) {
    const all = K.commerce?.getAllMarketplaceListings?.('all') || [];
    const lst = all.find((x) => K.sameId(x.id, listingId));
    if (!lst) return;
    const caption = buildShareCaption(lst, shareUrl);
    const coverSrc = getListingGallery(lst)[0]?.src || '';

    if (navigator?.share) {
      try {
        const shareData = { title: lst.title, text: caption, url: shareUrl };
        if (coverSrc && navigator.canShare) {
          const imgFile = await dataUrlToShareFile(coverSrc, 'korastock-item.webp');
          if (imgFile && navigator.canShare({ files: [imgFile] })) {
            shareData.files = [imgFile];
          }
        }
        await navigator.share(shareData);
        K.ui?.toast?.(K.L('ተጋርቷል ✓', 'Shared ✓'), 'ok');
        return;
      } catch {}
    }
    await copyShareLink(shareUrl);
  }

  async function copyShareLink(shareUrl) {
    try {
      if (navigator?.clipboard?.writeText) await navigator.clipboard.writeText(shareUrl);
    } catch {}
    K.ui?.toast?.(K.L('የኮሚሽን ሊንክ ተቀድቷል ✓', 'Referral link copied ✓'), 'ok');
  }

  // Auto-capture ?ref= on boot
  captureReferralFromUrl();

  const KoraMedia = {
    MAX_FILES_PER_LISTING, MAX_FILE_BYTES, TARGET_BYTES, MAX_DIM,
    compressProductPhoto, resolveImageSrc, getListingGallery,
    uploadListingImage, deleteListingImage
  };
  const KoraAffiliate = {
    ensureBrokerState, captureReferralFromUrl, getActiveReferral, clearActiveReferral,
    calculateCommissionAmount, formatCommissionBadge, buildShareUrl,
    getOrCreateLocalShareLink, getOrCreateShareLink,
    recordPendingCommissionForSubOrder, settleCommissionForSubOrder, voidCommissionForSubOrder,
    getWalletSnapshot, requestBrokerPayout,
    buildShareCaption, openShareKit, triggerNativeShare, copyShareLink
  };

  K.media = KoraMedia;
  K.affiliate = KoraAffiliate;
  global.KoraMedia = KoraMedia;
  global.KoraAffiliate = KoraAffiliate;
})(window);
