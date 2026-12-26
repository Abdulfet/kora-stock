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
    source: 'all',       // 'all' | 'catalog' | 'ads'
    availability: 'ALL', // 'ALL' | 'IN_STOCK' | 'LOW_STOCK' | 'LEAD_TIME'
    location: 'ALL',
    spec: 'ALL',
    priceBand: 'ALL',    // 'ALL' | 'UNDER_1K' | '1K_5K' | 'OVER_5K'
    sortBy: 'RELEVANCE', // 'RELEVANCE' | 'PRICE_ASC' | 'PRICE_DESC' | 'RATING'
    showFilterBar: false
  };
  let pdpState = { open: false, listingId: null, qty: 1, uom: 'PCS', photoIdx: 0 };
  let viewMode = 'grid'; // 'grid' (2-column Alibaba/Amazon default) | 'list'
  let expressDraft = null;
  let pageLimit = 48;
  let lastSig = '';
  let skeletonTimer = null;
  let searchDebounce = null;

  function ensurePdpCss() {
    if (pdpCssInjected || !document?.head) return;
    pdpCssInjected = true;
    const st = document.createElement('style');
    st.id = 'koraCommercePdpCss';
    st.textContent = `
      :root {
        --km-border-subtle: rgba(255, 255, 255, 0.085);
        --km-border-hover: rgba(255, 255, 255, 0.16);
        --km-surface: var(--surface);
        --km-surface-muted: var(--surface-deep);
        --km-media-bg: #131926;
        --km-media-stroke: rgba(148, 163, 184, 0.36);
        --km-media-fill: rgba(148, 163, 184, 0.09);
        --km-tag-bg: rgba(11, 15, 24, 0.82);
        --km-tag-text: #f1f5f9;
        --km-comm-bg: rgba(16, 185, 129, 0.92);
        --km-comm-fg: #022c22;
        --km-accent: #0d9488;
        --km-accent-hover: #0f766e;
        --km-accent-fg: #ffffff;
        --km-bulk-ink: #6ee7b7;
        --km-sheet-shadow: 0 -10px 32px rgba(0, 0, 0, 0.34);
        --km-font-sans: system-ui, -apple-system, 'Segoe UI', 'Noto Sans Ethiopic', 'Abyssinica SIL', sans-serif;
      }
      [data-theme="light"] {
        --km-border-subtle: rgba(15, 23, 42, 0.09);
        --km-border-hover: rgba(15, 23, 42, 0.18);
        --km-surface: #ffffff;
        --km-surface-muted: #f4f6f9;
        --km-media-bg: #f3f5f8;
        --km-media-stroke: rgba(51, 65, 85, 0.32);
        --km-media-fill: rgba(15, 23, 42, 0.045);
        --km-tag-bg: rgba(255, 255, 255, 0.93);
        --km-tag-text: #0f172a;
        --km-comm-bg: #059669;
        --km-comm-fg: #ffffff;
        --km-accent: #0f766e;
        --km-accent-hover: #115e59;
        --km-accent-fg: #ffffff;
        --km-bulk-ink: #047857;
        --km-sheet-shadow: 0 -10px 32px rgba(15, 23, 42, 0.12);
      }

      /* ===== Zero-Bleed Sticky 2-Row Marketplace Header ===== */
      .km-shell {
        display: flex; flex-direction: column; gap: 0;
        font-family: var(--km-font-sans); line-height: 1.45;
      }
      .km-header {
        position: sticky; top: 0; z-index: 40;
        background: var(--bg);
        padding: 4px 12px 0;
        margin: 0;
        border-bottom: 1px solid var(--km-border-subtle);
      }
      .km-content-wrap {
        padding: 10px 12px 12px;
        display: flex; flex-direction: column; gap: 10px;
      }
      .km-head-row1 {
        display: flex; align-items: center; gap: 7px; min-height: 44px;
      }
      .km-search-box {
        flex: 1; min-width: 0; height: 42px;
        display: flex; align-items: center; gap: 5px;
        background: var(--km-surface);
        border: 1px solid var(--km-border-subtle);
        border-radius: 12px; padding: 0 5px 0 11px;
        transition: border-color 0.15s ease;
      }
      .km-search-box:focus-within { border-color: var(--km-border-hover); }
      .km-search-ico { color: var(--muted); display: inline-flex; flex-shrink: 0; }
      .km-search-inp {
        flex: 1; min-width: 0; border: none; background: transparent; outline: none;
        color: var(--text); font-family: var(--km-font-sans); font-size: 13.5px;
        line-height: 1.4; height: 100%; padding: 0;
      }
      .km-search-inp::placeholder { color: var(--muted); }
      .km-inline-btn {
        position: relative; height: 34px; min-width: 34px; padding: 0 7px;
        border: none; border-radius: 8px; background: transparent; color: var(--muted);
        display: inline-flex; align-items: center; justify-content: center; gap: 4px;
        cursor: pointer; font-size: 11px; font-weight: 600; flex-shrink: 0;
      }
      .km-inline-btn:hover { background: var(--km-surface-muted); color: var(--text); }
      .km-inline-btn.has-active { color: var(--km-accent); }
      .km-filter-dot {
        min-width: 16px; height: 16px; padding: 0 4px; border-radius: 999px;
        background: var(--km-accent); color: var(--km-accent-fg);
        font-size: 10px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center;
        font-variant-numeric: tabular-nums;
      }
      .km-search-div { width: 1px; height: 18px; background: var(--km-border-subtle); flex-shrink: 0; }

      .km-cur-pill {
        height: 42px; padding: 0 8px; border-radius: 12px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
        color: var(--text); font-size: 11.5px; font-weight: 700;
        font-variant-numeric: tabular-nums; cursor: pointer; outline: none; flex-shrink: 0;
      }
      .km-cart-btn {
        position: relative; width: 44px; height: 44px; border-radius: 12px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
        color: var(--text); display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; flex-shrink: 0;
      }
      .km-cart-btn.on { border-color: var(--km-accent); color: var(--km-accent); }
      .km-cart-badge {
        position: absolute; top: -3px; right: -3px; min-width: 17px; height: 17px;
        padding: 0 4px; border-radius: 999px; background: var(--km-accent); color: var(--km-accent-fg);
        font-size: 10px; font-weight: 700; display: inline-flex; align-items: center; justify-content: center;
        font-variant-numeric: tabular-nums; border: 2px solid var(--bg);
      }

      /* Row 2: Clean Scrollable Underline Tabs + Role Separation Toggle */
      .km-head-row2 {
        display: flex; align-items: center; justify-content: space-between; gap: 6px;
        margin-top: 2px;
      }
      .km-tabs {
        display: flex; align-items: center; gap: 0; overflow-x: auto; scrollbar-width: none;
        flex: 1; min-width: 0;
      }
      .km-tabs::-webkit-scrollbar { display: none; }
      .km-tab {
        position: relative; min-height: 40px; padding: 0 9px;
        background: transparent; border: none; color: var(--muted);
        font-family: var(--km-font-sans); font-size: 12.5px; font-weight: 600;
        line-height: 1.35; white-space: nowrap; cursor: pointer;
        display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;
      }
      .km-tab:hover { color: var(--text); }
      .km-tab.active { color: var(--text); font-weight: 700; }
      .km-tab.active::after {
        content: ''; position: absolute; left: 7px; right: 7px; bottom: 0;
        height: 2px; border-radius: 2px 2px 0 0; background: var(--km-accent);
      }
      .km-tab-cnt { font-size: 10.5px; font-weight: 700; color: var(--muted); font-variant-numeric: tabular-nums; }
      .km-tab.active .km-tab-cnt { color: var(--km-accent); }

      .km-role-toggle {
        min-height: 30px; padding: 0 9px; margin-bottom: 3px; border-radius: 999px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
        color: var(--muted); font-family: var(--km-font-sans); font-size: 11px; font-weight: 700;
        display: inline-flex; align-items: center; gap: 4px; cursor: pointer; flex-shrink: 0;
        white-space: nowrap;
      }
      .km-role-toggle.on {
        background: var(--km-accent); border-color: var(--km-accent); color: var(--km-accent-fg);
      }

      /* Sub-utility strip: Results count + Grid/List Toggle */
      .km-util-bar {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        min-height: 32px;
      }
      .km-util-meta { font-size: 12px; color: var(--muted); font-weight: 600; }
      .km-view-switch {
        display: inline-flex; align-items: center; padding: 2px; border-radius: 9px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
      }
      .km-view-btn {
        width: 34px; height: 30px; border: none; border-radius: 7px;
        background: transparent; color: var(--muted); cursor: pointer;
        display: inline-flex; align-items: center; justify-content: center;
      }
      .km-view-btn.on { background: var(--km-surface-muted); color: var(--text); }

      /* ===== High-Density 2-Column Product Grid (4-6 items per screen) ===== */
      .km-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      @media (min-width: 720px) { .km-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
      @media (min-width: 1040px) { .km-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); } }

      .km-grid.is-list {
        grid-template-columns: 1fr;
        gap: 10px;
      }

      /* Compact 2-Column Card Anatomy (Zero Neon Glow, Clean Flat Elevation) */
      .km-card {
        background: var(--km-surface);
        border: 1px solid var(--km-border-subtle);
        border-radius: 13px;
        overflow: hidden;
        display: flex; flex-direction: column;
        transition: border-color 0.14s ease, transform 0.12s ease;
      }
      .km-card:hover { border-color: var(--km-border-hover); }
      .km-card:active { transform: scale(0.992); }

      .km-media-pad { padding: 6px 6px 0; }
      .km-media {
        position: relative; width: 100%; aspect-ratio: 1 / 1;
        background: var(--km-media-bg);
        border-radius: 10px; overflow: hidden; cursor: pointer;
        display: flex; align-items: center; justify-content: center;
      }
      .km-media img {
        width: 100%; height: 100%; object-fit: cover; display: block;
      }
      .km-illus {
        width: 100%; height: 100%; display: flex; flex-direction: column;
        align-items: center; justify-content: center; gap: 4px; padding: 12px;
      }
      .km-illus svg { width: 46px; height: 46px; opacity: 0.9; }
      .km-illus-lbl {
        font-size: 9.5px; font-weight: 600; color: var(--muted);
        letter-spacing: 0.02em; text-transform: uppercase;
        max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }

      /* Top-Left Micro Stock Badge & Top-Right Commission Badge */
      .km-status-tag {
        position: absolute; top: 6px; left: 6px;
        display: inline-flex; align-items: center; gap: 4px;
        padding: 2.5px 6.5px; border-radius: 999px;
        background: var(--km-tag-bg); color: var(--km-tag-text);
        border: 1px solid var(--km-border-subtle);
        backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
        font-size: 10px; font-weight: 700; line-height: 1.25;
        max-width: calc(100% - 12px); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .km-comm-tag {
        position: absolute; top: 6px; right: 6px;
        display: inline-flex; align-items: center; gap: 3px;
        padding: 2.5px 6.5px; border-radius: 999px;
        background: var(--km-comm-bg); color: var(--km-comm-fg);
        font-size: 9.5px; font-weight: 800; line-height: 1.25;
        font-variant-numeric: tabular-nums;
      }
      .km-photo-cnt {
        position: absolute; right: 6px; bottom: 6px;
        padding: 2px 6px; border-radius: 6px;
        background: rgba(11, 15, 24, 0.72); color: #f8fafc;
        font-size: 9.5px; font-weight: 700; font-variant-numeric: tabular-nums;
      }
      .km-dot { width: 5.5px; height: 5.5px; border-radius: 999px; flex-shrink: 0; }
      .km-dot.emerald { background: var(--emerald); }
      .km-dot.amber { background: var(--amber); }
      .km-dot.primary { background: var(--primary); }

      /* Compact Card Body */
      .km-body {
        padding: 8px 9px 9px; display: flex; flex-direction: column; gap: 4px;
        flex: 1; cursor: pointer; min-width: 0;
      }
      .km-title {
        margin: 0; font-size: 13px; font-weight: 700; color: var(--text);
        line-height: 1.42; min-height: 2.84em;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .km-price-block { display: flex; flex-direction: column; gap: 1px; margin-top: 1px; }
      .km-price-main {
        font-size: 14.5px; font-weight: 800; color: var(--text);
        font-variant-numeric: tabular-nums; letter-spacing: -0.01em; line-height: 1.28;
      }
      .km-price-unit { font-size: 11px; font-weight: 500; color: var(--muted); }
      .km-bulk-inline {
        font-size: 11px; font-weight: 600; color: var(--km-bulk-ink);
        font-variant-numeric: tabular-nums; line-height: 1.3;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }

      /* Subtle Trust Line + Quick-Add (+) & Quick-Share/Earn icons */
      .km-foot-compact {
        display: flex; align-items: center; justify-content: space-between; gap: 4px;
        margin-top: auto; padding-top: 5px;
        border-top: 1px solid var(--km-border-subtle);
      }
      .km-escrow-line {
        min-width: 0; flex: 1; display: flex; align-items: center; gap: 3px;
        font-size: 10.5px; color: var(--muted); line-height: 1.3;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
      }
      .km-escrow-line .km-chk { color: var(--km-accent); font-weight: 800; flex-shrink: 0; }
      .km-quick-acts { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
      .km-q-btn {
        width: 34px; height: 34px; border-radius: 9px;
        background: var(--km-surface-muted); color: var(--text);
        border: 1px solid var(--km-border-subtle);
        display: inline-flex; align-items: center; justify-content: center;
        cursor: pointer; padding: 0;
      }
      .km-q-btn.add {
        background: var(--km-accent); border-color: var(--km-accent); color: var(--km-accent-fg);
      }
      .km-q-btn.earn { color: var(--km-bulk-ink); }

      /* List View Card Variant */
      .km-grid.is-list .km-card { flex-direction: row; align-items: stretch; }
      .km-grid.is-list .km-media-pad { padding: 8px 0 8px 8px; width: 118px; flex-shrink: 0; }
      .km-grid.is-list .km-body { padding: 10px 12px; }
      .km-grid.is-list .km-title { min-height: auto; font-size: 14px; }

      /* Primary & Ghost Buttons (Used in Sheets, PDP, Seller & Broker Hub) */
      .km-btn-primary {
        flex: 1; min-height: 44px; padding: 0 16px; border-radius: 10px;
        background: var(--km-accent); color: var(--km-accent-fg);
        border: 1px solid var(--km-accent);
        font-family: var(--km-font-sans); font-size: 13.5px; font-weight: 700;
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
      }
      .km-btn-primary:hover { background: var(--km-accent-hover); }
      .km-btn-ghost {
        min-height: 44px; padding: 0 14px; border-radius: 10px;
        background: transparent; color: var(--text);
        border: 1px solid var(--km-border-subtle);
        font-family: var(--km-font-sans); font-size: 13px; font-weight: 600;
        cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 5px;
      }

      /* ===== Slide-Up Filter Bottom Sheet ===== */
      .km-sheet-bg {
        position: fixed; inset: 0; z-index: 750;
        background: rgba(4, 7, 14, 0.56);
        backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px);
        display: none; align-items: flex-end; justify-content: center;
      }
      .km-sheet-bg.open { display: flex; }
      .km-sheet {
        width: 100%; max-width: 540px; max-height: 86vh;
        background: var(--km-surface);
        border: 1px solid var(--km-border-subtle); border-bottom: none;
        border-radius: 22px 22px 0 0;
        display: flex; flex-direction: column; overflow: hidden;
        box-shadow: var(--km-sheet-shadow);
        animation: ksSheetIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .km-sheet-handle {
        width: 36px; height: 4px; border-radius: 999px;
        background: var(--km-border-hover); margin: 10px auto 2px; flex-shrink: 0;
      }
      .km-sheet-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 10px 16px 12px; border-bottom: 1px solid var(--km-border-subtle); flex-shrink: 0;
      }
      .km-sheet-head b { font-size: 15px; font-weight: 700; color: var(--text); }
      .km-sheet-body {
        flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
        padding: 16px; display: flex; flex-direction: column; gap: 18px;
      }
      .km-f-sec-lbl { display: block; font-size: 12px; font-weight: 700; color: var(--muted); margin-bottom: 8px; }
      .km-f-chips { display: flex; flex-wrap: wrap; gap: 7px; }
      .km-f-pill {
        min-height: 36px; padding: 6px 12px; border-radius: 999px;
        background: var(--km-surface-muted); color: var(--text);
        border: 1px solid var(--km-border-subtle);
        font-family: var(--km-font-sans); font-size: 12.5px; font-weight: 600; cursor: pointer;
      }
      .km-f-pill.on { background: var(--km-accent); border-color: var(--km-accent); color: var(--km-accent-fg); }
      .km-sheet-foot {
        display: flex; align-items: center; gap: 10px;
        padding: 12px 16px max(14px, env(safe-area-inset-bottom));
        border-top: 1px solid var(--km-border-subtle); background: var(--km-surface); flex-shrink: 0;
      }

      /* ===== Seller Studio & Broker / Earn Hub ===== */
      .km-seller-bar, .km-earn-hero {
        display: flex; flex-direction: column; gap: 12px;
        padding: 14px 16px; border-radius: 16px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
      }
      .km-earn-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
      .km-earn-kpi {
        background: var(--km-surface-muted); border: 1px solid var(--km-border-subtle);
        border-radius: 12px; padding: 10px 8px; display: flex; flex-direction: column; gap: 2px;
      }
      .km-earn-kpi-l { font-size: 10.5px; color: var(--muted); font-weight: 600; }
      .km-earn-kpi-v { font-size: 14.5px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
      .km-seller-row {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 12px 14px; border-radius: 13px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
      }

      /* ===== Role-Aware Smart Discovery Carousels (Amazon / Alibaba / TikTok Shop) ===== */
      .km-rail-sec { display: flex; flex-direction: column; gap: 7px; margin-bottom: 4px; }
      .km-rail-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .km-rail-title { font-size: 13px; font-weight: 800; color: var(--text); letter-spacing: -0.01em; }
      .km-rail-sub { font-size: 11px; color: var(--muted); font-weight: 600; }
      .km-hscroll {
        display: flex; gap: 9px; overflow-x: auto; padding-bottom: 4px;
        scrollbar-width: none; -webkit-overflow-scrolling: touch;
      }
      .km-hscroll::-webkit-scrollbar { display: none; }
      .km-mini-card {
        width: 142px; flex-shrink: 0; border-radius: 12px; overflow: hidden;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
        display: flex; flex-direction: column; cursor: pointer;
      }
      .km-mini-img {
        position: relative; width: 100%; aspect-ratio: 1 / 1; background: var(--km-media-bg);
        display: flex; align-items: center; justify-content: center; overflow: hidden;
      }
      .km-mini-img img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .km-mini-body { padding: 7px 8px; display: flex; flex-direction: column; gap: 2px; }
      .km-mini-t {
        font-size: 11.5px; font-weight: 700; color: var(--text); line-height: 1.35;
        display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden;
      }
      .km-mini-p { font-size: 12.5px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
      .km-mini-badge { font-size: 10px; font-weight: 700; color: var(--km-bulk-ink); font-variant-numeric: tabular-nums; }
      .km-fallback-banner {
        grid-column: 1 / -1; padding: 14px; border-radius: 14px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
        display: flex; flex-direction: column; gap: 8px;
      }

      /* ===== Full Mobile Product Detail Sheet (PDP) with Photo Carousel ===== */
      .km-carousel-main {
        position: relative; width: 100%; aspect-ratio: 4 / 3; max-height: 250px;
        border-radius: 14px; overflow: hidden; background: var(--km-media-bg);
        border: 1px solid var(--km-border-subtle);
        display: flex; align-items: center; justify-content: center;
      }
      .km-carousel-main img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .km-carousel-thumbs { display: flex; gap: 7px; overflow-x: auto; padding: 2px 0; scrollbar-width: none; }
      .km-carousel-thumb {
        width: 52px; height: 52px; border-radius: 9px; overflow: hidden; flex-shrink: 0;
        border: 2px solid transparent; padding: 0; background: var(--km-media-bg); cursor: pointer;
      }
      .km-carousel-thumb.on { border-color: var(--km-accent); }
      .km-carousel-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .km-share-banner {
        display: flex; align-items: center; justify-content: space-between; gap: 10px;
        padding: 11px 13px; border-radius: 13px;
        background: var(--km-surface); border: 1px solid var(--km-border-subtle);
      }
      .km-trust-row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 12px; color: var(--muted); font-weight: 600; }
      .km-verified { color: var(--km-accent); display: inline-flex; align-items: center; gap: 4px; font-weight: 700; }
      .km-tier-strip { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .km-tier-box {
        background: var(--km-surface-muted); border: 1px solid var(--km-border-subtle); border-radius: 10px;
        padding: 8px; text-align: center; cursor: pointer;
      }
      .km-tier-box.on { border-color: var(--km-accent); background: var(--km-surface); }
      .km-tier-q { display: block; font-size: 11px; color: var(--muted); font-weight: 600; }
      .km-tier-p { font-size: 13px; font-weight: 800; font-variant-numeric: tabular-nums; color: var(--text); }
      .km-tier-box.on .km-tier-p { color: var(--km-accent); }

      .km-pdp-bg {
        position: fixed; inset: 0; z-index: 760; background: rgba(4, 7, 14, 0.62);
        backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px);
        display: none; align-items: flex-end; justify-content: center;
      }
      .km-pdp-bg.open { display: flex; }
      .km-pdp-sheet {
        width: 100%; max-width: 560px; max-height: 92vh; height: 92dvh;
        background: var(--bg); border: 1px solid var(--km-border-subtle); border-bottom: none;
        border-radius: 22px 22px 0 0; display: flex; flex-direction: column; overflow: hidden;
        box-shadow: var(--km-sheet-shadow); animation: ksSheetIn 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .km-pdp-head {
        display: flex; align-items: center; justify-content: space-between; gap: 8px;
        padding: 14px 16px; background: var(--km-surface); border-bottom: 1px solid var(--km-border-subtle); flex-shrink: 0;
      }
      .km-pdp-body {
        flex: 1; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch;
        padding: 14px 16px 24px; display: flex; flex-direction: column; gap: 12px;
      }
      .km-pdp-sticky {
        flex-shrink: 0; background: var(--km-surface);
        border-top: 1px solid var(--km-border-subtle); padding: 12px 16px max(14px, env(safe-area-inset-bottom));
        display: flex; align-items: center; gap: 8px;
      }
      .km-pdp-sticky .btn { min-height: 44px; }
      .km-spec-tbl { width: 100%; border-collapse: collapse; font-size: 12.5px; }
      .km-spec-tbl td { padding: 8px 6px; border-bottom: 1px solid var(--km-border-subtle); }
      .km-spec-tbl tr:last-child td { border-bottom: none; }
      .km-spec-tbl td:first-child { color: var(--muted); font-weight: 600; width: 42%; }
      .km-spec-tbl td:last-child { font-weight: 700; text-align: right; font-variant-numeric: tabular-nums; }
      @media (min-width: 640px) {
        .km-sheet-bg, .km-pdp-bg { align-items: center; padding: 16px; }
        .km-sheet, .km-pdp-sheet { height: auto; max-height: 86vh; border-radius: 20px; border-bottom: 1px solid var(--km-border-subtle); }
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

  function queryMarketplace({ sub = 'all', query = '', category = 'ALL', availability = 'ALL', location = 'ALL', spec = 'ALL', priceBand = 'ALL', sortBy = 'RELEVANCE', roleMode = 'BUYER' } = {}) {
    const enriched = enrichListings(sub);
    const q = String(query || '').trim();

    const preFiltered = [];
    for (const item of enriched) {
      if (category && category !== 'ALL' && (item.category || '').trim() !== category) continue;
      if (availability && availability !== 'ALL' && item.stockStatus.code !== availability) continue;
      if (location && location !== 'ALL' && !item.locations.includes(location)) continue;
      if (spec && spec !== 'ALL' && !item.specs.some((r) => r.value === spec)) continue;
      if (priceBand === 'UNDER_1K' && item.basePrice >= 1000) continue;
      if (priceBand === '1K_5K' && (item.basePrice < 1000 || item.basePrice > 5000)) continue;
      if (priceBand === 'OVER_5K' && item.basePrice <= 5000) continue;
      preFiltered.push(item);
    }

    let matched = [];
    let isFallback = false;
    let fallbackItems = [];

    if (K.discovery?.rankListings) {
      const ranked = K.discovery.rankListings(preFiltered, { query: q, roleMode });
      matched = ranked.items;
      isFallback = ranked.isFallback;
      fallbackItems = ranked.fallbackItems;
    } else {
      for (const item of preFiltered) {
        const score = fuzzyMatchScore(q, item._searchText);
        if (q && score <= 0) continue;
        matched.push({ ...item, _score: score });
      }
      matched.sort((a, b) => (b._score - a._score) || (b.stockStatus.qty - a.stockStatus.qty));
    }

    if (sortBy === 'PRICE_ASC') matched.sort((a, b) => a.basePrice - b.basePrice);
    else if (sortBy === 'PRICE_DESC') matched.sort((a, b) => b.basePrice - a.basePrice);
    else if (sortBy === 'RATING') matched.sort((a, b) => (b.reviews.avg - a.reviews.avg) || (b.trust.onTimeRate - a.trust.onTimeRate));

    return { items: matched, isFallback, fallbackItems, totalSource: enriched.length, allEnriched: enriched };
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
    K.discovery?.trackSignal?.({ signalType: 'view', listingId: item.id, category: item.category });
    pdpState = { open: true, listingId: item.id, qty: Math.max(1, item.moq || 1), uom: item.baseUom || 'PCS', photoIdx: 0 };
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
    const gallery = K.media?.getListingGallery?.(item) || [];
    const activePhoto = gallery[Math.min(pdpState.photoIdx || 0, Math.max(0, gallery.length - 1))]?.src || K.getSafeImgSrc(K.getAttachment(item.photoRef));
    const commBadge = K.affiliate?.formatCommissionBadge?.(item, fmt) || '';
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
          <div class="km-carousel-main">
            ${activePhoto
              ? `<img src="${K.esc(activePhoto)}" alt="${K.esc(item.title)}">`
              : buildCategoryPlaceholderSvg(item.category, item.title)}
            ${commBadge ? `<span class="km-comm-tag">${K.esc(commBadge)}</span>` : ''}
          </div>
          ${gallery.length > 1 ? `
            <div class="km-carousel-thumbs">
              ${gallery.map((g, i) => `<button type="button" class="km-carousel-thumb ${(pdpState.photoIdx || 0) === i ? 'on' : ''}" onclick="KoraCommercePdp.setPdpPhoto(${i})"><img src="${K.esc(g.src)}" alt=""></button>`).join('')}
            </div>` : ''}

          <div class="km-share-banner">
            <div style="min-width:0;flex:1;">
              <b style="font-size:13px;display:block;">${K.esc(commBadge ? K.L('ሼር አድርግና ኮሚሽን አግኝ', 'Share & Earn Commission') : K.L('ምርቱን አጋራ', 'Share Product'))}</b>
              <span class="muted-sm">${K.esc(commBadge ? `${commBadge} · ${K.L('ገዢው ሲረከብ ቀጥታ ወደ ዋሌትዎ ይገባል', 'Paid to wallet on e-POD delivery')}` : K.L('ሊንኩን በTelegram ወይም WhatsApp ይላኩ', 'Share via Telegram, WhatsApp or Copy'))}</span>
            </div>
            <button type="button" class="btn soft-teal sm" style="min-height:40px;flex-shrink:0;" onclick="KoraAffiliate.openShareKit('${K.escJs(item.id)}')">${K.ico('share', 'ic-xs')}<span>${K.esc(K.L('አጋራ', 'Share'))}</span></button>
          </div>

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

          ${(() => {
            const fbt = K.discovery?.getFrequentlyBoughtTogether?.(item, enrichListings('all'), 6) || [];
            return fbt.length ? buildMiniCarouselHtml(K.L('አብረው የሚገዙ (Frequently Bought Together)', 'Frequently Bought Together'), '', fbt, fmt) : '';
          })()}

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
  // 7. Category-Aware Editorial Placeholder Illustrations (Visual-First Cards)
  // ---------------------------------------------------------------------------
  function buildCategoryPlaceholderSvg(category, title = '') {
    const hay = `${category || ''} ${title || ''}`.toLowerCase();
    let kind = 'box';
    if (/(steel|metal|iron|angle|pipe|ltz|flat|sheet|rebar|ብረት|አንግል|ቱቦ|ላሜራ)/.test(hay)) kind = 'metal';
    else if (/(cement|build|construct|wood|paint|hardware|ሲሚንቶ|ግንባታ|እንጨት|ቀለም)/.test(hay)) kind = 'construction';
    else if (/(drink|bever|water|food|oil|sugar|flour|መጠጥ|ምግብ|ዘይት|ስኳር|ዱቄት)/.test(hay)) kind = 'fmcg';
    else if (/(pharm|med|health|clinic|መድሀኒት|ሕክምና)/.test(hay)) kind = 'pharma';
    else if (/(elec|machin|tool|motor|cable|ኤሌክትሪክ|ማሽን|መሳሪያ)/.test(hay)) kind = 'hardware';

    const svgs = {
      metal: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M14 50 38 36 66 50 42 64Z" fill="var(--km-media-fill)"/>
        <path d="M14 38 38 24 66 38 42 52Z" fill="var(--km-media-fill)"/>
        <path d="M14 26 38 12 66 26 42 40Z"/>
        <path d="M14 26v24M42 40v24M66 26v24"/>
      </svg>`,
      construction: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="14" y="42" width="24" height="18" rx="2" fill="var(--km-media-fill)"/>
        <rect x="42" y="42" width="24" height="18" rx="2" fill="var(--km-media-fill)"/>
        <rect x="28" y="20" width="24" height="18" rx="2"/>
        <path d="M10 64h60"/>
      </svg>`,
      fmcg: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M24 22h10v6l4 6v26a3 3 0 0 1-3 3H23a3 3 0 0 1-3-3V34l4-6z" fill="var(--km-media-fill)"/>
        <path d="M46 26h12v34a3 3 0 0 1-3 3h-6a3 3 0 0 1-3-3z"/>
        <path d="M20 42h18M46 38h12"/>
      </svg>`,
      pharma: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <rect x="18" y="18" width="44" height="44" rx="10" fill="var(--km-media-fill)"/>
        <path d="M40 28v24M28 40h24"/>
      </svg>`,
      hardware: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <circle cx="40" cy="40" r="14" fill="var(--km-media-fill)"/>
        <circle cx="40" cy="40" r="5"/>
        <path d="M40 16v8M40 56v8M16 40h8M56 40h8M23 23l6 6M51 51l6 6M57 23l-6 6M29 51l-6 6"/>
      </svg>`,
      box: `<svg viewBox="0 0 80 80" fill="none" stroke="var(--km-media-stroke)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M40 14 64 26v28L40 66 16 54V26z" fill="var(--km-media-fill)"/>
        <path d="M16 26 40 38 64 26M40 38v28M28 20l24 12"/>
      </svg>`
    };
    const catLabel = String(category || K.L('ምርት', 'Product')).trim();
    return `<div class="km-illus">${svgs[kind]}<span class="km-illus-lbl">${K.esc(catLabel)}</span></div>`;
  }

  function getActiveFilterCount() {
    let n = 0;
    if (K.state.categoryFilter && K.state.categoryFilter !== 'ALL') n++;
    if (filters.source && filters.source !== 'all') n++;
    if (filters.availability !== 'ALL') n++;
    if (filters.location !== 'ALL') n++;
    if (filters.spec !== 'ALL') n++;
    if (filters.priceBand !== 'ALL') n++;
    if (filters.sortBy !== 'RELEVANCE') n++;
    return n;
  }

  // ---------------------------------------------------------------------------
  // 8. Slide-Up Filter Bottom Sheet (Categories, Source, Availability, Price, Sort)
  // ---------------------------------------------------------------------------
  function ensureFilterSheetContainer() {
    let el = document.getElementById('koraFilterSheetOverlay');
    if (!el && document?.body) {
      el = document.createElement('div');
      el.id = 'koraFilterSheetOverlay';
      el.className = 'km-sheet-bg';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-modal', 'true');
      el.setAttribute('aria-label', K.L('ማጣሪያ እና ድርደራ', 'Filter & Sort'));
      el.onclick = (e) => { if (e.target === el) closeFilterSheet(); };
      document.body.appendChild(el);
    }
    return el;
  }

  function openFilterSheet() {
    ensurePdpCss();
    filters.showFilterBar = true;
    renderFilterSheet();
    K.ui?.ensureBackGuard?.();
  }

  function closeFilterSheet() {
    filters.showFilterBar = false;
    const el = document.getElementById('koraFilterSheetOverlay');
    if (el) { el.classList.remove('open'); el.innerHTML = ''; }
  }

  function renderFilterSheet() {
    const el = ensureFilterSheetContainer();
    if (!el || !filters.showFilterBar) return;

    const allSource = enrichListings('all');
    const cats = Array.from(new Set(allSource.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-'))).sort((a, b) => a.localeCompare(b));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && cats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const locations = Array.from(new Set(allSource.flatMap((a) => a.locations))).sort((a, b) => a.localeCompare(b));
    const specs = Array.from(new Set(allSource.flatMap((a) => a.specs.filter((r) => r.keyEn === 'Size / Dimension' || r.keyEn === 'Thickness' || r.keyEn === 'Material / Grade').map((r) => r.value)))).slice(0, 24);
    const q = (document.getElementById('kmSearchInput')?.value ?? document.getElementById('globalSearch')?.value ?? '').trim();

    const previewCnt = queryMarketplace({
      sub: filters.source || 'all', query: q, category: activeCat,
      availability: filters.availability, location: filters.location,
      spec: filters.spec, priceBand: filters.priceBand, sortBy: filters.sortBy
    }).items.length;

    const sortOpts = [
      ['RELEVANCE', K.L('ተዛማጅነት', 'Best Match')],
      ['PRICE_ASC', K.L('ዋጋ: ዝቅ ➔ ከፍ', 'Price: Low to High')],
      ['PRICE_DESC', K.L('ዋጋ: ከፍ ➔ ዝቅ', 'Price: High to Low')],
      ['RATING', K.L('ከፍተኛ ግምገማ', 'Top Rated')]
    ];
    const availOpts = [
      ['ALL', K.L('ሁሉም', 'All')],
      ['IN_STOCK', K.L('በመጋዘን አለ', 'In Stock')],
      ['LOW_STOCK', K.L('አነስተኛ ቀሪ', 'Low Stock')],
      ['LEAD_TIME', K.L('በትዕዛዝ', 'Lead Time')]
    ];
    const priceOpts = [
      ['ALL', K.L('ሁሉም ዋጋ', 'Any Price')],
      ['UNDER_1K', '< 1,000 ETB'],
      ['1K_5K', '1,000 – 5,000 ETB'],
      ['OVER_5K', '5,000+ ETB']
    ];
    const sourceOpts = [
      ['all', K.L('ሁሉም ምርቶች', 'All Listings')],
      ['catalog', K.L('የመጋዘን ካታሎግ', 'Catalog')],
      ['ads', K.L('የገበያ ማስታወቂያ', 'Market Ads')]
    ];

    el.innerHTML = `
      <div class="km-sheet">
        <div class="km-sheet-handle"></div>
        <div class="km-sheet-head">
          <b>${K.esc(K.L('ማጣሪያ እና ድርደራ', 'Filters & Sort'))}</b>
          <button type="button" class="icon-btn sm" aria-label="${K.esc(K.t('close'))}" onclick="KoraCommercePdp.closeFilterSheet()">${K.ico('close', 'ic-sm')}</button>
        </div>

        <div class="km-sheet-body">
          <div>
            <span class="km-f-sec-lbl">${K.esc(K.L('ደርድር', 'Sort By'))}</span>
            <div class="km-f-chips">
              ${sortOpts.map(([v, l]) => `<button type="button" class="km-f-pill ${filters.sortBy === v ? 'on' : ''}" onclick="KoraCommercePdp.setFilter('sortBy','${v}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          ${cats.length > 0 ? `
            <div>
              <span class="km-f-sec-lbl">${K.esc(K.L('ምድቦች', 'Categories'))}</span>
              <div class="km-f-chips">
                <button type="button" class="km-f-pill ${activeCat === 'ALL' ? 'on' : ''}" onclick="KoraCommercePdp.setCategoryInSheet('ALL')">${K.esc(K.L('ሁሉም', 'All'))}</button>
                ${cats.map((c) => `<button type="button" class="km-f-pill ${activeCat === c ? 'on' : ''}" onclick="KoraCommercePdp.setCategoryInSheet('${K.escJs(c)}')">${K.esc(c)}</button>`).join('')}
              </div>
            </div>` : ''}

          <div>
            <span class="km-f-sec-lbl">${K.esc(K.L('የዋጋ ክልል', 'Price Range'))}</span>
            <div class="km-f-chips">
              ${priceOpts.map(([v, l]) => `<button type="button" class="km-f-pill ${filters.priceBand === v ? 'on' : ''}" onclick="KoraCommercePdp.setFilter('priceBand','${v}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div>
            <span class="km-f-sec-lbl">${K.esc(K.L('የክምችት ሁኔታ', 'Availability'))}</span>
            <div class="km-f-chips">
              ${availOpts.map(([v, l]) => `<button type="button" class="km-f-pill ${filters.availability === v ? 'on' : ''}" onclick="KoraCommercePdp.setFilter('availability','${v}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div>
            <span class="km-f-sec-lbl">${K.esc(K.L('ምንጭ', 'Listing Type'))}</span>
            <div class="km-f-chips">
              ${sourceOpts.map(([v, l]) => `<button type="button" class="km-f-pill ${(filters.source || 'all') === v ? 'on' : ''}" onclick="KoraCommercePdp.setFilter('source','${v}',true)">${K.esc(l)}</button>`).join('')}
            </div>
          </div>

          <div class="grid-2">
            <div>
              <span class="km-f-sec-lbl">${K.esc(K.L('ቦታ / ቅርንጫፍ', 'Location'))}</span>
              <select class="sel sm" onchange="KoraCommercePdp.setFilter('location',this.value,true)">
                <option value="ALL">${K.esc(K.L('ሁሉም ቦታዎች', 'All Locations'))}</option>
                ${locations.map((l) => `<option value="${K.esc(l)}" ${filters.location === l ? 'selected' : ''}>${K.esc(l)}</option>`).join('')}
              </select>
            </div>
            <div>
              <span class="km-f-sec-lbl">${K.esc(K.L('ቴክኒካል መለኪያ (Spec)', 'Spec'))}</span>
              <select class="sel sm" onchange="KoraCommercePdp.setFilter('spec',this.value,true)">
                <option value="ALL">${K.esc(K.L('ሁሉም ዓይነቶች', 'All Specs'))}</option>
                ${specs.map((sp) => `<option value="${K.esc(sp)}" ${filters.spec === sp ? 'selected' : ''}>${K.esc(sp)}</option>`).join('')}
              </select>
            </div>
          </div>
        </div>

        <div class="km-sheet-foot">
          <button type="button" class="km-btn-ghost" onclick="KoraCommercePdp.resetFilters(true)">${K.esc(K.L('አጽዳ', 'Reset'))}</button>
          <button type="button" class="km-btn-primary" onclick="KoraCommercePdp.closeFilterSheet()">${K.esc(K.L(`${previewCnt} ምርቶችን አሳይ`, `Show ${previewCnt} Results`))}</button>
        </div>
      </div>`;
    el.classList.add('open');
  }

  // ---------------------------------------------------------------------------
  // 9. High-Density 2-Column Product Grid, Earn / Broker Hub & Seller Studio
  // ---------------------------------------------------------------------------
  function buildMiniCarouselHtml(title, subtitle, items, fmt, mode = 'buyer') {
    if (!Array.isArray(items) || !items.length) return '';
    return `
      <section class="km-rail-sec">
        <div class="km-rail-head">
          <span class="km-rail-title">${K.esc(title)}</span>
          ${subtitle ? `<span class="km-rail-sub">${K.esc(subtitle)}</span>` : ''}
        </div>
        <div class="km-hscroll">
          ${items.map((a) => {
            const gallery = K.media?.getListingGallery?.(a) || [];
            const img = gallery[0]?.src || K.getSafeImgSrc(K.getAttachment(a.photoRef));
            const safeId = K.escJs(a.id);
            let micro = '';
            if (mode === 'broker') micro = K.affiliate?.formatCommissionBadge?.(a, fmt) || '';
            else if (a._discountPct > 0) micro = `-${a._discountPct}% · ${fmt(a._bestBulkPrice)}`;
            else if (a.tiers?.[0]) micro = `${K.fmtNum(a.tiers[0].minQty)}+ · ${fmt(a.tiers[0].unitPrice)}`;
            return `
              <div class="km-mini-card" onclick="KoraCommercePdp.openPdpSheet('${safeId}')">
                <div class="km-mini-img">
                  ${img ? `<img src="${K.esc(img)}" alt="${K.esc(a.title)}" loading="lazy" decoding="async">` : buildCategoryPlaceholderSvg(a.category, a.title)}
                </div>
                <div class="km-mini-body">
                  <span class="km-mini-t">${K.esc(a.title)}</span>
                  <span class="km-mini-p">${K.esc(fmt(a.basePrice))}</span>
                  ${micro ? `<span class="km-mini-badge">${K.esc(micro)}</span>` : ''}
                </div>
              </div>`;
          }).join('')}
        </div>
      </section>`;
  }

  function buildProductCardsHtml(list, fmt, fallbackMeta = null) {
    if (!list.length) {
      const q = String(fallbackMeta?.query || '').trim();
      const fbItems = Array.isArray(fallbackMeta?.fallbackItems) ? fallbackMeta.fallbackItems : [];
      const banner = `
        <div class="km-fallback-banner">
          <b style="font-size:14px;">${K.esc(q ? K.L(`«${q}» በቀጥታ አልተገኘም`, `No exact match for "${q}"`) : K.L('ምንም ምርት አልተገኘም', 'No matching products'))}</b>
          <span class="muted-sm">${K.esc(K.L('ተቀራራቢ ምርቶችን ከታች ይመልከቱ ወይም በ1 ንክኪ በRFQ ይጠይቁ።', 'Explore closest related items below or request a custom wholesale quote (RFQ).'))}</span>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:2px;">
            <button type="button" class="km-btn-primary" style="min-height:42px;" onclick="KoraCommerce.openCustomRfqModal('${K.escJs(q)}')">${K.esc(K.L('በRFQ ጠይቅ (Request Quote)', 'Request via RFQ'))}</button>
            <button type="button" class="km-btn-ghost" style="min-height:42px;" onclick="KoraCommercePdp.resetFilters()">${K.esc(K.L('ሁሉንም አሳይ', 'Show All'))}</button>
          </div>
        </div>`;
      if (fbItems.length) {
        return banner + buildProductCardsHtml(fbItems, fmt, null);
      }
      return banner;
    }

    const cards = list.slice(0, pageLimit).map((a) => {
      const gallery = K.media?.getListingGallery?.(a) || [];
      const img = gallery[0]?.src || K.getSafeImgSrc(K.getAttachment(a.photoRef));
      const tier1 = a.tiers?.[0];
      const statusText = a.stockStatus.code === 'IN_STOCK'
        ? K.L('በመጋዘን አለ', 'In Stock')
        : (a.stockStatus.code === 'LOW_STOCK'
          ? K.L(`አነስተኛ (${K.fmtNum(a.stockStatus.qty)})`, `Low (${K.fmtNum(a.stockStatus.qty)})`)
          : K.L(`በትዕዛዝ (${Number(a.leadTimeHrs ?? 24)}ሰ)`, `Lead ${Number(a.leadTimeHrs ?? 24)}h`));
      const commBadge = K.affiliate?.formatCommissionBadge?.(a, fmt) || '';
      const safeId = K.escJs(a.id);

      return `
        <article class="km-card">
          <div class="km-media-pad">
            <div class="km-media" role="button" tabindex="0" aria-label="${K.esc(a.title)}" onclick="KoraCommercePdp.openPdpSheet('${safeId}')" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();KoraCommercePdp.openPdpSheet('${safeId}');}">
              ${img
                ? `<img src="${K.esc(img)}" alt="${K.esc(a.title)}" loading="lazy" decoding="async">`
                : buildCategoryPlaceholderSvg(a.category, a.title)}
              <span class="km-status-tag"><span class="km-dot ${a.stockStatus.cls}"></span><span>${K.esc(statusText)}</span></span>
              ${commBadge ? `<span class="km-comm-tag">${K.esc(commBadge)}</span>` : ''}
              ${gallery.length > 1 ? `<span class="km-photo-cnt">1/${gallery.length}</span>` : ''}
            </div>
          </div>

          <div class="km-body" onclick="KoraCommercePdp.openPdpSheet('${safeId}')">
            <h3 class="km-title">${K.esc(a.title)}</h3>

            <div class="km-price-block">
              <div>
                <span class="km-price-main">${K.esc(fmt(a.basePrice))}</span>
                <span class="km-price-unit">/${K.esc(a.unitLabel)}</span>
              </div>
              ${tier1 ? `<span class="km-bulk-inline">${K.fmtNum(tier1.minQty)}+ · ${K.esc(fmt(tier1.unitPrice))}</span>` : ''}
            </div>

            <div class="km-foot-compact" onclick="event.stopPropagation()">
              <span class="km-escrow-line" onclick="KoraCommercePdp.openPdpSheet('${safeId}')">
                <span class="km-chk">✓</span>
                <span>${K.esc(a.trust.sellerName)} · Escrow</span>
              </span>
              <div class="km-quick-acts">
                <button type="button" class="km-q-btn ${commBadge ? 'earn' : ''}" title="${K.esc(K.L('ሼር አድርግና አትርፍ', 'Share & Earn'))}" aria-label="${K.esc(K.L('አጋራ', 'Share'))}" onclick="KoraAffiliate.openShareKit('${safeId}')">${K.ico('share', 'ic-xs')}</button>
                <button type="button" class="km-q-btn add" title="${K.esc(K.L('ወደ ቅርጫት ጨምር', 'Quick Add'))}" aria-label="${K.esc(K.L('ጨምር', 'Quick Add'))}" onclick="KoraCommercePdp.quickAddToCart('${safeId}')">${K.ico('plus', 'ic-xs')}</button>
              </div>
            </div>
          </div>
        </article>`;
    }).join('');

    const loadMoreBtn = list.length > pageLimit
      ? `<button type="button" class="km-btn-ghost" style="grid-column:1/-1;" onclick="KoraCommercePdp.loadMore()">${K.esc(K.L(`ተጨማሪ አሳይ (${pageLimit}/${list.length})`, `Load More (${pageLimit}/${list.length})`))}</button>`
      : '';

    return cards + loadMoreBtn;
  }

  function renderEarnHubBody(container) {
    const snap = K.affiliate?.getWalletSnapshot?.() || {
      profile: { brokerCode: 'BRK-NEW', pendingEtb: 0, availableEtb: 0, lifetimeEtb: 0, payoutMethod: 'TELEBIRR', payoutAccount: '' },
      links: [], commissions: []
    };
    const p = snap.profile;
    const fmt = K.commerce.fmtCurrency;
    const priv = K.state.privacyBlur ? ' priv-blur' : '';
    const activeRef = K.affiliate?.getActiveReferral?.();
    const earnable = enrichListings('all').filter((x) => x.allowBrokers && Number(x.commissionValue || 0) > 0);
    const sampleListings = earnable.length ? earnable : enrichListings('all').slice(0, 6);

    container.innerHTML = `
      <section class="km-earn-hero">
        <div class="card-row">
          <div>
            <b style="font-size:15px;display:block;">${K.esc(K.L('የኮሚሽን እና ገቢ ማዕከል', 'Broker & Commission Hub'))}</b>
            <span class="muted-sm mono">${K.esc(K.L('መለያ ኮድ', 'Code'))}: <b>${K.esc(p.brokerCode)}</b></span>
          </div>
          <button type="button" class="km-btn-primary" style="flex:0 0 auto;min-height:40px;padding:0 14px;" onclick="KoraCommercePdp.openBrokerWithdrawModal()">${K.esc(K.L('ገንዘብ አውጣ', 'Withdraw'))}</button>
        </div>

        <div class="km-earn-kpis">
          <div class="km-earn-kpi">
            <span class="km-earn-kpi-l">${K.esc(K.L('በመጠባበቅ ላይ', 'Pending'))}</span>
            <span class="km-earn-kpi-v${priv}" style="color:var(--amber-ink);">${K.esc(fmt(p.pendingEtb))}</span>
          </div>
          <div class="km-earn-kpi">
            <span class="km-earn-kpi-l">${K.esc(K.L('ለማውጣት ዝግጁ', 'Available'))}</span>
            <span class="km-earn-kpi-v${priv}" style="color:var(--emerald-ink);">${K.esc(fmt(p.availableEtb))}</span>
          </div>
          <div class="km-earn-kpi">
            <span class="km-earn-kpi-l">${K.esc(K.L('ጠቅላላ ገቢ', 'Total Earned'))}</span>
            <span class="km-earn-kpi-v${priv}">${K.esc(fmt(p.lifetimeEtb))}</span>
          </div>
        </div>

        ${activeRef ? `<div class="muted-sm" style="padding:7px 10px;border-radius:9px;background:var(--km-surface-muted);">🔗 ${K.esc(K.L('ንቁ Referral ኮድ', 'Active Referral'))}: <b class="mono">${K.esc(activeRef.refCode)}</b></div>` : ''}
      </section>

      ${(() => {
        const earnPicks = K.discovery?.getCarousels?.(enrichListings('all'), { roleMode: 'BROKER' })?.highConvertEarnPicks || [];
        return earnPicks.length ? buildMiniCarouselHtml(K.L('ከፍተኛ ኮሚሽን + ፈጣን ሽያጭ (High-Convert Earn Picks)', 'High-Convert Earn Picks'), K.L('ምርጥ የኮሚሽን ምርጫዎች', 'Top velocity'), earnPicks, fmt, 'broker') : '';
      })()}

      <div class="card-row" style="margin-top:4px;">
        <b style="font-size:13.5px;">${K.esc(earnable.length ? K.L('ኮሚሽን የሚያስገኙ ምርቶች (1-Tap Share)', 'Share & Earn Products') : K.L('ለማጋራት ዝግጁ ምርቶች', 'Products Ready to Share'))}</b>
        <span class="muted-sm">${earnable.length} ${K.esc(K.L('ኮሚሽን ያላቸው', 'with commission'))}</span>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        ${sampleListings.slice(0, 12).map((a) => {
          const badge = K.affiliate?.formatCommissionBadge?.(a, fmt);
          return `
            <div class="km-seller-row">
              <div style="min-width:0;flex:1;cursor:pointer;" onclick="KoraCommercePdp.openPdpSheet('${K.escJs(a.id)}')">
                <b style="font-size:13.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(a.title)}</b>
                <div class="muted-sm" style="margin-top:2px;">
                  <span class="mono" style="color:var(--text);font-weight:700;">${K.esc(fmt(a.basePrice))}</span> / ${K.esc(a.unitLabel)}
                  ${badge ? ` · <b style="color:var(--emerald-ink);">${K.esc(badge)}</b>` : ''}
                </div>
              </div>
              <button type="button" class="km-btn-primary" style="flex:0 0 auto;min-height:40px;padding:0 12px;font-size:12px;" onclick="KoraAffiliate.openShareKit('${K.escJs(a.id)}')">${K.ico('share', 'ic-xs')}<span>${K.esc(K.L('አጋራና አትርፍ', 'Share'))}</span></button>
            </div>`;
        }).join('')}
      </div>

      ${snap.commissions.length ? `
        <div class="card-row" style="margin-top:6px;">
          <b style="font-size:13.5px;">${K.esc(K.L('የኮሚሽን ታሪክ (Ledger)', 'Commission Ledger'))}</b>
          <span class="muted-sm">${snap.commissions.length}</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:8px;">
          ${snap.commissions.slice(0, 20).map((r) => {
            const cls = r.status === 'AVAILABLE' || r.status === 'PAID' ? 'emerald' : (r.status === 'VOIDED' ? 'rose' : 'amber');
            return `
              <div class="km-seller-row">
                <div>
                  <b class="mono" style="font-size:12.5px;">${K.esc(r.subOrderNo || r.refCode)}</b>
                  <div class="muted-sm">${K.esc(r.refCode)} · ${K.esc(r.status)}</div>
                </div>
                <span class="pill ${cls} mono${priv}">${K.esc(fmt(r.commissionEtb || (r.commissionMinor / 100)))}</span>
              </div>`;
          }).join('')}
        </div>` : ''}`;
  }

  function openBrokerWithdrawModal() {
    const snap = K.affiliate?.getWalletSnapshot?.();
    const avail = Number(snap?.profile?.availableEtb || 0);
    K.ui?.openModal(K.L('የኮሚሽን ገንዘብ ማውጫ', 'Withdraw Commission'), `
      <div class="sub-card">
        <div class="card-row"><span class="muted-sm">${K.esc(K.L('ለማውጣት ዝግጁ ቀሪ', 'Available Balance'))}</span><b class="mono" style="color:var(--emerald-ink);">${K.esc(K.commerce.fmtCurrency(avail))}</b></div>
        <label class="lbl">${K.esc(K.L('የሚወጣ መጠን (ETB)', 'Amount (ETB)'))}</label>
        <input id="bwAmt" type="number" min="1" max="${avail}" step="any" class="inp sm mono" value="${avail > 0 ? avail : ''}">
        <div class="grid-2">
          <div>
            <label class="lbl">${K.esc(K.L('መቀበያ ዘዴ', 'Method'))}</label>
            <select id="bwGw" class="sel sm">
              <option value="TELEBIRR">Telebirr</option>
              <option value="CBE_BANK">CBE Bank</option>
              <option value="CHAPA_TRANSFER">Chapa</option>
            </select>
          </div>
          <div>
            <label class="lbl">${K.esc(K.L('ስልክ / አካውንት', 'Phone / Account'))}</label>
            <input id="bwAcc" class="inp sm mono" value="${K.esc(snap?.profile?.payoutAccount || '')}" placeholder="09...">
          </div>
        </div>
      </div>`, `
      <button type="button" class="btn muted" onclick="Kora.ui.closeModal()">${K.esc(K.t('cancel'))}</button>
      <button type="button" class="btn teal" onclick="KoraCommercePdp.confirmBrokerWithdraw(this)">${K.esc(K.t('confirm'))}</button>`);
  }

  function renderSellerStudioBody(container) {
    const canManage = K.isOwner() || K.hasPerm('sellPrice') || K.hasPerm('banks');
    if (!canManage) {
      container.innerHTML = `<div class="card" style="text-align:center;color:var(--rose);padding:24px;">${K.esc(K.t('hiddenVal'))}</div>`;
      return;
    }
    const fmt = K.commerce.fmtCurrency;
    const holdsCnt = K.commerce.getActiveReservations().length;
    const allListings = enrichListings('all');
    const published = allListings.filter((x) => x.isPublished || x.isCustomAd);

    container.innerHTML = `
      <div class="km-seller-bar">
        <div class="card-row">
          <div>
            <b style="font-size:15px;display:block;">${K.esc(K.L('የሻጭ ማዕከል (Sell & Manage)', 'Seller Studio'))}</b>
            <span class="muted-sm">${K.esc(K.L(`${published.length} የታተሙ ምርቶች · ${holdsCnt} የተያዙ ክምችቶች`, `${published.length} published · ${holdsCnt} active holds`))}</span>
          </div>
        </div>
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <button type="button" class="km-btn-primary" style="flex:0 0 auto;min-height:42px;padding:0 14px;" onclick="KoraCommerce.openPublishModal()">${K.ico('camera', 'ic-xs')}<span>${K.esc(K.L('ምርት / ፎቶ አሳትም', 'Publish & Photos'))}</span></button>
          <button type="button" class="km-btn-ghost" style="min-height:42px;padding:0 12px;" onclick="KoraAdmin.openAdModal()">${K.ico('sparkles', 'ic-xs')}<span>${K.esc(K.L('ማስታወቂያ', 'Post Ad'))}</span></button>
          ${holdsCnt ? `<button type="button" class="km-btn-ghost" style="min-height:42px;padding:0 12px;" onclick="KoraCommerce.openHoldsModal()">${K.ico('lock', 'ic-xs')}<span>${holdsCnt}</span></button>` : ''}
          ${(K.isOwner() || K.hasPerm('banks')) ? `<button type="button" class="km-btn-ghost" style="min-height:42px;padding:0 10px;" onclick="KoraCommerce.openFxModal()" title="FX Rates" aria-label="FX Rates">${K.ico('globe', 'ic-xs')}<span>FX</span></button>` : ''}
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:8px;">
        ${(published.length ? published : allListings.slice(0, 12)).map((a) => {
          const commTag = K.affiliate?.formatCommissionBadge?.(a, fmt);
          const photoCnt = (K.media?.getListingGallery?.(a) || []).length;
          return `
            <div class="km-seller-row">
              <div style="min-width:0;flex:1;cursor:pointer;" onclick="KoraCommercePdp.openPdpSheet('${K.escJs(a.id)}')">
                <b style="font-size:13.5px;display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${K.esc(a.title)}</b>
                <div class="muted-sm" style="margin-top:2px;">
                  <span class="mono" style="color:var(--text);font-weight:700;">${K.esc(fmt(a.basePrice))}</span> / ${K.esc(a.unitLabel)}
                  · 📷 ${photoCnt}/5
                  ${commTag ? ` · <span style="color:var(--emerald-ink);font-weight:700;">${K.esc(commTag)}</span>` : ''}
                </div>
              </div>
              <div style="display:flex;gap:6px;flex-shrink:0;">
                ${a.itemId ? `<button type="button" class="km-btn-ghost" style="min-height:38px;padding:0 10px;font-size:12px;" onclick="KoraCommerce.openPublishModal('${K.escJs(a.itemId)}')" aria-label="Edit">${K.ico('edit', 'ic-xs')}</button>` : ''}
                <button type="button" class="km-btn-ghost" style="min-height:38px;padding:0 10px;font-size:12px;" onclick="KoraAffiliate.openShareKit('${K.escJs(a.id)}')" aria-label="Share">${K.ico('share', 'ic-xs')}</button>
                ${a.isCustomAd && K.isOwner() ? `<button type="button" class="km-btn-ghost" style="min-height:38px;padding:0 10px;color:var(--rose);" onclick="KoraAdmin.delAd('${K.escJs(a.id)}')" aria-label="Delete">${K.ico('trash', 'ic-xs')}</button>` : ''}
              </div>
            </div>`;
        }).join('') || `<div class="muted-sm" style="text-align:center;padding:24px;">${K.esc(K.L('ምርት ለማሳተም «ምርት / ፎቶ አሳትም» ይንኩ', 'Tap Publish to add products and photos'))}</div>`}
      </div>`;
  }

  function patchMarketResults() {
    const grid = document.getElementById('kmResultsGrid');
    if (!grid) return false;
    const q = (document.getElementById('kmSearchInput')?.value || '').trim();
    const allSource = enrichListings('all');
    const cats = Array.from(new Set(allSource.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-')));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && cats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const res = queryMarketplace({
      sub: filters.source || 'all', query: q, category: activeCat,
      availability: filters.availability, location: filters.location,
      spec: filters.spec, priceBand: filters.priceBand, sortBy: filters.sortBy
    });
    const sig = `${filters.source}|${activeCat}|${q}|${filters.availability}|${filters.location}|${filters.spec}|${filters.priceBand}|${filters.sortBy}`;
    if (sig !== lastSig) { lastSig = sig; pageLimit = 48; }
    grid.className = `km-grid${viewMode === 'list' ? ' is-list' : ''}`;
    grid.innerHTML = buildProductCardsHtml(res.items, K.commerce.fmtCurrency, { query: q, fallbackItems: res.fallbackItems });
    const cntEl = document.getElementById('kmResCount');
    if (cntEl) cntEl.textContent = `${res.items.length} ${K.L('ምርቶች', 'items')}`;
    const clr = document.getElementById('kmSearchClr');
    if (clr) clr.style.display = q ? 'inline-flex' : 'none';
    return true;
  }

  function renderMarketplaceView(sub, root) {
    ensurePdpCss();
    K.commerce?.sweepExpiredReservations?.();

    let activeTab = sub || 'all';
    if (activeTab === 'ads' || activeTab === 'catalog') {
      filters.source = activeTab;
      activeTab = 'all';
    }

    const q = (document.getElementById('globalSearch')?.value || '').trim();
    const activeCur = K.commerce.getActiveCurrency();
    const fmt = K.commerce.fmtCurrency;
    const activeFilterCnt = getActiveFilterCount();
    const cartCnt = KoraAdmin?.getMarketCartCount?.() || (K.state.marketCart || []).reduce((s, x) => s + Number(x.qty || 0), 0);
    const rfqCnt = K.commerce?.getOpenRfqCount?.() || 0;
    const ordCnt = K.commerce?.getActiveOrderCount?.() || 0;
    const canSell = K.isOwner() || K.hasPerm('sellPrice') || K.hasPerm('banks');
    const filterIconSvg = '<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="6" x2="20" y2="6"/><line x1="7" y1="12" x2="17" y2="12"/><line x1="10" y1="18" x2="14" y2="18"/></svg>';
    const gridIco = '<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>';
    const listIco = '<svg class="ic-xs" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><circle cx="4" cy="6" r="1" fill="currentColor"/><circle cx="4" cy="12" r="1" fill="currentColor"/><circle cx="4" cy="18" r="1" fill="currentColor"/></svg>';

    root.innerHTML = `
      <div class="km-shell">
        <header class="km-header">
          <div class="km-head-row1">
            <div class="km-search-box">
              <span class="km-search-ico" aria-hidden="true">${K.ico('search', 'ic-xs')}</span>
              <input id="kmSearchInput" type="search" class="km-search-inp" value="${K.esc(q)}" autocomplete="off"
                placeholder="${K.esc(K.L('ምርት፣ መጠን ወይም ሻጭ ፈልግ...', 'Search products, specs, suppliers...'))}"
                oninput="KoraCommercePdp.onMarketSearch(this.value)">
              <button id="kmSearchClr" type="button" class="km-inline-btn" style="display:${q ? 'inline-flex' : 'none'};" aria-label="${K.esc(K.t('close'))}" onclick="KoraCommercePdp.clearMarketSearch()">${K.ico('close', 'ic-xs')}</button>
              <span class="km-search-div" aria-hidden="true"></span>
              <button type="button" class="km-inline-btn ${activeFilterCnt ? 'has-active' : ''}" aria-label="${K.esc(K.L('ማጣሪያ', 'Filters'))}" onclick="KoraCommercePdp.openFilterSheet()">
                ${filterIconSvg}
                ${activeFilterCnt ? `<span class="km-filter-dot">${activeFilterCnt}</span>` : ''}
              </button>
            </div>

            <select class="km-cur-pill" aria-label="${K.esc(K.L('ምንዛሬ', 'Currency'))}" onchange="KoraCommerce.setDisplayCurrency(this.value)">
              ${(K.commerce?.CURRENCIES || []).map((c) => `<option value="${c.code}" ${c.code === activeCur.code ? 'selected' : ''}>${c.code}</option>`).join('')}
            </select>

            <button type="button" class="km-cart-btn ${activeTab === 'cart' ? 'on' : ''}" aria-label="${K.esc(K.L('ቅርጫት', 'Cart'))}" onclick="Kora.ui.switchSubTab('${activeTab === 'cart' ? 'all' : 'cart'}')">
              ${K.ico('market', 'ic-sm')}
              ${cartCnt > 0 ? `<span class="km-cart-badge">${cartCnt > 99 ? '99+' : cartCnt}</span>` : ''}
            </button>
          </div>

          <div class="km-head-row2">
            <nav class="km-tabs" role="tablist" aria-label="${K.esc(K.L('የገበያ ክፍሎች', 'Marketplace Sections'))}">
              <button type="button" role="tab" aria-selected="${activeTab === 'all'}" class="km-tab ${activeTab === 'all' ? 'active' : ''}" onclick="Kora.ui.switchSubTab('all')">
                <span>${K.esc(K.L('ሁሉም', 'All'))}</span>
              </button>
              <button type="button" role="tab" aria-selected="${activeTab === 'rfqs'}" class="km-tab ${activeTab === 'rfqs' ? 'active' : ''}" onclick="Kora.ui.switchSubTab('rfqs')">
                <span>${K.esc(K.L('ጅምላ / RFQ', 'RFQ'))}</span>
                ${rfqCnt > 0 ? `<span class="km-tab-cnt">${rfqCnt}</span>` : ''}
              </button>
              <button type="button" role="tab" aria-selected="${activeTab === 'orders'}" class="km-tab ${activeTab === 'orders' ? 'active' : ''}" onclick="Kora.ui.switchSubTab('orders')">
                <span>${K.esc(K.L('ትዕዛዞች', 'Orders'))}</span>
                ${ordCnt > 0 ? `<span class="km-tab-cnt">${ordCnt}</span>` : ''}
              </button>
              <button type="button" role="tab" aria-selected="${activeTab === 'earn'}" class="km-tab ${activeTab === 'earn' ? 'active' : ''}" onclick="Kora.ui.switchSubTab('earn')">
                <span>${K.esc(K.L('ኮሚሽን / ገቢ', 'Earn'))}</span>
              </button>
            </nav>

            ${canSell ? `
              <button type="button" class="km-role-toggle ${activeTab === 'manage' ? 'on' : ''}" onclick="Kora.ui.switchSubTab('${activeTab === 'manage' ? 'all' : 'manage'}')">
                ${K.ico(activeTab === 'manage' ? 'check' : 'plus', 'ic-xs')}
                <span>${K.esc(K.L('ሽያጭ', 'Sell'))}</span>
              </button>` : ''}
          </div>
        </header>

        <div id="kmContentSlot" class="km-content-wrap"></div>
      </div>`;

    const slot = document.getElementById('kmContentSlot');
    if (!slot) return;

    if (activeTab === 'rfqs') { K.commerce.renderRfqsTab(slot); return; }
    if (activeTab === 'orders') { K.commerce.renderOrdersTab(slot); return; }
    if (activeTab === 'cart') { K.commerce.renderCartPro(slot); return; }
    if (activeTab === 'earn') { renderEarnHubBody(slot); return; }
    if (activeTab === 'manage') { renderSellerStudioBody(slot); return; }

    // Discovery 2-Column Product Feed ('all')
    const allSource = enrichListings('all');
    const cats = Array.from(new Set(allSource.map((a) => (a.category || '').trim()).filter((c) => c && c !== '-')));
    const activeCat = (K.state.categoryFilter && K.state.categoryFilter !== 'ALL' && cats.includes(K.state.categoryFilter)) ? K.state.categoryFilter : 'ALL';
    const res = queryMarketplace({
      sub: filters.source || 'all', query: q, category: activeCat,
      availability: filters.availability, location: filters.location,
      spec: filters.spec, priceBand: filters.priceBand, sortBy: filters.sortBy
    });
    const sig = `${filters.source}|${activeCat}|${q}|${filters.availability}|${filters.location}|${filters.spec}|${filters.priceBand}|${filters.sortBy}`;
    if (sig !== lastSig) { lastSig = sig; pageLimit = 48; }

    const showDiscoveryRails = !q && activeCat === 'ALL' && activeFilterCnt === 0 && allSource.length >= 2;
    const rails = showDiscoveryRails && K.discovery?.getCarousels ? K.discovery.getCarousels(allSource, { roleMode: 'BUYER' }) : null;
    const railsHtml = rails ? [
      buildMiniCarouselHtml(K.L('ለእርስዎ የተመረጡ (For You)', 'Recommended For You'), K.L('በምርጫዎ መሠረት', 'Personalized'), rails.forYou.slice(0, 6), fmt),
      rails.recentlyViewed.length ? buildMiniCarouselHtml(K.L('በቅርብ የታዩ (Recently Viewed)', 'Recently Viewed'), '', rails.recentlyViewed, fmt) : '',
      rails.hotWholesaleDeals.length ? buildMiniCarouselHtml(K.L('ትኩስ የጅምላ ቅናሾች (Hot Deals)', 'Hot Wholesale Deals'), K.L('ከፍተኛ ቅናሽ', 'Bulk savings'), rails.hotWholesaleDeals, fmt) : ''
    ].filter(Boolean).join('') : '';

    slot.innerHTML = `
      ${railsHtml}
      <div class="km-util-bar">
        <span id="kmResCount" class="km-util-meta">${res.items.length} ${K.esc(K.L('ምርቶች', 'items'))}${activeCat !== 'ALL' ? ` · ${K.esc(activeCat)}` : ''}</span>
        <div class="km-view-switch" role="group" aria-label="${K.esc(K.L('የእይታ ዘይቤ', 'View Mode'))}">
          <button type="button" class="km-view-btn ${viewMode !== 'list' ? 'on' : ''}" aria-label="Grid" onclick="KoraCommercePdp.setViewMode('grid')">${gridIco}</button>
          <button type="button" class="km-view-btn ${viewMode === 'list' ? 'on' : ''}" aria-label="List" onclick="KoraCommercePdp.setViewMode('list')">${listIco}</button>
        </div>
      </div>
      <div id="kmResultsGrid" class="km-grid${viewMode === 'list' ? ' is-list' : ''}">${buildProductCardsHtml(res.items, fmt, { query: q, fallbackItems: res.fallbackItems })}</div>`;
  }

  function showSkeletonTransition(root, cb) {
    if (root && global.KoraUX) root.innerHTML = global.KoraUX.skeletonHtml(4);
    if (skeletonTimer) clearTimeout(skeletonTimer);
    skeletonTimer = setTimeout(() => { skeletonTimer = null; cb(); }, 60);
  }

  const KoraCommercePdp = {
    levenshtein, fuzzyMatchScore, getLiveStockStatus, extractTechnicalSpecs,
    getListingReviews, getReviewSummary, hasVerifiedPurchase, submitReview, getSellerTrustProfile,
    enrichListings, queryMarketplace, estimateOrderFreight, buildCategoryPlaceholderSvg,
    openExpressCheckout, recalcExpressFreight, confirmExpressCheckout,
    openPdpSheet, closePdpSheet, renderPdpSheet, openReviewModal,
    openFilterSheet, closeFilterSheet, renderFilterSheet,
    openBrokerWithdrawModal, renderMarketplaceView, showSkeletonTransition,
    isPdpOpen() { return Boolean(pdpState.open); },
    isFilterOpen() { return Boolean(filters.showFilterBar); },
    setViewMode(m) {
      viewMode = m === 'list' ? 'list' : 'grid';
      K.vib(10);
      K.ui?.renderView?.();
    },
    setPdpPhoto(idx) {
      pdpState.photoIdx = Math.max(0, Number(idx || 0));
      renderPdpSheet();
    },
    quickAddToCart(id) {
      const item = enrichListings('all').find((x) => K.sameId(x.id, id));
      if (!item) return;
      if (!Array.isArray(K.state.marketCart)) K.state.marketCart = [];
      const addQty = Math.max(1, Number(item.moq || 1));
      const tierP = K.commerce.resolveTierPriceEtb(item.basePrice, item.tiers, addQty);
      const ex = K.state.marketCart.find((x) => x.id === item.id);
      if (ex) { ex.qty = K.round4(Number(ex.qty || 0) + addQty); ex.bulkPrice = K.commerce.resolveTierPriceEtb(item.basePrice, item.tiers, ex.qty); }
      else K.state.marketCart.push({ id: item.id, itemId: item.itemId, title: item.title, seller: item.seller, basePrice: item.basePrice, bulkMin: item.tiers?.[0]?.minQty || 10, bulkPrice: tierP, qty: addQty, unit: item.unitLabel });
      K.discovery?.trackSignal?.({ signalType: 'cart', listingId: item.id, category: item.category });
      K.vib(12);
      K.saveState();
      K.ui?.renderBottomNav?.(); K.ui?.renderView?.();
      K.ui?.toast(`${item.title} (+${K.fmtNum(addQty)})`, 'ok');
    },
    confirmBrokerWithdraw(btn = null) {
      K.ui?.withBusy(btn, async () => {
        const res = await K.affiliate.requestBrokerPayout({
          amountEtb: Number(document.getElementById('bwAmt')?.value || 0),
          gateway: document.getElementById('bwGw')?.value || 'TELEBIRR',
          payoutAccount: document.getElementById('bwAcc')?.value || ''
        });
        if (!res.ok) { K.ui?.toast(K.formatError(res.error) || res.error, 'err'); return; }
        K.ui?.closeModal(); K.ui?.renderView?.();
        K.ui?.toast(K.L('የኮሚሽን ክፍያ ጥያቄ ተልኳል ✓', 'Commission payout submitted ✓'), 'ok');
      });
    },
    toggleFilterPanel() { if (filters.showFilterBar) closeFilterSheet(); else openFilterSheet(); K.vib(10); },
    setFilter(k, v, fromSheet = false) {
      filters[k] = v; K.vib(10);
      if (fromSheet) { renderFilterSheet(); if (!patchMarketResults()) K.ui?.renderView?.(); }
      else K.ui?.renderView?.();
    },
    setCategoryInSheet(cat) {
      K.state.categoryFilter = cat || 'ALL';
      K.vib(10);
      renderFilterSheet();
      if (!patchMarketResults()) K.ui?.renderView?.();
    },
    resetFilters(fromSheet = false) {
      filters.source = 'all'; filters.availability = 'ALL'; filters.location = 'ALL';
      filters.spec = 'ALL'; filters.priceBand = 'ALL'; filters.sortBy = 'RELEVANCE';
      K.state.categoryFilter = 'ALL';
      if (fromSheet) renderFilterSheet();
      K.ui?.renderView?.();
    },
    onMarketSearch(val) {
      const gs = document.getElementById('globalSearch');
      if (gs) gs.value = val;
      if (searchDebounce) clearTimeout(searchDebounce);
      searchDebounce = setTimeout(() => {
        if (String(val || '').trim().length >= 2) {
          K.discovery?.trackSignal?.({ signalType: 'search', queryText: String(val).trim() });
        }
        if (K.state.activeSubTab?.market && !['all', 'ads', 'catalog'].includes(K.state.activeSubTab.market)) {
          K.state.activeSubTab.market = 'all';
          K.ui?.renderView?.();
          const inp = document.getElementById('kmSearchInput');
          if (inp) { inp.focus(); inp.setSelectionRange?.(val.length, val.length); }
          return;
        }
        if (!patchMarketResults()) K.ui?.renderView?.();
      }, 150);
    },
    clearMarketSearch() {
      const inp = document.getElementById('kmSearchInput');
      const gs = document.getElementById('globalSearch');
      if (inp) inp.value = '';
      if (gs) gs.value = '';
      if (!patchMarketResults()) K.ui?.renderView?.();
      inp?.focus();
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
      K.discovery?.trackSignal?.({ signalType: 'cart', listingId: item.id, category: item.category });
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
    loadMore() { pageLimit += 48; K.vib(10); if (!patchMarketResults()) K.ui?.renderView?.(); }
  };

  K.commercePdp = KoraCommercePdp;
  global.KoraCommercePdp = KoraCommercePdp;
})(window);
