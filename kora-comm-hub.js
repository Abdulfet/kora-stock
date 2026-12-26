// =============================================================================
// ኮራ ስቶክ (Kora Stock v53) — Unified Share, Export & Multi-Channel Communication Hub
// (kora-comm-hub.js)
// • 5 Channels: Direct SMS, Telegram, WhatsApp (+251/Intl Normalizer), Email, Native Share/Download
// • 1 Unified Bottom Sheet: Format (PDF A4/80mm, PNG 1080px, Excel .xlsx/.csv, Text)
//   + Language (am/en/bi) + Tone/Template + Privacy-Safe "Hide Prices" + Live Preview
// • Communication Audit Trail (Local + Supabase `comm_audit_logs` via `rpc_log_communication`)
// • Full Light/Dark/System Auto tokens, Zero Neon Glow, >=44px Thumb Targets
// =============================================================================
(function (global) {
  'use strict';

  const K = global.Kora || null;
  let cssInjected = false;
  let sheetState = {
    open: false,
    payload: null,
    format: 'pdf',         // 'pdf' | 'png' | 'xlsx' | 'text'
    pdfPaper: 'A4',        // 'A4' | '80mm'
    excelKind: 'xlsx',     // 'xlsx' | 'csv'
    textChannel: 'chat',   // 'chat' | 'sms'
    lang: 'am',            // 'am' | 'en' | 'bi'
    templateId: '',
    hidePrices: false,
    recipientPhone: '',
    recipientEmail: '',
    pngPreviewUrl: '',
    pngPreviewKey: '',
    busyChannel: ''
  };

  // ===========================================================================
  // 1. ETHIOPIA (+251) & INTERNATIONAL PHONE NORMALIZER
  // ===========================================================================
  function normalizePhone(raw, defaultCountry = '251') {
    const s = String(raw || '').trim();
    if (!s) return { raw: '', e164: '', waDigits: '', valid: false };

    let cleaned = s.replace(/[\s\-().]/g, '');
    let hasPlus = cleaned.startsWith('+');
    if (cleaned.startsWith('00')) {
      cleaned = cleaned.slice(2);
      hasPlus = true;
    }
    const digits = cleaned.replace(/[^\d]/g, '');
    if (digits.length < 7) return { raw: s, e164: '', waDigits: '', valid: false };

    let intlDigits = digits;
    if (!hasPlus) {
      if (defaultCountry === '251') {
        if ((digits.startsWith('09') || digits.startsWith('07')) && digits.length === 10) {
          intlDigits = '251' + digits.slice(1);
        } else if ((digits.startsWith('9') || digits.startsWith('7')) && digits.length === 9) {
          intlDigits = '251' + digits;
        } else if (digits.startsWith('0') && digits.length >= 9) {
          intlDigits = '251' + digits.slice(1);
        }
      } else if (digits.startsWith('0')) {
        intlDigits = defaultCountry + digits.slice(1);
      }
    }

    return {
      raw: s,
      e164: `+${intlDigits}`,
      waDigits: intlDigits,
      valid: intlDigits.length >= 9 && intlDigits.length <= 15
    };
  }

  // ===========================================================================
  // 2. COMMUNICATION AUDIT LOGGER (Local + Cloud Sync Queue)
  // ===========================================================================
  function ensureAuditLogs() {
    if (!K?.state) return [];
    if (!Array.isArray(K.state.commAuditLogs)) K.state.commAuditLogs = [];
    return K.state.commAuditLogs;
  }

  function logCommunication({
    docId = '', docType = 'SALE', docNo = '',
    recipientName = '', recipientPhone = '', recipientEmail = '',
    channel = 'WHATSAPP', format = 'TEXT', lang = 'am',
    templateId = '', hidePrices = false, preview = '', status = 'DISPATCHED'
  }) {
    const me = K?.curUser?.() || { id: 'u_local', name: 'User' };
    const normPhone = normalizePhone(recipientPhone).e164 || String(recipientPhone || '').trim();
    const rec = {
      id: 'comm_' + (K?.uuid?.() || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`),
      docId: String(docId || docNo),
      docType: String(docType || 'SALE').toUpperCase(),
      docNo: String(docNo || '-'),
      recipientName: String(recipientName || '-').trim(),
      recipientPhone: normPhone,
      recipientEmail: String(recipientEmail || '').trim(),
      channel: String(channel || 'WHATSAPP').toUpperCase(),
      format: String(format || 'TEXT').toUpperCase(),
      lang: String(lang || 'am'),
      templateId: String(templateId || ''),
      pricesHidden: Boolean(hidePrices),
      preview: String(preview || '').slice(0, 240),
      status: String(status || 'DISPATCHED').toUpperCase(),
      actorId: me.id,
      actorName: me.name,
      sentAt: Date.now(),
      date: K?.todayEatIso?.() || new Date().toISOString().slice(0, 10)
    };

    const logs = ensureAuditLogs();
    logs.unshift(rec);
    if (logs.length > 500) logs.length = 500;
    K?.logAudit?.('COMM_SENT', `${rec.channel}:${rec.format}`, `${rec.docNo} ➔ ${rec.recipientName}`);
    K?.saveState?.();

    if (K?.api?.enqueueCloudOp) {
      K.api.enqueueCloudOp('rpc_log_communication', {
        p_doc_id: K.isUuid?.(rec.docId) ? rec.docId : null,
        p_doc_type: rec.docType,
        p_doc_no: rec.docNo,
        p_recipient_name: rec.recipientName,
        p_recipient_phone: rec.recipientPhone,
        p_recipient_email: rec.recipientEmail,
        p_channel: rec.channel,
        p_format: rec.format,
        p_lang: rec.lang,
        p_template_id: rec.templateId,
        p_prices_hidden: rec.pricesHidden,
        p_message_preview: rec.preview,
        p_delivery_status: rec.status
      }, null, `COMM: ${rec.channel} ${rec.docNo}`);
    }

    return rec;
  }

  function getDocCommHistory(docNo) {
    if (!docNo) return [];
    return ensureAuditLogs().filter((x) => x.docNo === docNo).slice(0, 10);
  }

  // ===========================================================================
  // 3. TEMPLATE SELECTION & ARTIFACT BUILDER
  // ===========================================================================
  function defaultTemplateForPayload(p) {
    const dt = String(p?.docType || 'SALE').toUpperCase();
    if (dt === 'CREDIT_REMINDER') {
      return global.KoraTemplates?.selectCreditTemplate?.({
        isPaymentReceived: p.status === 'PAID' || Number(p.totals?.balanceDue || 0) <= 0,
        dueDateIso: p.dueDateIso || ''
      }) || 'CREDIT_TIER1_FRIENDLY';
    }
    if (dt === 'PROFORMA') return 'SALE_PROFORMA';
    if (dt === 'PURCHASE') return 'PURCHASE_ORDER';
    if (dt === 'GATE_PASS' || dt === 'WAYBILL') return 'LOGISTICS_DISPATCH_DRIVER';
    if (dt === 'RFQ') return 'MARKET_RFQ_RESPONSE';
    if (dt === 'BROKER_OFFER') return 'MARKET_PROMO_SHARE';
    return 'SALE_RECEIPT';
  }

  function getTemplateOptionsForDoc(p) {
    const dt = String(p?.docType || 'SALE').toUpperCase();
    const list = global.KoraTemplates?.listTemplates?.() || [];
    if (dt === 'CREDIT_REMINDER') return list.filter((t) => t.category === 'CREDIT_DUBE');
    if (dt === 'GATE_PASS' || dt === 'WAYBILL' || dt === 'SETTLEMENT') return list.filter((t) => t.category === 'TRANSPORT_LOGISTICS');
    if (dt === 'RFQ' || dt === 'BROKER_OFFER') return list.filter((t) => t.category === 'MARKET_BROKER');
    return list.filter((t) => t.category === 'SALES_PURCHASE' || t.category === 'CREDIT_DUBE');
  }

  function buildRenderedMessage(channelKind = 'chat') {
    const p = sheetState.payload;
    if (!p) return { text: '', subject: '', body: '', attachmentNote: '' };

    const eng = global.KoraDocEngine;
    const tpl = global.KoraTemplates;
    const opts = { lang: sheetState.lang, hidePrices: sheetState.hidePrices };

    if (tpl && sheetState.templateId && tpl.MESSAGE_TEMPLATES?.[sheetState.templateId]) {
      const vars = tpl.varsFromDocPayload(p, {
        hide_prices: sheetState.hidePrices,
        gate_pass_no: p.docType === 'GATE_PASS' ? p.docNo : '',
        pickup_location: p.branding?.branch || '',
        dropoff_location: p.recipient?.address || '',
        driver_name: p.recipient?.name || '',
        receiver_name: p.recipient?.name || '',
        product_title: p.lines?.[0]?.title || p.docNo,
        unit: p.lines?.[0]?.unit || ''
      });
      if (channelKind === 'sms') return tpl.renderMessage(sheetState.templateId, vars, { channel: 'sms', lang: sheetState.lang });
      if (channelKind === 'email') return tpl.renderMessage(sheetState.templateId, vars, { channel: 'email', lang: sheetState.lang });
      return tpl.renderMessage(sheetState.templateId, vars, { channel: 'chat', lang: sheetState.lang });
    }

    // Fallback directly to KoraDocEngine.generateSmartText
    if (eng) {
      const res = eng.generateSmartText(p, { ...opts, channel: channelKind === 'sms' ? 'sms' : 'whatsapp' });
      return { text: res.text, subject: `${p.docNo} — ${p.branding?.orgAm || 'Kora Stock'}`, body: res.text, smsMeta: res.smsMeta };
    }
    return { text: `${p.docNo}`, subject: p.docNo, body: `${p.docNo}` };
  }

  async function buildSelectedArtifact() {
    const p = sheetState.payload;
    const eng = global.KoraDocEngine;
    if (!p || !eng) return { ok: false, error: 'ENGINE_MISSING' };

    const opts = {
      lang: sheetState.lang,
      hidePrices: sheetState.hidePrices,
      paper: sheetState.pdfPaper
    };

    if (sheetState.format === 'pdf') return await eng.generatePdf(p, opts);
    if (sheetState.format === 'png') return await eng.generatePhotoCardPng(p, { ...opts, scale: 2 });
    if (sheetState.format === 'xlsx') {
      return sheetState.excelKind === 'csv'
        ? eng.generateUtf8BomCsv(p, opts)
        : eng.generateExcelXlsx(p, opts);
    }
    const msg = buildRenderedMessage(sheetState.textChannel === 'sms' ? 'sms' : 'chat');
    return { ok: true, text: msg.text, filename: `${p.docNo}.txt`, mimeType: 'text/plain' };
  }

  function triggerBlobDownload(blob, filename) {
    if (!blob || typeof document === 'undefined') return false;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'document';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 1200);
    return true;
  }

  async function tryWebShareFile({ file, title, text }) {
    if (!navigator?.share) return false;
    try {
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ title, text, files: [file] });
        return true;
      }
    } catch (err) {
      if (err?.name === 'AbortError') return true; // User cancelled share sheet cleanly
    }
    return false;
  }

  // ===========================================================================
  // 4. FIVE CHANNEL DISPATCHERS (SMS, Telegram, WhatsApp, Email, Native/Download)
  // ===========================================================================
  function buildSmsUri(phoneRaw, bodyText) {
    const norm = normalizePhone(phoneRaw);
    const target = norm.e164 || '';
    const isIos = typeof navigator !== 'undefined' && /iPad|iPhone|iPod/i.test(navigator.userAgent || '');
    const sep = isIos ? '&' : '?';
    return `sms:${target}${sep}body=${encodeURIComponent(String(bodyText || ''))}`;
  }

  function buildWhatsAppUri(phoneRaw, text) {
    const norm = normalizePhone(phoneRaw);
    const encoded = encodeURIComponent(String(text || ''));
    return norm.valid ? `https://wa.me/${norm.waDigits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
  }

  function buildTelegramUri(shareUrl, text) {
    const u = encodeURIComponent(String(shareUrl || global.location?.href || 'https://abdulfet.github.io/kora-stock/'));
    const t = encodeURIComponent(String(text || ''));
    return `https://t.me/share/url?url=${u}&text=${t}`;
  }

  function buildMailtoUri(email, subject, body) {
    const to = encodeURIComponent(String(email || '').trim());
    return `mailto:${to}?subject=${encodeURIComponent(String(subject || ''))}&body=${encodeURIComponent(String(body || ''))}`;
  }

  async function dispatchToChannel(channel, btnEl = null) {
    const p = sheetState.payload;
    if (!p) return;

    const run = async () => {
      const ch = String(channel || 'SHARE').toUpperCase();
      const phone = sheetState.recipientPhone || p.recipient.phone || '';
      const email = sheetState.recipientEmail || p.recipient.email || '';
      const chatMsg = buildRenderedMessage('chat');
      const smsMsg = buildRenderedMessage('sms');
      const emailMsg = buildRenderedMessage('email');

      // 1. DIRECT SMS
      if (ch === 'SMS') {
        const uri = buildSmsUri(phone, smsMsg.text);
        if (typeof global.open === 'function') global.location.href = uri;
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, recipientPhone: phone,
          channel: 'SMS', format: 'TEXT', lang: sheetState.lang,
          templateId: sheetState.templateId, hidePrices: sheetState.hidePrices,
          preview: smsMsg.text
        });
        K?.ui?.toast?.(K.L('SMS መተግበሪያ ተከፍቷል ✓', 'SMS composer opened ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // 2. WHATSAPP (File share via Web Share Level 2 if PDF/PNG/XLSX, else wa.me/+251)
      if (ch === 'WHATSAPP') {
        if (sheetState.format !== 'text') {
          const art = await buildSelectedArtifact();
          if (art.ok && art.file) {
            const shared = await tryWebShareFile({ file: art.file, title: p.docNo, text: chatMsg.text });
            if (shared) {
              logCommunication({
                docId: p.docId, docType: p.docType, docNo: p.docNo,
                recipientName: p.recipient.name, recipientPhone: phone,
                channel: 'WHATSAPP', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
                templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: chatMsg.text
              });
              renderShareSheet();
              return;
            }
            // Desktop fallback: download file + open wa.me with text!
            if (art.blob) triggerBlobDownload(art.blob, art.filename);
          }
        }
        global.open?.(buildWhatsAppUri(phone, chatMsg.text), '_blank', 'noopener,noreferrer');
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, recipientPhone: phone,
          channel: 'WHATSAPP', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
          templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: chatMsg.text
        });
        K?.ui?.toast?.(K.L('WhatsApp ተከፍቷል ✓', 'WhatsApp opened ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // 3. TELEGRAM (Web Share file OR t.me/share OR Optional Bot Edge Function)
      if (ch === 'TELEGRAM') {
        if (sheetState.format !== 'text') {
          const art = await buildSelectedArtifact();
          if (art.ok && art.file) {
            const shared = await tryWebShareFile({ file: art.file, title: p.docNo, text: chatMsg.text });
            if (shared) {
              logCommunication({
                docId: p.docId, docType: p.docType, docNo: p.docNo,
                recipientName: p.recipient.name, recipientPhone: phone,
                channel: 'TELEGRAM', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
                templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: chatMsg.text
              });
              renderShareSheet();
              return;
            }
            if (art.blob) triggerBlobDownload(art.blob, art.filename);
          }
        }
        global.open?.(buildTelegramUri(p.verification.shareUrl, chatMsg.text), '_blank', 'noopener,noreferrer');
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, recipientPhone: phone,
          channel: 'TELEGRAM', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
          templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: chatMsg.text
        });
        K?.ui?.toast?.(K.L('Telegram ተከፍቷል ✓', 'Telegram opened ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // 4. EMAIL (Optional Cloud Attachment via kora-notify OR mailto: + Download)
      if (ch === 'EMAIL') {
        const fullBody = [emailMsg.body, emailMsg.attachmentNote].filter(Boolean).join('\n\n');
        let art = null;
        if (sheetState.format !== 'text') {
          art = await buildSelectedArtifact();
        }
        // Try Server Email Attachment if Cloud Session & Recipient Email exist
        const tok = K?.api?.getToken?.();
        if (tok && navigator?.onLine && email && art?.blob && K?.CONFIG?.SUPABASE_URL) {
          try {
            const fd = new FormData();
            fd.append('action', 'dispatch_custom_comm');
            fd.append('token', tok);
            fd.append('channel', 'EMAIL');
            fd.append('to', email);
            fd.append('subject', emailMsg.subject || p.docNo);
            fd.append('body', fullBody);
            fd.append('file', art.blob, art.filename);
            const r = await global.fetch(`${K.CONFIG.SUPABASE_URL}/functions/v1/${K.CONFIG.NOTIFY_FUNCTION || 'kora-notify'}`, {
              method: 'POST',
              headers: { apikey: K.CONFIG.SUPABASE_ANON_KEY, 'x-session-token': tok },
              body: fd
            });
            const jr = await r.json().catch(() => ({}));
            if (r.ok && jr?.success) {
              logCommunication({
                docId: p.docId, docType: p.docType, docNo: p.docNo,
                recipientName: p.recipient.name, recipientEmail: email,
                channel: 'EMAIL', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
                templateId: sheetState.templateId, hidePrices: sheetState.hidePrices,
                preview: emailMsg.subject, status: 'SENT_CLOUD'
              });
              K?.ui?.toast?.(K.L('ኢሜይል ከፋይሉ ጋር ተልኳል ✓', 'Email with attachment sent ✓'), 'ok');
              renderShareSheet();
              return;
            }
          } catch {}
        }
        if (art?.blob) triggerBlobDownload(art.blob, art.filename);
        global.location.href = buildMailtoUri(email, emailMsg.subject || p.docNo, fullBody);
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, recipientEmail: email,
          channel: 'EMAIL', format: sheetState.format.toUpperCase(), lang: sheetState.lang,
          templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: emailMsg.subject
        });
        K?.ui?.toast?.(K.L('ኢሜይል ተከፍቷል ✓', 'Email client opened ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // 5A. COPY TEXT
      if (ch === 'COPY') {
        const txt = sheetState.textChannel === 'sms' ? smsMsg.text : chatMsg.text;
        try { await navigator?.clipboard?.writeText?.(txt); } catch {}
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, channel: 'COPY', format: 'TEXT',
          lang: sheetState.lang, templateId: sheetState.templateId, hidePrices: sheetState.hidePrices, preview: txt
        });
        K?.ui?.toast?.(K.L('መልዕክቱ ተቀድቷል ✓', 'Copied to clipboard ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // 5B. PRINT DIRECTLY (A4 / 80mm Vector Print)
      if (ch === 'PRINT') {
        await global.KoraDocEngine?.generatePdf?.(p, {
          mode: 'print', paper: sheetState.pdfPaper, lang: sheetState.lang, hidePrices: sheetState.hidePrices
        });
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, channel: 'PRINT', format: `PDF_${sheetState.pdfPaper}`,
          lang: sheetState.lang, templateId: sheetState.templateId, hidePrices: sheetState.hidePrices
        });
        renderShareSheet();
        return;
      }

      // 5C. UNIVERSAL DEVICE SHARE / DOWNLOAD (Web Share Level 2 + Download Fallback)
      const art = await buildSelectedArtifact();
      if (ch === 'DOWNLOAD') {
        if (art.blob) {
          triggerBlobDownload(art.blob, art.filename);
        } else if (art.text) {
          const b = new Blob(['\uFEFF' + art.text], { type: 'text/plain;charset=utf-8' });
          triggerBlobDownload(b, art.filename || `${p.docNo}.txt`);
        }
        logCommunication({
          docId: p.docId, docType: p.docType, docNo: p.docNo,
          recipientName: p.recipient.name, channel: 'DOWNLOAD', format: sheetState.format.toUpperCase(),
          lang: sheetState.lang, templateId: sheetState.templateId, hidePrices: sheetState.hidePrices
        });
        K?.ui?.toast?.(K.L('ፋይሉ ወርዷል ✓', 'File downloaded ✓'), 'ok');
        renderShareSheet();
        return;
      }

      // Default: Native Share Level 2
      if (art.file) {
        const shared = await tryWebShareFile({ file: art.file, title: p.docNo, text: chatMsg.text });
        if (shared) {
          logCommunication({
            docId: p.docId, docType: p.docType, docNo: p.docNo,
            recipientName: p.recipient.name, channel: 'DEVICE_SHARE', format: sheetState.format.toUpperCase(),
            lang: sheetState.lang, templateId: sheetState.templateId, hidePrices: sheetState.hidePrices
          });
          renderShareSheet();
          return;
        }
      } else if (navigator?.share) {
        try {
          await navigator.share({ title: p.docNo, text: chatMsg.text });
          logCommunication({
            docId: p.docId, docType: p.docType, docNo: p.docNo,
            recipientName: p.recipient.name, channel: 'DEVICE_SHARE', format: 'TEXT',
            lang: sheetState.lang, templateId: sheetState.templateId, hidePrices: sheetState.hidePrices
          });
          renderShareSheet();
          return;
        } catch {}
      }
      // Graceful fallback to download or copy
      if (art.blob) {
        triggerBlobDownload(art.blob, art.filename);
        K?.ui?.toast?.(K.L('ፋይሉ ወርዷል ✓', 'Downloaded ✓'), 'ok');
      } else {
        try { await navigator?.clipboard?.writeText?.(chatMsg.text); } catch {}
        K?.ui?.toast?.(K.L('ተቀድቷል ✓', 'Copied ✓'), 'ok');
      }
    };

    if (K?.ui?.withBusy && btnEl) K.ui.withBusy(btnEl, run);
    else await run();
  }

  // ===========================================================================
  // 5. UNIFIED "SHARE / EXPORT" BOTTOM SHEET UI (Zero Neon Glow, Light/Dark Auto)
  // ===========================================================================
  function ensureCommCss() {
    if (cssInjected || !document?.head) return;
    cssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraCommHubCss';
    st.textContent = `
      .kc-bg {
        position: fixed; inset: 0; z-index: 780;
        background: rgba(4, 7, 14, 0.62);
        backdrop-filter: blur(5px); -webkit-backdrop-filter: blur(5px);
        display: none; align-items: flex-end; justify-content: center;
      }
      .kc-bg.open { display: flex; }
      .kc-sheet {
        width: 100%; max-width: 560px; max-height: 92vh; height: auto;
        background: var(--surface); color: var(--text);
        border: 1px solid var(--border-strong); border-bottom: none;
        border-radius: 22px 22px 0 0;
        display: flex; flex-direction: column; overflow: hidden;
        font-family: system-ui, -apple-system, 'Segoe UI', 'Noto Sans Ethiopic', sans-serif;
        line-height: 1.45;
        animation: ksSheetIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .kc-handle { width: 36px; height: 4px; border-radius: 999px; background: var(--border-strong); margin: 10px auto 2px; flex-shrink: 0; }
      .kc-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 16px 12px; border-bottom: 1px solid var(--border); flex-shrink: 0;
      }
      .kc-body {
        flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
        padding: 14px 16px; display: flex; flex-direction: column; gap: 12px;
      }
      .kc-seg4 { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; }
      .kc-seg3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .kc-seg2 { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
      .kc-opt {
        min-height: 44px; padding: 6px 8px; border-radius: 10px;
        background: var(--surface-deep); color: var(--muted);
        border: 1px solid var(--border); font-size: 12px; font-weight: 700;
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      }
      .kc-opt.on { background: var(--teal); border-color: var(--teal); color: var(--btn-teal-clr, #ffffff); }
      .kc-toggle-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 10px 12px; border-radius: 12px;
        background: var(--surface-deep); border: 1px solid var(--border);
        min-height: 44px; cursor: pointer;
      }
      .kc-preview {
        background: var(--surface-deep); border: 1px solid var(--border);
        border-radius: 12px; padding: 12px;
        max-height: 210px; overflow-y: auto;
        font-size: 12px; line-height: 1.55; white-space: pre-wrap; word-break: break-word;
      }
      .kc-preview img { width: 100%; border-radius: 8px; display: block; border: 1px solid var(--border); }
      .kc-channels {
        display: grid; grid-template-columns: repeat(4, 1fr); gap: 7px;
      }
      .kc-ch-btn {
        min-height: 48px; padding: 6px 4px; border-radius: 11px;
        background: var(--surface-deep); color: var(--text);
        border: 1px solid var(--border-strong);
        font-size: 11.5px; font-weight: 700; cursor: pointer;
        display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
      }
      .kc-ch-btn.wa { border-color: #10b981; color: var(--emerald-ink); }
      .kc-ch-btn.tg { border-color: #38bdf8; color: var(--primary-ink); }
      .kc-foot {
        display: flex; gap: 8px; padding: 12px 16px max(14px, env(safe-area-inset-bottom));
        border-top: 1px solid var(--border); background: var(--surface); flex-shrink: 0;
      }
      .kc-foot button { min-height: 44px; }
      .kc-hist {
        display: flex; flex-direction: column; gap: 4px; padding-top: 6px;
        border-top: 1px solid var(--border); font-size: 11px; color: var(--muted);
      }
      @media (min-width: 640px) {
        .kc-bg { align-items: center; padding: 16px; }
        .kc-sheet { border-radius: 20px; border-bottom: 1px solid var(--border-strong); max-height: 88vh; }
      }
    `;
    document.head.appendChild(st);
  }

  function ensureOverlay() {
    let el = document.getElementById('koraCommOverlay');
    if (!el && document?.body) {
      el = document.createElement('div');
      el.id = 'koraCommOverlay';
      el.className = 'kc-bg';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', K?.L?.('አጋራ እና ላክ', 'Share & Export') || 'Share & Export');
      el.onclick = (e) => { if (e.target === el) closeShareSheet(); };
      document.body.appendChild(el);
    }
    return el;
  }

  function openShareSheet(rawPayload, opts = {}) {
    if (!rawPayload) return;
    ensureCommCss();
    const p = global.KoraDocEngine?.normalizePayload ? global.KoraDocEngine.normalizePayload(rawPayload) : rawPayload;
    sheetState = {
      open: true,
      payload: p,
      format: opts.format || (p.docType === 'CREDIT_REMINDER' ? 'text' : 'pdf'),
      pdfPaper: opts.paper || 'A4',
      excelKind: opts.excelKind || 'xlsx',
      textChannel: opts.textChannel || 'chat',
      lang: opts.lang || p.defaults?.lang || K?.state?.lang || 'am',
      templateId: opts.templateId || defaultTemplateForPayload(p),
      hidePrices: opts.hidePrices !== undefined ? Boolean(opts.hidePrices) : Boolean(p.defaults?.hidePrices),
      recipientPhone: p.recipient?.phone || '',
      recipientEmail: p.recipient?.email || '',
      pngPreviewUrl: '',
      pngPreviewKey: '',
      busyChannel: ''
    };
    renderShareSheet();
    K?.ui?.ensureBackGuard?.();
  }

  function closeShareSheet() {
    sheetState.open = false;
    const el = document.getElementById('koraCommOverlay');
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  }

  function refreshPngPreviewAsync() {
    if (!sheetState.open || sheetState.format !== 'png' || !global.KoraDocEngine) return;
    const key = `${sheetState.payload?.docNo}|${sheetState.lang}|${sheetState.hidePrices}`;
    if (sheetState.pngPreviewKey === key && sheetState.pngPreviewUrl) return;
    global.KoraDocEngine.generatePhotoCardPng(sheetState.payload, {
      lang: sheetState.lang, hidePrices: sheetState.hidePrices, scale: 2
    }).then((res) => {
      if (!sheetState.open || sheetState.format !== 'png') return;
      sheetState.pngPreviewKey = key;
      sheetState.pngPreviewUrl = res.dataUrl || '';
      const box = document.getElementById('kcPreviewBox');
      if (box && sheetState.pngPreviewUrl) {
        box.innerHTML = `<img src="${sheetState.pngPreviewUrl}" alt="Card Preview"><div class="muted-sm" style="margin-top:6px;text-align:center;">PNG Retina 2× (${res.width}×${res.height}px)</div>`;
      }
    }).catch(() => {});
  }

  function renderShareSheet() {
    const el = ensureOverlay();
    if (!el || !sheetState.open || !sheetState.payload) return;
    const p = sheetState.payload;
    const L = (am, en) => (K?.L ? K.L(am, en) : am);
    const esc = (s) => (K?.esc ? K.esc(s) : String(s ?? ''));
    const tpls = getTemplateOptionsForDoc(p);
    const msgChat = buildRenderedMessage('chat');
    const msgSms = buildRenderedMessage('sms');
    const smsMeta = msgSms.smsMeta || { encoding: 'UCS-2', chars: (msgSms.text || '').length, segments: 1 };
    const hist = getDocCommHistory(p.docNo);

    let previewHtml = '';
    if (sheetState.format === 'png') {
      previewHtml = sheetState.pngPreviewUrl
        ? `<img src="${sheetState.pngPreviewUrl}" alt="Photo Card Preview">`
        : `<div class="muted-sm" style="text-align:center;padding:18px;">${esc(L('ባለ 1080px PNG ካርድ በማዘጋጀት ላይ...', 'Rendering 1080px Retina PNG Card...'))}</div>`;
    } else if (sheetState.format === 'pdf') {
      previewHtml = `<b>📄 ${esc(p.docNo)} (${sheetState.pdfPaper})</b>\n${esc(L('• 100% ንጹሕ የአማርኛ/Ethiopic ፊደል ጥራት', '• 100% Ethiopic Font Fidelity (Zero Boxes)'))}\n${esc(L('• ራስ-ሰር የሚደገም የሠንጠረዥ ርዕስ (Multi-page thead)', '• Multi-page repeating table headers'))}\n${esc(sheetState.hidePrices ? L('• ዋጋ ተደብቋል (Hide Prices Mode)', '• Prices Hidden (Gate Pass / Driver Mode)') : L('• ሙሉ የሂሳብ ማጠቃለያ + QR ማረጋገጫ (Privacy Blur ነጻ)', '• Full Financial Summary + Verification QR (Clean Output)'))}`;
    } else if (sheetState.format === 'xlsx') {
      previewHtml = `<b>📊 ${esc(p.docNo)}.${sheetState.excelKind}</b>\n${esc(L('• በMicrosoft Excel & Google Sheets አማርኛ ሳይበላሽ ይከፈታል', '• Zero Garbled Amharic (UTF-8 OOXML / BOM)'))}\n${esc(L('• እውነተኛ ቁጥሮች + ራስ-ሰር =SUM() ቀመር ረድፍ', '• Real Numeric Cells + Automatic =SUM() Totals'))}\n${esc(`${p.lines.length} ${L('ረድፎች', 'line items')}`)}`;
    } else {
      const activeText = sheetState.textChannel === 'sms' ? msgSms.text : msgChat.text;
      previewHtml = esc(activeText);
    }

    el.innerHTML = `
      <div class="kc-sheet">
        <div class="kc-handle"></div>
        <div class="kc-head">
          <div>
            <b style="font-size:15px;">${esc(L('አጋራ እና ላክ (Export & Send)', 'Share & Export'))}</b>
            <div class="muted-sm mono">${esc(p.docNo)} · ${esc(p.recipient.name)}</div>
          </div>
          <button type="button" class="icon-btn sm" aria-label="${esc(L('ዝጋ', 'Close'))}" onclick="KoraComm.closeShareSheet()">${K?.ico?.('close', 'ic-sm') || '✕'}</button>
        </div>

        <div class="kc-body">
          <!-- 1. Format Selector -->
          <div class="kc-seg4" role="tablist" aria-label="${esc(L('ቅርጽ', 'Format'))}">
            <button type="button" class="kc-opt ${sheetState.format === 'pdf' ? 'on' : ''}" onclick="KoraComm.setOpt('format','pdf')">📄 PDF</button>
            <button type="button" class="kc-opt ${sheetState.format === 'png' ? 'on' : ''}" onclick="KoraComm.setOpt('format','png')">🖼️ PNG</button>
            <button type="button" class="kc-opt ${sheetState.format === 'xlsx' ? 'on' : ''}" onclick="KoraComm.setOpt('format','xlsx')">📊 Excel</button>
            <button type="button" class="kc-opt ${sheetState.format === 'text' ? 'on' : ''}" onclick="KoraComm.setOpt('format','text')">💬 Text</button>
          </div>

          <!-- Sub-option for PDF / Excel / Text -->
          ${sheetState.format === 'pdf' ? `
            <div class="kc-seg2">
              <button type="button" class="kc-opt ${sheetState.pdfPaper === 'A4' ? 'on' : ''}" onclick="KoraComm.setOpt('pdfPaper','A4')">A4 ${esc(L('ኦፊሴላዊ', 'Official'))}</button>
              <button type="button" class="kc-opt ${sheetState.pdfPaper === '80mm' ? 'on' : ''}" onclick="KoraComm.setOpt('pdfPaper','80mm')">80mm Thermal POS</button>
            </div>` : ''}
          ${sheetState.format === 'xlsx' ? `
            <div class="kc-seg2">
              <button type="button" class="kc-opt ${sheetState.excelKind === 'xlsx' ? 'on' : ''}" onclick="KoraComm.setOpt('excelKind','xlsx')">Excel (.xlsx + SUM)</button>
              <button type="button" class="kc-opt ${sheetState.excelKind === 'csv' ? 'on' : ''}" onclick="KoraComm.setOpt('excelKind','csv')">CSV (UTF-8 BOM)</button>
            </div>` : ''}
          ${sheetState.format === 'text' ? `
            <div class="kc-seg2">
              <button type="button" class="kc-opt ${sheetState.textChannel === 'chat' ? 'on' : ''}" onclick="KoraComm.setOpt('textChannel','chat')">Chat (WA / TG)</button>
              <button type="button" class="kc-opt ${sheetState.textChannel === 'sms' ? 'on' : ''}" onclick="KoraComm.setOpt('textChannel','sms')">SMS (${smsMeta.chars}ch · ${smsMeta.segments} seg)</button>
            </div>` : ''}

          <!-- 2. Language Selector -->
          <div class="kc-seg3" role="tablist" aria-label="${esc(L('ቋንቋ', 'Language'))}">
            <button type="button" class="kc-opt ${sheetState.lang === 'am' ? 'on' : ''}" onclick="KoraComm.setOpt('lang','am')">አማርኛ</button>
            <button type="button" class="kc-opt ${sheetState.lang === 'en' ? 'on' : ''}" onclick="KoraComm.setOpt('lang','en')">English</button>
            <button type="button" class="kc-opt ${sheetState.lang === 'bi' ? 'on' : ''}" onclick="KoraComm.setOpt('lang','bi')">Bilingual</button>
          </div>

          <!-- 3. Tone / Template Selector + Hide Prices Safety Toggle -->
          ${tpls.length > 1 ? `
            <div>
              <label class="lbl">${esc(L('የመልዕክት ቃና / ቅጽ', 'Message Tone / Template'))}</label>
              <select class="sel sm" onchange="KoraComm.setOpt('templateId',this.value)">
                ${tpls.map((t) => `<option value="${esc(t.id)}" ${t.id === sheetState.templateId ? 'selected' : ''}>${esc(sheetState.lang === 'en' ? t.label.en : t.label.am)}</option>`).join('')}
              </select>
            </div>` : ''}

          <label class="kc-toggle-row">
            <div>
              <b style="font-size:12.5px;display:block;">${esc(L('ዋጋ ደብቅ (Hide Prices)', 'Hide Prices'))}</b>
              <span class="muted-sm">${esc(L('ለሹፌር ወይም ለGate Pass ዋጋ ሳይታይ ለመላክ (Privacy Blur ሰነዱን አያደበዝዘውም)', 'Strip prices for Drivers/Gate Pass (Screen Privacy Blur never blurs exports)'))}</span>
            </div>
            <input type="checkbox" ${sheetState.hidePrices ? 'checked' : ''} onchange="KoraComm.setOpt('hidePrices',this.checked)">
          </label>

          <!-- 4. Recipient Quick Contact Inputs -->
          <div class="grid-2">
            <div>
              <label class="lbl">${esc(L('ስልክ (+251 / Intl)', 'Phone (+251 / Intl)'))}</label>
              <input class="inp sm mono" type="tel" value="${esc(sheetState.recipientPhone)}" placeholder="0911..." oninput="KoraComm.setContact('recipientPhone',this.value)">
            </div>
            <div>
              <label class="lbl">${esc(L('ኢሜይል', 'Email'))}</label>
              <input class="inp sm" type="email" value="${esc(sheetState.recipientEmail)}" placeholder="name@example.com" oninput="KoraComm.setContact('recipientEmail',this.value)">
            </div>
          </div>

          <!-- 5. Live Preview -->
          <div>
            <div class="card-row" style="margin-bottom:4px;">
              <span class="lbl" style="margin:0;">${esc(L('ቀጥታ ቅድመ-ዕይታ (Live Preview)', 'Live Preview'))}</span>
              ${sheetState.format === 'text' && sheetState.textChannel === 'sms' ? `<span class="pill ${smsMeta.segments <= 2 ? 'emerald' : 'amber'} mono" style="font-size:10px;">${smsMeta.encoding} · ${smsMeta.chars}ch · ${smsMeta.segments} seg</span>` : ''}
            </div>
            <div id="kcPreviewBox" class="kc-preview">${previewHtml}</div>
          </div>

          <!-- 6. 4 Primary Communication Channels -->
          <div class="kc-channels">
            <button type="button" class="kc-ch-btn wa" onclick="KoraComm.dispatchToChannel('WHATSAPP',this)"><span>💬</span><span>WhatsApp</span></button>
            <button type="button" class="kc-ch-btn tg" onclick="KoraComm.dispatchToChannel('TELEGRAM',this)"><span>✈️</span><span>Telegram</span></button>
            <button type="button" class="kc-ch-btn" onclick="KoraComm.dispatchToChannel('SMS',this)"><span>📱</span><span>SMS</span></button>
            <button type="button" class="kc-ch-btn" onclick="KoraComm.dispatchToChannel('EMAIL',this)"><span>✉️</span><span>Email</span></button>
          </div>

          ${hist.length ? `
            <div class="kc-hist">
              <b>${esc(L('የመላኪያ ታሪክ (Audit Proof)', 'Communication Audit Log'))} (${hist.length})</b>
              ${hist.slice(0, 3).map((h) => `<div>• ${esc(h.channel)} (${esc(h.format)}) · ${esc(h.date)} · ${esc(h.actorName)}</div>`).join('')}
            </div>` : ''}
        </div>

        <div class="kc-foot">
          <button type="button" class="btn muted sm" onclick="KoraComm.dispatchToChannel('COPY',this)">${esc(L('ቅዳ', 'Copy'))}</button>
          ${sheetState.format === 'pdf' ? `<button type="button" class="btn soft-primary sm" onclick="KoraComm.dispatchToChannel('PRINT',this)">${esc(L('አትም', 'Print'))}</button>` : ''}
          <button type="button" class="btn muted sm" onclick="KoraComm.dispatchToChannel('DOWNLOAD',this)">${esc(L('አውርድ', 'Save'))}</button>
          <button type="button" class="btn teal sm" style="flex:1;" onclick="KoraComm.dispatchToChannel('DEVICE_SHARE',this)">${K?.ico?.('share', 'ic-xs') || ''}<span>${esc(L('አጋራ', 'Share'))}</span></button>
        </div>
      </div>`;

    el.classList.add('open');
    if (sheetState.format === 'png') refreshPngPreviewAsync();
  }

  // Convenience Domain Openers
  function openSaleShare(invNo) {
    const p = global.KoraDocEngine?.adapters?.fromSale?.(invNo);
    if (p) openShareSheet(p, { format: 'pdf', templateId: 'SALE_RECEIPT' });
  }
  function openCreditShare(creditId) {
    const p = global.KoraDocEngine?.adapters?.fromCredit?.(creditId);
    if (p) openShareSheet(p, { format: 'text' });
  }
  function openGatePassShare(gpId) {
    const p = global.KoraDocEngine?.adapters?.fromGatePass?.(gpId);
    if (p) openShareSheet(p, { format: 'pdf', hidePrices: true, templateId: 'LOGISTICS_DISPATCH_DRIVER' });
  }
  function openFreightShare(loadId) {
    const p = global.KoraDocEngine?.adapters?.fromFreightLoad?.(loadId);
    if (p) openShareSheet(p, { format: 'pdf', templateId: 'LOGISTICS_DISPATCH_DRIVER' });
  }
  function openMarketOrderShare(subOrderId) {
    const p = global.KoraDocEngine?.adapters?.fromMarketOrder?.(subOrderId);
    if (p) openShareSheet(p, { format: 'pdf', templateId: 'SALE_RECEIPT' });
  }

  const KoraComm = {
    normalizePhone,
    buildSmsUri,
    buildWhatsAppUri,
    buildTelegramUri,
    buildMailtoUri,
    logCommunication,
    getDocCommHistory,
    openShareSheet,
    closeShareSheet,
    dispatchToChannel,
    openSaleShare,
    openCreditShare,
    openGatePassShare,
    openFreightShare,
    openMarketOrderShare,
    isOpen() { return Boolean(sheetState.open); },
    setOpt(k, v) {
      sheetState[k] = v;
      if (k === 'lang' || k === 'hidePrices') { sheetState.pngPreviewUrl = ''; sheetState.pngPreviewKey = ''; }
      K?.vib?.(10);
      renderShareSheet();
    },
    setContact(k, v) { sheetState[k] = String(v || ''); }
  };

  if (K) K.comm = KoraComm;
  global.KoraComm = KoraComm;
})(typeof window !== 'undefined' ? window : globalThis);
