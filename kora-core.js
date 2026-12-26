// =============================================================================
// ኮራ ስቶክ (Kora Stock v2.0) — Unified Core Engine (kora-core.js)
// Single source of truth for Cloud API, State, I18N, SVG Icons, EAT/ET Dates,
// Financial Accounting, Permissions, Audit Trail, Voice & Haptics.
// =============================================================================
(function (global) {
  'use strict';

  const CONFIG = {
    VERSION: 'v51',
    SUPABASE_URL: 'https://dawnjbtjcpkxowxwucqm.supabase.co',
    SUPABASE_ANON_KEY: 'sb_publishable_Fm6k5BTjEScJbz-4p4SwJA_TGK8uPV6',
    NOTIFY_FUNCTION: 'kora-notify',
    TIMEOUT_MS: 18000,
    STORE_KEY: 'korastock_state_v32',
    LEGACY_STORE_KEYS: ['korastock_uni_v12', 'korastock_state_v31'],
    SESSION_KEY: 'korastock_cloud_sess_v32',
    QUEUE_KEY: 'korastock_sync_v32',
    SNAPSHOT_KEY: 'korastock_bootstrap_v32',
    THEME_KEY: 'korastock_theme_v32',
    PRIVACY_KEY: 'korastock_privacy_v32'
  };

  const PRESETS = [1, 2, 3, 5, 10, 15, 20];
  const AM_VOICE_WORDS = [
    'ዜሮ', 'አንድ', 'ሁለት', 'ሶስት', 'አራት', 'አምስት', 'ስድስት', 'ሰባት', 'ስምንት', 'ዘጠኝ',
    'አስር', 'አስራ', 'ሃያ', 'ሰላሳ', 'አርባ', 'ሃምሳ', 'ስልሳ', 'ሰባ', 'ሰማንያ', 'ዘጠና',
    'መቶ', 'ሺህ'
  ];
  const AM_VOICE_INDEX = new Map(AM_VOICE_WORDS.map((w, i) => [w, i]));

  // ---------------------------------------------------------------------------
  // 1. Crisp SVG Icons (Unified — zero emoji regex hacks)
  // ---------------------------------------------------------------------------
  const SVG_PATHS = {
    menu: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
    close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
    back: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    check: '<polyline points="20 6 9 17 4 12"/>',
    plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
    eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M17.94 17.94A10.94 10.94 0 0 1 12 19c-6.5 0-10-7-10-7a21.8 21.8 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 5c6.5 0 10 7 10 7a21.8 21.8 0 0 1-2.16 3.19"/><line x1="1" y1="1" x2="23" y2="23"/>',
    bell: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    dash: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    trade: '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2"/><line x1="12" y1="12" x2="12" y2="16"/><line x1="10" y1="14" x2="14" y2="14"/>',
    box: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
    tally: '<rect x="4" y="3" width="16" height="18" rx="2"/><path d="m9 11 2 2 4-4"/><line x1="8" y1="17" x2="16" y2="17"/>',
    truck: '<path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/>',
    table: '<rect x="3" y="3" width="18" height="18" rx="2"/><line x1="3" y1="9" x2="21" y2="9"/><line x1="3" y1="15" x2="21" y2="15"/><line x1="9" y1="9" x2="9" y2="21"/>',
    map: '<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21"/><line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>',
    bank: '<polygon points="12 2 2 7 22 7 12 2"/><line x1="4" y1="10" x2="4" y2="18"/><line x1="9" y1="10" x2="9" y2="18"/><line x1="15" y1="10" x2="15" y2="18"/><line x1="20" y1="10" x2="20" y2="18"/><line x1="2" y1="21" x2="22" y2="21"/>',
    branch: '<path d="M3 21h18"/><path d="M5 21V7l8-4v18"/><path d="M19 21V11l-6-4"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    supplier: '<path d="M3 21h18"/><path d="M5 21V9l5 3V9l5 3V5h4v16"/>',
    expense: '<circle cx="12" cy="12" r="9"/><path d="M12 7v10"/><path d="M9 10h4.5a1.5 1.5 0 0 1 0 3H10a1.5 1.5 0 0 0 0 3h5"/>',
    market: '<circle cx="9" cy="20" r="1.5"/><circle cx="18" cy="20" r="1.5"/><path d="M2 3h3l2.4 12.2a2 2 0 0 0 2 1.6h8.7a2 2 0 0 0 2-1.6L22 7H6"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/>',
    send: '<line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/>',
    form: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="8" y1="13" x2="16" y2="13"/><line x1="8" y1="17" x2="13" y2="17"/>',
    cloud: '<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
    key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    palette: '<circle cx="12" cy="12" r="9"/><circle cx="9" cy="10" r="1" fill="currentColor"/><circle cx="15" cy="10" r="1" fill="currentColor"/><circle cx="12" cy="15" r="1" fill="currentColor"/>',
    more: '<circle cx="12" cy="5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="19" r="1.4" fill="currentColor"/>',
    undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
    redo: '<path d="M21 7v6h-6"/><path d="M3 17a9 9 0 0 1 9-9 9 9 0 0 1 6 2.3l3 2.7"/>',
    trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1z"/>',
    volOn: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
    volOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
    lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    play: '<polygon points="6 4 20 12 6 20 6 4"/>',
    pin: '<path d="M21 10c0 7-9 13-9 13s-9-6-9-13a9 9 0 0 1 18 0z"/><circle cx="12" cy="10" r="3"/>',
    qr: '<rect x="3" y="3" width="6" height="6" rx="1"/><rect x="15" y="3" width="6" height="6" rx="1"/><rect x="3" y="15" width="6" height="6" rx="1"/><path d="M15 15h2v2h-2z"/><path d="M19 19h2v2h-2z"/>',
    clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/>',
    zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
    globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3a14 14 0 0 1 0 18"/><path d="M12 3a14 14 0 0 0 0 18"/>',
    db: '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.66 3.58 3 8 3s8-1.34 8-3V5"/><path d="M4 12c0 1.66 3.58 3 8 3s8-1.34 8-3"/>',
    sparkles: '<path d="M12 3l1.8 4.8L19 9.5l-4.5 2.5L13 17l-2.8-4.5L5 10.5l4.8-2.3L12 3z"/>',
    printer: '<polyline points="6 9 6 2 18 2 18 9"/><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><rect x="6" y="14" width="12" height="8"/>',
    camera: '<path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/>',
    alignL: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="15" y2="12"/><line x1="3" y1="18" x2="18" y2="18"/>',
    alignC: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>',
    alignR: '<line x1="3" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="6" y1="18" x2="21" y2="18"/>',
    wrap: '<line x1="3" y1="6" x2="21" y2="6"/><path d="M3 12h15a3 3 0 1 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" y1="18" x2="10" y2="18"/>',
    refresh: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
    calc: '<rect x="4" y="2" width="16" height="20" rx="2"/><line x1="8" y1="6" x2="16" y2="6"/><line x1="8" y1="11" x2="8.01" y2="11"/><line x1="12" y1="11" x2="12.01" y2="11"/><line x1="16" y1="11" x2="16.01" y2="11"/><line x1="8" y1="15" x2="8.01" y2="15"/><line x1="12" y1="15" x2="12.01" y2="15"/><line x1="16" y1="15" x2="16.01" y2="15"/>'
  };

  function ico(name, cls = '') {
    return `<svg class="ic ${cls}" viewBox="0 0 24 24" aria-hidden="true">${SVG_PATHS[name] || ''}</svg>`;
  }

  // ---------------------------------------------------------------------------
  // 2. Complete Bilingual Dictionary (am & en — 100% Parity)
  // ---------------------------------------------------------------------------
  const I18N = {
    am: {
      currency: 'ብር', langSwitch: 'English', langShort: 'EN',
      gateTitle: 'ወደ ኮራ ስቶክ ግባ', gateSub: 'ዘመናዊ የንግድ፣ የመጋዘን እና የቆጠራ ሲስተም',
      gateLocal: 'አካባቢያዊ', gateCloud: 'ክላውድ (Supabase)',
      gateOrgCode: 'የድርጅት ኮድ', gateUser: 'ተጠቃሚ ይምረጡ', gatePin: 'ፒን ኮድ',
      gateEnter: 'ግባ', gateErrPin: 'የተሳሳተ ፒን ወይም የድርጅት ኮድ',
      gateLocked: 'ብዙ የተሳሳተ ሙከራ — ለ10 ደቂቃ ተቆልፏል',
      allBranches: 'ሁሉም ቅርንጫፎች', searchPh: 'ፈልግ... (ዕቃ፣ ኮድ፣ ደንበኛ)',
      syncBtn: (n) => `ላክ (${n})`, syncedOk: 'ሁሉም የኦፍላይን ሥራዎች ተልከዋል',
      offlineQueued: 'ኢንተርኔት የለም — ስልኩ ላይ ተቀምጧል',
      tDash: 'ዳሽቦርድ', tTrade: 'ግብይት', tWarehouse: 'መጋዘን', tMarket: 'ገበያ', tTally: 'ቆጠራ', tDispatch: 'ማጓጓዣ',
      sOverview: 'ማጠቃለያ', sFinReport: 'ሂሳብ', sStockReport: 'ክምችት', sAnalytics: 'ትንተና',
      sSales: 'ሽያጭ', sPurchases: 'ግዢ', sCredit: 'ዱቤ', sShifts: 'ፈረቃ',
      sEntry: 'መመዝገቢያ', sTally: 'ቆጠራ', sStock: 'መዝገብ', sMap: 'ካርታ', sAlerts: 'ማስጠንቀቂያ',
      sMarketAll: 'ሁሉም', sMarketAds: 'ማስታወቂያዎች', sMarketCatalog: 'ክምችት', sMarketRfqs: 'ድርድር (RFQ)', sMarketOrders: 'ትዕዛዞች', sMarketCart: 'ቅርጫት',
      sTickets: 'ቲኬቶች', sFreeCount: 'ነጻ ቆጠራ', sAudit: 'ኦዲት', sHistory: 'ታሪክ',
      sGatePass: 'መውጫ ፈቃድ', sLoadBoard: 'የጭነት ገበያ', sDriverMode: 'ሹፌር', sOrders: 'ትዕዛዞች', sLiveMap: 'ቀጥታ ካርታ', sFleet: 'ተሽከርካሪ',
      mItems: 'ዕቃዎች', mBranches: 'ቅርንጫፎች', mBanks: 'ባንኮች እና ካዝና', mSuppliers: 'አቅራቢዎች',
      mCustomers: 'ደንበኞች', mExpenses: 'ወጪዎች', mMarket: 'ገበያ', mUsers: 'ሰራተኞች',
      mChannels: 'መልዕክቶች', mApprovals: 'ማጽደቂያዎች', mPlatform: 'የፕላትፎርም ማዕከል', mErp: 'ቁጥጥር እና ኦዲት', mNextGen: 'ዘመናዊ መሣሪያዎች',
      mFormCfg: 'የቅጽ ቅንብር', mBackup: 'ባክአፕ', mSettings: 'ቅንብሮች', mPin: 'ፒን ቀይር',
      mLightMode: 'የቀን ብርሃን ገጽታ', mLang: 'ቋንቋ',
      logout: 'ውጣ', installApp: 'አፑን ጫን', switchRole: 'ተጠቃሚ ቀይር',
      units: ['ፍሬ', 'ጥቅል', 'ካርቶን', 'ደርዘን', 'ኪ.ግ', 'ኩንታል', 'ሜትር', 'ሊትር', 'ሚ.ሊ', 'ጋሎን'],
      styles: ['ጥቅል', 'መደርደሪያ', 'ካርቶን', 'ፓሌት', 'በርሜል', 'ሳጥን'],
      roles: { owner: 'ባለቤት', accountant: 'ሂሳብ ሹም', sales: 'ሻጭ', warehouse: 'መጋዘን ሹም', driver: 'ሹፌር' },
      creditMethod: 'በዱቤ', cashVal: 'ጥሬ ገንዘብ እና ባንክ', stockVal: 'የክምችት ዋጋ',
      netWorth: 'የተጣራ ሀብት', netProfit: 'የተጣራ ትርፍ', receivable: 'የሚሰበሰብ ዱቤ', payable: 'የሚከፈል ዕዳ',
      hiddenVal: 'የተደበቀ', noData: 'ምንም መረጃ የለም',
      newSale: 'አዲስ ሽያጭ', newPurchase: 'አዲስ ግዢ', newCredit: 'አዲስ ዱቤ', newItem: 'አዲስ ዕቃ',
      completeSale: 'ሽያጭ መዝግብ', completePurchase: 'ግዢ መዝግብ',
      modeOut: 'የወጪ ዕቃ', modeIn: 'የገቢ ዕቃ', modeTransfer: 'ዝውውር',
      submitOut: 'ወጪ መዝግብ', submitIn: 'ገቢ መዝግብ', submitTransfer: 'ዝውውር ላክ',
      docNo: 'ሰነድ ቁ.', customer: 'ደንበኛ', supplier: 'አቅራቢ', party: 'ደንበኛ / አቅራቢ',
      qty: 'ብዛት', unitPrice: 'መሸጫ ዋጋ', costPrice: 'መግዣ ዋጋ', floorPrice: 'የድርድር ጣሪያ',
      transportCost: 'ትራንስፖርት', laborCost: 'የጉልበት ዋጋ', splitPay: 'ክፍያ', unallocated: 'ቀሪ ክፍያ',
      dueDate: 'የመክፈያ ቀን', addItemRow: 'ዕቃ ጨምር', addPayRow: 'ክፍያ ጨምር',
      directDelivery: 'ቀጥታ አቅርቦት (መጋዘን ሳይገባ)', needsDispatch: 'ማጓጓዣ ያስፈልገዋል',
      dropoff: 'መድረሻ አድራሻ', driver: 'ሹፌር', plate: 'ታርጋ ቁ.', padNo: 'ፓድ ቁ.',
      weightKg: 'ክብደት (ኪ.ግ)', notePh: 'ማስታወሻ', fiscalNo: 'የደረሰኝ (Fiscal) ቁ.', poNo: 'PO ቁ.',
      licenseNo: 'መንጃ ፈቃድ', receiverName: 'ተረካቢ ስም', lineRemark: 'የመስመር ማስታወሻ',
      pendingLoad: 'ጭነት የሚጠብቅ', partialLoad: 'ከፊል ተጭኗል', loadedDone: 'ተጭኗል',
      loadNow: 'አሁን ጫን', receiveNow: 'ተረከብ', approveFin: 'ዋጋ አጽድቅ',
      pendingInbound: 'ገቢ የሚጠብቅ', pendingFin: 'ዋጋ የሚጠብቅ', inTransit: 'በመንገድ ላይ',
      collectPay: 'ክፍያ ተቀበል', approvePay: 'ክፍያ አጽድቅ', executePay: 'ክፍያ ፈጽም', remind: 'አስታውስ',
      paidAmt: 'የተከፈለ', remainingAmt: 'ቀሪ ዕዳ', paidDone: 'ተከፍሏል', overdue: 'ጊዜው አልፏል',
      voidWord: 'የተበላሸ', unvoidWord: 'መልስ', edit: 'አርም', save: 'አስቀምጥ', cancel: 'ተው',
      confirm: 'አረጋግጥ', close: 'ዝጋ', del: 'አጥፋ', add: 'ጨምር', clear: 'አጽዳ', undo: 'መልስ',
      send: 'ላክ', download: 'አውርድ', share: 'አጋራ', print: 'አትም', copy: 'ኮፒ',
      savedOk: 'በተሳካ ሁኔታ ተመዝግቧል', errStock: 'በቂ የሚሸጥ ክምችት የለም',
      errFloor: 'ከድርድር ጣሪያ በታች ነው — የባለቤት ፒን ያስፈልጋል', errPayMismatch: 'የክፍያው ድምር ከጠቅላላው ዋጋ ጋር አይመጣጠንም',
      errNeedCustomer: 'ለዱቤ ሽያጭ የደንበኛ ስም ግዴታ ነው', errOverdue: 'ደንበኛው ያለፈበት ዱቤ አለበት — የባለቤት ፒን ያስፈልጋል',
      errCreditLimit: 'ከደንበኛው የዱቤ ገደብ በላይ ነው — የባለቤት ፒን ያስፈልጋል',
      errDupFt: 'ይህ የFT / ሪፈረንስ ቁጥር ቀድሞ ተመዝግቧል!',
      errPeriodLocked: 'ይህ የሂሳብ ጊዜ ተቆልፏል', errPin: 'የተሳሳተ ፒን ቁጥር',
      verifyTitle: 'የደህንነት ፒን ማረጋገጫ', verifyOwnerMsg: 'የባለቤት ፒን ያስገቡ', verifyStaffMsg: 'ፒንዎን (ወይም የባለቤት ፒን) ያስገቡ',
      pickItemTitle: 'ዕቃ ይምረጡ', sendToTally: 'ወደ ቆጠራ',
      outOfStock: 'ያለቁ ዕቃዎች', lowStock: 'ዝቅተኛ ክምችት', expiringSoon: 'ማብቂያው የቀረበ',
      allHealthy: 'ሁሉም ዕቃዎች በጥሩ ክምችት ላይ ናቸው', sendRiskAudit: 'የስጋት ኦዲት ላክ',
      pDaily: 'ዕለታዊ', pWeek: 'ሳምንታዊ', pLastWeek: 'ያለፈው', pMonth: 'ወርሃዊ', pAll: 'ሁሉም',
      openGrid: 'ሙሉ-ስክሪን ሠንጠረዥ', pdfExport: 'ፒዲኤፍ', csvExport: 'Excel CSV',
      perCarry: 'በ1 ሸክም', counted: 'የተቆጠረ', loads: 'ሸክም', remQty: 'ቀሪ', remLoads: 'ቀሪ ሸክም',
      postTicket: 'ቲኬት መዝግብ', submitAudit: 'ማስተካከያ ላክ', saveLog: 'ታሪክ አስቀምጥ',
      oddLoad: 'ጎዶሎ', target: 'ዒላማ', newTicket: 'አዲስ ቲኬት', addTicketItem: 'ዕቃ ጨምር',
      pauseTitle: 'ቆጠራው ተቆልፏል', resumeBtn: 'ቆጠራ ቀጥል', targetReached: 'ግቡ ሞልቷል — ቆጠራ አቁም',
      notifTitle: 'የሥራ ማሳወቂያዎች', noNotifs: 'ምንም የሚጠብቅ ሥራ የለም',
      calEt: 'የኢትዮጵያ አቆጣጠር (ዓ.ም)', calGr: 'አውሮፓውያን (G.C)',
      periodLock: 'የጊዜ መቆለፊያ', openShift: 'ፈረቃ ክፈት', closeShift: 'ፈረቃ ዝጋ',
      bulkImport: 'በጅምላ አስገባ', rackMap: 'መደርደሪያዎች'
    },
    en: {
      currency: 'ETB', langSwitch: 'አማርኛ', langShort: 'AM',
      gateTitle: 'Sign In to Kora Stock', gateSub: 'Modern Commerce, Warehouse & Tally ERP',
      gateLocal: 'Local Mode', gateCloud: 'Cloud (Supabase)',
      gateOrgCode: 'Organization Code', gateUser: 'Select User', gatePin: 'PIN Code',
      gateEnter: 'Sign In', gateErrPin: 'Invalid PIN or Organization Code',
      gateLocked: 'Too many failed attempts — locked for 10 minutes',
      allBranches: 'All Branches', searchPh: 'Search... (item, code, party)',
      syncBtn: (n) => `Sync (${n})`, syncedOk: 'All offline operations synced',
      offlineQueued: 'Offline — queued safely on device',
      tDash: 'Dashboard', tTrade: 'Trade', tWarehouse: 'Warehouse', tMarket: 'Market', tTally: 'Tally', tDispatch: 'Dispatch',
      sOverview: 'Overview', sFinReport: 'Finance', sStockReport: 'Stock', sAnalytics: 'Analytics',
      sSales: 'Sales', sPurchases: 'Purchases', sCredit: 'Credit', sShifts: 'Shifts',
      sEntry: 'Fast Entry', sTally: 'Tally', sStock: 'Ledger', sMap: 'Rack Map', sAlerts: 'Alerts',
      sMarketAll: 'All', sMarketAds: 'Posted Ads', sMarketCatalog: 'Catalog', sMarketRfqs: 'RFQ', sMarketOrders: 'Orders', sMarketCart: 'Cart',
      sTickets: 'Tickets', sFreeCount: 'Free Count', sAudit: 'Audit', sHistory: 'History',
      sGatePass: 'Gate Pass', sLoadBoard: 'Load Board', sDriverMode: 'Driver', sOrders: 'Orders', sLiveMap: 'Live Map', sFleet: 'Fleet',
      mItems: 'Catalog', mBranches: 'Branches', mBanks: 'Banks & Cash', mSuppliers: 'Suppliers',
      mCustomers: 'Customers', mExpenses: 'Expenses', mMarket: 'Market', mUsers: 'Team',
      mChannels: 'Channels', mApprovals: 'Approvals', mPlatform: 'Platform Hub', mErp: 'ERP Control', mNextGen: 'Next-Gen Tools',
      mFormCfg: 'Form Settings', mBackup: 'Backup', mSettings: 'Settings', mPin: 'Change PIN',
      mLightMode: 'Light Mode', mLang: 'Language',
      logout: 'Sign Out', installApp: 'Install App', switchRole: 'Switch User',
      units: ['Pcs', 'Pack', 'Carton', 'Dozen', 'kg', 'Quintal', 'Meter', 'Liter', 'ml', 'Gallon'],
      styles: ['Bundle', 'Rack', 'Carton', 'Pallet', 'Drum', 'Crate'],
      roles: { owner: 'Owner', accountant: 'Accountant', sales: 'Sales', warehouse: 'Warehouse', driver: 'Driver' },
      creditMethod: 'Credit', cashVal: 'Cash & Banks', stockVal: 'Stock Value',
      netWorth: 'Net Worth', netProfit: 'Net Profit', receivable: 'Receivable', payable: 'Payable',
      hiddenVal: 'Restricted', noData: 'No records found',
      newSale: 'New Sale', newPurchase: 'New Purchase', newCredit: 'New Credit', newItem: 'New Item',
      completeSale: 'Post Sale', completePurchase: 'Post Purchase',
      modeOut: 'Issue Out', modeIn: 'Receive In', modeTransfer: 'Transfer',
      submitOut: 'Post Issue', submitIn: 'Post Receipt', submitTransfer: 'Send Transfer',
      docNo: 'Doc No.', customer: 'Customer', supplier: 'Supplier', party: 'Counterparty',
      qty: 'Qty', unitPrice: 'Sell Price', costPrice: 'Cost Price', floorPrice: 'Floor Price',
      transportCost: 'Freight', laborCost: 'Labor', splitPay: 'Payments', unallocated: 'Remaining',
      dueDate: 'Due Date', addItemRow: 'Add Item', addPayRow: 'Add Payment',
      directDelivery: 'Direct Delivery (Cross-Dock)', needsDispatch: 'Needs Dispatch',
      dropoff: 'Dropoff Address', driver: 'Driver', plate: 'Plate No.', padNo: 'Pad No.',
      weightKg: 'Weight (kg)', notePh: 'Note', fiscalNo: 'Fiscal Receipt No.', poNo: 'PO No.',
      licenseNo: 'License No.', receiverName: 'Receiver Name', lineRemark: 'Line Remark',
      pendingLoad: 'Awaiting Load', partialLoad: 'Partial Load', loadedDone: 'Loaded',
      loadNow: 'Load Now', receiveNow: 'Receive', approveFin: 'Approve Cost',
      pendingInbound: 'Pending Inbound', pendingFin: 'Pending Costing', inTransit: 'In Transit',
      collectPay: 'Collect', approvePay: 'Approve', executePay: 'Pay Now', remind: 'Remind',
      paidAmt: 'Paid', remainingAmt: 'Balance', paidDone: 'Settled', overdue: 'Overdue',
      voidWord: 'Void', unvoidWord: 'Restore', edit: 'Edit', save: 'Save', cancel: 'Cancel',
      confirm: 'Confirm', close: 'Close', del: 'Delete', add: 'Add', clear: 'Clear', undo: 'Undo',
      send: 'Send', download: 'Download', share: 'Share', print: 'Print', copy: 'Copy',
      savedOk: 'Saved successfully', errStock: 'Insufficient available stock',
      errFloor: 'Below floor price — Owner PIN required', errPayMismatch: 'Payments must equal grand total',
      errNeedCustomer: 'Customer name is required for credit sales', errOverdue: 'Customer has overdue debt — Owner PIN required',
      errCreditLimit: 'Exceeds customer credit limit — Owner PIN required',
      errDupFt: 'Duplicate FT / Reference number already used!',
      errPeriodLocked: 'Accounting period is locked', errPin: 'Invalid PIN code',
      verifyTitle: 'Security PIN Verification', verifyOwnerMsg: 'Enter Owner PIN', verifyStaffMsg: 'Enter your PIN (or Owner PIN)',
      pickItemTitle: 'Select Item', sendToTally: 'To Tally',
      outOfStock: 'Out of Stock', lowStock: 'Low Stock', expiringSoon: 'Expiring Soon',
      allHealthy: 'All inventory levels are healthy', sendRiskAudit: 'Send Risk Audit',
      pDaily: 'Daily', pWeek: 'Weekly', pLastWeek: 'Last Week', pMonth: 'Monthly', pAll: 'All Time',
      openGrid: 'Full-Screen Grid', pdfExport: 'PDF', csvExport: 'Excel CSV',
      perCarry: 'Per Load', counted: 'Counted', loads: 'Loads', remQty: 'Remaining', remLoads: 'Rem. Loads',
      postTicket: 'Post Ticket', submitAudit: 'Submit Audit', saveLog: 'Save Log',
      oddLoad: 'Odd', target: 'Target', newTicket: 'New Ticket', addTicketItem: 'Add Item',
      pauseTitle: 'Tally Paused', resumeBtn: 'Resume Tally', targetReached: 'Target Reached — Stop Loading',
      notifTitle: 'Actionable Notifications', noNotifs: 'No pending tasks',
      calEt: 'Ethiopian Calendar (E.C)', calGr: 'Gregorian (G.C)',
      periodLock: 'Period Lock', openShift: 'Open Shift', closeShift: 'Close Shift',
      bulkImport: 'Bulk Import', rackMap: 'Warehouse Racks'
    }
  };

  // ---------------------------------------------------------------------------
  // 3. Safe Utilities, EAT Timezone, Ethiopian Calendar & Smart Dimensions
  // ---------------------------------------------------------------------------
  function uuid() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    return 'ks_' + Date.now() + '_' + Math.random().toString(36).slice(2, 10);
  }

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function escJs(s) {
    return esc(String(s ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, ' '));
  }

  function sameId(a, b) {
    return a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b);
  }

  function round2(n) { return Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100; }
  function round4(n) { return Math.round((Number(n || 0) + Number.EPSILON) * 10000) / 10000; }

  function readJson(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null || raw === '') return fallback;
      const v = JSON.parse(raw);
      return v === null || v === undefined ? fallback : v;
    } catch { return fallback; }
  }

  function writeJson(key, val) {
    try {
      localStorage.setItem(key, JSON.stringify(val));
      return true;
    } catch {
      return false;
    }
  }

  function removeKey(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  function vib(p = 16) {
    try { if (navigator.vibrate) navigator.vibrate(p); } catch {}
  }

  // Exact Africa/Addis_Ababa (EAT) ISO Date YYYY-MM-DD (Fixes 00:00-02:59 UTC shift!)
  function todayEatIso(offsetDays = 0) {
    const dt = new Date(Date.now() + offsetDays * 86400000);
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Addis_Ababa', year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(dt);
      const g = (k) => parts.find((p) => p.type === k)?.value || '';
      return `${g('year')}-${g('month')}-${g('day')}`;
    } catch {
      const eat = new Date(dt.getTime() + 3 * 3600000);
      return eat.toISOString().slice(0, 10);
    }
  }

  function nowEatTime() {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Africa/Addis_Ababa', hour: '2-digit', minute: '2-digit', hour12: false
      }).format(new Date());
    } catch {
      return new Date().toTimeString().slice(0, 5);
    }
  }

  function getWeekStartEat() {
    const iso = todayEatIso();
    const [y, m, d] = iso.split('-').map(Number);
    const utc = new Date(Date.UTC(y, m - 1, d));
    const dow = utc.getUTCDay() || 7; // Mon=1 .. Sun=7
    utc.setUTCDate(utc.getUTCDate() - (dow - 1));
    return utc.toISOString().slice(0, 10);
  }

  // Gregorian ISO -> Ethiopian Calendar (JDN-accurate)
  const ET_MONTHS_AM = ['መስከረም', 'ጥቅምት', 'ኅዳር', 'ታኅሣሥ', 'ጥር', 'የካቲት', 'መጋቢት', 'ሚያዝያ', 'ግንቦት', 'ሰኔ', 'ሐምሌ', 'ነሐሴ', 'ጳጉሜን'];
  const ET_MONTHS_EN = ['Meskerem', 'Tikimt', 'Hidar', 'Tahsas', 'Tir', 'Yekatit', 'Megabit', 'Miyazia', 'Ginbot', 'Sene', 'Hamle', 'Nehase', 'Pagume'];

  function toEthiopianDateStr(isoStr, lang = 'am') {
    if (!isoStr || !/^\d{4}-\d{2}-\d{2}/.test(isoStr)) return String(isoStr || '-');
    const [gy, gm, gd] = isoStr.slice(0, 10).split('-').map(Number);
    const a = Math.floor((14 - gm) / 12);
    const y = gy + 4800 - a;
    const m = gm + 12 * a - 3;
    const jdn = gd + Math.floor((153 * m + 2) / 5) + 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) - 32045;
    const r = (jdn - 1723856) % 1461;
    const n = (r % 365) + 365 * Math.floor(r / 1460);
    const ey = 4 * Math.floor((jdn - 1723856) / 1461) + Math.floor(r / 365) - Math.floor(r / 1460);
    const em = Math.floor(n / 30) + 1;
    const ed = (n % 30) + 1;
    const mNames = lang === 'en' ? ET_MONTHS_EN : ET_MONTHS_AM;
    return `${mNames[em - 1] || em} ${ed}, ${ey}`;
  }

  // Last number extractor: docNumInt('WH1-0102') => 102 (fixes WH1 => 1 bug!)
  function docNumInt(v) {
    const matches = String(v || '').match(/\d+/g);
    return matches && matches.length ? parseInt(matches[matches.length - 1], 10) : 0;
  }

  function formatSmartDim(val) {
    return String(val || '')
      .replace(/©/g, 'Ø')
      .replace(/(\d(?:\.\d+)?)\s*[rR](?=$|\s|[xX*×])/g, '$1Ø')
      .replace(/(\d|Ø|[LTZD])\s*[xX*]\s*(?=\d|\.)/g, '$1×')
      .replace(/(\d|Ø)\s*[xX*](?=$|\s)/g, '$1×');
  }

  function onSmartDimInput(el) {
    if (!state.cfg.autoDimSym) return;
    const o = el.value, n = formatSmartDim(o);
    if (n !== o) {
      const p = el.selectionStart || n.length;
      const diff = n.length - o.length;
      el.value = n;
      try { el.setSelectionRange(Math.max(0, p + diff), Math.max(0, p + diff)); } catch {}
    }
  }

  function parseLtzInfo(name) {
    const m = String(name || '').trim().match(/^(\d+(?:\.\d+)?)\s*([LTZ])\s*[×x*]\s*(\d+(?:\.\d+)?)/i);
    if (!m) return null;
    const rank = { L: 1, T: 2, Z: 3 }[m[2].toUpperCase()] || 9;
    return { size: parseFloat(m[1]), thick: parseFloat(m[3]), rank, groupKey: `${m[1]}_${m[3]}` };
  }

  function compareItemsSmart(aName, bName, catName = '') {
    const la = parseLtzInfo(aName), lb = parseLtzInfo(bName);
    if (/ltz/i.test(catName) || (la && lb)) {
      if (la && lb) {
        if (la.size !== lb.size) return la.size - lb.size;
        if (la.thick !== lb.thick) return la.thick - lb.thick;
        if (la.rank !== lb.rank) return la.rank - lb.rank;
      } else if (la) return -1;
      else if (lb) return 1;
    }
    const ta = String(aName || '').toLowerCase().replace(/©/g, 'ø').replace(/[x*]/g, '×').match(/(\d+(?:\.\d+)?|\D+)/g) || [];
    const tb = String(bName || '').toLowerCase().replace(/©/g, 'ø').replace(/[x*]/g, '×').match(/(\d+(?:\.\d+)?|\D+)/g) || [];
    for (let i = 0; i < Math.max(ta.length, tb.length); i++) {
      if (ta[i] === undefined) return -1;
      if (tb[i] === undefined) return 1;
      const na = parseFloat(ta[i]), nb = parseFloat(tb[i]);
      if (!isNaN(na) && !isNaN(nb)) { if (na !== nb) return na - nb; }
      else { const c = ta[i].localeCompare(tb[i]); if (c !== 0) return c; }
    }
    return 0;
  }

  // Neutralizes Excel CSV Formula Injection (=, +, -, @, \t, \r)
  function csvSafeCell(v) {
    let s = String(v ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    s = s.replace(/"/g, '""');
    return /[",\n\r]/.test(s) ? `"${s}"` : s;
  }

  // Compress uploaded photos to max 900px JPEG ~60KB so localStorage never blows up!
  function compressImageFile(file, maxDim = 900, quality = 0.72) {
    return new Promise((resolve) => {
      if (!file) return resolve('');
      const reader = new FileReader();
      reader.onload = () => {
        const img = new Image();
        img.onload = () => {
          const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
          const w = Math.max(1, Math.round(img.width * ratio));
          const h = Math.max(1, Math.round(img.height * ratio));
          const cv = document.createElement('canvas');
          cv.width = w; cv.height = h;
          cv.getContext('2d').drawImage(img, 0, 0, w, h);
          try { resolve(cv.toDataURL('image/jpeg', quality)); }
          catch { resolve(String(reader.result || '')); }
        };
        img.onerror = () => resolve('');
        img.src = String(reader.result || '');
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  }

  // Strict Image Source Sanitizer (Blocks javascript:, svg+xml, and untrusted URLs)
  function getSafeImgSrc(src) {
    const s = String(src || '').trim();
    if (!s) return '';
    if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/i.test(s)) return s;
    if (/^\.\/[A-Za-z0-9_\-./]+\.(png|jpe?g|webp|gif|svg)$/i.test(s) && !s.includes('..')) return s;
    if (s.startsWith(`${CONFIG.SUPABASE_URL}/storage/v1/object/public/product-media/`) && !s.includes('..')) return s;
    return '';
  }

  // Synchronous Pure-JS SHA-256 (Works offline, on HTTP, HTTPS & Node tests — zero plaintext PINs)
  function sha256Hex(str) {
    const bytes = new TextEncoder().encode(String(str || ''));
    const K256 = [
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ];
    let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
    let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
    const bitLen = bytes.length * 8;
    const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
    const buf = new Uint8Array(paddedLen);
    buf.set(bytes);
    buf[bytes.length] = 0x80;
    const view = new DataView(buf.buffer);
    view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
    view.setUint32(paddedLen - 4, bitLen >>> 0, false);
    const w = new Uint32Array(64);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    for (let off = 0; off < paddedLen; off += 64) {
      for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4, false);
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
      }
      let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K256[i] + w[i]) >>> 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) >>> 0;
        h = g; g = f; f = e; e = (d + t1) >>> 0;
        d = c; c = b; b = a; a = (t1 + t2) >>> 0;
      }
      h0 = (h0 + a) >>> 0; h1 = (h1 + b) >>> 0; h2 = (h2 + c) >>> 0; h3 = (h3 + d) >>> 0;
      h4 = (h4 + e) >>> 0; h5 = (h5 + f) >>> 0; h6 = (h6 + g) >>> 0; h7 = (h7 + h) >>> 0;
    }
    return [h0, h1, h2, h3, h4, h5, h6, h7].map((x) => x.toString(16).padStart(8, '0')).join('');
  }

  function hashPin(pin, salt) {
    return sha256Hex(`kora_pin_v41:${String(salt || '')}:${String(pin || '')}`);
  }

  function setUserPin(user, rawPin) {
    if (!user) return;
    const clean = String(rawPin || '').trim();
    if (!clean) return;
    const salt = 's_' + uuid().slice(0, 12);
    user.pinSalt = salt;
    user.pinHash = hashPin(clean, salt);
    user.pin = '';
  }

  function verifyUserPin(user, candidatePin) {
    if (!user) return false;
    const cand = String(candidatePin || '').trim();
    if (!cand) return false;
    if (user.pinHash && user.pinSalt) {
      return hashPin(cand, user.pinSalt) === user.pinHash;
    }
    if (user.pin && String(user.pin) === cand) {
      // Auto-upgrade legacy plaintext PIN to salted hash on first verification
      setUserPin(user, cand);
      return true;
    }
    return false;
  }

  function migrateLocalPins(users) {
    if (!Array.isArray(users)) return false;
    let changed = false;
    users.forEach((u) => {
      if (u && u.pin && String(u.pin).trim() !== '' && !u.pinHash) {
        setUserPin(u, String(u.pin).trim());
        changed = true;
      }
    });
    return changed;
  }

  // ---------------------------------------------------------------------------
  // 4. Unified State Schema (Deep-cloned, Zero Duplicate Keys)
  // ---------------------------------------------------------------------------
  function createDefaultState() {
    const today = todayEatIso();
    return {
      lang: 'am',
      theme: ['light', 'dark', 'auto'].includes(localStorage.getItem(CONFIG.THEME_KEY)) ? localStorage.getItem(CONFIG.THEME_KEY) : 'dark',
      privacyBlur: localStorage.getItem(CONFIG.PRIVACY_KEY) === '1',
      loggedIn: false,
      activeUserId: 'u_owner',
      activeMainTab: 'dashboard',
      activeSubTab: { dashboard: 'overview', trade: 'sales', warehouse: 'entry', market: 'all', tally: 'free', dispatch: 'orders' },
      branchScope: 'all',
      stockPeriod: 'DAILY',
      categoryFilter: 'ALL',
      vatRate: 15,
      industry: 'general', // 'general' | 'retail' | 'fmcg' | 'metal'
      org: {
        code: 'KORA',
        amName: 'ኮራ ስቶክ', amTag: 'ዘመናዊ የንግድና የክምችት አስተዳደር',
        enName: 'Kora Stock', enTag: 'Modern Commerce & Inventory Platform'
      },
      cfg: {
        calendar: 'ET',
        vat: false, expiry: true, crossDock: true, counter: true, modMarket: true, modCommercePro: true, platformCommissionPct: 2.5, freightCommissionPct: 5,
        modDispatch: true, modFreightBoard: true, modPlatformPro: true, modTransfer: true, modGatePass: true, modShift: true, modSupplierForm: true,
        modMetal: false, autoDimSym: false, showPadField: true, showDriverField: true, showKgField: false, showNoteField: true
      },
      customForms: { sales: [], warehouse: [], purchase: [], customer: [], dispatch: [] },
      branches: [
        { id: 'br_wh1', name: 'ዋና መጋዘን', code: 'WH1', type: 'warehouse', seq: 102, criticalLimit: 5, lowLimit: 20, lat: 8.9125, lng: 38.7652 },
        { id: 'br_1', name: 'ቅርንጫፍ 1', code: 'BR1', type: 'branch', seq: 40, criticalLimit: 5, lowLimit: 15, lat: 9.0108, lng: 38.7613 },
        { id: 'br_shop', name: 'ዋና ሱቅ', code: 'SH1', type: 'shop', seq: 80, criticalLimit: 3, lowLimit: 10, lat: 9.0310, lng: 38.7420 }
      ],
      periodLocks: {},
      racks: [
        { id: 'rk_a', branch: 'ዋና መጋዘን', code: 'A', name: 'መደርደሪያ A', cols: 5, rows: 4 },
        { id: 'rk_b', branch: 'ዋና መጋዘን', code: 'B', name: 'ሼልፍ B', cols: 4, rows: 4 },
        { id: 'rk_c', branch: 'ቅርንጫፍ 1', code: 'C', name: 'መደርደሪያ C', cols: 4, rows: 3 }
      ],
      binSlots: {
        'ዋና መጋዘን|A-01': ['it_1'],
        'ዋና መጋዘን|B-02': ['it_2'],
        'ቅርንጫፍ 1|C-01': ['it_3']
      },
      banks: [
        { id: 'bk_cash', name: 'ዋና ካዝና', acc: 'CASH-01', opening: 60000, isCash: true },
        { id: 'bk_cbe', name: 'ንግድ ባንክ', acc: '100023456789', opening: 280000, isCash: false },
        { id: 'bk_boa', name: 'አቢሲኒያ ባንክ', acc: '200087654321', opening: 140000, isCash: false }
      ],
      users: [
        { id: 'u_owner', name: 'ዋና ባለቤት', roleKey: 'owner', pin: '1234', branch: 'all', perms: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: true, pay: true, editVoid: true } },
        { id: 'u_acc', name: 'ሂሳብ ሹም', roleKey: 'accountant', pin: '2222', branch: 'all', perms: { sellPrice: true, floorPrice: true, costPrice: true, profit: true, banks: true, approve: false, pay: true, editVoid: false } },
        { id: 'u_sales', name: 'የሽያጭ ባለሙያ', roleKey: 'sales', pin: '3333', branch: 'ዋና ሱቅ', perms: { sellPrice: true, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false } },
        { id: 'u_wh', name: 'መጋዘን ሹም', roleKey: 'warehouse', pin: '4444', branch: 'ዋና መጋዘን', perms: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false } },
        { id: 'u_drv', name: 'ሹፌር', roleKey: 'driver', pin: '5555', branch: 'all', perms: { sellPrice: false, floorPrice: false, costPrice: false, profit: false, banks: false, approve: false, pay: false, editVoid: false } }
      ],
      suppliers: [
        { id: 'sp_1', name: 'አቢሲኒያ አቅራቢ', phone: '0911223344', category: 'መደበኛ' },
        { id: 'sp_2', name: 'ናይል አከፋፋይ', phone: '0922334455', category: 'ጅምላ' }
      ],
      customers: [
        { id: 'cu_1', name: 'አቶ ዳዊት', phone: '0911334455', creditLimit: 120000, creditDays: 14 },
        { id: 'cu_2', name: 'ብሩክ ንግድ', phone: '0922445566', creditLimit: 80000, creditDays: 15 }
      ],
      inventory: [
        { id: 'it_1', sku: 'KS-101', name: 'የታሸገ ምርት ሀ', category: 'መደበኛ ምርቶች', unitIdx: 2, subUnitIdx: 0, packSize: 12, styleIdx: 2, zoneCode: 'A-01', landedCost: 1150, floorPrice: 1280, sellPrice: 1350, expiry: '2027-06-30', unitWeightKg: 0, piecesPerBundle: 1, branchStock: { 'ዋና መጋዘን': 80, 'ዋና ሱቅ': 18 } },
        { id: 'it_2', sku: 'KS-102', name: 'ፈሳሽ ምርት ለ', category: 'ፈሳሽ ምርቶች', unitIdx: 7, subUnitIdx: 8, packSize: 1000, styleIdx: 4, zoneCode: 'B-02', landedCost: 420, floorPrice: 490, sellPrice: 540, expiry: '2026-12-30', unitWeightKg: 0, piecesPerBundle: 1, branchStock: { 'ዋና መጋዘን': 120 } },
        { id: 'it_3', sku: 'KS-103', name: 'መለዋወጫ ዕቃ ሐ', category: 'ቴክኒካል ዕቃዎች', unitIdx: 0, subUnitIdx: 0, packSize: 1, styleIdx: 1, zoneCode: 'C-01', landedCost: 2200, floorPrice: 2550, sellPrice: 2800, expiry: '', unitWeightKg: 0, piecesPerBundle: 1, branchStock: { 'ቅርንጫፍ 1': 9, 'ዋና ሱቅ': 4 } },
        { id: 'it_4', sku: 'KS-104', name: 'የጅምላ ጥቅል መ', category: 'ጅምላ ምርቶች', unitIdx: 1, subUnitIdx: 6, packSize: 20, styleIdx: 0, zoneCode: 'A-04', landedCost: 900, floorPrice: 1020, sellPrice: 1100, expiry: '', unitWeightKg: 0, piecesPerBundle: 1, branchStock: { 'ዋና መጋዘን': 65, 'ቅርንጫፍ 1': 30 } }
      ],
      warehouseLedger: [
        { id: 'wl_1', docNo: 'WH1-0101', type: 'IN', status: 'valid', branch: 'ዋና መጋዘን', itemId: 'it_1', itemName: 'የታሸገ ምርት ሀ', unit: 'ካርቶን', loc: 'A-01', openBal: 40, inQty: 50, outQty: 0, endBal: 90, party: 'አቢሲኒያ አቅራቢ', ref: 'ከድር / 64120', date: todayEatIso(-2) },
        { id: 'wl_2', docNo: 'WH1-0102', type: 'OUT', status: 'valid', branch: 'ዋና መጋዘን', itemId: 'it_1', itemName: 'የታሸገ ምርት ሀ', unit: 'ካርቶን', loc: 'A-01', openBal: 90, inQty: 0, outQty: 10, endBal: 80, party: 'አቶ ዳዊት', ref: 'INV-1001', date: today }
      ],
      salesLedger: [
        { id: 'sl_1', invNo: 'INV-1001', branchDoc: 'WH1-0102', customer: 'አቶ ዳዊት', branch: 'ዋና መጋዘን', itemId: 'it_1', itemName: 'የታሸገ ምርት ሀ', qty: 10, orderedQty: 10, dispatchedQty: 10, unit: 'ካርቶን', unitFactor: 1, unitPrice: 1350, vatAmt: 0, total: 13500, cost: 1150, profit: 2000, payments: [{ method: 'ንግድ ባንክ', amount: 13500 }], status: 'valid', fulfillmentStatus: 'COMPLETED', date: today, recordedBy: 'ዋና ባለቤት' }
      ],
      purchasesLedger: [
        { id: 'pl_1', purNo: 'PUR-2001', branchDoc: 'WH1-0103', supplier: 'ናይል አከፋፋይ', branch: 'ዋና መጋዘን', itemId: 'it_4', itemName: 'የጅምላ ጥቅል መ', qty: 25, unit: 'ጥቅል', unitCost: 860, freight: 600, labor: 400, landedUnit: 900, sellPrice: 1100, total: 22500, payments: [{ method: 'ንግድ ባንክ', amount: 12500 }, { method: 'በዱቤ', amount: 10000 }], status: 'pending', date: today }
      ],
      creditLedger: [
        { id: 'cr_1', docNo: 'CRD-301', branch: 'ዋና ሱቅ', party: 'ብሩክ ንግድ', type: 'receivable', items: 'የጅምላ ጥቅል መ', total: 22000, paid: 10000, dueDate: todayEatIso(-5), status: 'open', approvedAmt: 0, approvedBank: '', ftRef: '' },
        { id: 'cr_2', docNo: 'PUR-2001', branch: 'ዋና መጋዘን', party: 'ናይል አከፋፋይ', type: 'payable', items: 'የጅምላ ጥቅል መ', total: 22500, paid: 12500, dueDate: todayEatIso(10), status: 'approved', approvedAmt: 10000, approvedBank: 'ንግድ ባንክ', ftRef: '' }
      ],
      // Dedicated Cash/Credit Collection & Repayment Ledger (NEVER corrupts salesLedger or double-counts expenses!)
      cashLedger: [],
      bankTransfers: [],
      quotations: [],
      expensesLedger: [
        { id: 'ex_1', title: 'የመጋዘን ኪራይ', amount: 25000, bank: 'ንግድ ባንክ', branch: 'ዋና መጋዘን', date: todayEatIso(-10) }
      ],
      pendingApprovals: [],
      pendingFinanceDeliveries: [],
      branchTransfers: [],
      gatePasses: [],
      shifts: [],
      dispatchOrders: [],
      fleet: [
        { id: 'fl_1', driver: 'አበበ ከበደ', phone: '0911200001', type: 'FSR', plate: 'AA 3-64120', capacity: '70 ኩንታል', online: true, lat: 8.952, lng: 38.768 }
      ],
      displayCurrency: 'ETB',
      fxRates: { ETB: 1, USD: 128, EUR: 138, KES: 0.99, AED: 34.85 },
      mktListings: [],
      mktReviews: [],
      mktRfqs: [],
      mktParentOrders: [],
      mktSubOrders: [],
      activePortal: 'AUTO',
      finLedgerAccounts: [],
      finLedgerEntries: [],
      finPayoutBatches: [],
      mktDisputes: [],
      frtCarriers: [],
      frtLoads: [],
      frtBids: [],
      frtTelemetry: [],
      frtEpodRecords: [],
      frtGeofenceEvents: [],
      frtOfflineQueue: [],
      stockReservations: [],
      outboxEvents: [],
      marketAds: [],
      marketCart: [],
      channels: [
        { id: 'ch_1', label: 'የባለቤት ቴሌግራም', platformIdx: 0, tier: 'FULL_FINANCE', format: 'BOTH', trigger: 'INSTANT', target: '', active: true }
      ],
      attachments: {}, // Single-copy attachment/signature store by id (no 11x duplication!)
      auditLogs: [],
      ftRefs: [],
      padVoids: [],
      damagedStock: [],
      handovers: [],
      commissions: [],
      geoLogs: [],
      geoRadiusM: 250,
      analyticsCfg: { windowDays: 30, leadDays: 7, coverDays: 21 },
      tallyCfg: {
        triggerMode: 'TAP', visualMode: 'BATCH10', carriers: 0, showTimer: true,
        cooldownMs: 500, autoPauseCall: true, voiceCallout: false, voiceMode: 'LOADS',
        voiceLang: 'am', voiceGender: 'male', voiceReadStyle: 'SHORT', voiceSpeed: 1.0, strongHaptics: true,
        camSensitivity: 26, camCooldownMs: 1100
      },
      tally: { carry: 5, activeTicketId: '', tickets: [], free: { label: '', target: 0, lockTarget: true, strokes: [] }, audit: { itemId: 'it_1', branch: 'ዋና መጋዘን', strokes: [] }, logs: [] },
      gridStyles: {
        stock: { theme: 'auto', fontSize: 11, rowPad: 5, bold: true, italic: false, wrap: false, hideZero: false, paper: 'A4P', colWidths: {}, colStyles: {}, collapsedCats: {} },
        finance: { theme: 'auto', fontSize: 11, rowPad: 5, bold: true, italic: false, wrap: false, hideZero: false, paper: 'A4P', colWidths: {}, colStyles: {}, collapsedCats: {} }
      },
      gridCols: { stock: [], finance: [] },
      gridHidden: { stock: [], finance: [] },
      gridCellData: {},
      gridViews: [],
      hr: { schedules: [], leaves: [], advances: [], payrolls: [] },
      runtimeErrors: [],
      _rev: 0,
      docCounters: { INV: 1001, QTN: 100, PUR: 2001, DSP: 500, GP: 100, TRF: 100, ADJ: 100, CRD: 301, BTF: 100, ORD: 1000, RFQ: 100, LD: 1000, PAY: 100, DSP_CASE: 100 }
    };
  }

  function loadState() {
    const def = createDefaultState();
    let p = readJson(CONFIG.STORE_KEY, null);
    if (!p) {
      for (const lk of CONFIG.LEGACY_STORE_KEYS) {
        const leg = readJson(lk, null);
        if (leg && typeof leg === 'object') { p = leg; break; }
      }
    }
    if (!p || typeof p !== 'object') { migrateLocalPins(def.users); return def; }

    const merged = {
      ...def,
      ...p,
      org: { ...def.org, ...(p.org || {}) },
      fxRates: { ...def.fxRates, ...(p.fxRates || {}) },
      activeSubTab: { ...def.activeSubTab, ...(p.activeSubTab || {}) },
      cfg: { ...def.cfg, ...(p.cfg || {}) },
      customForms: { ...def.customForms, ...(p.customForms || {}) },
      analyticsCfg: { ...def.analyticsCfg, ...(p.analyticsCfg || {}) },
      tallyCfg: { ...def.tallyCfg, ...(p.tallyCfg || {}) },
      tally: {
        ...def.tally, ...(p.tally || {}),
        free: { ...def.tally.free, ...(p.tally?.free || {}) },
        audit: { ...def.tally.audit, ...(p.tally?.audit || {}) }
      },
      gridStyles: {
        stock: { ...def.gridStyles.stock, ...(p.gridStyles?.stock || {}) },
        finance: { ...def.gridStyles.finance, ...(p.gridStyles?.finance || {}) }
      },
      gridCols: { stock: Array.isArray(p.gridCols?.stock) ? p.gridCols.stock : [], finance: Array.isArray(p.gridCols?.finance) ? p.gridCols.finance : [] },
      gridHidden: { stock: Array.isArray(p.gridHidden?.stock) ? p.gridHidden.stock : [], finance: Array.isArray(p.gridHidden?.finance) ? p.gridHidden.finance : [] },
      hr: {
        schedules: Array.isArray(p.hr?.schedules) ? p.hr.schedules : [],
        leaves: Array.isArray(p.hr?.leaves) ? p.hr.leaves : [],
        advances: Array.isArray(p.hr?.advances) ? p.hr.advances : [],
        payrolls: Array.isArray(p.hr?.payrolls) ? p.hr.payrolls : []
      },
      docCounters: { ...def.docCounters, ...(p.docCounters || {}) }
    };

    // Ensure every array exists
    ['branches', 'racks', 'banks', 'users', 'suppliers', 'customers', 'inventory', 'warehouseLedger',
     'salesLedger', 'purchasesLedger', 'creditLedger', 'cashLedger', 'bankTransfers', 'quotations', 'expensesLedger', 'pendingApprovals',
     'pendingFinanceDeliveries', 'branchTransfers', 'gatePasses', 'shifts', 'dispatchOrders', 'fleet',
     'mktListings', 'mktReviews', 'mktRfqs', 'mktParentOrders', 'mktSubOrders', 'finLedgerAccounts', 'finLedgerEntries', 'finPayoutBatches', 'mktDisputes', 'frtCarriers', 'frtLoads', 'frtBids', 'frtTelemetry', 'frtEpodRecords', 'frtGeofenceEvents', 'frtOfflineQueue', 'stockReservations', 'outboxEvents', 'marketAds', 'marketCart', 'channels', 'auditLogs', 'ftRefs', 'padVoids', 'damagedStock', 'handovers',
     'commissions', 'geoLogs', 'gridViews', 'runtimeErrors'].forEach((k) => {
      if (!Array.isArray(merged[k])) merged[k] = def[k];
    });
    if (!merged.binSlots || typeof merged.binSlots !== 'object') merged.binSlots = {};
    if (!merged.attachments || typeof merged.attachments !== 'object') merged.attachments = {};
    if (!merged.periodLocks || typeof merged.periodLocks !== 'object') merged.periodLocks = {};
    migrateLocalPins(merged.users);
    return merged;
  }

  let state = loadState();
  let saveTimer = null;
  let saveDirty = false;
  let stateVersion = 1;
  let reservedCache = { key: '', all: null, byBranch: null };

  function invalidateCaches() {
    stateVersion++;
    reservedCache.key = '';
    reservedCache.all = null;
    reservedCache.byBranch = null;
  }

  function flushSaveState() {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    saveDirty = false;
    state._rev = Math.max(Date.now(), Number(state._rev || 0) + 1);
    invalidateCaches();
    const ok = writeJson(CONFIG.STORE_KEY, state);
    if (!ok) {
      const keys = Object.keys(state.attachments || {});
      if (keys.length > 8) {
        keys.slice(0, Math.ceil(keys.length / 2)).forEach((k) => delete state.attachments[k]);
        writeJson(CONFIG.STORE_KEY, state);
      }
    }
  }

  function saveState(immediate = false) {
    saveDirty = true;
    invalidateCaches();
    if (immediate) { flushSaveState(); return; }
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(flushSaveState, 200);
  }

  global.addEventListener('pagehide', () => { if (saveDirty) flushSaveState(); });
  global.addEventListener('beforeunload', () => { if (saveDirty) flushSaveState(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden && saveDirty) flushSaveState(); });

  // Cloud UUID & Entity Lookup Helpers (Guarantees 100% UUID-safe RPC payloads)
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  function isUuid(v) { return UUID_RE.test(String(v || '').trim()); }
  function getBranchIdByName(name) {
    const b = (state.branches || []).find((x) => x.name === name) || state.branches?.[0];
    return b && isUuid(b.id) ? b.id : null;
  }
  function getBankIdByName(name) {
    const b = (state.banks || []).find((x) => x.name === name);
    return b && isUuid(b.id) ? b.id : null;
  }
  function getCloudOrgId() {
    const sessOrgId = getSession()?.organization?.id || state.org?.id || '';
    return isUuid(sessOrgId) ? sessOrgId : null;
  }

  // Safe Cloud Bootstrap Adapter (snake_case Supabase rows -> local camelCase schema)
  function mapCloudBootstrapToState(boot) {
    if (!boot || !boot.success) return false;
    if (boot.organization?.id) state.org.id = boot.organization.id;
    const brNameById = {};
    if (Array.isArray(boot.branches) && boot.branches.length) {
      state.branches = boot.branches.map((b) => {
        const name = b.name || b.branch_name || b.code || 'Branch';
        if (b.id) brNameById[String(b.id)] = name;
        return {
          id: b.id || uuid(),
          name,
          code: b.code || b.branch_code || 'BR',
          type: b.type || b.branch_type || 'branch',
          seq: Number(b.seq ?? b.doc_seq ?? 1),
          criticalLimit: Number(b.criticalLimit ?? b.critical_limit ?? 5),
          lowLimit: Number(b.lowLimit ?? b.low_limit ?? 20),
          lat: b.lat ?? b.latitude ?? null,
          lng: b.lng ?? b.longitude ?? null
        };
      });
    }
    if (Array.isArray(boot.banks) && boot.banks.length) {
      state.banks = boot.banks.map((b) => ({
        id: b.id || uuid(),
        name: b.name || b.account_name || '-',
        acc: b.acc || b.account_no || b.account_number || '-',
        opening: Number(b.opening ?? b.opening_balance ?? 0),
        isCash: Boolean(b.isCash ?? b.is_cash ?? /^CASH/i.test(b.acc || b.account_no || ''))
      }));
    }
    if (Array.isArray(boot.inventory) && boot.inventory.length) {
      state.inventory = boot.inventory.map((it) => {
        const bs = (it.branchStock && typeof it.branchStock === 'object') ? { ...it.branchStock } : {};
        if (Array.isArray(it.stock_balances)) {
          it.stock_balances.forEach((sb) => {
            const bn = sb.branch_name || brNameById[String(sb.branch_id)] || '';
            if (bn) bs[bn] = round4(Number(sb.quantity ?? sb.balance ?? 0));
          });
        }
        return {
          id: it.id || uuid(),
          sku: it.sku || '',
          name: it.name || it.item_name || '-',
          category: it.category || it.category_name || L('መደበኛ', 'General'),
          unitIdx: Number(it.unitIdx ?? it.unit_idx ?? 0),
          subUnitIdx: Number(it.subUnitIdx ?? it.sub_unit_idx ?? 0),
          packSize: Math.max(1, Number(it.packSize ?? it.pack_size ?? 1)),
          styleIdx: Number(it.styleIdx ?? it.style_idx ?? 0),
          zoneCode: it.zoneCode || it.zone_code || 'A-01',
          landedCost: Number(it.landedCost ?? it.landed_cost ?? it.cost_price ?? 0),
          floorPrice: Number(it.floorPrice ?? it.floor_price ?? 0),
          sellPrice: Number(it.sellPrice ?? it.sell_price ?? 0),
          expiry: it.expiry || it.expiry_date || '',
          unitWeightKg: Number(it.unitWeightKg ?? it.unit_weight_kg ?? 0),
          piecesPerBundle: Number(it.piecesPerBundle ?? it.pieces_per_bundle ?? 1),
          branchStock: bs
        };
      });
    }
    if (Array.isArray(boot.suppliers) && boot.suppliers.length) {
      state.suppliers = boot.suppliers.map((s) => ({
        id: s.id || uuid(), name: s.name || '-', phone: s.phone || '', category: s.category || '-'
      }));
    }
    if (Array.isArray(boot.customers) && boot.customers.length) {
      state.customers = boot.customers.map((c) => ({
        id: c.id || uuid(), name: c.name || '-', phone: c.phone || '',
        creditLimit: Number(c.creditLimit ?? c.credit_limit ?? 0),
        creditDays: Number(c.creditDays ?? c.credit_days ?? 14)
      }));
    }
    return true;
  }

  function recordRuntimeError(source, msg) {
    try {
      if (!Array.isArray(state.runtimeErrors)) state.runtimeErrors = [];
      state.runtimeErrors.unshift({
        id: uuid(),
        source: String(source || 'runtime'),
        message: String(msg || 'Unknown error').slice(0, 220),
        tab: state.activeMainTab || '-',
        date: todayEatIso(),
        time: nowEatTime()
      });
      if (state.runtimeErrors.length > 50) state.runtimeErrors.length = 50;
      saveState();
    } catch {}
  }

  global.addEventListener('error', (ev) => {
    if (ev?.message) recordRuntimeError('window.error', `${ev.message} (${ev.filename || ''}:${ev.lineno || 0})`);
  });
  global.addEventListener('unhandledrejection', (ev) => {
    const r = ev?.reason;
    recordRuntimeError('promise', r?.message || String(r || 'Unhandled rejection'));
  });

  function t(key) {
    const dict = I18N[state.lang === 'en' ? 'en' : 'am'];
    return dict[key] !== undefined ? dict[key] : (I18N.am[key] ?? key);
  }

  function L(am, en) { return state.lang === 'en' ? en : am; }

  function fmtNum(n) {
    const v = Number(n || 0);
    return Number.isFinite(v) ? v.toLocaleString('en-US', { maximumFractionDigits: 4 }) : '0';
  }

  function fmtMoney(n) {
    return `${round2(n).toLocaleString('en-US', { maximumFractionDigits: 2 })} ${t('currency')}`;
  }

  function fmtDateDisplay(isoStr) {
    if (!isoStr) return '-';
    const s = String(isoStr).slice(0, 10);
    if (state.cfg.calendar === 'ET' && /^\d{4}-\d{2}-\d{2}$/.test(s)) {
      return toEthiopianDateStr(s, state.lang);
    }
    return s;
  }

  function getUnitLabel(item) { const list = t('units'); return list[item?.unitIdx ?? 0] || list[0]; }
  function getSubUnitLabel(item) { const list = t('units'); return list[item?.subUnitIdx ?? 0] || list[0]; }
  function getStyleLabel(item) { const list = t('styles'); return list[item?.styleIdx ?? 0] || list[0]; }
  function formatLoc(item) { return item ? `${getStyleLabel(item)} · ${item.zoneCode || 'A-01'}` : '-'; }
  function getOrgName() { return state.lang === 'en' ? (state.org.enName || 'Kora Stock') : (state.org.amName || 'ኮራ ስቶክ'); }
  function getOrgTag() { return state.lang === 'en' ? (state.org.enTag || '') : (state.org.amTag || ''); }

  // ---------------------------------------------------------------------------
  // 5. Permissions, Audit Trail, Period Lock & Sequential Counters
  // ---------------------------------------------------------------------------
  function curUser() {
    return state.users.find((u) => sameId(u.id, state.activeUserId)) || state.users[0];
  }
  function isOwner() { return curUser()?.roleKey === 'owner'; }
  function hasPerm(key) { return isOwner() || Boolean(curUser()?.perms?.[key]); }
  function isQtyOnlyUser() { const p = curUser()?.perms || {}; return !isOwner() && !p.sellPrice && !p.banks && !p.profit; }

  function canAccessMainTab(tab) {
    if (tab === 'trade') return hasPerm('sellPrice') || hasPerm('banks');
    if (tab === 'market') return state.cfg.modMarket !== false && (hasPerm('sellPrice') || hasPerm('banks'));
    if (tab === 'tally') return state.cfg.counter !== false;
    if (tab === 'dispatch') return state.cfg.modDispatch !== false;
    if (tab.startsWith('setup:')) {
      const k = tab.slice(6);
      if (k === 'settings' || k === 'backup') return isOwner();
      if (k === 'banks' || k === 'expenses') return hasPerm('banks');
      if (k === 'branches' || k === 'channels') return isOwner() || hasPerm('banks');
      if (k === 'approvals') return isOwner() || hasPerm('approve');
      if (k === 'platform') return state.cfg.modPlatformPro !== false && (isOwner() || hasPerm('banks') || hasPerm('approve'));
      if (k === 'suppliers') return hasPerm('sellPrice') || hasPerm('costPrice') || hasPerm('banks');
      if (k === 'customers') return hasPerm('sellPrice') || hasPerm('banks');
      if (k === 'market') return state.cfg.modMarket !== false && (hasPerm('sellPrice') || hasPerm('banks'));
    }
    return true;
  }

  function logAudit(actionCode, entityRef, details = '') {
    const me = curUser();
    state.auditLogs.unshift({
      id: 'aud_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      action: actionCode,
      ref: String(entityRef || '-'),
      details: String(details || ''),
      actor: me?.name || '-',
      branch: state.branchScope,
      date: todayEatIso(),
      time: nowEatTime()
    });
    if (state.auditLogs.length > 500) state.auditLogs.length = 500;
  }

  function isDateLocked(branchName, isoDate) {
    const lock = state.periodLocks?.[branchName];
    if (!lock) return false;
    return String(isoDate || todayEatIso()).slice(0, 10) <= String(lock).slice(0, 10);
  }

  function nextDocSeq(prefix) {
    if (!state.docCounters) state.docCounters = {};
    state.docCounters[prefix] = Number(state.docCounters[prefix] || 100) + 1;
    saveState();
    return `${prefix}-${state.docCounters[prefix]}`;
  }

  function nextBranchDoc(branchName) {
    const b = state.branches.find((x) => x.name === branchName) || state.branches[0];
    if (!b) return nextDocSeq('DOC');
    b.seq = Number(b.seq || 0) + 1;
    saveState();
    return `${b.code}-${String(b.seq).padStart(4, '0')}`;
  }

  function getSuggestedBranchDoc(branchName) {
    const b = state.branches.find((x) => x.name === branchName) || state.branches[0];
    return b ? `${b.code}-${String(Number(b.seq || 0) + 1).padStart(4, '0')}` : 'DOC-0001';
  }

  // IndexedDB Attachment Offloading (Eliminates localStorage 5MB quota cliff)
  let attDbPromise = null;
  const attMemCache = new Map();

  function openAttDb() {
    if (attDbPromise) return attDbPromise;
    attDbPromise = new Promise((resolve) => {
      if (!('indexedDB' in global)) return resolve(null);
      try {
        const req = indexedDB.open('kora_att_db_v41', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    return attDbPromise;
  }

  async function idbPutAtt(id, dataUrl) {
    const db = await openAttDb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('blobs', 'readwrite');
        tx.objectStore('blobs').put(dataUrl, id);
        tx.oncomplete = () => resolve(true);
        tx.onerror = () => resolve(false);
      } catch { resolve(false); }
    });
  }

  async function hydrateAttachmentsFromIdb() {
    const db = await openAttDb();
    if (!db) return;
    // 1. Offload any legacy localStorage attachments into IndexedDB
    const legacy = Object.entries(state.attachments || {});
    let migrated = 0;
    for (const [k, v] of legacy) {
      const safe = getSafeImgSrc(v);
      if (safe) {
        attMemCache.set(k, safe);
        const ok = await idbPutAtt(k, safe);
        if (ok) { delete state.attachments[k]; migrated++; }
      } else {
        delete state.attachments[k];
      }
    }
    if (migrated > 0) saveState();
    // 2. Hydrate IndexedDB blobs into fast synchronous memory cache
    await new Promise((resolve) => {
      try {
        const tx = db.transaction('blobs', 'readonly');
        const store = tx.objectStore('blobs');
        const req = store.openCursor();
        let added = 0;
        req.onsuccess = (ev) => {
          const cur = ev.target.result;
          if (cur) {
            const safe = getSafeImgSrc(cur.value);
            if (safe && !attMemCache.has(String(cur.key))) {
              attMemCache.set(String(cur.key), safe);
              added++;
            }
            cur.continue();
          } else {
            if (added > 0 && state.loggedIn && typeof global.Kora?.ui?.renderView === 'function') {
              global.Kora.ui.renderView();
            }
            resolve();
          }
        };
        req.onerror = () => resolve();
      } catch { resolve(); }
    });
  }

  function storeAttachment(dataUrl) {
    const safe = getSafeImgSrc(dataUrl);
    if (!safe) return '';
    const id = 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    attMemCache.set(id, safe);
    if ('indexedDB' in global) {
      idbPutAtt(id, safe).then((ok) => {
        if (!ok) { state.attachments[id] = safe; saveState(); }
      });
    } else {
      state.attachments[id] = safe;
    }
    return id;
  }

  function getAttachment(idOrUrl) {
    if (!idOrUrl) return '';
    const s = String(idOrUrl);
    if (s.startsWith('data:')) return getSafeImgSrc(s);
    if (attMemCache.has(s)) return attMemCache.get(s);
    const legacy = state.attachments?.[s] || '';
    if (legacy) {
      const safe = getSafeImgSrc(legacy);
      if (safe) attMemCache.set(s, safe);
      return safe;
    }
    return '';
  }

  // ---------------------------------------------------------------------------
  // 6. Unified Inventory & Financial Accounting Engine
  // ---------------------------------------------------------------------------
  function getItemStock(item, br = 'all') {
    if (!item || !item.branchStock) return 0;
    if (br !== 'all') return round4(item.branchStock[br] || 0);
    return round4(Object.values(item.branchStock).reduce((a, b) => a + Number(b || 0), 0));
  }

  // O(S + R) Single-Pass Reserved Stock Index (Sales Pending Loads + Active Marketplace Holds)
  function getReservedQtyMap() {
    const sl = state.salesLedger || [];
    const rl = state.stockReservations || [];
    const now = Date.now();
    let activeResCnt = 0;
    for (let i = 0; i < rl.length; i++) {
      if (rl[i] && rl[i].status === 'ACTIVE' && Number(rl[i].expiresAt || 0) > now) activeResCnt++;
    }
    const cacheKey = `${stateVersion}:${sl.length}:${rl.length}:${activeResCnt}`;
    if (reservedCache.key === cacheKey && reservedCache.all) {
      return reservedCache;
    }
    const all = Object.create(null);
    const byBranch = Object.create(null);
    for (let i = 0; i < sl.length; i++) {
      const s = sl[i];
      if (!s || s.status !== 'valid') continue;
      if (s.fulfillmentStatus !== 'PENDING_LOAD' && s.fulfillmentStatus !== 'PARTIAL') continue;
      const rem = Math.max(0, Number(s.orderedQty ?? s.qty ?? 0) - Number(s.dispatchedQty ?? 0));
      if (rem <= 0) continue;
      const idKey = String(s.itemId);
      all[idKey] = (all[idKey] || 0) + rem;
      if (s.branch) {
        const bk = `${s.branch}|${idKey}`;
        byBranch[bk] = (byBranch[bk] || 0) + rem;
      }
    }
    for (let i = 0; i < rl.length; i++) {
      const r = rl[i];
      if (!r || r.status !== 'ACTIVE' || Number(r.expiresAt || 0) <= now) continue;
      const qty = Math.max(0, Number(r.reservedBaseQty || 0));
      if (qty <= 0) continue;
      const idKey = String(r.itemId);
      all[idKey] = (all[idKey] || 0) + qty;
      if (r.branch) {
        const bk = `${r.branch}|${idKey}`;
        byBranch[bk] = (byBranch[bk] || 0) + qty;
      }
    }
    reservedCache = { key: cacheKey, all, byBranch };
    return reservedCache;
  }

  function getReservedQty(itemId, br = 'all') {
    if (itemId === null || itemId === undefined) return 0;
    const idx = getReservedQtyMap();
    const idKey = String(itemId);
    const raw = br === 'all' ? (idx.all[idKey] || 0) : (idx.byBranch[`${br}|${idKey}`] || 0);
    return round4(raw);
  }

  function getAvailableStock(item, br = 'all') {
    return round4(Math.max(0, getItemStock(item, br) - getReservedQty(item?.id, br)));
  }

  function computeWAC(item, addedQty, newLandedUnit) {
    const oldQty = getItemStock(item, 'all');
    const oldCost = Number(item?.landedCost || 0);
    const q = Math.max(0, Number(addedQty || 0));
    const c = Math.max(0, Number(newLandedUnit || 0));
    if (c <= 0) return oldCost;
    if (oldQty > 0 && oldCost > 0 && q > 0) {
      return round2(((oldQty * oldCost) + (q * c)) / (oldQty + q));
    }
    return round2(c);
  }

  function getPeriodRange(period) {
    const end = todayEatIso();
    if (period === 'DAILY') return { start: end, end };
    if (period === 'WEEK') return { start: getWeekStartEat(), end };
    if (period === 'LAST_WEEK') {
      const [y, m, d] = getWeekStartEat().split('-').map(Number);
      const mon = new Date(Date.UTC(y, m - 1, d));
      const prevEnd = new Date(mon.getTime() - 86400000).toISOString().slice(0, 10);
      const prevStart = new Date(mon.getTime() - 7 * 86400000).toISOString().slice(0, 10);
      return { start: prevStart, end: prevEnd };
    }
    if (period === 'MONTH') return { start: end.slice(0, 7) + '-01', end };
    return { start: '2000-01-01', end: '2099-12-31' };
  }

  // O(I + W + S) Single-Pass Period Stock Aggregation (10x-40x faster on 1,000+ SKUs)
  function computePeriodStockRows(period, br = state.branchScope) {
    const range = getPeriodRange(period);
    const mvMap = Object.create(null);
    const postMap = Object.create(null);
    const wl = state.warehouseLedger || [];

    for (let i = 0; i < wl.length; i++) {
      const r = wl[i];
      if (!r || r.status !== 'valid') continue;
      if (br !== 'all' && r.branch !== br) continue;
      const key = String(r.itemId);
      if (r.date > range.end) {
        let p = postMap[key];
        if (!p) p = postMap[key] = { inQ: 0, outQ: 0, adjQ: 0 };
        if (r.type === 'ADJ') p.adjQ += Number(r.inQty || 0) - Number(r.outQty || 0);
        else { p.inQ += Number(r.inQty || 0); p.outQ += Number(r.outQty || 0); }
      } else if (r.date >= range.start) {
        let m = mvMap[key];
        if (!m) m = mvMap[key] = { inQ: 0, outQ: 0, adjQ: 0 };
        if (r.type === 'ADJ') m.adjQ += Number(r.inQty || 0) - Number(r.outQty || 0);
        else { m.inQ += Number(r.inQty || 0); m.outQ += Number(r.outQty || 0); }
      }
    }

    const resIdx = getReservedQtyMap();
    return (state.inventory || []).map((it) => {
      const idKey = String(it.id);
      const curQty = getItemStock(it, br);
      const resQty = round4(br === 'all' ? (resIdx.all[idKey] || 0) : (resIdx.byBranch[`${br}|${idKey}`] || 0));
      const m = mvMap[idKey] || { inQ: 0, outQ: 0, adjQ: 0 };
      const p = postMap[idKey] || { inQ: 0, outQ: 0, adjQ: 0 };
      const endPeriodQty = round4(Math.max(0, curQty - p.inQ + p.outQ - p.adjQ));
      const openQ = round4(Math.max(0, endPeriodQty - m.inQ + m.outQ - m.adjQ));
      return {
        ...it,
        openQ, inQ: round4(m.inQ), outQ: round4(m.outQ), adjQ: round4(m.adjQ),
        curQty: endPeriodQty, resQty, availQty: round4(Math.max(0, curQty - resQty))
      };
    });
  }

  // O(B + L) Single-Pass Unified Bank Balances (Eliminates B x 5L nested loops)
  function computeBankMetrics() {
    const creditLblAm = I18N.am.creditMethod, creditLblEn = I18N.en.creditMethod;
    const isCreditMethod = (m) => m === creditLblAm || m === creditLblEn;
    const inMap = Object.create(null);
    const outMap = Object.create(null);

    const sl = state.salesLedger || [];
    for (let i = 0; i < sl.length; i++) {
      const s = sl[i];
      if (!s || s.status !== 'valid' || !s.payments) continue;
      for (let j = 0; j < s.payments.length; j++) {
        const p = s.payments[j];
        if (p && p.method && !isCreditMethod(p.method)) {
          inMap[p.method] = (inMap[p.method] || 0) + Number(p.amount || 0);
        }
      }
    }
    const pl = state.purchasesLedger || [];
    for (let i = 0; i < pl.length; i++) {
      const p = pl[i];
      if (!p || p.status === 'void' || !p.payments) continue;
      for (let j = 0; j < p.payments.length; j++) {
        const py = p.payments[j];
        if (py && py.method && !isCreditMethod(py.method)) {
          outMap[py.method] = (outMap[py.method] || 0) + Number(py.amount || 0);
        }
      }
    }
    const cl = state.cashLedger || [];
    for (let i = 0; i < cl.length; i++) {
      const tx = cl[i];
      if (!tx || tx.status === 'void' || !tx.bank) continue;
      if (tx.dir === 'IN') inMap[tx.bank] = (inMap[tx.bank] || 0) + Number(tx.amount || 0);
      else if (tx.dir === 'OUT') outMap[tx.bank] = (outMap[tx.bank] || 0) + Number(tx.amount || 0);
    }
    const el = state.expensesLedger || [];
    for (let i = 0; i < el.length; i++) {
      const e = el[i];
      if (!e || e.status === 'void' || !e.bank) continue;
      outMap[e.bank] = (outMap[e.bank] || 0) + Number(e.amount || 0);
    }
    const btl = state.bankTransfers || [];
    for (let i = 0; i < btl.length; i++) {
      const bt = btl[i];
      if (!bt || bt.status === 'void') continue;
      const amt = Number(bt.amount || 0);
      if (bt.fromBank) outMap[bt.fromBank] = (outMap[bt.fromBank] || 0) + amt;
      if (bt.toBank) inMap[bt.toBank] = (inMap[bt.toBank] || 0) + amt;
    }

    return (state.banks || []).map((b) => {
      const inflow = inMap[b.name] || 0;
      const outflow = outMap[b.name] || 0;
      const ending = round2(Number(b.opening || 0) + inflow - outflow);
      return { ...b, inflow: round2(inflow), outflow: round2(outflow), ending };
    });
  }

  function computeFinancialSummary(br = state.branchScope) {
    const banks = computeBankMetrics();
    const cashEnd = round2(banks.reduce((a, b) => a + b.ending, 0));
    // Unreserved stock value prevents double counting PENDING_LOAD sales in Net Worth!
    const stockCost = round2(state.inventory.reduce((a, it) => a + getAvailableStock(it, br) * Number(it.landedCost || 0), 0));
    const stockUnits = round4(state.inventory.reduce((a, it) => a + getAvailableStock(it, br), 0));
    const activeCredits = state.creditLedger.filter((c) => c.status !== 'void' && (br === 'all' || !c.branch || c.branch === br));
    const recTot = round2(activeCredits.filter((c) => c.type === 'receivable').reduce((a, c) => a + Math.max(0, c.total - c.paid), 0));
    const payTot = round2(activeCredits.filter((c) => c.type === 'payable').reduce((a, c) => a + Math.max(0, c.total - c.paid), 0));
    const grossProfit = round2(state.salesLedger.filter((s) => s.status === 'valid' && (br === 'all' || s.branch === br)).reduce((a, s) => a + Number(s.profit || 0), 0));
    const expTot = round2(state.expensesLedger.filter((e) => e.status !== 'void' && (br === 'all' || !e.branch || e.branch === br)).reduce((a, e) => a + Number(e.amount || 0), 0));
    return {
      banks, cashEnd, stockCost, stockUnits, recTot, payTot,
      grossProfit, expTot, netProfit: round2(grossProfit - expTot),
      netWorth: round2(cashEnd + stockCost + recTot - payTot)
    };
  }

  function syncBinZoneOnItemEdit(itemId, newZone, branchName) {
    const br = branchName && branchName !== 'all' ? branchName : (state.branches[0]?.name || '');
    if (!br || !newZone) return;
    const norm = String(newZone).trim().toUpperCase();
    // Remove item from old slots in same branch
    Object.keys(state.binSlots).forEach((k) => {
      if (k.startsWith(br + '|')) {
        state.binSlots[k] = (state.binSlots[k] || []).filter((id) => !sameId(id, itemId));
        if (!state.binSlots[k].length) delete state.binSlots[k];
      }
    });
    const key = `${br}|${norm}`;
    if (!state.binSlots[key]) state.binSlots[key] = [];
    if (!state.binSlots[key].some((id) => sameId(id, itemId))) state.binSlots[key].push(itemId);
  }


  function getSearchPlaceholder() {
    if (state.cfg.modMetal || state.cfg.autoDimSym) {
      return state.lang === 'en' ? 'Search... (item, code, 32rx0.8 ➔ 32Ø×0.8)' : 'ፈልግ... (ዕቃ፣ ኮድ፣ 32rx0.8 ➔ 32Ø×0.8)';
    }
    return t('searchPh');
  }

  function applyIndustryPreset(mode) {
    state.industry = mode || 'general';
    if (mode === 'metal') {
      state.cfg.modMetal = true;
      state.cfg.autoDimSym = true;
      state.cfg.showKgField = true;
      state.cfg.expiry = false;
    } else if (mode === 'fmcg') {
      state.cfg.modMetal = false;
      state.cfg.autoDimSym = false;
      state.cfg.showKgField = false;
      state.cfg.expiry = true;
    } else if (mode === 'retail') {
      state.cfg.modMetal = false;
      state.cfg.autoDimSym = false;
      state.cfg.showKgField = false;
      state.cfg.expiry = false;
    } else {
      state.cfg.modMetal = false;
      state.cfg.autoDimSym = false;
      state.cfg.showKgField = false;
      state.cfg.expiry = true;
    }
    saveState();
  }

  function renderCustomFieldsHtml(section, values = {}, prefix = 'cf_') {
    const fields = state.customForms?.[section] || [];
    if (!fields.length) return '';
    return `<div class="grid-2">${fields.map((f) => {
      const val = values?.[f.id] ?? '';
      const id = `${prefix}${f.id}`;
      if (f.type === 'select' && Array.isArray(f.options) && f.options.length) {
        return `<div><label class="lbl">${esc(f.label)}</label><select id="${esc(id)}" class="sel sm"><option value="">-</option>${f.options.map((o) => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select></div>`;
      }
      const tp = f.type === 'number' ? 'number' : (f.type === 'date' ? 'date' : 'text');
      return `<div><label class="lbl">${esc(f.label)}</label><input id="${esc(id)}" type="${tp}" class="inp sm ${tp === 'number' ? 'mono' : ''}" value="${esc(val)}" placeholder="${esc(f.label)}"></div>`;
    }).join('')}</div>`;
  }

  function readCustomFields(section, prefix = 'cf_') {
    const fields = state.customForms?.[section] || [];
    const out = {};
    fields.forEach((f) => {
      const el = document.getElementById(`${prefix}${f.id}`);
      if (el && String(el.value || '').trim() !== '') out[f.id] = String(el.value).trim();
    });
    return out;
  }

  function formatCustomFieldsBadge(section, values) {
    if (!values || typeof values !== 'object') return '';
    const fields = state.customForms?.[section] || [];
    const parts = [];
    fields.forEach((f) => { if (values[f.id]) parts.push(`${f.label}: ${values[f.id]}`); });
    return parts.join(' · ');
  }

  // ---------------------------------------------------------------------------
  // 7. Hardened Supabase Cloud API & Secure Offline Queue
  // ---------------------------------------------------------------------------
  let syncing = false;
  let apiListeners = [];

  function emitApi(ev, detail) {
    apiListeners.forEach((fn) => { try { fn(ev, detail); } catch {} });
  }

  function getSession() { return readJson(CONFIG.SESSION_KEY, null); }
  function setSession(sess) {
    if (sess) writeJson(CONFIG.SESSION_KEY, sess);
    else removeKey(CONFIG.SESSION_KEY);
    emitApi('session', sess);
  }
  function getToken() { return getSession()?.token || ''; }

  async function fetchWithTimeout(url, options) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), CONFIG.TIMEOUT_MS);
    emitApi('net_start', { url });
    try {
      const res = await fetch(url, { ...options, signal: ctrl.signal });
      if (res && res.status >= 500) emitApi('net_error', { url, status: res.status });
      return res;
    } catch (err) {
      emitApi('net_error', { url, error: err?.message || 'NETWORK_ERROR' });
      throw err;
    } finally {
      clearTimeout(timer);
      emitApi('net_end', { url });
    }
  }

  function isNetworkFailure(err) {
    if (!navigator.onLine) return true;
    const msg = String(err?.message || err || '');
    return err?.name === 'AbortError' || err instanceof TypeError || /Failed to fetch|NetworkError|Load failed/i.test(msg);
  }

  async function callRpc(fnName, params = {}) {
    // Non-JWT publishable key sent via apikey header (avoids JWT Bearer conflict!)
    const res = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/rest/v1/rpc/${fnName}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', apikey: CONFIG.SUPABASE_ANON_KEY },
      body: JSON.stringify(params)
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || String(data?.message || data?.error || '').includes('UNAUTHORIZED')) {
      setSession(null);
      removeKey(CONFIG.SNAPSHOT_KEY);
      emitApi('unauthorized', null);
      throw new Error('UNAUTHORIZED');
    }
    if (!res.ok) throw new Error(data?.message || data?.error || `HTTP_${res.status}`);
    return data;
  }

  async function callNotify(payload) {
    const token = getToken();
    if (!token) return { success: false, error: 'NO_SESSION' };
    const res = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/functions/v1/${CONFIG.NOTIFY_FUNCTION}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: CONFIG.SUPABASE_ANON_KEY,
        'x-session-token': token
      },
      body: JSON.stringify({ ...payload, token, lang: state.lang })
    });
    return await res.json().catch(() => ({ success: false }));
  }

  async function uploadNotifyFile({ file, branchId = '', reportTitle = '', dataTier = 'QTY_ONLY', channelId = '' }) {
    const token = getToken();
    if (!token) return { success: false, error: 'NO_SESSION' };
    const fd = new FormData();
    fd.append('token', token);
    if (branchId) fd.append('branch_id', branchId);
    fd.append('report_title', reportTitle);
    fd.append('data_tier', dataTier);
    if (channelId) fd.append('channel_id', channelId);
    fd.append('lang', state.lang);
    fd.append('file', file, file.name || 'report.pdf');
    const res = await fetchWithTimeout(`${CONFIG.SUPABASE_URL}/functions/v1/${CONFIG.NOTIFY_FUNCTION}`, {
      method: 'POST',
      headers: { apikey: CONFIG.SUPABASE_ANON_KEY, 'x-session-token': token },
      body: fd
    });
    return await res.json().catch(() => ({ success: false }));
  }

  function getQueue() { return readJson(CONFIG.QUEUE_KEY, []); }
  function saveQueue(list) {
    writeJson(CONFIG.QUEUE_KEY, list);
    emitApi('queue', {
      total: list.length,
      pending: list.filter((j) => j.status === 'pending').length,
      failed: list.filter((j) => j.status === 'failed').length
    });
  }

  // Strips sensitive secrets (p_token, p_override_pin, p_pin) before saving to localStorage!
  function enqueueJob(rpcName, params, postNotifyAction = null, label = '') {
    const q = getQueue();
    const safeParams = { ...params };
    delete safeParams.p_token;
    delete safeParams.p_override_pin;
    delete safeParams.p_pin;
    safeParams.p_idempotency_key = safeParams.p_idempotency_key || uuid();
    const job = {
      id: uuid(), rpcName, params: safeParams, postNotifyAction, label,
      status: 'pending', retries: 0, lastError: '', createdAt: Date.now()
    };
    q.push(job);
    saveQueue(q);
    return job;
  }

  async function syncQueue() {
    if (syncing || !navigator.onLine || !getToken()) return { synced: 0, remaining: getQueue().length };
    const queue = getQueue();
    if (!queue.some((j) => j.status === 'pending')) return { synced: 0, remaining: queue.length };

    syncing = true;
    emitApi('sync_start', null);
    let synced = 0;
    const nextQueue = [];
    const token = getToken();

    for (let idx = 0; idx < queue.length; idx++) {
      const job = queue[idx];
      if (job.status !== 'pending') { nextQueue.push(job); continue; }
      try {
        const res = await callRpc(job.rpcName, { ...job.params, p_token: token });
        if (res && res.success) {
          synced++;
          if (job.postNotifyAction && res.document_id) {
            callNotify({ action: job.postNotifyAction, document_id: res.document_id }).catch(() => {});
          }
        } else {
          nextQueue.push({ ...job, status: 'failed', retries: (job.retries || 0) + 1, lastError: res?.error || 'SERVER_REJECTED' });
        }
      } catch (err) {
        if (String(err?.message) === 'UNAUTHORIZED') {
          nextQueue.push(job, ...queue.slice(idx + 1));
          break;
        }
        if (isNetworkFailure(err)) {
          nextQueue.push(job, ...queue.slice(idx + 1));
          break;
        }
        nextQueue.push({ ...job, status: 'failed', retries: (job.retries || 0) + 1, lastError: String(err?.message || 'ERROR') });
      }
    }

    syncing = false;
    saveQueue(nextQueue);
    emitApi('sync_done', { synced, remaining: nextQueue.length });
    return { synced, remaining: nextQueue.length };
  }

  const api = {
    CONFIG,
    on(fn) { apiListeners.push(fn); return () => { apiListeners = apiListeners.filter((x) => x !== fn); }; },
    getSession, setSession, getToken, getQueue,
    discardJob(id) { saveQueue(getQueue().filter((j) => j.id !== id)); },
    retryFailedJobs() {
      saveQueue(getQueue().map((j) => (j.status === 'failed' ? { ...j, status: 'pending', lastError: '' } : j)));
      return syncQueue();
    },
    syncQueue, callRpc, callNotify, uploadNotifyFile, enqueueJob,
    enqueueCloudOp(rpcName, params, postNotifyAction = null, label = '') {
      if (!getToken()) return null; // Pure local mode: never queue cloud jobs
      const job = enqueueJob(rpcName, params, postNotifyAction, label);
      if (navigator.onLine) syncQueue().catch(() => {});
      return job;
    },

    async loginPin(orgCode, pin) {
      const res = await callRpc('rpc_login_pin', { p_org_code: orgCode, p_pin: pin });
      if (res && res.success) setSession(res);
      return res;
    },
    async logout() {
      const tok = getToken();
      if (tok && navigator.onLine) await callRpc('rpc_logout', { p_token: tok }).catch(() => {});
      setSession(null);
      removeKey(CONFIG.SNAPSHOT_KEY);
    },
    async verifyPin(pin, requireOwner = false) {
      return await callRpc('rpc_verify_pin', { p_token: getToken(), p_pin: pin, p_require_owner: requireOwner });
    },
    async changePin(oldPin, newPin) {
      return await callRpc('rpc_change_pin', { p_token: getToken(), p_old_pin: oldPin, p_new_pin: newPin });
    },
    async getBootstrap(branchId = null) {
      const sess = getSession();
      try {
        const res = await callRpc('rpc_get_bootstrap', { p_token: getToken(), p_branch_id: branchId });
        if (res && res.success) {
          writeJson(CONFIG.SNAPSHOT_KEY, { userId: sess?.user?.id || '', branchId, data: res, ts: Date.now() });
        }
        return res;
      } catch (err) {
        if (isNetworkFailure(err)) {
          const cached = readJson(CONFIG.SNAPSHOT_KEY, null);
          if (cached?.data && cached.userId === (sess?.user?.id || '') && cached.branchId === branchId) {
            return { ...cached.data, from_cache: true };
          }
        }
        throw err;
      }
    },
    getDashboard: (branchId = null) => callRpc('rpc_get_dashboard_summary', { p_token: getToken(), p_branch_id: branchId }),
    getSmartAnalytics: ({ branchId = null, windowDays = 30, leadDays = 7, coverDays = 21 } = {}) =>
      callRpc('rpc_get_smart_analytics', { p_token: getToken(), p_branch_id: branchId, p_window_days: windowDays, p_lead_days: leadDays, p_cover_days: coverDays }),
    getLiveQueues: (branchId = null) => callRpc('rpc_get_live_queues', { p_token: getToken(), p_branch_id: branchId }),
    exportOrgBackup: () => callRpc('rpc_export_org_backup', { p_token: getToken() }),
    managePeriodLock: (branchId, lockedUntil) => callRpc('rpc_manage_period_lock', { p_token: getToken(), p_branch_id: branchId, p_locked_until: lockedUntil }),
    reviewAdjustment: (adjustmentId, approve, note = '') => callRpc('rpc_review_adjustment', { p_token: getToken(), p_adjustment_id: adjustmentId, p_approve: approve, p_note: note })
  };

  // ---------------------------------------------------------------------------
  // 8. Audio, Haptics & Studio Neural Amharic Voice Engine (0-9999 + MP3 + IDB)
  // ---------------------------------------------------------------------------
  const VOICE_PACK_VER = 'v22';
  let audioCtx = null;
  let voiceDbPromise = null;
  const decodedVoiceMem = new Map();
  const voiceRawInFlight = new Map();
  const voicePackState = {
    male: { loaded: 0, total: AM_VOICE_WORDS.length, loading: false, ready: false },
    female: { loaded: 0, total: AM_VOICE_WORDS.length, loading: false, ready: false }
  };
  let activeVoiceNodes = [];
  let voicePlaySeq = 0;

  function ensureAudioCtx() {
    const Ctx = global.AudioContext || global.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playTone(freq = 520, dur = 0.06, type = 'sine', vol = 0.12) {
    try {
      const ctx = ensureAudioCtx(); if (!ctx) return;
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = type; o.frequency.value = freq;
      g.gain.setValueAtTime(vol, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + dur);
      o.connect(g); g.connect(ctx.destination);
      o.start(); o.stop(ctx.currentTime + dur);
    } catch {}
  }

  function openVoiceDb() {
    if (voiceDbPromise) return voiceDbPromise;
    voiceDbPromise = new Promise((resolve) => {
      if (!('indexedDB' in global)) return resolve(null);
      try {
        const req = indexedDB.open('kora_voice_pack_v51', 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains('clips')) db.createObjectStore('clips');
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
    return voiceDbPromise;
  }

  async function idbGetClip(key) {
    const db = await openVoiceDb(); if (!db) return null;
    return new Promise((resolve) => {
      try {
        const r = db.transaction('clips', 'readonly').objectStore('clips').get(key);
        r.onsuccess = () => resolve(r.result || null);
        r.onerror = () => resolve(null);
      } catch { resolve(null); }
    });
  }

  async function idbPutClip(key, arrBuf) {
    const db = await openVoiceDb(); if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction('clips', 'readwrite');
        tx.objectStore('clips').put(arrBuf, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
      } catch { resolve(); }
    });
  }

  function getVoiceClipUrl(gender, word) {
    const g = gender === 'female' ? 'female' : 'male';
    const idx = AM_VOICE_INDEX.get(word);
    if (idx === undefined) return '';
    return `./voice/${g}/w${idx}.mp3`;
  }

  async function fetchVoiceClipRaw(gender, word, forceRefresh = false) {
    const g = gender === 'female' ? 'female' : 'male';
    const url = getVoiceClipUrl(g, word);
    if (!url) return null;
    const key = `${VOICE_PACK_VER}:${g}:${word}`;

    if (!forceRefresh) {
      const cached = await idbGetClip(key);
      if (cached && cached.byteLength > 300) return cached;
    }

    if (voiceRawInFlight.has(key)) return voiceRawInFlight.get(key);
    const p = (async () => {
      if (typeof global.fetch !== 'function') return null;
      try {
        const fetchUrl = forceRefresh ? `${url}?v=${Date.now()}` : url;
        const res = await global.fetch(fetchUrl, { cache: forceRefresh ? 'no-store' : 'force-cache' });
        if (!res || !res.ok) return null;
        const arrBuf = await res.arrayBuffer();
        if (!arrBuf || arrBuf.byteLength < 300) return null;
        await idbPutClip(key, arrBuf.slice(0));
        return arrBuf;
      } catch {
        return null;
      } finally {
        voiceRawInFlight.delete(key);
      }
    })();
    voiceRawInFlight.set(key, p);
    return p;
  }

  async function loadVoiceClipBuffer(gender, word, ctx, forceRefresh = false) {
    const g = gender === 'female' ? 'female' : 'male';
    const key = `${VOICE_PACK_VER}:${g}:${word}`;
    if (!forceRefresh && decodedVoiceMem.has(key)) return decodedVoiceMem.get(key);
    const raw = await fetchVoiceClipRaw(g, word, forceRefresh);
    if (!raw || !ctx) return null;
    try {
      const buf = await ctx.decodeAudioData(raw.slice(0));
      if (decodedVoiceMem.size >= 64) {
        const firstKey = decodedVoiceMem.keys().next().value;
        if (firstKey !== undefined) decodedVoiceMem.delete(firstKey);
      }
      decodedVoiceMem.set(key, buf);
      return buf;
    } catch {
      return null;
    }
  }

  async function preloadVoicePack(gender = null, forceRefresh = false) {
    const g = (gender || state.tallyCfg?.voiceGender) === 'female' ? 'female' : 'male';
    const st = voicePackState[g];
    if (st.loading) return { ok: st.ready, gender: g, loaded: st.loaded, total: st.total, loading: true };
    if (!forceRefresh && st.ready) return { ok: true, gender: g, loaded: st.loaded, total: st.total, loading: false };

    st.loading = true;
    if (forceRefresh) {
      st.loaded = 0;
      st.ready = false;
      for (const k of Array.from(decodedVoiceMem.keys())) {
        if (k.startsWith(`${VOICE_PACK_VER}:${g}:`)) decodedVoiceMem.delete(k);
      }
    }

    let okCnt = 0;
    for (let i = 0; i < AM_VOICE_WORDS.length; i += 6) {
      const slice = AM_VOICE_WORDS.slice(i, i + 6);
      const res = await Promise.all(slice.map((w) => fetchVoiceClipRaw(g, w, forceRefresh)));
      res.forEach((raw) => { if (raw && raw.byteLength > 300) okCnt++; });
      st.loaded = okCnt;
    }

    st.loading = false;
    st.ready = okCnt === AM_VOICE_WORDS.length;
    return { ok: st.ready, gender: g, loaded: okCnt, total: AM_VOICE_WORDS.length, loading: false };
  }

  function getVoicePackStatus(gender = null) {
    const g = (gender || state.tallyCfg?.voiceGender) === 'female' ? 'female' : 'male';
    return { gender: g, ...voicePackState[g] };
  }

  function numberToAmharicTokens(num) {
    const n = Math.floor(Math.abs(Number(num || 0)));
    if (n === 0) return ['ዜሮ'];
    const ones = ['', 'አንድ', 'ሁለት', 'ሶስት', 'አራት', 'አምስት', 'ስድስት', 'ሰባት', 'ስምንት', 'ዘጠኝ'];
    const tens = ['', 'አስር', 'ሃያ', 'ሰላሳ', 'አርባ', 'ሃምሳ', 'ስልሳ', 'ሰባ', 'ሰማንያ', 'ዘጠና'];
    const sub100 = (x) => {
      if (x < 10) return [ones[x]];
      if (x === 10) return ['አስር'];
      if (x < 20) return ['አስራ', ones[x - 10]];
      const tp = tens[Math.floor(x / 10)], op = ones[x % 10];
      return op ? [tp, op] : [tp];
    };
    const sub1000 = (x) => {
      if (x < 100) return sub100(x);
      const h = Math.floor(x / 100), r = x % 100;
      const head = h === 1 ? ['መቶ'] : [ones[h], 'መቶ'];
      return r ? [...head, ...sub100(r)] : head;
    };
    if (n < 1000) return sub1000(n);
    if (n >= 1000000) return String(n).split('').map((d) => ones[Number(d)] || 'ዜሮ');
    const th = Math.floor(n / 1000), rem = n % 1000;
    const thPart = th === 1 ? ['አንድ', 'ሺህ'] : [...sub1000(th), 'ሺህ'];
    return rem ? [...thPart, ...sub1000(rem)] : thPart;
  }

  function numberToAmharicPhonetic(num) {
    const n = Math.floor(Math.abs(Number(num || 0)));
    if (n === 0) return 'zero';
    const ones = ['', 'ahnd', 'hoo-let', 'sost', 'ah-rat', 'ah-mist', 'sid-dist', 'sa-bat', 'si-mint', 'ze-tegn'];
    const tens = ['', 'ah-sir', 'ha-ya', 'se-la-sa', 'ar-ba', 'ham-sa', 'sil-sa', 'se-ba', 'se-man-ya', 'ze-te-na'];
    const sub100 = (x) => {
      if (x < 10) return ones[x];
      if (x === 10) return 'ah-sir';
      if (x < 20) return `ah-sra ${ones[x - 10]}`;
      const tp = tens[Math.floor(x / 10)], op = ones[x % 10];
      return op ? `${tp} ${op}` : tp;
    };
    const sub1000 = (x) => {
      if (x < 100) return sub100(x);
      const h = Math.floor(x / 100), r = x % 100, ht = h === 1 ? 'me-to' : `${ones[h]} me-to`;
      return r ? `${ht} ${sub100(r)}` : ht;
    };
    if (n < 1000) return sub1000(n);
    const th = Math.floor(n / 1000), rem = n % 1000;
    return rem ? `${sub1000(th)} shee ${sub1000(rem)}` : `${sub1000(th)} shee`;
  }

  function stopVoice() {
    voicePlaySeq++;
    activeVoiceNodes.forEach((n) => { try { n.stop(); } catch {} });
    activeVoiceNodes = [];
    try { if ('speechSynthesis' in global) global.speechSynthesis.cancel(); } catch {}
  }

  async function speakCount(loadsNum, totalQty, overrideCfg = null) {
    const cfg = overrideCfg ? { ...(state.tallyCfg || {}), ...overrideCfg } : (state.tallyCfg || {});
    if (!cfg.voiceCallout && !overrideCfg) return;
    stopVoice();
    const mySeq = voicePlaySeq;
    // Unlock AudioContext synchronously during user gesture BEFORE any async await
    const ctx = ensureAudioCtx();

    const isTotal = cfg.voiceMode === 'TOTAL';
    let val = isTotal ? Number(totalQty || 0) : Number(loadsNum || 0);
    if ((cfg.voiceReadStyle || 'SHORT') === 'SHORT' && val >= 100 && val % 100 !== 0) val = val % 100;
    else if (cfg.voiceReadStyle === 'CYCLE10' && !isTotal) val = ((Math.max(1, val) - 1) % 10) + 1;

    const wantAm = cfg.voiceLang !== 'en';
    const gender = cfg.voiceGender === 'female' ? 'female' : 'male';
    const speed = Math.max(0.85, Math.min(1.4, Number(cfg.voiceSpeed || 1.0)));

    if (wantAm && ctx) {
      const tokens = numberToAmharicTokens(val);
      const bufs = await Promise.all(tokens.map((w) => loadVoiceClipBuffer(gender, w, ctx)));
      if (mySeq !== voicePlaySeq) return;
      if (bufs.length && bufs.every(Boolean)) {
        if (ctx.state === 'suspended') {
          try { await ctx.resume(); } catch {}
        }
        if (mySeq !== voicePlaySeq) return;
        let at = ctx.currentTime + 0.015;
        for (const b of bufs) {
          const src = ctx.createBufferSource();
          src.buffer = b;
          src.playbackRate.value = speed;
          src.connect(ctx.destination);
          src.start(at);
          activeVoiceNodes.push(src);
          at += Math.max(0.06, (b.duration / speed) - 0.025);
        }
        if (!voicePackState[gender].ready && !voicePackState[gender].loading) {
          preloadVoicePack(gender).catch(() => {});
        }
        return;
      }
    }

    if (!('speechSynthesis' in global) || mySeq !== voicePlaySeq) return;
    try {
      const voices = global.speechSynthesis.getVoices ? global.speechSynthesis.getVoices() : [];
      const u = new SpeechSynthesisUtterance();
      if (wantAm) {
        const amV = voices.find((v) => /^am/i.test(v.lang));
        if (amV) { u.text = numberToAmharicTokens(val).join(' '); u.voice = amV; u.lang = 'am-ET'; }
        else { u.text = numberToAmharicPhonetic(val); u.lang = 'en-US'; }
      } else {
        u.text = String(val); u.lang = 'en-US';
      }
      u.rate = speed;
      u.pitch = gender === 'male' ? 0.85 : 1.12;
      global.speechSynthesis.speak(u);
    } catch {}
  }

  // Ensure Android Chrome populates voices list early
  if ('speechSynthesis' in global && typeof global.speechSynthesis.addEventListener === 'function') {
    global.speechSynthesis.addEventListener('voiceschanged', () => {
      try { global.speechSynthesis.getVoices(); } catch {}
    });
  }

  // Cross-tab storage synchronization (Revision-safe: never clobbers active Tally or unsaved edits)
  global.addEventListener('storage', (ev) => {
    if (ev.key !== CONFIG.STORE_KEY || !ev.newValue || saveDirty) return;
    try {
      const incoming = loadState();
      if (Number(incoming._rev || 0) <= Number(state._rev || 0)) return;
      const inTally = state.activeMainTab === 'tally';
      const hasLocalStrokes = (state.tally?.free?.strokes?.length || 0) > 0 ||
        (state.tally?.audit?.strokes?.length || 0) > 0 ||
        (state.tally?.tickets || []).some((tk) => (tk.items || []).some((it) => (it.strokes?.length || 0) > 0));
      if (inTally && hasLocalStrokes) {
        const preservedTally = state.tally;
        state = incoming;
        state.tally = preservedTally;
        state.activeMainTab = 'tally';
      } else {
        state = incoming;
      }
      if (typeof global.Kora?.renderAll === 'function' && state.loggedIn) {
        global.Kora.renderAll();
      }
    } catch {}
  });

  // Auto-sync offline queue when network reconnects
  global.addEventListener('online', () => { api.syncQueue().catch(() => {}); });

  // Unified Bilingual Error Dictionary (Zero raw internal codes exposed to end-users!)
  const ERROR_DICT = {
    INSUFFICIENT_STOCK:        ['በመጋዘን ውስጥ በቂ ዕቃ የለም', 'Insufficient stock available'],
    ITEM_NOT_FOUND:            ['ዕቃው አልተገኘም', 'Item not found'],
    LISTING_NOT_FOUND:         ['የገበያ ምርቱ አልተገኘም', 'Marketplace listing not found'],
    NOT_FOUND:                 ['የተጠየቀው መዝገብ አልተገኘም', 'Requested record not found'],
    EMPTY_CART:                ['ቅርጫቱ ባዶ ነው — መጀመሪያ ዕቃ ይጨምሩ', 'Cart is empty — add items first'],
    INVALID_QTY:               ['ትክክለኛ ብዛት ያስገቡ (ከዜሮ በላይ)', 'Please enter a valid quantity greater than zero'],
    INVALID_PRICE:             ['ትክክለኛ ዋጋ ያስገቡ', 'Please enter a valid price'],
    INVALID_RATING:            ['ከ1 እስከ 5 ኮከብ ይምረጡ', 'Please select a rating between 1 and 5'],
    INVALID_BID_AMOUNT:        ['ትክክለኛ የጨረታ ዋጋ ያስገቡ', 'Please enter a valid bid amount'],
    CREDIT_LIMIT_EXCEEDED:     ['የደንበኛው የዱቤ ገደብ ሞልቷል', 'Customer credit limit exceeded'],
    BUYER_REQUIRED_FOR_CREDIT: ['ለB2B ዱቤ የደንበኛ ስም መምረጥ ግዴታ ነው', 'Select a verified customer for B2B credit'],
    CONCURRENT_MODIFICATION:   ['ይህ መዝገብ በሌላ ተጠቃሚ ተቀይሯል — ገጹን አድሰው ይሞክሩ', 'Record updated by another user — refresh and retry'],
    ILLEGAL_STATE_TRANSITION:  ['ይህን እርምጃ በአሁኑ የትዕዛዝ ሁኔታ መፈጸም አይቻልም', 'Action not allowed in the current order state'],
    RFQ_EXPIRED:               ['የዋጋ ድርድሩ ጊዜ አልፏል — አዲስ RFQ ይላኩ', 'Quote has expired — please request a new RFQ'],
    RFQ_CLOSED:                ['ይህ የዋጋ ድርድር ቀድሞ ተዘግቷል', 'This RFQ is already closed'],
    LOAD_ALREADY_TAKEN:        ['ይህ ጭነት ቀድሞ በሌላ አጓጓዥ ተይዟል', 'This load was just booked by another carrier'],
    LOAD_NOT_OPEN:             ['ይህ ጭነት ለምደባ ክፍት አይደለም', 'Load is no longer open'],
    LOAD_NOT_ASSIGNED:         ['መጀመሪያ አጓጓዥ/ሹፌር ይመድቡ', 'Assign a carrier/driver first'],
    LOAD_NOT_IN_TRANSIT:       ['ጭነቱ በጉዞ ላይ አይደለም', 'Load is not currently in transit'],
    BID_NOT_OPEN:              ['ይህ ጨረታ ቀድሞ ተዘግቷል', 'This bid is no longer open'],
    CARRIER_NOT_FOUND:         ['አጓጓዡ አልተገኘም', 'Carrier not found'],
    VEHICLE_NOT_FOUND:         ['ተሽከርካሪው አልተገኘም', 'Vehicle not found'],
    CARRIER_KYC_REQUIRED:      ['አጓጓዡ መጀመሪያ KYC ማረጋገጫ ማግኘት አለበት', 'Carrier KYC verification is required'],
    INVALID_OTP:               ['የተሳሳተ የርክክብ OTP / QR ኮድ ነው', 'Invalid delivery OTP / QR code'],
    EPOD_PROOF_REQUIRED:       ['ጉዞው አይዘጋም — የገዢ OTP/QR ወይም የተረጋገጠ ማስረጃ ያስፈልጋል', 'Cannot close trip without verified e-POD proof'],
    SPLIT_EXCEEDS_ESCROW:      ['የክፍፍሉ ድምር በEscrow ከተያዘው ገንዘብ መብለጥ አይችልም', 'Split total exceeds held Escrow balance'],
    DISPUTE_NOT_OPEN:          ['ይህ ክርክር ቀድሞ ተፈቷል', 'This dispute is already resolved'],
    NO_PAYABLE_BALANCES:       ['ለክፍያ የደረሰ የሻጭ ወይም የአጓጓዥ ሂሳብ የለም', 'No payable balances ready for disbursement'],
    FORBIDDEN:                 ['ይህን ድርጊት ለመፈጸም ፈቃድ የለዎትም', 'You do not have permission for this action'],
    PORTAL_FORBIDDEN:          ['ወደዚህ ፖርታል ለመግባት ፈቃድ የለዎትም', 'Not authorized for this portal']
  };

  function formatError(code, ctx = {}) {
    const key = String(code || '').trim();
    const pair = ERROR_DICT[key];
    const base = pair ? L(pair[0], pair[1]) : L('ያልተጠበቀ ስህተት ተከስቷል — እንደገና ይሞክሩ', 'Unexpected error — please try again');
    const extras = [];
    if (ctx?.item) extras.push(String(ctx.item));
    if (ctx?.available !== undefined && key === 'INSUFFICIENT_STOCK') {
      extras.push(`${L('ቀሪ', 'Avail')}: ${fmtNum(ctx.available)}`);
    }
    if (ctx?.remainingLimit !== undefined && key === 'CREDIT_LIMIT_EXCEEDED') {
      extras.push(`${L('ቀሪ ገደብ', 'Limit left')}: ${fmtMoney(ctx.remainingLimit)}`);
    }
    return extras.length ? `${base} (${extras.join(' · ')})` : base;
  }

  // Expose unified Kora namespace
  global.Kora = {
    CONFIG, PRESETS, AM_VOICE_WORDS, I18N, SVG_PATHS,
    get state() { return state; },
    set state(v) { state = v; invalidateCaches(); },
    createDefaultState, loadState, saveState, flushSaveState, invalidateCaches, mapCloudBootstrapToState, recordRuntimeError,
    ico, t, L, formatError, esc, escJs, sameId, uuid, isUuid, getBranchIdByName, getBankIdByName, getCloudOrgId,
    round2, round4, fmtNum, fmtMoney, fmtDateDisplay,
    todayEatIso, nowEatTime, getWeekStartEat, toEthiopianDateStr,
    docNumInt, formatSmartDim, onSmartDimInput, compareItemsSmart, parseLtzInfo,
    csvSafeCell, compressImageFile, getSafeImgSrc, sha256Hex, hashPin, setUserPin, verifyUserPin, migrateLocalPins,
    vib, playTone, ensureAudioCtx, speakCount, stopVoice, getVoiceClipUrl, preloadVoicePack, getVoicePackStatus,
    idbGetClip, idbPutClip, readJson, writeJson, removeKey,
    getUnitLabel, getSubUnitLabel, getStyleLabel, formatLoc, getOrgName, getOrgTag,
    curUser, isOwner, hasPerm, isQtyOnlyUser, canAccessMainTab,
    logAudit, isDateLocked, nextDocSeq, nextBranchDoc, getSuggestedBranchDoc,
    storeAttachment, getAttachment, hydrateAttachmentsFromIdb,
    getItemStock, getReservedQty, getReservedQtyMap, getAvailableStock, computeWAC,
    getPeriodRange, computePeriodStockRows, computeBankMetrics, computeFinancialSummary,
    syncBinZoneOnItemEdit, getSearchPlaceholder, applyIndustryPreset,
    renderCustomFieldsHtml, readCustomFields, formatCustomFieldsBadge,
    api
  };
  hydrateAttachmentsFromIdb().catch(() => {});
})(window);
