// =============================================================================
// ኮራ ስቶክ (Kora Stock v53) — Unified Document, Print, Canvas & Data-Export Engine
// (kora-doc-engine.js)
// Single Source of Truth for ALL 4 Formats (Zero Garbled Amharic, Zero Vendor Branding):
//   1. Official PDF (A4 Multi-Page + 80mm Thermal POS, Ethiopic Font Fidelity, Repeating thead)
//   2. Shareable Photo Card (PNG @ 2x Retina = 1080px exact width, Offscreen Canvas 2D)
//   3. Native Excel (.xlsx Pure-JS OOXML with Real Numbers & =SUM() Formulas) + UTF-8 BOM .csv
//   4. Channel-Aware Smart Text (Rich WhatsApp/Telegram Markdown + Compact 1-2 Segment UCS-2 SMS)
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;

  // ===========================================================================
  // 0. INTERNAL UTILITIES, I18N DICTIONARY & DETERMINISTIC VERIFICATION MATRIX
  // ===========================================================================
  const ETHIOPIC_FONT_STACK = "'Noto Sans Ethiopic', 'Abyssinica SIL', 'Nyala', 'Kefa', 'Ebrima', system-ui, -apple-system, 'Segoe UI', sans-serif";

  const DOC_LABELS = {
    SALE:            { am: 'የሽያጭ ደረሰኝ',       en: 'Sales Invoice' },
    PURCHASE:        { am: 'የግዢ ሰነድ',          en: 'Purchase Order' },
    PROFORMA:        { am: 'ፕሮፎርማ ኢንቮይስ',     en: 'Proforma Invoice' },
    CREDIT_REMINDER: { am: 'የዱቤ ሂሳብ ማስታወሻ',   en: 'Credit Statement' },
    GATE_PASS:       { am: 'የመጋዘን መውጫ ፈቃድ',   en: 'Warehouse Gate Pass' },
    WAYBILL:         { am: 'የጭነት ሰነድ (Waybill)', en: 'Freight Waybill (BOL)' },
    SETTLEMENT:      { am: 'የጭነት ሂሳብ መግለጫ',    en: 'Freight Settlement' },
    MARKET_INVOICE:  { am: 'የገበያ ንግድ ኢንቮይስ',   en: 'Commercial Invoice' },
    RFQ:             { am: 'የዋጋ ድርድር (RFQ)',   en: 'Wholesale RFQ' },
    BROKER_OFFER:    { am: 'የምርት ቅናሽ እና ዝርዝር', en: 'Product Offer Card' }
  };

  const STATUS_LABELS = {
    PAID:       { am: 'ተከፍሏል',       en: 'PAID',       bg: '#dcfce7', fg: '#166534', bd: '#86efac' },
    PARTIAL:    { am: 'ከፊል ተከፍሏል',   en: 'PARTIAL',    bg: '#fef3c7', fg: '#92400e', bd: '#fcd34d' },
    OVERDUE:    { am: 'ጊዜው አልፏል',     en: 'OVERDUE',    bg: '#ffe4e6', fg: '#9f1239', bd: '#fda4af' },
    OPEN:       { am: 'ክፍት',          en: 'OPEN',       bg: '#e0f2fe', fg: '#075985', bd: '#7dd3fc' },
    ISSUED:     { am: 'የተሰጠ',         en: 'ISSUED',     bg: '#ccfbf1', fg: '#115e59', bd: '#5eead4' },
    IN_TRANSIT: { am: 'በጉዞ ላይ',       en: 'IN TRANSIT', bg: '#e0f2fe', fg: '#075985', bd: '#7dd3fc' },
    DELIVERED:  { am: 'ተረክቧል',        en: 'DELIVERED',  bg: '#dcfce7', fg: '#166534', bd: '#86efac' },
    ESCROW:     { am: 'Escrow የተጠበቀ', en: 'ESCROW',     bg: '#ccfbf1', fg: '#115e59', bd: '#5eead4' },
    VOIDED:     { am: 'ተሰርዟል',        en: 'VOIDED',     bg: '#ffe4e6', fg: '#9f1239', bd: '#fda4af' }
  };

  function escHtml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function escXml(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
  }

  function round2(n) {
    return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
  }

  function fmtNum(n, decimals = 0) {
    const num = Number(n || 0);
    if (!Number.isFinite(num)) return '0';
    return num.toLocaleString('en-US', {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals > 0 ? decimals : 2
    });
  }

  function fmtMoney(n, currency = 'ETB', lang = 'am') {
    const val = fmtNum(round2(n), 2);
    const cur = String(currency || 'ETB').toUpperCase();
    if (cur === 'ETB') return lang === 'en' ? `${val} ETB` : `${val} ብር`;
    if (cur === 'USD') return `$${val}`;
    if (cur === 'EUR') return `€${val}`;
    return `${val} ${cur}`;
  }

  function lbl(am, en, lang = 'am') {
    if (lang === 'en') return en;
    if (lang === 'bi') return `${am} / ${en}`;
    return am;
  }

  function docTypeTitle(docType, lang = 'am') {
    const m = DOC_LABELS[String(docType || 'SALE').toUpperCase()] || DOC_LABELS.SALE;
    return lbl(m.am, m.en, lang);
  }

  function statusMeta(status) {
    return STATUS_LABELS[String(status || 'ISSUED').toUpperCase()] || STATUS_LABELS.ISSUED;
  }

  function fnv1aHash(str) {
    let h = 0x811c9dc5;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).toUpperCase().padStart(8, '0');
  }

  function safeFilename(base, ext) {
    const clean = String(base || 'document')
      .replace(/[^\w\-\u1200-\u137F]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 60) || 'document';
    return `${clean}.${ext}`;
  }

  function formatDateDisplay(isoStr, lang = 'am') {
    if (!isoStr) return '';
    try {
      const d = new Date(isoStr);
      if (Number.isNaN(d.getTime())) return String(isoStr);
      const dt = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa',
        day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit', hour12: false
      }).format(d);
      return dt;
    } catch {
      return String(isoStr).slice(0, 16);
    }
  }

  // Deterministic 21x21 Verification Matrix SVG (Works 100% offline, zero external QR CDN needed)
  function buildVerificationMatrixBits(seedStr) {
    const size = 21;
    const grid = Array.from({ length: size }, () => new Uint8Array(size));
    const drawFinder = (r0, c0) => {
      for (let r = 0; r < 7; r++) {
        for (let c = 0; c < 7; c++) {
          const border = r === 0 || r === 6 || c === 0 || c === 6;
          const core = r >= 2 && r <= 4 && c >= 2 && c <= 4;
          grid[r0 + r][c0 + c] = (border || core) ? 1 : 0;
        }
      }
    };
    drawFinder(0, 0);
    drawFinder(0, size - 7);
    drawFinder(size - 7, 0);

    const bytes = new TextEncoder().encode(String(seedStr || 'KORA'));
    let state = 0x9e3779b9;
    for (let i = 0; i < bytes.length; i++) state = Math.imul(state ^ bytes[i], 0x85ebca6b) >>> 0;

    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        const inFinder = (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8);
        if (inFinder) continue;
        if (r === 6 || c === 6) { grid[r][c] = ((r + c) % 2 === 0) ? 1 : 0; continue; }
        state = (Math.imul(state ^ (r * 31 + c * 17), 0x27d4eb2d) + 0x165667b1) >>> 0;
        grid[r][c] = (state & 1) ? 1 : 0;
      }
    }
    return grid;
  }

  function buildVerificationSvg(seedStr, px = 76) {
    const grid = buildVerificationMatrixBits(seedStr);
    const size = grid.length;
    const cell = px / (size + 2);
    let rects = '';
    for (let r = 0; r < size; r++) {
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) {
          rects += `<rect x="${((c + 1) * cell).toFixed(2)}" y="${((r + 1) * cell).toFixed(2)}" width="${(cell + 0.15).toFixed(2)}" height="${(cell + 0.15).toFixed(2)}"/>`;
        }
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 ${px} ${px}" aria-label="Verification Code"><rect width="${px}" height="${px}" fill="#ffffff" rx="4"/><g fill="#0f172a">${rects}</g></svg>`;
  }

  // ===========================================================================
  // 1. CANONICAL PAYLOAD NORMALIZER & DOMAIN ADAPTERS (Single Source of Truth)
  // ===========================================================================
  function normalizePayload(raw = {}) {
    const docType = String(raw.docType || 'SALE').toUpperCase();
    const orgAm = raw.branding?.orgAm || K?.state?.org?.amName || 'ኮራ ስቶክ';
    const orgEn = raw.branding?.orgEn || K?.state?.org?.enName || 'Kora Stock';
    const branch = raw.branding?.branch || (K?.state?.branchScope !== 'all' ? K?.state?.branchScope : (K?.state?.branches?.[0]?.name || ''));
    const lines = (Array.isArray(raw.lines) ? raw.lines : []).map((l, idx) => {
      const qty = Number(l.qty || 0);
      const unitPrice = round2(l.unitPrice || 0);
      const lineTotal = l.lineTotal !== undefined ? round2(l.lineTotal) : round2(qty * unitPrice);
      return {
        idx: idx + 1,
        code: String(l.code || l.sku || '').trim(),
        title: String(l.title || l.name || '-').trim(),
        qty,
        unit: String(l.unit || '').trim(),
        unitPrice,
        lineTotal,
        meta: String(l.meta || '').trim()
      };
    });

    const computedSub = round2(lines.reduce((s, l) => s + l.lineTotal, 0));
    const subtotal = raw.totals?.subtotal !== undefined ? round2(raw.totals.subtotal) : computedSub;
    const tax = round2(raw.totals?.tax || 0);
    const discount = round2(raw.totals?.discount || 0);
    const freight = round2(raw.totals?.freight || 0);
    const grandTotal = raw.totals?.grandTotal !== undefined
      ? round2(raw.totals.grandTotal)
      : round2(Math.max(0, subtotal + tax + freight - discount));
    const paid = round2(raw.totals?.paid ?? (raw.status === 'PAID' ? grandTotal : 0));
    const balanceDue = raw.totals?.balanceDue !== undefined
      ? round2(raw.totals.balanceDue)
      : round2(Math.max(0, grandTotal - paid));

    const docNo = String(raw.docNo || 'DOC-001').trim();
    const refCode = String(raw.verification?.refCode || docNo).trim();
    const qrPayload = String(raw.verification?.qrPayload || `KORA:${docType}:${docNo}:${grandTotal}`).trim();
    const hashShort = String(raw.verification?.hashShort || fnv1aHash(`${docNo}|${grandTotal}|${lines.length}`)).slice(0, 8);

    const hidePricesDefault = raw.defaults?.hidePrices !== undefined
      ? Boolean(raw.defaults.hidePrices)
      : (docType === 'GATE_PASS');

    return {
      docId: String(raw.docId || docNo),
      docType,
      docNo,
      status: String(raw.status || (balanceDue > 0 && paid > 0 ? 'PARTIAL' : (balanceDue > 0 ? 'OPEN' : 'PAID'))).toUpperCase(),
      issuedAtIso: raw.issuedAtIso || new Date().toISOString(),
      dueDateIso: raw.dueDateIso || '',
      branding: {
        orgAm,
        orgEn,
        branch: String(branch || ''),
        phone: String(raw.branding?.phone || K?.state?.org?.phone || '').trim(),
        tin: String(raw.branding?.tin || K?.state?.org?.tin || '').trim(),
        address: String(raw.branding?.address || K?.state?.org?.address || '').trim(),
        logoSrc: String(raw.branding?.logoSrc || './icon.svg'),
        bankInfo: String(raw.branding?.bankInfo || '').trim()
      },
      recipient: {
        name: String(raw.recipient?.name || '-').trim(),
        phone: String(raw.recipient?.phone || '').trim(),
        email: String(raw.recipient?.email || '').trim(),
        telegram: String(raw.recipient?.telegram || '').trim(),
        address: String(raw.recipient?.address || '').trim()
      },
      lines,
      totals: {
        currency: String(raw.totals?.currency || 'ETB').toUpperCase(),
        subtotal,
        tax,
        discount,
        freight,
        paid,
        balanceDue,
        grandTotal
      },
      verification: {
        refCode,
        qrPayload,
        shareUrl: String(raw.verification?.shareUrl || '').trim(),
        hashShort
      },
      notes: String(raw.notes || '').trim(),
      defaults: {
        hidePrices: hidePricesDefault,
        tone: String(raw.defaults?.tone || 'FRIENDLY').toUpperCase(),
        lang: raw.defaults?.lang || K?.state?.lang || 'am'
      }
    };
  }

  // Domain Adapters (Convert KoraStock state objects into Canonical Payload)
  const adapters = {
    fromSale(invNo) {
      const rows = (K?.state?.salesLedger || []).filter((r) => r.invNo === invNo);
      if (!rows.length) return null;
      const first = rows[0];
      const cust = (K?.state?.customers || []).find((c) => c.name === first.customer);
      const total = round2(rows.reduce((s, r) => s + Number(r.total || 0), 0));
      const tax = round2(rows.reduce((s, r) => s + Number(r.vatAmt || 0), 0));
      const paid = round2((first.payments || []).reduce((s, p) => s + Number(p.amount || 0), 0));
      const bal = round2(Math.max(0, total - paid));
      return normalizePayload({
        docId: first.id, docType: 'SALE', docNo: first.invNo,
        status: first.status === 'void' ? 'VOIDED' : (bal <= 0 ? 'PAID' : (paid > 0 ? 'PARTIAL' : 'OPEN')),
        issuedAtIso: first.date,
        branding: { branch: first.branch },
        recipient: { name: first.customer, phone: cust?.phone || '', address: cust?.address || '' },
        lines: rows.map((r) => ({
          code: r.branchDoc || '', title: r.itemName, qty: Number(r.orderedQty ?? r.qty ?? 0),
          unit: r.unit || '', unitPrice: Number(r.unitPrice || 0), lineTotal: Number(r.total || 0)
        })),
        totals: { subtotal: round2(total - tax), tax, grandTotal: total, paid, balanceDue: bal },
        verification: { refCode: first.branchDoc || first.invNo },
        notes: first.recordedBy ? `${K.L('መዝጋቢ', 'Recorded by')}: ${first.recordedBy}` : ''
      });
    },

    fromCredit(creditId) {
      const c = (K?.state?.creditLedger || []).find((x) => K.sameId(x.id, creditId));
      if (!c) return null;
      const cust = (K?.state?.customers || []).find((x) => x.name === c.party);
      const total = round2(c.total || 0);
      const paid = round2(c.paid || 0);
      const bal = round2(Math.max(0, total - paid));
      const overdue = c.dueDate && bal > 0 && String(c.dueDate) < (K?.todayEatIso?.() || '');
      return normalizePayload({
        docId: c.id, docType: 'CREDIT_REMINDER', docNo: c.docNo || c.id,
        status: bal <= 0 ? 'PAID' : (overdue ? 'OVERDUE' : (paid > 0 ? 'PARTIAL' : 'OPEN')),
        issuedAtIso: c.date || new Date().toISOString(),
        dueDateIso: c.dueDate || '',
        branding: { branch: c.branch || '' },
        recipient: { name: c.party, phone: cust?.phone || '', email: cust?.email || '' },
        lines: [{ title: c.items || K.L('የዱቤ ሂሳብ', 'Credit Balance'), qty: 1, unit: '', unitPrice: total, lineTotal: total }],
        totals: { subtotal: total, grandTotal: total, paid, balanceDue: bal },
        verification: { refCode: c.ftRef || c.docNo || c.id },
        notes: c.dueDate ? `${K.L('የመክፈያ ቀን', 'Due Date')}: ${c.dueDate}` : '',
        defaults: { tone: overdue ? 'URGENT' : 'FRIENDLY' }
      });
    },

    fromGatePass(gpId) {
      const g = (K?.state?.gatePasses || []).find((x) => K.sameId(x.id, gpId));
      if (!g) return null;
      return normalizePayload({
        docId: g.id, docType: 'GATE_PASS', docNo: g.passNo,
        status: g.status === 'EXITED' ? 'DELIVERED' : (g.status === 'VOIDED' ? 'VOIDED' : 'ISSUED'),
        issuedAtIso: g.date,
        branding: { branch: g.branch },
        recipient: { name: g.party, address: g.plate ? `${g.driver || ''} (${g.plate})` : (g.driver || '') },
        lines: (g.items || []).map((i) => ({ title: i.name, qty: Number(i.qty || 0), unit: i.unit || '', unitPrice: 0, lineTotal: 0 })),
        totals: { subtotal: 0, grandTotal: 0, paid: 0, balanceDue: 0 },
        verification: { refCode: g.passNo, qrPayload: `KORA-GP:${g.passNo}:${g.docNo || ''}` },
        notes: `${K.L('ሰነድ', 'Ref')}: ${g.docNo || '-'} · ${K.L('ሹፌር/ሰሌዳ', 'Driver/Plate')}: ${g.driver || '-'} / ${g.plate || '-'}`,
        defaults: { hidePrices: true }
      });
    },

    fromFreightLoad(loadId) {
      const l = (K?.state?.frtLoads || []).find((x) => K.sameId(x.id, loadId));
      if (!l) return null;
      const rate = round2(l.agreedRateEtb ?? l.targetRateEtb ?? 0);
      const det = K?.freight?.calculateDetentionFee?.(l)?.detentionFeeEtb || 0;
      const grand = round2(rate + det);
      return normalizePayload({
        docId: l.id, docType: 'WAYBILL', docNo: l.loadNo,
        status: l.status || 'OPEN',
        issuedAtIso: l.date || new Date(l.createdAt || Date.now()).toISOString(),
        branding: { branch: l.pickupName },
        recipient: { name: l.assignedDriver || l.dropoffName, address: `${l.pickupName} ➔ ${l.dropoffName}` },
        lines: (l.lines?.length ? l.lines : [{ title: l.itemSummary || 'Freight Cargo', qty: 1, unit: `${l.totalWeightKg || 0} kg` }])
          .map((x) => ({ title: x.title, qty: Number(x.qty || 1), unit: x.unit || '', unitPrice: 0, lineTotal: 0 })),
        totals: { subtotal: rate, freight: det, grandTotal: grand, paid: 0, balanceDue: grand },
        verification: { refCode: l.loadNo, qrPayload: l.qrToken || `KORA-LD:${l.loadNo}` },
        notes: `${l.pickupName} ➔ ${l.dropoffName} (${l.distanceKm || 0} km · ${l.totalWeightKg || 0} kg · ${l.assignedPlate || l.vehicleReq})`
      });
    },

    fromMarketOrder(subOrderId) {
      const s = (K?.state?.mktSubOrders || []).find((x) => K.sameId(x.id, subOrderId));
      if (!s) return null;
      return normalizePayload({
        docId: s.id, docType: 'MARKET_INVOICE', docNo: s.subOrderNo,
        status: s.state === 'SETTLED' ? 'PAID' : (s.state === 'CANCELLED' ? 'VOIDED' : 'ESCROW'),
        issuedAtIso: s.date || new Date(s.createdAt || Date.now()).toISOString(),
        branding: { branch: s.branch || '' },
        recipient: { name: s.buyerName, address: s.deliveryAddress || '' },
        lines: (s.lines || []).map((ln) => ({
          title: ln.title, qty: Number(ln.qty || 0), unit: ln.unit || '',
          unitPrice: Number(ln.unitPriceEtb || 0), lineTotal: Number(ln.lineTotalEtb || 0)
        })),
        totals: {
          currency: s.currency || 'ETB',
          subtotal: s.subtotalEtb, tax: s.taxEtb, freight: s.freightEtb,
          grandTotal: s.grandTotalEtb,
          paid: s.paymentMode === 'ESCROW' ? s.grandTotalEtb : 0,
          balanceDue: s.paymentMode === 'ESCROW' ? 0 : s.grandTotalEtb
        },
        verification: { refCode: s.subOrderNo, qrPayload: `KORA-ORD:${s.subOrderNo}:${s.parentOrderNo}` },
        notes: `${s.paymentMode} · ${s.sellerName}`
      });
    }
  };

  // ===========================================================================
  // 2. FORMAT 1 — OFFICIAL PDF STANDARD (A4 Multi-Page + 80mm Thermal POS)
  //    • 100% Ethiopic/Amharic Font Fidelity (Zero boxes/garbled glyphs)
  //    • Repeating <thead> across page breaks + break-inside: avoid on rows/summary
  //    • Clean Summary Block + Signatures + Verification Matrix + Zero Vendor Names
  // ===========================================================================
  function buildOfficialPdfHtml(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const lang = opts.lang || p.defaults.lang || 'am';
    const paper = opts.paper === '80mm' ? '80mm' : 'A4';
    const hidePrices = opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : p.defaults.hidePrices;
    const st = statusMeta(p.status);
    const title = docTypeTitle(p.docType, lang);
    const orgTitle = lang === 'en' ? p.branding.orgEn : (lang === 'bi' ? `${p.branding.orgAm} · ${p.branding.orgEn}` : p.branding.orgAm);
    const qrSvg = buildVerificationSvg(p.verification.qrPayload, paper === '80mm' ? 68 : 78);
    const dateStr = formatDateDisplay(p.issuedAtIso, lang);
    const totalQty = round2(p.lines.reduce((s, l) => s + Number(l.qty || 0), 0));
    const isThermal = paper === '80mm';

    const colHeaders = hidePrices
      ? `<tr>
           <th style="width:34px;text-align:center;">#</th>
           <th>${escHtml(lbl('የዕቃው ዝርዝር', 'Description', lang))}</th>
           <th style="width:74px;text-align:right;">${escHtml(lbl('ብዛት', 'Qty', lang))}</th>
           <th style="width:70px;text-align:left;">${escHtml(lbl('መለኪያ', 'Unit', lang))}</th>
         </tr>`
      : `<tr>
           <th style="width:30px;text-align:center;">#</th>
           <th>${escHtml(lbl('የዕቃው ዝርዝር', 'Description', lang))}</th>
           <th style="width:68px;text-align:right;">${escHtml(lbl('ብዛት', 'Qty', lang))}</th>
           ${isThermal ? '' : `<th style="width:94px;text-align:right;">${escHtml(lbl('ነጠላ ዋጋ', 'Unit Price', lang))}</th>`}
           <th style="width:104px;text-align:right;">${escHtml(lbl('ጠቅላላ', 'Total', lang))}</th>
         </tr>`;

    const rowsHtml = p.lines.map((l) => {
      const subMeta = [l.code, l.meta].filter(Boolean).join(' · ');
      if (hidePrices) {
        return `<tr>
          <td class="num center">${l.idx}</td>
          <td><div class="item-t">${escHtml(l.title)}</div>${subMeta ? `<div class="item-m">${escHtml(subMeta)}</div>` : ''}</td>
          <td class="num right bold">${escHtml(fmtNum(l.qty))}</td>
          <td>${escHtml(l.unit || '-')}</td>
        </tr>`;
      }
      return `<tr>
        <td class="num center">${l.idx}</td>
        <td><div class="item-t">${escHtml(l.title)}</div>${subMeta ? `<div class="item-m">${escHtml(subMeta)}</div>` : ''}</td>
        <td class="num right">${escHtml(fmtNum(l.qty))} ${escHtml(l.unit)}</td>
        ${isThermal ? '' : `<td class="num right">${escHtml(fmtNum(l.unitPrice, 2))}</td>`}
        <td class="num right bold">${escHtml(fmtNum(l.lineTotal, 2))}</td>
      </tr>`;
    }).join('');

    const summaryRows = hidePrices
      ? `<div class="sum-row grand"><span>${escHtml(lbl('ጠቅላላ ብዛት', 'Total Quantity', lang))}</span><span class="num">${escHtml(fmtNum(totalQty))}</span></div>`
      : `
        <div class="sum-row"><span>${escHtml(lbl('ንዑስ ድምር', 'Subtotal', lang))}</span><span class="num">${escHtml(fmtMoney(p.totals.subtotal, p.totals.currency, lang))}</span></div>
        ${p.totals.tax > 0 ? `<div class="sum-row"><span>${escHtml(lbl('ቫት / ታክስ', 'Tax / VAT', lang))}</span><span class="num">${escHtml(fmtMoney(p.totals.tax, p.totals.currency, lang))}</span></div>` : ''}
        ${p.totals.freight > 0 ? `<div class="sum-row"><span>${escHtml(lbl('የጭነት ዋጋ', 'Freight', lang))}</span><span class="num">${escHtml(fmtMoney(p.totals.freight, p.totals.currency, lang))}</span></div>` : ''}
        ${p.totals.discount > 0 ? `<div class="sum-row"><span>${escHtml(lbl('ቅናሽ', 'Discount', lang))}</span><span class="num">-${escHtml(fmtMoney(p.totals.discount, p.totals.currency, lang))}</span></div>` : ''}
        <div class="sum-row grand"><span>${escHtml(lbl('ጠቅላላ ድምር', 'Grand Total', lang))}</span><span class="num">${escHtml(fmtMoney(p.totals.grandTotal, p.totals.currency, lang))}</span></div>
        ${p.totals.paid > 0 ? `<div class="sum-row"><span>${escHtml(lbl('የተከፈለ', 'Paid', lang))}</span><span class="num" style="color:#047857;">${escHtml(fmtMoney(p.totals.paid, p.totals.currency, lang))}</span></div>` : ''}
        ${p.totals.balanceDue > 0 ? `<div class="sum-row due"><span>${escHtml(lbl('ቀሪ ዱቤ / ሂሳብ', 'Balance Due', lang))}</span><span class="num">${escHtml(fmtMoney(p.totals.balanceDue, p.totals.currency, lang))}</span></div>` : ''}
      `;

    return `<!DOCTYPE html>
<html lang="${lang === 'en' ? 'en' : 'am'}">
<head>
  <meta charset="utf-8">
  <title>${escHtml(p.docNo)} — ${escHtml(orgTitle)}</title>
  <style>
    @page {
      size: ${isThermal ? '80mm auto' : 'A4 portrait'};
      margin: ${isThermal ? '3mm' : '12mm 12mm 14mm 12mm'};
    }
    * { box-sizing: border-box; }
    html, body {
      margin: 0; padding: 0; background: #ffffff; color: #0f172a;
      font-family: ${ETHIOPIC_FONT_STACK};
      font-size: ${isThermal ? '10.5px' : '12px'};
      line-height: 1.5;
      -webkit-print-color-adjust: exact; print-color-adjust: exact;
    }
    .kd-page {
      width: ${isThermal ? '74mm' : '100%'};
      max-width: ${isThermal ? '74mm' : '794px'};
      margin: 0 auto;
      padding: ${isThermal ? '4px' : '8px 4px'};
      background: #ffffff;
    }
    .kd-head {
      display: flex; ${isThermal ? 'flex-direction: column; text-align: center;' : 'justify-content: space-between; align-items: flex-start;'}
      gap: 10px; padding-bottom: 12px; border-bottom: 2px solid #0f172a;
    }
    .kd-org { font-size: ${isThermal ? '14px' : '20px'}; font-weight: 800; letter-spacing: -0.01em; line-height: 1.25; }
    .kd-sub { font-size: ${isThermal ? '9.5px' : '11px'}; color: #475569; margin-top: 2px; }
    .kd-doc-box { text-align: ${isThermal ? 'center' : 'right'}; }
    .kd-doc-title { font-size: ${isThermal ? '12.5px' : '15px'}; font-weight: 800; color: #0f172a; }
    .kd-doc-no { font-size: ${isThermal ? '11px' : '12.5px'}; font-weight: 700; font-variant-numeric: tabular-nums; color: #0f766e; margin-top: 2px; }
    .kd-badge {
      display: inline-block; margin-top: 5px; padding: 2px 9px; border-radius: 999px;
      font-size: 10px; font-weight: 800; letter-spacing: 0.03em;
      background: ${st.bg}; color: ${st.fg}; border: 1px solid ${st.bd};
    }
    .kd-meta {
      display: grid; grid-template-columns: ${isThermal ? '1fr' : '1fr 1fr'};
      gap: 10px; margin: 12px 0; padding: 10px 12px;
      background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px;
    }
    .kd-meta-lbl { font-size: 9.5px; font-weight: 700; text-transform: uppercase; color: #64748b; letter-spacing: 0.03em; }
    .kd-meta-val { font-size: ${isThermal ? '10.5px' : '12px'}; font-weight: 700; color: #0f172a; margin-top: 2px; }
    table.kd-tbl {
      width: 100%; border-collapse: collapse; margin-top: 8px;
    }
    table.kd-tbl thead { display: table-header-group; }
    table.kd-tbl tfoot { display: table-footer-group; }
    table.kd-tbl tr { break-inside: avoid; page-break-inside: avoid; }
    table.kd-tbl th {
      background: #0f172a; color: #ffffff; font-weight: 700;
      font-size: ${isThermal ? '9.5px' : '11px'};
      padding: ${isThermal ? '5px 4px' : '8px 8px'};
      text-align: left; border: 1px solid #0f172a;
    }
    table.kd-tbl td {
      padding: ${isThermal ? '5px 4px' : '7px 8px'};
      border-bottom: 1px solid #e2e8f0; vertical-align: top;
      font-size: ${isThermal ? '10px' : '11.5px'};
    }
    table.kd-tbl tbody tr:nth-child(even) td { background: #f8fafc; }
    .item-t { font-weight: 600; color: #0f172a; }
    .item-m { font-size: 10px; color: #64748b; margin-top: 1px; }
    .num { font-variant-numeric: tabular-nums; white-space: nowrap; }
    .right { text-align: right; }
    .center { text-align: center; }
    .bold { font-weight: 700; }

    .kd-bottom {
      display: flex; ${isThermal ? 'flex-direction: column;' : 'justify-content: space-between; align-items: flex-start;'}
      gap: 16px; margin-top: 14px; break-inside: avoid; page-break-inside: avoid;
    }
    .kd-verify {
      display: flex; align-items: center; gap: 10px;
      padding: 8px 10px; border: 1px solid #e2e8f0; border-radius: 8px; background: #ffffff;
    }
    .kd-verify-txt { font-size: 10px; color: #475569; line-height: 1.45; }
    .kd-verify-txt b { color: #0f172a; display: block; font-size: 10.5px; }
    .kd-summary {
      min-width: ${isThermal ? '100%' : '250px'};
      border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; background: #f8fafc;
    }
    .sum-row {
      display: flex; justify-content: space-between; align-items: center;
      padding: 4px 0; font-size: ${isThermal ? '10.5px' : '11.5px'}; color: #334155;
    }
    .sum-row.grand {
      margin-top: 5px; padding-top: 7px; border-top: 1.5px solid #0f172a;
      font-size: ${isThermal ? '12px' : '13.5px'}; font-weight: 800; color: #0f172a;
    }
    .sum-row.due {
      margin-top: 4px; padding: 5px 8px; border-radius: 6px;
      background: #fff1f2; color: #9f1239; font-weight: 800;
    }
    .kd-notes {
      margin-top: 10px; padding: 8px 10px; border-left: 3px solid #0f766e;
      background: #f8fafc; font-size: 11px; color: #334155;
      break-inside: avoid; page-break-inside: avoid;
    }
    .kd-sign-row {
      display: grid; grid-template-columns: repeat(${isThermal ? '2' : '3'}, 1fr);
      gap: 18px; margin-top: 26px; break-inside: avoid; page-break-inside: avoid;
    }
    .kd-sign-box {
      border-top: 1px solid #94a3b8; padding-top: 5px; text-align: center;
      font-size: 10px; color: #475569; font-weight: 600;
    }
    .kd-foot {
      margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0;
      display: flex; justify-content: space-between; font-size: 9.5px; color: #64748b;
    }
  </style>
</head>
<body>
  <div class="kd-page">
    <header class="kd-head">
      <div>
        <div class="kd-org">${escHtml(orgTitle)}</div>
        <div class="kd-sub">
          ${[p.branding.branch, p.branding.phone, p.branding.tin ? `TIN: ${p.branding.tin}` : ''].filter(Boolean).map(escHtml).join(' · ')}
        </div>
      </div>
      <div class="kd-doc-box">
        <div class="kd-doc-title">${escHtml(title)}</div>
        <div class="kd-doc-no">${escHtml(p.docNo)}</div>
        <div class="kd-sub">${escHtml(dateStr)}</div>
        <span class="kd-badge">${escHtml(lbl(st.am, st.en, lang))}</span>
      </div>
    </header>

    <section class="kd-meta">
      <div>
        <div class="kd-meta-lbl">${escHtml(lbl('ተቀባይ / ደንበኛ', 'Recipient / Party', lang))}</div>
        <div class="kd-meta-val">${escHtml(p.recipient.name)}</div>
        <div class="kd-sub">${[p.recipient.phone, p.recipient.address].filter(Boolean).map(escHtml).join(' · ')}</div>
      </div>
      <div>
        <div class="kd-meta-lbl">${escHtml(lbl('የሰነድ መረጃ', 'Document Reference', lang))}</div>
        <div class="kd-meta-val num">${escHtml(p.verification.refCode)}</div>
        <div class="kd-sub">
          ${p.dueDateIso ? `${escHtml(lbl('የመክፈያ ቀን', 'Due Date', lang))}: ${escHtml(p.dueDateIso)}` : `${escHtml(lbl('ብዛት', 'Items', lang))}: ${p.lines.length} (${escHtml(fmtNum(totalQty))})`}
        </div>
      </div>
    </section>

    <table class="kd-tbl">
      <thead>${colHeaders}</thead>
      <tbody>${rowsHtml}</tbody>
    </table>

    <section class="kd-bottom">
      <div class="kd-verify">
        ${qrSvg}
        <div class="kd-verify-txt">
          <b>${escHtml(lbl('የማረጋገጫ ኮድ', 'Verification Ref', lang))}</b>
          <span class="num">${escHtml(p.verification.refCode)}</span><br>
          <span class="num">ID #${escHtml(p.verification.hashShort)}</span>
        </div>
      </div>
      <div class="kd-summary">${summaryRows}</div>
    </section>

    ${p.notes ? `<div class="kd-notes">${escHtml(p.notes)}</div>` : ''}

    <section class="kd-sign-row">
      <div class="kd-sign-box">${escHtml(lbl('ያዘጋጀው / ፊርማ', 'Prepared By', lang))}</div>
      <div class="kd-sign-box">${escHtml(lbl('ያጸደቀው / ማህተም', 'Approved By', lang))}</div>
      ${isThermal ? '' : `<div class="kd-sign-box">${escHtml(lbl('ተረካቢ / ፊርማ', 'Received By', lang))}</div>`}
    </section>

    <footer class="kd-foot">
      <span>${escHtml(orgTitle)}</span>
      <span class="num">${escHtml(p.docNo)} · ${escHtml(dateStr)}</span>
    </footer>
  </div>
</body>
</html>`;
  }

  async function generatePdf(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const html = buildOfficialPdfHtml(p, opts);
    const paper = opts.paper === '80mm' ? '80mm' : 'A4';
    const filename = safeFilename(`${p.docNo}_${paper}`, 'pdf');

    // Mode A: Native Browser Vector Print (100% crisp Ethiopic vector fonts, repeating thead!)
    if (opts.mode === 'print' || (!global.jspdf?.jsPDF && !global.html2canvas)) {
      if (typeof K?.ui?.printHtml === 'function') K.ui.printHtml(html, `${p.docNo} — ${p.branding.orgAm}`);
      return { ok: true, mode: 'print', html, filename, mimeType: 'application/pdf' };
    }

    // Mode B: Downloadable / Shareable .pdf File (High-DPI Ethiopic Raster -> Zero Garbled Amharic!)
    if (document.fonts?.ready) { try { await document.fonts.ready; } catch {} }
    const iframe = document.createElement('iframe');
    iframe.style.cssText = `position:fixed;left:-9999px;top:0;width:${paper === '80mm' ? '302px' : '820px'};height:1200px;border:0;visibility:hidden;`;
    iframe.srcdoc = html;
    document.body.appendChild(iframe);
    await new Promise((r) => { iframe.onload = () => setTimeout(r, 90); });

    try {
      const target = iframe.contentDocument?.querySelector('.kd-page') || iframe.contentDocument?.body;
      const canvas = await global.html2canvas(target, {
        scale: 2.2,
        backgroundColor: '#ffffff',
        useCORS: true,
        logging: false
      });

      const { jsPDF } = global.jspdf;
      const imgData = canvas.toDataURL('image/jpeg', 0.94);

      let pdf;
      if (paper === '80mm') {
        const wMm = 80;
        const hMm = Math.max(90, (canvas.height * wMm) / canvas.width);
        pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: [wMm, hMm] });
        pdf.addImage(imgData, 'JPEG', 0, 0, wMm, hMm, undefined, 'FAST');
      } else {
        pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
        const pageW = 210, pageH = 297, margin = 8;
        const drawW = pageW - margin * 2;
        const drawH = (canvas.height * drawW) / canvas.width;
        const usableH = pageH - margin * 2;
        let heightLeft = drawH;
        let yPos = margin;

        pdf.addImage(imgData, 'JPEG', margin, yPos, drawW, drawH, undefined, 'FAST');
        heightLeft -= usableH;
        while (heightLeft > 2) {
          yPos = margin - (drawH - heightLeft);
          pdf.addPage();
          pdf.addImage(imgData, 'JPEG', margin, yPos, drawW, drawH, undefined, 'FAST');
          heightLeft -= usableH;
        }
      }

      // Clean Metadata (Zero third-party vendor/library name!)
      pdf.setProperties({
        title: `${p.docNo} — ${p.branding.orgEn}`,
        subject: docTypeTitle(p.docType, opts.lang || 'am'),
        author: p.branding.orgEn,
        creator: p.branding.orgEn
      });

      const blob = pdf.output('blob');
      const file = typeof File === 'function' ? new File([blob], filename, { type: 'application/pdf' }) : blob;
      return { ok: true, mode: 'file', blob, file, html, filename, mimeType: 'application/pdf' };
    } finally {
      iframe.remove();
    }
  }

  // ===========================================================================
  // 3. FORMAT 2 — SHAREABLE PHOTO CARD (PNG @ 2x Retina = 1080px Exact Width)
  //    Pure Offscreen Canvas 2D — Crisp Amharic, Zero Blur, Telegram/WhatsApp Ready
  // ===========================================================================
  function wrapCanvasText(ctx, text, maxWidth) {
    const words = String(text || '').split(/\s+/).filter(Boolean);
    if (!words.length) return [''];
    const lines = [];
    let cur = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${cur} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) cur = test;
      else { lines.push(cur); cur = words[i]; }
    }
    lines.push(cur);
    return lines;
  }

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  async function generatePhotoCardPng(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const lang = opts.lang || p.defaults.lang || 'am';
    const hidePrices = opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : p.defaults.hidePrices;
    const scale = Math.max(2, Number(opts.scale || 2)); // >= 2x Retina
    const logicalW = 540; // 540 * 2x = 1080px exact physical width (Telegram/WhatsApp Gold Standard!)
    const pad = 28;
    const innerW = logicalW - pad * 2;
    const st = statusMeta(p.status);
    const orgTitle = lang === 'en' ? p.branding.orgEn : p.branding.orgAm;
    const docTitle = docTypeTitle(p.docType, lang);
    const dateStr = formatDateDisplay(p.issuedAtIso, lang);
    const maxVisibleLines = 12;
    const visibleLines = p.lines.slice(0, maxVisibleLines);
    const extraCount = Math.max(0, p.lines.length - maxVisibleLines);
    const totalQty = round2(p.lines.reduce((s, l) => s + Number(l.qty || 0), 0));

    // Calculate dynamic height cleanly
    const rowH = 38;
    const headerH = 114;
    const recipientH = 66;
    const tableHeadH = 32;
    const rowsBlockH = Math.max(1, visibleLines.length) * rowH + (extraCount > 0 ? 26 : 0);
    const totalsH = hidePrices ? 66 : (p.totals.balanceDue > 0 ? 132 : 96);
    const footerH = 104;
    const logicalH = headerH + recipientH + tableHeadH + rowsBlockH + totalsH + footerH + 44;

    if (document.fonts?.ready) { try { await document.fonts.ready; } catch {} }

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(logicalW * scale);
    canvas.height = Math.round(logicalH * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);

    // 1. Clean Neutral Canvas Backdrop
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, logicalW, logicalH);

    // 2. Dark Slate Branded Top Strip (Flat Elevation, Zero Neon Glow)
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, logicalW, headerH);

    // Org Name & Branch
    ctx.fillStyle = '#ffffff';
    ctx.font = `800 21px ${ETHIOPIC_FONT_STACK}`;
    ctx.textBaseline = 'top';
    ctx.fillText(orgTitle, pad, 22, innerW - 140);

    ctx.fillStyle = '#94a3b8';
    ctx.font = `600 12px ${ETHIOPIC_FONT_STACK}`;
    const orgSub = [p.branding.branch, p.branding.phone].filter(Boolean).join(' · ');
    ctx.fillText(orgSub || docTitle, pad, 52, innerW - 140);

    // Doc Type & Ref Number (Top-left lower)
    ctx.fillStyle = '#5eead4';
    ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
    ctx.fillText(`${docTitle}  ·  ${p.docNo}`, pad, 78, innerW - 140);

    // Status Pill (Top-Right)
    const badgeTxt = lbl(st.am, st.en, lang);
    ctx.font = `800 11px ${ETHIOPIC_FONT_STACK}`;
    const bw = Math.min(130, ctx.measureText(badgeTxt).width + 22);
    drawRoundedRect(ctx, logicalW - pad - bw, 24, bw, 26, 13);
    ctx.fillStyle = st.bg;
    ctx.fill();
    ctx.fillStyle = st.fg;
    ctx.textAlign = 'center';
    ctx.fillText(badgeTxt, logicalW - pad - bw / 2, 31);

    // Date under badge
    ctx.fillStyle = '#cbd5e1';
    ctx.font = `600 11px ${ETHIOPIC_FONT_STACK}`;
    ctx.textAlign = 'right';
    ctx.fillText(dateStr, logicalW - pad, 60);
    ctx.textAlign = 'left';

    // 3. Recipient Strip
    let y = headerH + 14;
    drawRoundedRect(ctx, pad, y, innerW, recipientH - 12, 10);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.fillStyle = '#64748b';
    ctx.font = `700 10.5px ${ETHIOPIC_FONT_STACK}`;
    ctx.fillText(lbl('ተቀባይ / ደንበኛ', 'RECIPIENT', lang), pad + 14, y + 10);

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 14px ${ETHIOPIC_FONT_STACK}`;
    ctx.fillText(p.recipient.name, pad + 14, y + 27, innerW - 160);

    if (p.recipient.phone || p.dueDateIso) {
      ctx.fillStyle = '#475569';
      ctx.font = `600 11.5px ${ETHIOPIC_FONT_STACK}`;
      ctx.textAlign = 'right';
      const rightTxt = p.dueDateIso
        ? `${lbl('የመክፈያ ቀን', 'Due', lang)}: ${p.dueDateIso}`
        : p.recipient.phone;
      ctx.fillText(rightTxt, logicalW - pad - 14, y + 28, 175);
      ctx.textAlign = 'left';
    }

    // 4. Table Header
    y += recipientH + 2;
    drawRoundedRect(ctx, pad, y, innerW, tableHeadH, 8);
    ctx.fillStyle = '#f1f5f9';
    ctx.fill();

    ctx.fillStyle = '#334155';
    ctx.font = `700 11.5px ${ETHIOPIC_FONT_STACK}`;
    ctx.fillText(lbl('የዕቃው ዝርዝር', 'ITEM', lang), pad + 12, y + 9);
    ctx.textAlign = 'right';
    if (hidePrices) {
      ctx.fillText(lbl('ብዛት', 'QTY', lang), logicalW - pad - 12, y + 9);
    } else {
      ctx.fillText(lbl('ብዛት', 'QTY', lang), logicalW - pad - 118, y + 9);
      ctx.fillText(lbl('ድምር', 'TOTAL', lang), logicalW - pad - 12, y + 9);
    }
    ctx.textAlign = 'left';

    // 5. Line Items
    y += tableHeadH + 6;
    visibleLines.forEach((l, idx) => {
      if (idx > 0) {
        ctx.strokeStyle = '#f1f5f9';
        ctx.beginPath();
        ctx.moveTo(pad, y - 3);
        ctx.lineTo(logicalW - pad, y - 3);
        ctx.stroke();
      }
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
      ctx.fillText(`${l.idx}. ${l.title}`, pad + 8, y + 4, hidePrices ? innerW - 110 : innerW - 210);

      if (l.meta || l.code) {
        ctx.fillStyle = '#64748b';
        ctx.font = `500 10.5px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText([l.code, l.meta].filter(Boolean).join(' · '), pad + 20, y + 21, innerW - 210);
      }

      ctx.textAlign = 'right';
      if (hidePrices) {
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText(`${fmtNum(l.qty)} ${l.unit}`.trim(), logicalW - pad - 10, y + 8);
      } else {
        ctx.fillStyle = '#475569';
        ctx.font = `600 12px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText(`${fmtNum(l.qty)} ${l.unit}`.trim(), logicalW - pad - 118, y + 8);
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText(fmtNum(l.lineTotal, 2), logicalW - pad - 10, y + 8);
      }
      ctx.textAlign = 'left';
      y += rowH;
    });

    if (extraCount > 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = `600 11.5px ${ETHIOPIC_FONT_STACK}`;
      ctx.fillText(`+ ${extraCount} ${lbl('ተጨማሪ ዕቃዎች (በPDF ሙሉውን ይመልከቱ)', 'more items (see PDF for full list)', lang)}`, pad + 10, y + 2);
      y += 26;
    }

    // 6. Totals Callout Card
    y += 8;
    drawRoundedRect(ctx, pad, y, innerW, totalsH - 8, 12);
    ctx.fillStyle = '#f8fafc';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (hidePrices) {
      ctx.fillStyle = '#475569';
      ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
      ctx.fillText(lbl('ጠቅላላ ብዛት', 'Total Quantity', lang), pad + 16, y + 19);
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 20px ${ETHIOPIC_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(fmtNum(totalQty), logicalW - pad - 16, y + 15);
      ctx.textAlign = 'left';
    } else {
      let ty = y + 14;
      ctx.fillStyle = '#475569';
      ctx.font = `700 13px ${ETHIOPIC_FONT_STACK}`;
      ctx.fillText(lbl('ጠቅላላ ድምር', 'Grand Total', lang), pad + 16, ty + 4);
      ctx.fillStyle = '#0f172a';
      ctx.font = `800 20px ${ETHIOPIC_FONT_STACK}`;
      ctx.textAlign = 'right';
      ctx.fillText(fmtMoney(p.totals.grandTotal, p.totals.currency, lang), logicalW - pad - 16, ty);
      ctx.textAlign = 'left';
      ty += 34;

      if (p.totals.paid > 0) {
        ctx.fillStyle = '#047857';
        ctx.font = `700 12.5px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText(lbl('የተከፈለ', 'Paid', lang), pad + 16, ty);
        ctx.textAlign = 'right';
        ctx.fillText(fmtMoney(p.totals.paid, p.totals.currency, lang), logicalW - pad - 16, ty);
        ctx.textAlign = 'left';
        ty += 24;
      }

      if (p.totals.balanceDue > 0) {
        drawRoundedRect(ctx, pad + 12, ty - 4, innerW - 24, 30, 8);
        ctx.fillStyle = '#fff1f2';
        ctx.fill();
        ctx.fillStyle = '#9f1239';
        ctx.font = `800 13px ${ETHIOPIC_FONT_STACK}`;
        ctx.fillText(lbl('ቀሪ ዱቤ / ሂሳብ', 'Balance Due', lang), pad + 22, ty + 4);
        ctx.textAlign = 'right';
        ctx.fillText(fmtMoney(p.totals.balanceDue, p.totals.currency, lang), logicalW - pad - 22, ty + 4);
        ctx.textAlign = 'left';
      }
    }

    // 7. Branded Footer + Vector Verification Matrix
    y += totalsH + 6;
    ctx.strokeStyle = '#e2e8f0';
    ctx.beginPath();
    ctx.moveTo(pad, y);
    ctx.lineTo(logicalW - pad, y);
    ctx.stroke();

    const bits = buildVerificationMatrixBits(p.verification.qrPayload);
    const cellPx = 3;
    const qx = logicalW - pad - bits.length * cellPx;
    const qy = y + 14;
    ctx.fillStyle = '#0f172a';
    for (let r = 0; r < bits.length; r++) {
      for (let c = 0; c < bits.length; c++) {
        if (bits[r][c]) ctx.fillRect(qx + c * cellPx, qy + r * cellPx, cellPx, cellPx);
      }
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = `700 12px ${ETHIOPIC_FONT_STACK}`;
    ctx.fillText(`${lbl('ማረጋገጫ', 'Verified Ref', lang)}: ${p.verification.refCode}`, pad, y + 18);

    ctx.fillStyle = '#64748b';
    ctx.font = `500 11px ${ETHIOPIC_FONT_STACK}`;
    const footNote = p.notes || `${orgTitle} · ID #${p.verification.hashShort}`;
    wrapCanvasText(ctx, footNote, innerW - 88).slice(0, 2).forEach((ln, i) => {
      ctx.fillText(ln, pad, y + 38 + i * 16);
    });

    const filename = safeFilename(`${p.docNo}_card`, 'png');
    const blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
    const dataUrl = canvas.toDataURL('image/png');
    const file = typeof File === 'function' && blob ? new File([blob], filename, { type: 'image/png' }) : blob;

    return {
      ok: true,
      blob,
      file,
      dataUrl,
      width: canvas.width,   // 1080px at 2x Retina
      height: canvas.height,
      filename,
      mimeType: 'image/png'
    };
  }

  // ===========================================================================
  // 4. FORMAT 3 — EXCEL / SPREADSHEET STANDARD (Pure-JS .xlsx + UTF-8 BOM .csv)
  //    • Native OOXML .xlsx (Real numeric cells + live =SUM() formulas + Amharic UTF-8)
  //    • UTF-8 BOM (\uFEFF) .csv fallback with formula-injection protection on text
  // ===========================================================================
  const CRC32_TABLE = (() => {
    const t = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      t[i] = c >>> 0;
    }
    return t;
  })();

  function crc32(bytes) {
    let c = 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function buildZipStore(entries) {
    const enc = new TextEncoder();
    const parts = [];
    const central = [];
    let offset = 0;

    for (const entry of entries) {
      const nameBytes = enc.encode(entry.name);
      const dataBytes = entry.data instanceof Uint8Array ? entry.data : enc.encode(String(entry.data));
      const crc = crc32(dataBytes);

      const lh = new Uint8Array(30 + nameBytes.length);
      const lv = new DataView(lh.buffer);
      lv.setUint32(0, 0x04034b50, true);
      lv.setUint16(4, 20, true);
      lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
      lv.setUint16(8, 0, true);      // STORE (no compression needed for tiny XML)
      lv.setUint32(14, crc, true);
      lv.setUint32(18, dataBytes.length, true);
      lv.setUint32(22, dataBytes.length, true);
      lv.setUint16(26, nameBytes.length, true);
      lh.set(nameBytes, 30);

      parts.push(lh, dataBytes);

      const ch = new Uint8Array(46 + nameBytes.length);
      const cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, dataBytes.length, true);
      cv.setUint32(24, dataBytes.length, true);
      cv.setUint16(28, nameBytes.length, true);
      cv.setUint32(42, offset, true);
      ch.set(nameBytes, 46);
      central.push(ch);

      offset += lh.length + dataBytes.length;
    }

    const centralLen = central.reduce((s, b) => s + b.length, 0);
    const eocd = new Uint8Array(22);
    const ev = new DataView(eocd.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, centralLen, true);
    ev.setUint32(16, offset, true);

    const totalLen = offset + centralLen + eocd.length;
    const out = new Uint8Array(totalLen);
    let pos = 0;
    for (const b of parts) { out.set(b, pos); pos += b.length; }
    for (const b of central) { out.set(b, pos); pos += b.length; }
    out.set(eocd, pos);
    return out;
  }

  function excelCol(idx) {
    let s = '';
    let n = idx + 1;
    while (n > 0) {
      const rem = (n - 1) % 26;
      s = String.fromCharCode(65 + rem) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function safeExcelString(s) {
    const str = String(s ?? '');
    return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  }

  function cellInlineStr(ref, val, style = 0) {
    return `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${escXml(safeExcelString(val))}</t></is></c>`;
  }

  function cellNumber(ref, num, style = 3) {
    const n = Number(num || 0);
    return `<c r="${ref}" s="${style}"><v>${Number.isFinite(n) ? n : 0}</v></c>`;
  }

  function cellFormula(ref, formula, cachedVal, style = 4) {
    const n = Number(cachedVal || 0);
    return `<c r="${ref}" s="${style}"><f>${escXml(formula)}</f><v>${Number.isFinite(n) ? n : 0}</v></c>`;
  }

  function generateExcelXlsx(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const lang = opts.lang || p.defaults.lang || 'am';
    const hidePrices = opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : p.defaults.hidePrices;
    const orgTitle = lang === 'en' ? p.branding.orgEn : p.branding.orgAm;
    const docTitle = docTypeTitle(p.docType, lang);

    const rows = [];
    const addRow = (rNum, cellsXml, ht = null) => {
      rows.push(`<row r="${rNum}"${ht ? ` ht="${ht}" customHeight="1"` : ''}>${cellsXml.join('')}</row>`);
    };

    // Row 1-4: Document Title & Metadata
    addRow(1, [cellInlineStr('A1', `${orgTitle} — ${docTitle}`, 1)], 24);
    addRow(2, [
      cellInlineStr('A2', lbl('ሰነድ ቁጥር', 'Document No', lang), 2),
      cellInlineStr('B2', p.docNo, 0),
      cellInlineStr('C2', lbl('ቀን', 'Date', lang), 2),
      cellInlineStr('D2', formatDateDisplay(p.issuedAtIso, lang), 0)
    ]);
    addRow(3, [
      cellInlineStr('A3', lbl('ተቀባይ', 'Recipient', lang), 2),
      cellInlineStr('B3', p.recipient.name, 0),
      cellInlineStr('C3', lbl('ሁኔታ', 'Status', lang), 2),
      cellInlineStr('D3', lbl(statusMeta(p.status).am, statusMeta(p.status).en, lang), 0)
    ]);
    addRow(4, []);

    // Row 5: Styled Table Header
    const headers = hidePrices
      ? ['#', lbl('የዕቃው ዝርዝር', 'Description', lang), lbl('ብዛት', 'Qty', lang), lbl('መለኪያ', 'Unit', lang), lbl('ማስታወሻ', 'Notes', lang)]
      : ['#', lbl('የዕቃው ዝርዝር', 'Description', lang), lbl('ብዛት', 'Qty', lang), lbl('መለኪያ', 'Unit', lang), lbl('ነጠላ ዋጋ', 'Unit Price', lang), lbl('ጠቅላላ', 'Line Total', lang)];
    addRow(5, headers.map((h, i) => cellInlineStr(`${excelCol(i)}5`, h, 5)), 22);

    // Rows 6..N: Real Numeric Values + Live Multiplication Formulas
    const startRow = 6;
    let r = startRow;
    p.lines.forEach((l) => {
      if (hidePrices) {
        addRow(r, [
          cellNumber(`A${r}`, l.idx, 3),
          cellInlineStr(`B${r}`, l.title, 0),
          cellNumber(`C${r}`, l.qty, 3),
          cellInlineStr(`D${r}`, l.unit || '-', 0),
          cellInlineStr(`E${r}`, [l.code, l.meta].filter(Boolean).join(' · '), 0)
        ]);
      } else {
        addRow(r, [
          cellNumber(`A${r}`, l.idx, 3),
          cellInlineStr(`B${r}`, l.title, 0),
          cellNumber(`C${r}`, l.qty, 3),
          cellInlineStr(`D${r}`, l.unit || '-', 0),
          cellNumber(`E${r}`, l.unitPrice, 4),
          cellFormula(`F${r}`, `C${r}*E${r}`, l.lineTotal, 4)
        ]);
      }
      r++;
    });

    const endRow = Math.max(startRow, r - 1);
    const totalQty = round2(p.lines.reduce((s, l) => s + Number(l.qty || 0), 0));

    // Automatic SUM Row
    if (hidePrices) {
      addRow(r, [
        cellInlineStr(`B${r}`, lbl('ጠቅላላ ድምር (SUM)', 'Total (SUM)', lang), 6),
        cellFormula(`C${r}`, `SUM(C${startRow}:C${endRow})`, totalQty, 6)
      ], 21);
    } else {
      addRow(r, [
        cellInlineStr(`B${r}`, lbl('ንዑስ ድምር (SUM)', 'Subtotal (SUM)', lang), 6),
        cellFormula(`C${r}`, `SUM(C${startRow}:C${endRow})`, totalQty, 6),
        cellFormula(`F${r}`, `SUM(F${startRow}:F${endRow})`, p.totals.subtotal, 7)
      ], 21);
      const subRow = r;
      r++;
      if (p.totals.tax > 0) {
        addRow(r, [cellInlineStr(`E${r}`, lbl('ታክስ / ቫት', 'Tax / VAT', lang), 2), cellNumber(`F${r}`, p.totals.tax, 4)]);
        r++;
      }
      if (p.totals.freight > 0) {
        addRow(r, [cellInlineStr(`E${r}`, lbl('የጭነት ዋጋ', 'Freight', lang), 2), cellNumber(`F${r}`, p.totals.freight, 4)]);
        r++;
      }
      if (p.totals.discount > 0) {
        addRow(r, [cellInlineStr(`E${r}`, lbl('ቅናሽ', 'Discount', lang), 2), cellNumber(`F${r}`, -p.totals.discount, 4)]);
        r++;
      }
      addRow(r, [
        cellInlineStr(`E${r}`, lbl('ጠቅላላ ድምር', 'Grand Total', lang), 6),
        cellFormula(`F${r}`, `SUM(F${subRow}:F${r - 1})`, p.totals.grandTotal, 7)
      ], 22);
      const grandRow = r;
      r++;
      if (p.totals.paid > 0 || p.totals.balanceDue > 0) {
        addRow(r, [cellInlineStr(`E${r}`, lbl('የተከፈለ', 'Paid', lang), 2), cellNumber(`F${r}`, p.totals.paid, 4)]);
        const paidRow = r;
        r++;
        addRow(r, [
          cellInlineStr(`E${r}`, lbl('ቀሪ ዱቤ / ሂሳብ', 'Balance Due', lang), 6),
          cellFormula(`F${r}`, `F${grandRow}-F${paidRow}`, p.totals.balanceDue, 7)
        ]);
      }
    }

    const colsXml = hidePrices
      ? '<cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="36" customWidth="1"/><col min="3" max="3" width="12" customWidth="1"/><col min="4" max="4" width="12" customWidth="1"/><col min="5" max="5" width="22" customWidth="1"/></cols>'
      : '<cols><col min="1" max="1" width="6" customWidth="1"/><col min="2" max="2" width="34" customWidth="1"/><col min="3" max="3" width="11" customWidth="1"/><col min="4" max="4" width="11" customWidth="1"/><col min="5" max="5" width="15" customWidth="1"/><col min="6" max="6" width="17" customWidth="1"/></cols>';

    const sheetXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="5" topLeftCell="A6" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  ${colsXml}
  <sheetData>${rows.join('')}</sheetData>
</worksheet>`;

    // Styles: 0=Normal, 1=Title, 2=BoldLabel, 3=IntNum, 4=MoneyNum, 5=DarkHeader, 6=TotalBold, 7=TotalMoney
    const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.##"/>
    <numFmt numFmtId="165" formatCode="#,##0.00"/>
  </numFmts>
  <fonts count="4">
    <font><sz val="11"/><name val="Calibri"/></font>
    <font><b/><sz val="14"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="4">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0F172A"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF1F5F9"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border><top style="thin"><color rgb="FFCBD5E1"/></top><bottom style="double"><color rgb="FF0F172A"/></bottom></border>
  </borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="8">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="3" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
    <xf numFmtId="164" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
    <xf numFmtId="165" fontId="2" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

    const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${escXml(p.docNo.slice(0, 28) || 'Sheet1')}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`;

    const workbookRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

    const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

    const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

    const bytes = buildZipStore([
      { name: '[Content_Types].xml', data: contentTypes },
      { name: '_rels/.rels', data: rootRels },
      { name: 'xl/workbook.xml', data: workbookXml },
      { name: 'xl/_rels/workbook.xml.rels', data: workbookRels },
      { name: 'xl/styles.xml', data: stylesXml },
      { name: 'xl/worksheets/sheet1.xml', data: sheetXml }
    ]);

    const mimeType = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const filename = safeFilename(p.docNo, 'xlsx');
    const blob = typeof Blob === 'function' ? new Blob([bytes], { type: mimeType }) : null;
    const file = typeof File === 'function' && blob ? new File([blob], filename, { type: mimeType }) : blob;
    return { ok: true, bytes, blob, file, filename, mimeType, sheetXml };
  }

  // UTF-8 BOM (\uFEFF) CSV with Real Numbers & Automatic =SUM() Row (Zero Garbled Amharic)
  function csvTextCell(val) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    s = s.replace(/"/g, '""');
    return /[",\n\r]/.test(s) ? `"${s}"` : s;
  }

  function generateUtf8BomCsv(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const lang = opts.lang || p.defaults.lang || 'am';
    const hidePrices = opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : p.defaults.hidePrices;
    const rows = [];
    rows.push([csvTextCell(`${lang === 'en' ? p.branding.orgEn : p.branding.orgAm} — ${docTypeTitle(p.docType, lang)}`), csvTextCell(p.docNo), csvTextCell(formatDateDisplay(p.issuedAtIso, lang))].join(','));
    rows.push([csvTextCell(lbl('ተቀባይ', 'Recipient', lang)), csvTextCell(p.recipient.name), csvTextCell(p.recipient.phone)].join(','));
    rows.push('');

    if (hidePrices) {
      rows.push(['#', lbl('የዕቃው ዝርዝር', 'Description', lang), lbl('ብዛት', 'Qty', lang), lbl('መለኪያ', 'Unit', lang)].map(csvTextCell).join(','));
      const startR = 5;
      p.lines.forEach((l) => {
        rows.push([l.idx, csvTextCell(l.title), Number(l.qty || 0), csvTextCell(l.unit || '-')].join(','));
      });
      const endR = Math.max(startR, 4 + p.lines.length);
      rows.push(['', csvTextCell(lbl('ጠቅላላ ድምር', 'Total', lang)), `=SUM(C${startR}:C${endR})`, ''].join(','));
    } else {
      rows.push(['#', lbl('የዕቃው ዝርዝር', 'Description', lang), lbl('ብዛት', 'Qty', lang), lbl('መለኪያ', 'Unit', lang), lbl('ነጠላ ዋጋ', 'Unit Price', lang), lbl('ጠቅላላ', 'Line Total', lang)].map(csvTextCell).join(','));
      const startR = 5;
      p.lines.forEach((l, i) => {
        const rn = startR + i;
        rows.push([l.idx, csvTextCell(l.title), Number(l.qty || 0), csvTextCell(l.unit || '-'), Number(l.unitPrice || 0), `=C${rn}*E${rn}`].join(','));
      });
      const endR = Math.max(startR, 4 + p.lines.length);
      rows.push(['', csvTextCell(lbl('ጠቅላላ ድምር', 'Subtotal', lang)), `=SUM(C${startR}:C${endR})`, '', '', `=SUM(F${startR}:F${endR})`].join(','));
      if (p.totals.balanceDue > 0) {
        rows.push(['', '', '', '', csvTextCell(lbl('ቀሪ ዱቤ', 'Balance Due', lang)), Number(p.totals.balanceDue)].join(','));
      }
    }

    const csvText = '\uFEFF' + rows.join('\r\n'); // Mandatory UTF-8 BOM for Microsoft Excel Amharic!
    const mimeType = 'text/csv;charset=utf-8';
    const filename = safeFilename(p.docNo, 'csv');
    const blob = typeof Blob === 'function' ? new Blob([csvText], { type: mimeType }) : null;
    const file = typeof File === 'function' && blob ? new File([blob], filename, { type: mimeType }) : blob;
    return { ok: true, text: csvText, blob, file, filename, mimeType };
  }

  // ===========================================================================
  // 5. FORMAT 4 — CHANNEL-AWARE SMART TEXT (WhatsApp/Telegram + 1-2 Seg SMS)
  // ===========================================================================
  function countSmsSegments(text) {
    const s = String(text || '');
    const isAsciiGsm = /^[\x20-\x7E\r\n]*$/.test(s);
    const len = s.length;
    if (isAsciiGsm) {
      const segs = len <= 160 ? 1 : Math.ceil(len / 153);
      return { encoding: 'GSM-7', chars: len, segments: segs, maxTwoSegs: 306 };
    }
    // Ethiopic Unicode uses UCS-2 (1 segment = 70 chars; multi-part = 67 chars/segment -> 2 segments = 134 chars)
    const segs = len <= 70 ? 1 : Math.ceil(len / 67);
    return { encoding: 'UCS-2', chars: len, segments: segs, maxTwoSegs: 134 };
  }

  function buildToneIntro(docType, tone, recipientName, lang) {
    if (docType !== 'CREDIT_REMINDER') return '';
    const t = String(tone || 'FRIENDLY').toUpperCase();
    if (t === 'URGENT') {
      return lbl(
        `⚠️ የተከበሩ ${recipientName} — የዱቤ መክፈያ ቀንዎ ስላለፈ እባክዎ ቀሪውን ሂሳብ በአስቸኳይ ያጠናቅቁ።`,
        `⚠️ Dear ${recipientName} — Your credit balance is overdue. Please settle promptly.`,
        lang
      );
    }
    if (t === 'FORMAL') {
      return lbl(
        `የተከበሩ ${recipientName} — የቀሪ ዱቤ ሂሳብዎ መደበኛ ማሳሰቢያ ከዚህ በታች ቀርቧል።`,
        `Dear ${recipientName} — Please find your formal credit balance statement below.`,
        lang
      );
    }
    return lbl(
      `ሰላም ${recipientName} 👋 — ለቀሪ ሂሳብዎ ቀለል ያለ ማስታወሻ ልከንልዎታል።`,
      `Hello ${recipientName} 👋 — Friendly reminder regarding your open balance.`,
      lang
    );
  }

  function generateSmartText(rawPayload, opts = {}) {
    const p = normalizePayload(rawPayload);
    const lang = opts.lang || p.defaults.lang || 'am';
    const channel = String(opts.channel || 'whatsapp').toLowerCase(); // 'whatsapp' | 'telegram' | 'sms'
    const tone = opts.tone || p.defaults.tone || 'FRIENDLY';
    const hidePrices = opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : p.defaults.hidePrices;
    const orgTitle = lang === 'en' ? p.branding.orgEn : p.branding.orgAm;
    const docTitle = docTypeTitle(p.docType, lang);
    const totalQty = round2(p.lines.reduce((s, l) => s + Number(l.qty || 0), 0));

    // ---- DIRECT SMS VERSION (Ultra-Compact: Strictly 1-2 Segments for UCS-2 Amharic!) ----
    if (channel === 'sms') {
      const orgShort = orgTitle.slice(0, 14);
      const amtStr = p.totals.balanceDue > 0
        ? `${lbl('ቀሪ', 'Due', lang)}:${fmtNum(p.totals.balanceDue)}`
        : `${lbl('ድምር', 'Tot', lang)}:${fmtNum(p.totals.grandTotal)}`;

      let sms = '';
      if (p.docType === 'CREDIT_REMINDER') {
        const prefix = tone === 'URGENT' ? lbl('ማስጠንቀቂያ', 'OVERDUE', lang) : lbl('ማስታወሻ', 'Reminder', lang);
        const duePart = p.dueDateIso ? ` ${lbl('ቀን', 'Due', lang)}:${p.dueDateIso}` : '';
        sms = `${orgShort} ${prefix}: ${p.docNo} ${amtStr}${lbl('ብር', 'ETB', lang)}${duePart}`;
      } else if (hidePrices || p.docType === 'GATE_PASS') {
        sms = `${orgShort} ${p.docNo}: ${p.recipient.name.slice(0, 16)} ${lbl('ብዛት', 'Qty', lang)}:${fmtNum(totalQty)} Ref:${p.verification.refCode}`;
      } else {
        sms = `${orgShort} ${p.docNo}: ${amtStr}${lbl('ብር', 'ETB', lang)} (${fmtNum(totalQty)}) Ref:${p.verification.refCode}`;
      }

      // Hard cap at 2 segments (134 UCS-2 chars / 160 GSM-7 chars) to protect SMS cost!
      const isAscii = /^[\x20-\x7E\r\n]*$/.test(sms);
      const hardMax = isAscii ? 160 : 134;
      if (sms.length > hardMax) sms = sms.slice(0, hardMax - 1) + '…';

      return { ok: true, channel: 'sms', text: sms, smsMeta: countSmsSegments(sms) };
    }

    // ---- RICH WHATSAPP / TELEGRAM CHAT VERSION ----
    const b = (s) => (channel === 'telegram_html' ? `<b>${escHtml(s)}</b>` : `*${s}*`);
    const sep = '━━━━━━━━━━━━━━';
    const st = statusMeta(p.status);
    const intro = buildToneIntro(p.docType, tone, p.recipient.name, lang);

    const itemLines = p.lines.slice(0, 15).map((l) => {
      const qtyPart = `${fmtNum(l.qty)} ${l.unit}`.trim();
      if (hidePrices) return `▫️ ${l.idx}. ${l.title} — ${b(qtyPart)}`;
      return `▫️ ${l.idx}. ${l.title}\n    ${qtyPart} × ${fmtNum(l.unitPrice, 2)} = ${b(fmtMoney(l.lineTotal, p.totals.currency, lang))}`;
    });
    if (p.lines.length > 15) {
      itemLines.push(`… +${p.lines.length - 15} ${lbl('ተጨማሪ ዕቃዎች', 'more items', lang)}`);
    }

    const parts = [
      `📋 ${b(`${orgTitle} — ${docTitle}`)}`,
      intro,
      sep,
      `📄 ${b(lbl('ሰነድ', 'Doc', lang))}: ${p.docNo} (${lbl(st.am, st.en, lang)})`,
      `📅 ${b(lbl('ቀን', 'Date', lang))}: ${formatDateDisplay(p.issuedAtIso, lang)}`,
      p.branding.branch ? `🏢 ${b(lbl('ቅርንጫፍ', 'Branch', lang))}: ${p.branding.branch}` : '',
      `👤 ${b(lbl('ተቀባይ', 'Party', lang))}: ${p.recipient.name}`,
      sep,
      ...itemLines,
      sep,
      hidePrices
        ? `📦 ${b(lbl('ጠቅላላ ብዛት', 'Total Qty', lang))}: ${fmtNum(totalQty)}`
        : [
            `💰 ${b(lbl('ጠቅላላ ድምር', 'Grand Total', lang))}: ${b(fmtMoney(p.totals.grandTotal, p.totals.currency, lang))}`,
            p.totals.paid > 0 ? `✅ ${lbl('የተከፈለ', 'Paid', lang)}: ${fmtMoney(p.totals.paid, p.totals.currency, lang)}` : '',
            p.totals.balanceDue > 0 ? `⚠️ ${b(lbl('ቀሪ ዱቤ / ሂሳብ', 'Balance Due', lang))}: ${b(fmtMoney(p.totals.balanceDue, p.totals.currency, lang))}` : ''
          ].filter(Boolean).join('\n'),
      p.dueDateIso ? `⏳ ${lbl('የመክፈያ ቀን', 'Due Date', lang)}: ${p.dueDateIso}` : '',
      p.notes ? `📝 ${p.notes}` : '',
      p.verification.shareUrl ? `🔗 ${p.verification.shareUrl}` : `🛡️ Ref: ${p.verification.refCode} · #${p.verification.hashShort}`
    ].filter(Boolean);

    const text = parts.join('\n');
    return { ok: true, channel, text, smsMeta: countSmsSegments(text) };
  }

  // ===========================================================================
  // 6. UNIFIED PUBLIC API
  // ===========================================================================
  const KoraDocEngine = {
    ETHIOPIC_FONT_STACK,
    normalizePayload,
    adapters,
    buildVerificationSvg,
    buildOfficialPdfHtml,
    generatePdf,
    generatePhotoCardPng,
    generateExcelXlsx,
    generateUtf8BomCsv,
    generateSmartText,
    countSmsSegments
  };

  if (K) K.docEngine = KoraDocEngine;
  global.KoraDocEngine = KoraDocEngine;
})(typeof window !== 'undefined' ? window : globalThis);
