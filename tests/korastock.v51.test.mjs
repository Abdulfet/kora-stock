// KoraStock v51 Automated QA & Regression Test Suite
// Run locally or in GitHub Actions: node --test tests/korastock.v51.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadKoraRuntime() {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: {
        attrs: { 'data-theme': 'dark' },
        getAttribute(k) { return this.attrs[k] || null; },
        setAttribute(k, v) { this.attrs[k] = v; }
      },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const coreSrc = fs.readFileSync('./kora-core.js', 'utf8');
  vm.runInNewContext(coreSrc, sandbox, { filename: 'kora-core.js' });
  return sandbox.Kora;
}

test('Core v51 initializes state.hr, runtimeErrors, and VERSION=v51', () => {
  const K = loadKoraRuntime();
  assert.equal(K.CONFIG.VERSION, 'v51');
  assert.ok(Array.isArray(K.state.hr.schedules));
  assert.ok(Array.isArray(K.state.hr.leaves));
  assert.ok(Array.isArray(K.state.hr.advances));
  assert.ok(Array.isArray(K.state.hr.payrolls));
  assert.ok(Array.isArray(K.state.runtimeErrors));
});

test('Cloud Bootstrap Adapter safely maps snake_case Supabase records to camelCase state', () => {
  const K = loadKoraRuntime();
  const ok = K.mapCloudBootstrapToState({
    success: true,
    branches: [{ id: 'br-uuid-1', branch_name: 'Main WH', branch_code: 'MW1', low_limit: 15, critical_limit: 4 }],
    banks: [{ id: 'bk-uuid-1', account_name: 'CBE Main', account_no: '100011', opening_balance: 50000, is_cash: false }],
    inventory: [{
      id: 'it-uuid-1', item_name: '30x30x1.5', category_name: 'Steel',
      sell_price: 950, landed_cost: 800, floor_price: 900, pack_size: 10,
      stock_balances: [{ branch_id: 'br-uuid-1', quantity: 42 }]
    }]
  });
  assert.equal(ok, true);
  assert.equal(K.state.branches[0].name, 'Main WH');
  assert.equal(K.state.banks[0].opening, 50000);
  assert.equal(K.state.inventory[0].sellPrice, 950);
  assert.equal(K.state.inventory[0].landedCost, 800);
  assert.equal(K.state.inventory[0].branchStock['Main WH'], 42);
});

test('WAC calculation & CSV formula injection protection hold invariants', () => {
  const K = loadKoraRuntime();
  const it = { id: 'x', landedCost: 100, branchStock: { 'Main': 20 } };
  assert.equal(K.computeWAC(it, 20, 120), 110);
  assert.equal(K.csvSafeCell('=CMD|"/C calc"!A0'), '"\'=CMD|""/C calc""!A0"');
  assert.equal(K.csvSafeCell('Normal Item'), 'Normal Item');
});

test('Bank transfer accounting preserves net cash and updates individual accounts', () => {
  const K = loadKoraRuntime();
  const before = K.computeFinancialSummary('all');
  K.state.bankTransfers.push({
    id: 'bt_1', docNo: 'BTF-101', fromBank: 'ዋና ካዝና', toBank: 'ንግድ ባንክ',
    amount: 10000, status: 'valid', date: K.todayEatIso()
  });
  const after = K.computeFinancialSummary('all');
  assert.equal(after.cashEnd, before.cashEnd);
  const cashBefore = before.banks.find((b) => b.name === 'ዋና ካዝና').ending;
  const cashAfter = after.banks.find((b) => b.name === 'ዋና ካዝና').ending;
  assert.equal(cashAfter, cashBefore - 10000);
});

test('All JS modules pass Node syntax compilation check & sw.js matches v51 manifest', () => {
  const jsFiles = ['kora-core.js', 'kora-events.js', 'kora-grid.js', 'kora-trade.js', 'kora-ops.js', 'kora-admin.js', 'kora-escrow.js', 'kora-media-affiliate.js', 'kora-discovery-engine.js', 'kora-commerce.js', 'kora-commerce-pdp.js', 'kora-freight.js', 'kora-freight-matcher.js', 'kora-freight-driver.js', 'kora-platform.js', 'kora-doc-engine.js', 'kora-message-templates.js', 'kora-comm-hub.js', 'kora-intelligence.js', 'kora-design-system.js', 'sw.js'];
  for (const fn of jsFiles) {
    const src = fs.readFileSync(fn, 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: fn }), `Syntax error in ${fn}`);
  }
  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.ok(sw.includes('korastock-shell-v51'));
  for (const fn of jsFiles.filter((f) => f !== 'sw.js')) {
    assert.ok(sw.includes(`./${fn}`), `sw.js SHELL_ASSETS missing ${fn}`);
  }
});

test('v51 Navigation Contract: Market tab RBAC/kill-switch & Tally inside Warehouse', () => {
  const K = loadKoraRuntime();
  // Owner has Market tab enabled by default
  assert.equal(K.state.cfg.modMarket, true);
  assert.equal(K.canAccessMainTab('market'), true);
  assert.equal(K.canAccessMainTab('tally'), true);

  // DevOps kill-switch hides Market cleanly
  K.state.cfg.modMarket = false;
  assert.equal(K.canAccessMainTab('market'), false);
  K.state.cfg.modMarket = true;

  // Warehouse role (no sellPrice/banks) cannot access Market, CAN access Tally & Warehouse
  K.state.activeUserId = 'u_wh';
  assert.equal(K.canAccessMainTab('market'), false);
  assert.equal(K.canAccessMainTab('warehouse'), true);
  assert.equal(K.canAccessMainTab('tally'), true);

  // Sales role CAN access Market
  K.state.activeUserId = 'u_sales';
  assert.equal(K.canAccessMainTab('market'), true);

  // Verify index.html structure: Bottom Nav uses market (not tally), Warehouse subtabs include tally
  const html = fs.readFileSync('./index.html', 'utf8');
  const bottomNavBlock = html.split('function renderBottomNav')[1].split('function renderSubTabs')[0];
  assert.ok(bottomNavBlock.includes("{ k: 'market', ico: 'market', lbl: K.t('tMarket')"), 'Bottom nav must include Market tab');
  assert.ok(!bottomNavBlock.includes("{ k: 'tally', ico: 'tally'"), 'Bottom nav must not include Tally tab');
  assert.ok(html.includes("{ k: 'tally', lbl: K.t('sTally')"), 'Warehouse subtabs must include Tally');
});

test('v51 Clean Single-Row Topbar, Collapsible Search & Zero-Duplicate UI Contract', () => {
  const html = fs.readFileSync('./index.html', 'utf8');
  const ops = fs.readFileSync('./kora-ops.js', 'utf8');
  const admin = fs.readFileSync('./kora-admin.js', 'utf8');

  // Single-row topbar with on-demand search toggle & inline branch selector
  assert.ok(html.includes('id="btnSearchTop"'), 'Topbar must include collapsible search icon button');
  assert.ok(html.includes('id="searchRow" class="search-row"'), 'Search bar must be collapsible');
  assert.ok(html.includes('id="branchScope" class="scope-inline"'), 'Branch selector must be compact inline');
  assert.ok(!html.includes('id="btnThemeTop"'), 'Redundant topbar theme button must be removed');
  assert.ok(!html.includes('id="btnLangTop"'), 'Redundant topbar language button must be removed');
  assert.ok(html.includes("k: 'langBtn'") && html.includes("k: 'themeBtn'"), 'Drawer must expose both Theme & Language switchers');

  // No redundant Tally Resume Banner duplicating the Warehouse Tally sub-tab badge
  assert.ok(!ops.includes('${buildWarehouseTallyBanner()}'), 'Warehouse must not stack duplicate tally banner under Tally subtab');
  // No redundant Cart button duplicating Market Cart sub-tab
  const marketBlock = admin.split('function renderMarketPage')[1].split('function addToMarketCart')[0];
  assert.ok(!marketBlock.includes('KoraAdmin.openMarketCart()'), 'Market listing must not duplicate Cart sub-tab button');
});

test('v51 Modern Native UI Contract: Underline Subtabs, Hero Card, Bottom-Sheet Modals & Pill Nav', () => {
  const html = fs.readFileSync('./index.html', 'utf8');
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  assert.ok(html.includes('.subtab.active::after'), 'Subtabs must use modern borderless underline indicator');
  assert.ok(html.includes('nav-ico-wrap'), 'Bottom nav must use modern icon pill indicator');
  assert.ok(html.includes('@keyframes ksSheetIn'), 'Modals must animate as modern bottom sheets');
  assert.ok(trade.includes('class="hero-card"'), 'Dashboard must render Fintech Hero card');
  assert.ok(trade.includes('class="qa-tile"'), 'Dashboard must render tactile quick action tiles');
});

test('v51 Phase 1 Security: Salted SHA-256 PINs (zero plaintext) & XSS Image Sanitizer', () => {
  const K = loadKoraRuntime();
  // Default users must NEVER store plaintext PINs
  for (const u of K.state.users) {
    assert.equal(u.pin, '', `Plaintext PIN leaked for ${u.id}`);
    assert.ok(u.pinHash && u.pinHash.length === 64, `Missing SHA-256 pinHash for ${u.id}`);
    assert.ok(u.pinSalt && u.pinSalt.startsWith('s_'), `Missing per-user pinSalt for ${u.id}`);
  }
  const owner = K.state.users.find((u) => u.id === 'u_owner');
  assert.equal(K.verifyUserPin(owner, '1234'), true);
  assert.equal(K.verifyUserPin(owner, '9999'), false);

  // Changing PIN updates hash cleanly and invalidates old PIN
  K.setUserPin(owner, '7890');
  assert.equal(owner.pin, '');
  assert.equal(K.verifyUserPin(owner, '1234'), false);
  assert.equal(K.verifyUserPin(owner, '7890'), true);

  // Image sanitizer blocks XSS vectors and allows valid base64 images
  assert.equal(K.getSafeImgSrc('javascript:alert(1)'), '');
  assert.equal(K.getSafeImgSrc('data:image/svg+xml;base64,PHN2Zz4='), '');
  assert.equal(K.getSafeImgSrc('https://evil.example/x.png'), '');
  const validPng = 'data:image/png;base64,iVBORw0KGgo=';
  assert.equal(K.getSafeImgSrc(validPng), validPng);
});

test('v51 Phase 1 Reliability: Persistent marketCart, Cloud Sync Queue, Purchase/Expense Void', () => {
  const K = loadKoraRuntime();
  assert.ok(Array.isArray(K.state.marketCart), 'marketCart must be persisted in K.state');
  assert.equal(typeof K.api.enqueueCloudOp, 'function');

  // Local mode (no session token) must NOT queue phantom cloud jobs
  assert.equal(K.api.enqueueCloudOp('rpc_post_sale', { p_inv_no: 'INV-1' }, null, 'Sale'), null);
  assert.equal(K.api.getQueue().length, 0);

  // Cloud mode (with token) queues sanitized job cleanly
  K.api.setSession({ token: 'tok_test_123' });
  const job = K.api.enqueueCloudOp('rpc_post_sale', { p_inv_no: 'INV-2', p_pin: '1234' }, null, 'Sale INV-2');
  assert.ok(job && job.id);
  assert.equal(job.params.p_pin, undefined, 'PIN secret must be stripped from queue');
  assert.equal(K.api.getQueue().length, 1);
  K.api.discardJob(job.id);
  assert.equal(K.api.getQueue().length, 0);

  // Verify Phase 1 structural contracts across modules
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  const admin = fs.readFileSync('./kora-admin.js', 'utf8');
  const html = fs.readFileSync('./index.html', 'utf8');
  assert.ok(trade.includes('function togglePurchaseVoid('), 'Purchases must support atomic Void/Restore');
  assert.ok(admin.includes('function toggleExpenseVoid('), 'Expenses must support Void/Restore');
  assert.ok(html.includes('function openSyncQueueModal('), 'UI must include Sync Queue Inspector modal');
});

test('v51 Phase 2 Performance Benchmark: 1,000 SKUs + 5,000 Ledger Rows O(N+M) < 150ms', () => {
  const K = loadKoraRuntime();
  const today = K.todayEatIso();
  const br = 'ዋና መጋዘን';
  K.state.inventory = Array.from({ length: 1000 }, (_, i) => ({
    id: `it_bench_${i}`, sku: `SKU-${i}`, name: `Item ${i}`, category: `Cat ${i % 10}`,
    unitIdx: 0, subUnitIdx: 0, packSize: 1, styleIdx: 0, zoneCode: 'A-01',
    landedCost: 100 + (i % 50), floorPrice: 120, sellPrice: 150, expiry: '',
    branchStock: { [br]: 100 }
  }));
  K.state.warehouseLedger = Array.from({ length: 5000 }, (_, i) => ({
    id: `wl_b_${i}`, docNo: `WH1-${i}`, type: i % 2 === 0 ? 'IN' : 'OUT', status: 'valid',
    branch: br, itemId: `it_bench_${i % 1000}`, itemName: `Item ${i % 1000}`,
    inQty: i % 2 === 0 ? 5 : 0, outQty: i % 2 === 1 ? 2 : 0, endBal: 100, date: today
  }));
  K.state.salesLedger = Array.from({ length: 1000 }, (_, i) => ({
    id: `sl_b_${i}`, invNo: `INV-${i}`, branch: br, itemId: `it_bench_${i}`,
    orderedQty: 10, dispatchedQty: 6, status: 'valid', fulfillmentStatus: 'PARTIAL',
    total: 1500, profit: 300, payments: [{ method: 'ንግድ ባንክ', amount: 1500 }], date: today
  }));
  K.invalidateCaches();

  const t0 = Date.now();
  const rows = K.computePeriodStockRows('DAILY', br);
  const banks = K.computeBankMetrics();
  const fin = K.computeFinancialSummary(br);
  const elapsed = Date.now() - t0;

  assert.equal(rows.length, 1000);
  assert.equal(rows[0].inQ, 25);
  assert.equal(rows[0].outQ, 0);
  assert.equal(rows[0].resQty, 4);
  assert.equal(rows[1].outQ, 10);
  assert.equal(rows[1].resQty, 4);
  assert.equal(banks.find((b) => b.name === 'ንግድ ባንክ').inflow, 1500000);
  assert.equal(fin.stockUnits, 96000);
  assert.ok(elapsed < 150, `O(N+M) benchmark took ${elapsed}ms (expected < 150ms)`);
});

test('v51 Phase 2 Architecture: Targeted Tally DOM Patcher, Search Debounce, Zero Fetch Monkey-Patch', () => {
  const ops = fs.readFileSync('./kora-ops.js', 'utf8');
  const ds = fs.readFileSync('./kora-design-system.js', 'utf8');
  const html = fs.readFileSync('./index.html', 'utf8');
  const grid = fs.readFileSync('./kora-grid.js', 'utf8');

  assert.ok(ops.includes('function patchTallyLiveDOM()'), 'Tally must use targeted 60fps DOM patching');
  assert.ok(ops.includes('K.ops = {'), 'kora-ops.js must expose bounded-context K.ops sub-namespaces');
  assert.ok(!ds.includes('global.fetch = function'), 'Design system must NOT monkey-patch global window.fetch');
  assert.ok(ds.includes('K.api.on((ev, detail)'), 'Design system must subscribe to K.api network telemetry');
  assert.ok(html.includes('searchDebounceTimer'), 'Global search must be debounced');
  assert.ok(grid.includes('loadMoreRows()'), 'KoraGrid must support windowed row rendering');
  assert.ok(!grid.includes('selectedRows = {}; selectedRows = {};'), 'Duplicate statement in kora-grid.js must be removed');
});

test('v51 Phase 3 Polish & WCAG 2.2 AA Contract: Print Iframe, Swipe-Down, Category Chips & ARIA', () => {
  const html = fs.readFileSync('./index.html', 'utf8');
  const ds = fs.readFileSync('./kora-design-system.js', 'utf8');
  const ops = fs.readFileSync('./kora-ops.js', 'utf8');
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  const admin = fs.readFileSync('./kora-admin.js', 'utf8');
  const grid = fs.readFileSync('./kora-grid.js', 'utf8');

  // Zero document.write across entire application
  for (const [name, src] of [['index.html', html], ['kora-trade.js', trade], ['kora-grid.js', grid], ['kora-ops.js', ops], ['kora-admin.js', admin]]) {
    assert.ok(!src.includes('document.write('), `Legacy document.write() must not exist in ${name}`);
  }
  assert.ok(html.includes('function printHtml('), 'Hidden print iframe engine must exist');
  assert.ok(html.includes('role="dialog" aria-modal="true"'), 'Modals must declare WCAG dialog & aria-modal');
  assert.ok(html.includes("el.setAttribute('aria-live'"), 'Toasts must declare aria-live');
  assert.ok(html.includes('setCategoryFilter(cat)'), 'Shared category filter controller must exist');
  assert.ok(ds.includes('function installModalSwipeDown()'), 'Bottom sheets must support swipe-down-to-dismiss');
  assert.ok(ds.includes("actionHtml = ''"), 'Empty states must support actionable CTA buttons');
  assert.ok(ops.includes("Kora.ui.setCategoryFilter("), 'Warehouse Fast Entry must expose Category Filter Chips');
  assert.ok(admin.includes("Kora.ui.setCategoryFilter("), 'Market must expose Category Filter Chips');
  assert.ok(trade.includes('global.KoraUX.skeletonHtml(4)'), 'Smart Analytics must render skeleton loader during cloud fetch');
});

test('v51 End-to-End Business Workflow: Sale -> Partial Load -> Gate Pass -> Stock & Bank Accounting', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-trade.js', 'utf8'), sandbox, { filename: 'kora-trade.js' });
  const K = sandbox.Kora;
  K.ui = { toast: () => {}, closeModal: () => {}, renderAll: () => {}, renderView: () => {}, verifyPin: (_o, cb) => cb() };

  const br = 'ዋና መጋዘን';
  const it = K.state.inventory.find((x) => x.id === 'it_1');
  const startStock = K.getItemStock(it, br); // 80

  // 1. Insert PENDING_LOAD sale of 20 units -> reserved=20, available=60
  const saleId = 'sl_e2e_1';
  K.state.salesLedger.push({
    id: saleId, invNo: 'INV-E2E-1', branchDoc: 'WH1-9901', customer: 'አቶ ዳዊት', branch: br,
    itemId: it.id, itemName: it.name, qty: 20, orderedQty: 20, dispatchedQty: 0,
    unit: 'ካርቶን', unitFactor: 1, unitPrice: 1350, vatAmt: 0, total: 27000, cost: 1150, profit: 4000,
    payments: [{ method: 'ንግድ ባንክ', amount: 27000 }], status: 'valid', fulfillmentStatus: 'PENDING_LOAD',
    date: K.todayEatIso(), recordedBy: 'ዋና ባለቤት'
  });
  K.invalidateCaches();
  assert.equal(K.getReservedQty(it.id, br), 20);
  assert.equal(K.getAvailableStock(it, br), startStock - 20);

  // 2. Partial load of 8 units -> stock=72, reserved=12, available=60, Gate Pass issued!
  const ok = sandbox.KoraTrade.fulfillSaleLines('INV-E2E-1', { [saleId]: 8 }, 'Driver A', 'AA-123', '');
  assert.equal(ok, true);
  assert.equal(K.getItemStock(it, br), startStock - 8);
  assert.equal(K.getReservedQty(it.id, br), 12);
  assert.equal(K.getAvailableStock(it, br), startStock - 20);
  const gp = K.state.gatePasses.find((g) => g.docNo === 'INV-E2E-1');
  assert.ok(gp && gp.status === 'ISSUED', 'Gate Pass must be issued upon dispatch');

  // 3. Void the sale -> dispatched 8 units return to stock (=80), reserved=0, Gate Pass voided!
  sandbox.KoraTrade.toggleSaleVoid('INV-E2E-1');
  assert.equal(K.getItemStock(it, br), startStock);
  assert.equal(K.getReservedQty(it.id, br), 0);
  assert.equal(gp.status, 'VOIDED');
});

test('v51 Phase 1 Commerce Pro: Multi-Currency FX, Multi-UoM, Tiered Pricing & Zero Margin Leak', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;
  const E = sandbox.KoraEvents;

  // 1. Multi-Currency FX math
  K.state.fxRates.USD = 128;
  assert.equal(C.convertFromEtb(1280, 'USD'), 10);
  assert.equal(C.fmtCurrency(1280, 'USD'), '$10.00');

  // 2. Multi-UoM conversion (Piece, Dozen, Metric Ton, 20ft Container)
  const metalItem = { id: 'it_m', name: 'Angle 40x40', packSize: 10, unitIdx: 1, unitWeightKg: 25 };
  assert.equal(C.convertToBaseQty(10, 'PCS', metalItem), 1);   // 10 pcs / 10 packSize = 1 pack
  assert.equal(C.convertToBaseQty(2, 'DOZEN', metalItem), 24);
  assert.equal(C.convertToBaseQty(1, 'TON', metalItem), 40);   // 1000 kg / 25 kg = 40 base units
  assert.equal(C.convertToBaseQty(1, 'TEU_20FT', metalItem), 200);
  assert.equal(C.estimateWeightKg(40, metalItem), 1000);

  // 3. Publish Listing + Tiered Bulk Pricing + STRICT Zero Margin Leak
  let publishedEvent = null;
  E.on('LISTING_PUBLISHED', (ev) => { publishedEvent = ev; });

  const pub = C.publishItemListing({
    itemId: 'it_1', titleAm: 'የታሸገ ምርት ሀ', titleEn: 'Packaged Product A',
    basePrice: 1350, moq: 5, baseUom: 'CARTON', incoterm: 'FOB',
    tiers: [{ minQty: 10, unitPrice: 1290 }, { minQty: 50, unitPrice: 1200 }]
  });
  assert.equal(pub.ok, true);
  assert.equal(pub.listing.landedCost, undefined, 'landedCost must NEVER leak into marketplace listing');
  assert.equal(pub.listing.floorPrice, undefined, 'floorPrice must NEVER leak into marketplace listing');
  assert.equal(C.resolveTierPriceEtb(1350, pub.listing.tiers, 5), 1350);
  assert.equal(C.resolveTierPriceEtb(1350, pub.listing.tiers, 15), 1290);
  assert.equal(C.resolveTierPriceEtb(1350, pub.listing.tiers, 60), 1200);
  assert.ok(publishedEvent && publishedEvent.eventName === 'LISTING_PUBLISHED');
  assert.ok(E.getOutbox().some((x) => x.eventName === 'LISTING_PUBLISHED'));
});

test('v51 Phase 1 Zero-Oversell Stress Test: 20 Concurrent Checkouts on 10 Units + Auto-Expiry & SQL RLS', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;
  const br = 'ዋና መጋዘን';
  const it = K.state.inventory.find((x) => x.id === 'it_1');
  it.branchStock[br] = 10;
  K.invalidateCaches();

  // 20 rapid reservations of 1 unit each on 10 available -> exactly 10 succeed, 10 rejected!
  let okCnt = 0, failCnt = 0;
  const ids = [];
  for (let i = 0; i < 20; i++) {
    const r = C.reserveStockAtomic({ idempotencyKey: `stress_${i}`, itemId: it.id, branch: br, baseQty: 1, ttlMinutes: 15 });
    if (r.ok) { okCnt++; ids.push(r.reservation.id); }
    else { failCnt++; assert.equal(r.error, 'INSUFFICIENT_STOCK'); }
  }
  assert.equal(okCnt, 10, 'Exactly 10 reservations must succeed');
  assert.equal(failCnt, 10, 'Excess 10 reservations must be rejected (Zero Oversell)');
  assert.equal(K.getAvailableStock(it, br), 0);

  // Idempotency replay returns already_reserved without double-counting
  const dup = C.reserveStockAtomic({ idempotencyKey: 'stress_0', itemId: it.id, branch: br, baseQty: 1 });
  assert.equal(dup.ok, true);
  assert.equal(dup.status, 'already_reserved');
  assert.equal(K.getAvailableStock(it, br), 0);

  // Releasing 3 reservations restores available stock to 3
  assert.equal(C.releaseReservation(ids[0]), true);
  assert.equal(C.releaseReservation(ids[1]), true);
  assert.equal(C.releaseReservation(ids[2]), true);
  assert.equal(K.getAvailableStock(it, br), 3);

  // Expiring remaining reservations restores full 10
  K.state.stockReservations.forEach((r) => { if (r.status === 'ACTIVE') r.expiresAt = Date.now() - 1000; });
  C.sweepExpiredReservations();
  assert.equal(K.getAvailableStock(it, br), 10);

  // Verify SQL Migration Schema & Strict 4-Role RLS Contract
  const sql = fs.readFileSync('./supabase/migrations/20261226_v44_commerce_foundation.sql', 'utf8');
  for (const tbl of ['user_role_memberships', 'currencies_fx_rates', 'uom_definitions', 'mkt_listings', 'mkt_price_tiers', 'inv_stock_reservations', 'sys_outbox_events']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing SQL table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }
  assert.ok(sql.includes('FOR UPDATE'), 'SQL reservation RPC must lock stock row with FOR UPDATE');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_publish_listing('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_reserve_stock_atomic('));
  const mktTblBlock = sql.split('CREATE TABLE IF NOT EXISTS public.mkt_listings')[1].split(');')[0];
  assert.ok(!mktTblBlock.includes('landed_cost') && !mktTblBlock.includes('floor_price'), 'mkt_listings table must never store cost/floor margin columns');
});

test('v51 Phase 2 Double-Entry Escrow Invariants, Multi-Seller Split, Partial Refund & Idempotency', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-escrow.js', 'utf8'), sandbox, { filename: 'kora-escrow.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });

  const K = sandbox.Kora;
  const E = sandbox.KoraEscrow;
  const C = sandbox.KoraCommerce;

  // 1. Multi-Seller Cart Split Checkout (2 distinct sellers in 1 checkout)
  const ck = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: 'Product A', seller: 'Seller Alpha', qty: 5, unit: 'Carton', basePrice: 1000 },
    { id: 'ad_ext_1', itemId: '', title: 'Product B', seller: 'Seller Beta', qty: 2, unit: 'Pcs', basePrice: 1500 }
  ], { paymentMode: 'ESCROW', gateway: 'TELEBIRR', buyerName: 'Buyer One', freightEtb: 400, idempotencyKey: 'ck_split_1' });

  assert.equal(ck.ok, true);
  assert.equal(ck.subOrders.length, 2, 'Cart must split into 2 Seller Sub-Orders');
  const [subA, subB] = ck.subOrders;
  assert.equal(subA.state, 'CONFIRMED_ESCROW');
  assert.equal(subB.state, 'CONFIRMED_ESCROW');
  assert.equal(K.getReservedQty('it_1', 'ዋና መጋዘን'), 5);

  // Duplicate Checkout Idempotency Replay -> zero duplicate orders or escrow double-hold
  const dupCk = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: 'Product A', seller: 'Seller Alpha', qty: 5, unit: 'Carton', basePrice: 1000 }
  ], { paymentMode: 'ESCROW', idempotencyKey: 'ck_split_1' });
  assert.equal(dupCk.status, 'already_checked_out');
  assert.equal(E.verifyLedgerInvariant('ETB').balanced, true);

  // Duplicate Webhook Replay on Escrow Hold -> idempotent!
  const dupHold = E.holdEscrow({ subOrderId: subA.id, buyerId: subA.buyerUserId, amountEtb: subA.grandTotalEtb, idempotencyKey: `ck_split_1:escrow:${subA.id}` });
  assert.equal(dupHold.status, 'already_posted');

  // 2. Illegal State Transition Guard & Optimistic Lock Check
  const badJump = C.transitionSubOrder(subA.id, 'SETTLED', { expectedVersion: subA.stateVersion });
  assert.equal(badJump.ok, false);
  assert.equal(badJump.error, 'ILLEGAL_STATE_TRANSITION');
  const staleVer = C.transitionSubOrder(subA.id, 'ASSIGNED', { expectedVersion: 999 });
  assert.equal(staleVer.ok, false);
  assert.equal(staleVer.error, 'CONCURRENT_MODIFICATION');

  // 3. Seller Beta cancels independently (Multi-Seller Mixed Refund) -> Seller Alpha unaffected!
  const cancelB = C.transitionSubOrder(subB.id, 'CANCELLED', { expectedVersion: subB.stateVersion, note: 'Out of stock' });
  assert.equal(cancelB.ok, true);
  assert.equal(subB.escrowHeldEtb, 0);
  assert.equal(subA.state, 'CONFIRMED_ESCROW');

  // 4. Seller Alpha completes full happy path: CONFIRMED_ESCROW -> ASSIGNED -> IN_TRANSIT -> EPOD_VERIFIED -> SETTLED
  assert.equal(C.transitionSubOrder(subA.id, 'ASSIGNED', { expectedVersion: subA.stateVersion }).ok, true);
  const stockBefore = K.getItemStock(K.state.inventory.find((x) => x.id === 'it_1'), 'ዋና መጋዘን');
  assert.equal(C.transitionSubOrder(subA.id, 'IN_TRANSIT', { expectedVersion: subA.stateVersion }).ok, true);
  assert.equal(K.getItemStock(K.state.inventory.find((x) => x.id === 'it_1'), 'ዋና መጋዘን'), stockBefore - 5);
  assert.equal(K.getReservedQty('it_1', 'ዋና መጋዘን'), 0);
  assert.equal(C.transitionSubOrder(subA.id, 'EPOD_VERIFIED', { expectedVersion: subA.stateVersion }).ok, true);
  assert.equal(C.transitionSubOrder(subA.id, 'SETTLED', { expectedVersion: subA.stateVersion, carrierId: 'CARRIER_1' }).ok, true);

  // Verify Double-Entry Ledger Invariant holds strictly after Hold + Cancel Refund + Multi-Split Settlement!
  const inv = E.verifyLedgerInvariant('ETB');
  assert.equal(inv.balanced, true, 'Double-Entry Ledger must balance strictly');
  assert.equal(inv.escrowBalanceMinor, 0, 'Escrow balance must return to 0 after all orders cancel/settle');
  const sum = E.getEscrowSummary('ETB');
  assert.ok(sum.sellerPayableEtb > 0 && sum.carrierPayableEtb === 200 && sum.platformFeeEtb > 0);
});

test('v51 Phase 2 Alibaba RFQ Negotiation, Expiry Guard, Hybrid B2B Credit & SQL Contracts', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-escrow.js', 'utf8'), sandbox, { filename: 'kora-escrow.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;

  // 1. RFQ Create -> Seller Counter -> Accept via B2B_CREDIT (bridges to K.state.creditLedger!)
  const r1 = C.createRfq({ listingId: 'inv_it_1', qty: 10, uom: 'CARTON', targetPriceEtb: 1200, validHours: 24 });
  assert.equal(r1.ok, true);
  assert.equal(C.counterRfq(r1.rfq.id, 1250, 24, 'Best wholesale rate').ok, true);
  const creditsBefore = K.state.creditLedger.length;
  const acc = C.acceptRfq(r1.rfq.id, { paymentMode: 'B2B_CREDIT', buyerName: 'አቶ ዳዊት' });
  assert.equal(acc.ok, true);
  assert.equal(r1.rfq.status, 'ACCEPTED');
  assert.equal(K.state.creditLedger.length, creditsBefore + 1, 'B2B Credit checkout must write to creditLedger');
  assert.equal(K.state.creditLedger[0].total, 12500);

  // 2. Expired RFQ cannot be accepted
  const r2 = C.createRfq({ listingId: 'inv_it_1', qty: 5, uom: 'CARTON', targetPriceEtb: 1200, validHours: 1 });
  r2.rfq.expiresAt = Date.now() - 5000;
  const expAcc = C.acceptRfq(r2.rfq.id, { paymentMode: 'ESCROW' });
  assert.equal(expAcc.ok, false);
  assert.equal(expAcc.error, 'RFQ_EXPIRED');
  assert.equal(r2.rfq.status, 'EXPIRED');

  // 3. Verify Phase 2 SQL Migration Schema, Append-Only Trigger & RLS
  const sql = fs.readFileSync('./supabase/migrations/20261226_v45_orders_rfq_escrow.sql', 'utf8');
  for (const tbl of ['mkt_rfqs', 'mkt_rfq_offers', 'mkt_parent_orders', 'mkt_sub_orders', 'mkt_sub_order_lines', 'fin_ledger_accounts', 'fin_ledger_entries']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing SQL table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }
  assert.ok(sql.includes('trg_fin_ledger_immutable'), 'fin_ledger_entries must have append-only immutability trigger');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_payment_webhook_confirm('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_transition_sub_order('));
});

test('v51 Phase 3 End-to-End Uber Freight Chain: Checkout -> Auto-Load -> Blind Bid -> Tally/GatePass -> Offline e-POD -> Escrow Settlement', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-escrow.js', 'utf8'), sandbox, { filename: 'kora-escrow.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });
  vm.runInNewContext(fs.readFileSync('./kora-freight.js', 'utf8'), sandbox, { filename: 'kora-freight.js' });

  const K = sandbox.Kora;
  const E = sandbox.KoraEscrow;
  const C = sandbox.KoraCommerce;
  const F = sandbox.KoraFreight;

  const br = 'ዋና መጋዘን';
  const it = K.state.inventory.find((x) => x.id === 'it_1');
  const startStock = K.getItemStock(it, br);

  // 1. Checkout via Escrow -> ORDER_CONFIRMED auto-triggers Freight Load creation (Waterfall starts OWN)
  const ck = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: it.name, seller: K.getOrgName(), qty: 10, unit: 'Carton', basePrice: 1350 }
  ], { paymentMode: 'ESCROW', gateway: 'TELEBIRR', buyerName: 'Buyer Freight', deliveryAddress: 'Bole', freightEtb: 3000, idempotencyKey: 'e2e_frt_1' });
  assert.equal(ck.ok, true);
  const sub = ck.subOrders[0];
  assert.equal(K.state.frtLoads.length, 1, 'ORDER_CONFIRMED must automatically create Freight Load');
  const load = K.state.frtLoads[0];
  assert.equal(load.subOrderId, sub.id);
  assert.equal(load.dispatchTier, 'OWN');

  // 2. Escalate Waterfall OWN -> 3PL -> OPEN_BOARD & place 2 competing blind bids
  assert.equal(F.escalateWaterfall(load.id).load.dispatchTier, '3PL');
  assert.equal(F.escalateWaterfall(load.id).load.dispatchTier, 'OPEN_BOARD');
  const b1 = F.placeBid({ loadId: load.id, carrierId: 'car_3pl_1', bidAmountEtb: 2800, etaMinutes: 30 });
  const b2 = F.placeBid({ loadId: load.id, carrierId: 'car_mkt_1', bidAmountEtb: 2500, etaMinutes: 45 });
  assert.equal(b1.ok && b2.ok, true);

  // 3. Accept lower bid (b2) -> b1 auto-rejected, Load & Sub-Order advance to ASSIGNED
  const acc = F.acceptBid(b2.bid.id);
  assert.equal(acc.ok, true);
  assert.equal(b2.bid.status, 'ACCEPTED');
  assert.equal(b1.bid.status, 'REJECTED');
  assert.equal(load.status, 'ASSIGNED');
  assert.equal(sub.state, 'ASSIGNED');

  // 4. Warehouse Tally Handoff -> Gate Pass issued, Load & Sub-Order move to IN_TRANSIT, Stock deducted
  const disp = F.dispatchLoadInTransit(load.id);
  assert.equal(disp.ok, true);
  assert.equal(load.status, 'IN_TRANSIT');
  assert.equal(sub.state, 'IN_TRANSIT');
  assert.equal(K.getItemStock(it, br), startStock - 10);
  assert.equal(K.getReservedQty(it.id, br), 0);
  assert.ok(disp.gatePass && disp.gatePass.status === 'ISSUED');

  // 5. GPS Telemetry Ping updates remaining distance & ETA
  const ping = F.recordTelemetryPing({ loadId: load.id, lat: load.dropLat - 0.005, lng: load.dropLng, speedKmh: 30 });
  assert.equal(ping.ok, true);
  assert.ok(ping.remainingKm > 0 && ping.etaMinutes >= 3);

  // 6. Offline Triple-Factor e-POD: wrong OTP rejected, valid OTP + Geofence accepted
  const badOtp = F.submitEpod({ loadId: load.id, otpCode: '0000', receiverName: 'Wrong' });
  assert.equal(badOtp.ok, false);
  assert.equal(badOtp.error, 'INVALID_OTP');

  const epod = F.submitEpod({
    loadId: load.id, otpCode: load.otpCode, receiverName: 'Ato Dawit',
    geoLat: load.dropLat, geoLng: load.dropLng, idempotencyKey: 'epod_e2e_1'
  });
  assert.equal(epod.ok, true);
  assert.equal(epod.epod.geofenceFlagged, false);
  assert.equal(epod.epod.hasShortage, false);
  assert.equal(load.status, 'DELIVERED');
  assert.equal(sub.state, 'EPOD_VERIFIED');

  // Duplicate offline e-POD sync replay -> strictly idempotent
  const dupEpod = F.submitEpod({ loadId: load.id, otpCode: load.otpCode, receiverName: 'Ato Dawit', idempotencyKey: 'epod_e2e_1' });
  assert.equal(dupEpod.status, 'already_verified');

  // 7. Final Escrow Settlement -> Double-Entry Ledger strictly balanced & Escrow == 0!
  const setRes = C.transitionSubOrder(sub.id, 'SETTLED', { expectedVersion: sub.stateVersion, carrierId: load.assignedCarrierId });
  assert.equal(setRes.ok, true);
  const inv = E.verifyLedgerInvariant('ETB');
  assert.equal(inv.balanced, true);
  assert.equal(inv.escrowBalanceMinor, 0);
});

test('v51 Phase 3 Breakdown Relay Leg, Shortage Dispute, Rate Engine & SQL RLS', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  vm.runInNewContext(fs.readFileSync('./kora-events.js', 'utf8'), sandbox, { filename: 'kora-events.js' });
  vm.runInNewContext(fs.readFileSync('./kora-escrow.js', 'utf8'), sandbox, { filename: 'kora-escrow.js' });
  vm.runInNewContext(fs.readFileSync('./kora-commerce.js', 'utf8'), sandbox, { filename: 'kora-commerce.js' });
  vm.runInNewContext(fs.readFileSync('./kora-freight.js', 'utf8'), sandbox, { filename: 'kora-freight.js' });

  const F = sandbox.KoraFreight;
  const C = sandbox.KoraCommerce;

  // Rate Engine checks
  assert.equal(F.recommendVehicleClass(1000), 'PICKUP');
  assert.equal(F.recommendVehicleClass(5000), 'ISUZU_FSR');
  assert.equal(F.recommendVehicleClass(18000), 'SINO_20T');
  assert.equal(F.recommendVehicleClass(28000), 'FLATBED_40FT');
  const rate = F.calculateFreightRate({ distanceKm: 50, weightKg: 12000 });
  assert.equal(rate.vehicleClass, 'SINO_20T');
  assert.ok(rate.estimatedRateEtb > 10000);

  // Breakdown Relay Leg 2 + Shortage e-POD -> Auto-Dispute!
  const ck = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: 'Steel Pack', seller: 'Kora', qty: 10, unit: 'Carton', basePrice: 1000 }
  ], { paymentMode: 'ESCROW', idempotencyKey: 'e2e_relay_1' });
  const sub = ck.subOrders[0];
  const leg1 = sandbox.Kora.state.frtLoads[0];
  F.instantBookLoad(leg1.id, 'car_3pl_1');
  F.dispatchLoadInTransit(leg1.id);

  // Truck breaks down mid-route -> Relay Leg 2 created on OPEN_BOARD inheriting OTP!
  const rel = F.triggerRelayBreakdown(leg1.id, { currentLat: 8.95, currentLng: 38.77, reason: 'Engine fault' });
  assert.equal(rel.ok, true);
  assert.equal(leg1.status, 'RELAY_NEEDED');
  assert.equal(rel.relayLoad.legSeq, 2);
  assert.equal(rel.relayLoad.dispatchTier, 'OPEN_BOARD');
  assert.equal(rel.relayLoad.otpHash, leg1.otpHash);

  // Complete Leg 2 with a 2-unit shortage & far GPS (geofence flag) -> Sub-Order auto-opens DISPUTED!
  F.instantBookLoad(rel.relayLoad.id, 'car_mkt_1');
  rel.relayLoad.status = 'IN_TRANSIT';
  const ep = F.submitEpod({
    loadId: rel.relayLoad.id, otpCode: rel.relayLoad.otpCode, receiverName: 'Receiver B',
    deliveredQtyMap: { it_1: 8 }, geoLat: rel.relayLoad.dropLat + 0.05, geoLng: rel.relayLoad.dropLng
  });
  assert.equal(ep.ok, true);
  assert.equal(ep.epod.hasShortage, true);
  assert.equal(ep.epod.geofenceFlagged, true);
  assert.equal(sub.state, 'DISPUTED', 'Shortage on e-POD must freeze settlement in DISPUTED state');

  // Verify Phase 3 SQL Migration & Blind Auction RLS
  const sql = fs.readFileSync('./supabase/migrations/20261226_v46_freight_loadboard.sql', 'utf8');
  for (const tbl of ['frt_carriers', 'frt_loads', 'frt_load_bids', 'frt_telemetry_pings', 'frt_epod_records']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing SQL table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }
  assert.ok(sql.includes('CREATE POLICY bids_blind_read ON public.frt_load_bids'), 'Blind auction RLS required');
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_instant_book_load('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_accept_freight_bid('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_submit_epod_offline('));
});

test('v51 Phase 4 Full Super-Platform E2E: Shortage e-POD -> Auto Dispute -> Partial Split -> Automated Payout Batch -> Double-Entry Zero-Drift', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-platform.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const E = sandbox.KoraEscrow;
  const C = sandbox.KoraCommerce;
  const F = sandbox.KoraFreight;
  const P = sandbox.KoraPlatform;

  // 1. Checkout via Escrow (10 units * 1000 = 10,000 + 2,000 freight = 12,000 ETB)
  const ck = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: 'Metal Pack', seller: K.getOrgName(), qty: 10, unit: 'Carton', basePrice: 1000 }
  ], { paymentMode: 'ESCROW', gateway: 'TELEBIRR', buyerName: 'Buyer Disputer', freightEtb: 2000, idempotencyKey: 'e2e_v51_1' });
  assert.equal(ck.ok, true);
  const sub = ck.subOrders[0];
  const load = K.state.frtLoads[0];

  // 2. Book 3PL Carrier, Dispatch, and Deliver with 2-unit shortage -> Auto-opens Dispute Case!
  assert.equal(F.instantBookLoad(load.id, 'car_3pl_1').ok, true);
  assert.equal(F.dispatchLoadInTransit(load.id).ok, true);
  const ep = F.submitEpod({
    loadId: load.id, otpCode: load.otpCode, receiverName: 'Site Mgr',
    deliveredQtyMap: { it_1: 8 }, geoLat: load.dropLat, geoLng: load.dropLng
  });
  assert.equal(ep.ok, true);
  assert.equal(sub.state, 'DISPUTED');
  assert.equal(K.state.mktDisputes.length, 1, 'SUB_ORDER_DISPUTED event must auto-create Dispute Case');
  const disp = K.state.mktDisputes[0];
  assert.equal(disp.status, 'OPEN');

  // 3. Resolve Dispute with Partial Split: 2,000 refund to buyer + 2,000 to carrier + 8,000 to seller
  const badSplit = P.resolveDispute(disp.id, { buyerRefundEtb: 15000, carrierReleaseEtb: 1000 });
  assert.equal(badSplit.ok, false);
  assert.equal(badSplit.error, 'SPLIT_EXCEEDS_ESCROW');

  const res = P.resolveDispute(disp.id, { buyerRefundEtb: 2000, carrierReleaseEtb: 2000, resolutionNote: '2 units short compensated' });
  assert.equal(res.ok, true);
  assert.equal(disp.status, 'RESOLVED_PARTIAL');
  assert.equal(disp.sellerReleaseEtb, 8000);
  assert.equal(sub.state, 'SETTLED');
  assert.equal(E.verifyLedgerInvariant('ETB').escrowBalanceMinor, 0);

  // 4. Automated Payout Batch sweeps Seller (8,000) & Carrier (2,000) -> PAYOUT_CLEARING (10,000 total)
  const payablesBefore = E.getPayableBalances('ETB');
  assert.equal(payablesBefore.length, 2);
  const pb = P.executePayoutBatch({ gateway: 'CBE_BANK', bankRef: 'FT261299', idempotencyKey: 'pb_e2e_1' });
  assert.equal(pb.ok, true);
  assert.equal(pb.batch.totalEtb, 10000);
  assert.equal(pb.batch.recipientCount, 2);
  assert.equal(E.getPayableBalances('ETB').length, 0, 'All payables must be cleared to 0 after Payout Batch');

  // Idempotency replay of Payout Batch -> zero duplicate disbursement
  const dupPb = P.executePayoutBatch({ gateway: 'CBE_BANK', idempotencyKey: 'pb_e2e_1' });
  assert.equal(dupPb.status, 'already_executed');

  // Verify strict Double-Entry Invariant holds after Hold + Dispute Split + Payout Disbursement!
  const inv = E.verifyLedgerInvariant('ETB');
  assert.equal(inv.balanced, true, 'Double-Entry Ledger must balance with zero drift');
  assert.equal(inv.netAccountSumMinor, 0);
  assert.equal(E.getEscrowSummary('ETB').payoutClearedEtb, 10000);
});

test('v51 Phase 4 Scorecards, Carrier KYC, Multi-Role Portal Switcher RBAC & SQL Contracts', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-platform.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const P = sandbox.KoraPlatform;

  // Scorecards & KYC toggle
  const sc = P.computeScorecards();
  assert.ok(sc.sellers.length >= 1 && sc.carriers.length >= 1);
  const kycRes = P.toggleCarrierKyc('car_mkt_1');
  assert.equal(kycRes.ok, true);
  assert.equal(kycRes.carrier.kycVerified, false);
  assert.equal(P.toggleCarrierKyc('car_mkt_1').carrier.kycVerified, true);

  // Owner can switch across all 5 portals (AUTO, BUYER, SELLER, CARRIER, ADMIN)
  assert.equal(P.switchPortal('CARRIER').ok, true);
  assert.equal(K.state.activeMainTab, 'dispatch');
  assert.equal(P.switchPortal('ADMIN').ok, true);
  assert.equal(K.state.activeMainTab, 'setup:platform');

  // Non-owner (Driver) MUST be blocked from escalating into ADMIN portal or running payouts!
  K.state.activeUserId = 'u_drv';
  assert.equal(P.switchPortal('ADMIN').ok, false);
  assert.equal(P.switchPortal('ADMIN').error, 'PORTAL_FORBIDDEN');
  assert.equal(P.executePayoutBatch({ gateway: 'TELEBIRR' }).error, 'FORBIDDEN');

  // Verify Phase 4 SQL Migration Schema, RLS & Atomic RPCs
  const sql = fs.readFileSync('./supabase/migrations/20261226_v47_payouts_disputes_scorecards.sql', 'utf8');
  for (const tbl of ['fin_payout_batches', 'fin_payout_items', 'mkt_disputes', 'plt_entity_scorecards']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS public.${tbl}`), `Missing SQL table ${tbl}`);
    assert.ok(sql.includes(`ALTER TABLE public.${tbl} ENABLE ROW LEVEL SECURITY`), `Missing RLS on ${tbl}`);
  }
  assert.ok(sql.includes('PAYOUT_CLEARING'));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_execute_payout_batch('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.rpc_resolve_dispute_split('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_upsert_fx_rates_batch('));
  assert.ok(sql.includes('CREATE OR REPLACE FUNCTION public.fn_prune_old_telemetry('));
});

test('v51 Uber Freight Grade: Smart Matching (Pickup/FSR/Eurotracker/Trailer), Auto-Geofence, Detention Fee, Strict e-POD Trust Gate & Offline Queue', async () => {
  const store = new Map();
  let onlineFlag = true;
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { get onLine() { return onlineFlag; }, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      head: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '' }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-freight-driver.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const F = sandbox.KoraFreight;
  const D = sandbox.KoraDriver;

  // 1. Vehicle aliases (Pickup, FSR, Eurotracker, Trailer) & transparent itemized rate breakdown
  assert.equal(F.normalizeVehicleClass('Pickup'), 'PICKUP');
  assert.equal(F.normalizeVehicleClass('FSR'), 'ISUZU_FSR');
  assert.equal(F.normalizeVehicleClass('Eurotracker'), 'SINO_20T');
  assert.equal(F.normalizeVehicleClass('Trailer'), 'FLATBED_40FT');
  const quote = F.calculateFreightRate({ distanceKm: 40, weightKg: 18000, vehicleClass: 'Eurotracker', roadCondition: 'HEAVY' });
  assert.equal(quote.vehicleClass, 'SINO_20T');
  assert.ok(quote.breakdown.baseChargeEtb > 0 && quote.breakdown.distanceChargeEtb > 0 && quote.breakdown.fuelSurchargeEtb > 0);
  assert.equal(quote.detentionRatePerHrEtb, 500);

  // 2. Smart Matching ranks carriers by capacity & deadhead distance (22T load filters out 7T FSR & 20T Eurotracker -> selects 35T Trailer!)
  const heavyLoad = F.createFreightLoad({
    pickupName: 'Main WH', pickupLat: 8.91, pickupLng: 38.76,
    dropoffName: 'Adama', dropLat: 8.54, dropLng: 39.27,
    weightKg: 22000, vehicleReq: 'Trailer', bookingMode: 'INSTANT'
  }).load;
  const ranked = F.rankCarriersForLoad(heavyLoad);
  assert.equal(ranked.length, 1, 'Only 35T Trailer satisfies 22,000kg capacity requirement');
  assert.equal(ranked[0].id, 'car_trl_1');
  assert.ok(ranked[0].matchScore > 0 && ranked[0].matchScore <= 100);

  // 3. Assign, Dispatch & Automatic Arrival Geofencing (<= 500m triggers ARRIVED + Geofence Event + Detention clock)
  assert.equal(F.instantBookLoad(heavyLoad.id, 'car_trl_1').ok, true);
  assert.equal(F.dispatchLoadInTransit(heavyLoad.id).ok, true);
  let arrivalEvent = null;
  sandbox.KoraEvents.on('GEOFENCE_DROPOFF_ARRIVED', (ev) => { arrivalEvent = ev; });

  const pingArr = F.recordTelemetryPing({ loadId: heavyLoad.id, lat: heavyLoad.dropLat, lng: heavyLoad.dropLng, speedKmh: 0 });
  assert.equal(pingArr.ok, true);
  assert.equal(heavyLoad.status, 'ARRIVED', 'Entering <= 500m dropoff geofence must auto-transition to ARRIVED');
  assert.ok(arrivalEvent && arrivalEvent.eventName === 'GEOFENCE_DROPOFF_ARRIVED');
  assert.ok(heavyLoad.arrivedDropoffAt > 0);

  // 4. Detention / Waiting Fee (90 min free for Trailer; 150 min wait = 60 min billable = 1 hr * 650 ETB)
  heavyLoad.arrivedDropoffAt = Date.now() - 150 * 60000;
  const det = F.calculateDetentionFee(heavyLoad);
  assert.equal(det.billableMins, 60);
  assert.equal(det.detentionFeeEtb, 650);

  // 5. Strict Zero-Bypass e-POD Trust Gate: blocks closure when no OTP/QR/Sig/Photo provided!
  const blocked = F.submitEpod({ loadId: heavyLoad.id, receiverName: 'No Proof', allowAltProof: true });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'EPOD_PROOF_REQUIRED');
  assert.equal(heavyLoad.status, 'ARRIVED', 'Trip must NOT close without valid e-POD proof');

  // Offline e-POD via QR payload -> succeeds locally & queues in Driver Offline Queue!
  onlineFlag = false;
  const qrRes = F.submitEpod({
    loadId: heavyLoad.id, qrPayload: heavyLoad.qrToken, receiverName: 'Site Eng',
    geoLat: heavyLoad.dropLat, geoLng: heavyLoad.dropLng, allowAltProof: true
  });
  assert.equal(qrRes.ok, true);
  assert.equal(qrRes.epod.qrVerified, true);
  assert.equal(heavyLoad.status, 'DELIVERED');
  assert.equal(D.getOfflineQueueCount(), 1, 'Offline e-POD must persist in Driver Offline Queue');

  // Reconnect -> Auto-sync flushes Driver Offline Queue cleanly!
  onlineFlag = true;
  const syncRes = await D.syncOfflineQueue();
  assert.equal(syncRes.synced, 1);
  assert.equal(D.getOfflineQueueCount(), 0);

  // 6. Transparent Settlement Statement includes Detention Fee & Platform Fee math
  const st = F.computeLoadSettlement(heavyLoad);
  assert.equal(st.detentionFeeEtb, 650);
  assert.equal(st.grossFreightEtb, K.round2(st.baseFreightEtb + 650));
  assert.equal(st.netCarrierPayoutEtb, K.round2(st.grossFreightEtb - st.platformFeeEtb));

  // Verify v51 SQL Migration Contract
  const sql = fs.readFileSync('./supabase/migrations/20261226_v48_freight_detention_geofence.sql', 'utf8');
  assert.ok(sql.includes('frt_geofence_events') && sql.includes('detention_fee_minor') && sql.includes('rpc_record_geofence_event'));
});

test('v51 Amazon & Alibaba Commerce Pro: Typo-Tolerant Search, Faceted Filters, Live Stock Status, Technical Specs, Verified Reviews & Freight-Coupled Checkout', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-commerce-pdp.js', 'kora-freight.js', 'kora-platform.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;
  const Pdp = sandbox.KoraCommercePdp;

  // 1. Publish listing with Technical Specs (size, thickness, grade, batch) & Bulk Tiers
  const pub = C.publishItemListing({
    itemId: 'it_1', titleAm: 'አንግል ብረት 40×40', titleEn: 'Angle Iron 40x40',
    basePrice: 1350, moq: 5, baseUom: 'CARTON', incoterm: 'LOCAL_DELIVERY', leadTimeHrs: 12,
    tiers: [{ minQty: 11, unitPrice: 1280 }, { minQty: 51, unitPrice: 1200 }],
    specs: { size: '40x40mm', thickness: '2.0mm', grade: 'Q235 Steel', batch: 'B-2026-09' },
    location: 'ዋና መጋዘን'
  });
  assert.equal(pub.ok, true);
  assert.equal(pub.listing.specs.thickness, '2.0mm');

  // 2. Typo-Tolerant Search ("Angl Iorn" matches "Angle Iron 40x40" & "2.0mm" spec matches!)
  K.state.lang = 'en';
  const fuzzy1 = Pdp.queryMarketplace({ query: 'Angl Iorn' });
  assert.ok(fuzzy1.items.some((x) => x.itemId === 'it_1'), 'Typo-tolerant search must match Angle Iron with typos');
  const specFilter = Pdp.queryMarketplace({ spec: '2.0mm' });
  assert.equal(specFilter.items.length, 1);
  assert.equal(specFilter.items[0].itemId, 'it_1');

  // 3. Live Stock Status (In Stock vs Low Stock vs Lead Time)
  const it1 = K.state.inventory.find((x) => x.id === 'it_1');
  assert.equal(Pdp.getLiveStockStatus(pub.listing, it1).code, 'IN_STOCK');
  it1.branchStock = { 'ዋና መጋዘን': 6 }; K.invalidateCaches();
  assert.equal(Pdp.getLiveStockStatus(pub.listing, it1).code, 'LOW_STOCK');
  it1.branchStock = { 'ዋና መጋዘን': 0 }; K.invalidateCaches();
  assert.equal(Pdp.getLiveStockStatus(pub.listing, it1).code, 'LEAD_TIME');
  // Restore stock for checkout test
  it1.branchStock = { 'ዋና መጋዘን': 80 }; K.invalidateCaches();

  // 4. Freight-Coupled Express Estimate + Verified Buyer Review after Settlement
  const frtEst = Pdp.estimateOrderFreight([{ itemId: 'it_1', qty: 10 }], 20);
  assert.ok(frtEst.estimatedRateEtb > 0 && frtEst.etaMinutes > 0);

  // Unverified review before purchase
  const rev1 = Pdp.submitReview({ listingId: pub.listing.id, rating: 4, comment: 'Good specs' });
  assert.equal(rev1.ok, true);
  assert.equal(rev1.review.verifiedPurchase, false);

  // Complete a purchase -> SETTLED -> subsequent review automatically earns verifiedPurchase = true!
  const ck = C.checkoutItems([
    { id: pub.listing.id, itemId: 'it_1', title: pub.listing.title, seller: pub.listing.seller, qty: 5, unit: 'Carton', appliedPriceEtb: 1350 }
  ], { paymentMode: 'ESCROW', freightEtb: frtEst.estimatedRateEtb, idempotencyKey: 'ck_rev_v51' });
  const sub = ck.subOrders[0];
  C.transitionSubOrder(sub.id, 'ASSIGNED', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'IN_TRANSIT', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'EPOD_VERIFIED', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'SETTLED', { expectedVersion: sub.stateVersion });

  const rev2 = Pdp.submitReview({ listingId: pub.listing.id, rating: 5, comment: 'Exact thickness & on-time delivery!' });
  assert.equal(rev2.ok, true);
  assert.equal(rev2.review.verifiedPurchase, true, 'Buyer with SETTLED order must earn Verified Purchase badge');
  const rSum = Pdp.getReviewSummary(pub.listing.id);
  assert.equal(rSum.count, 2);
  assert.equal(rSum.avg, 4.5);
  assert.equal(rSum.verifiedCount, 1);

  // 5. Verify Sticky PDP Bar, Zero Placeholders & v51 SQL Migration Contract
  const pdpSrc = fs.readFileSync('./kora-commerce-pdp.js', 'utf8');
  assert.ok(pdpSrc.includes('km-pdp-sticky'), 'PDP must include sticky Buy/RFQ bottom bar');
  assert.ok(!pdpSrc.includes('TODO'), 'Production code must contain zero TODO placeholders');
  const sql = fs.readFileSync('./supabase/migrations/20261226_v49_commerce_reviews_specs.sql', 'utf8');
  assert.ok(sql.includes('specs_json') && sql.includes('mkt_reviews') && sql.includes('rpc_submit_verified_review'));
});

test('v51 Release Candidate Audit Hardening: Anti-Fraud OTP Masking, Zero QR Backdoor, Bilingual Errors, Official Waybill/Invoice & Deadlock-Free Atomic Checkout SQL', () => {
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    document: {
      hidden: false,
      head: { appendChild: () => {} },
      body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-commerce-pdp.js', 'kora-freight.js', 'kora-platform.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;
  const F = sandbox.KoraFreight;

  // 1. Anti-Fraud OTP Masking: Owner/Seller can view OTP; Driver or CARRIER portal MUST NOT!
  K.state.activeUserId = 'u_owner';
  K.state.activePortal = 'AUTO';
  assert.equal(F.canViewSecretOtp(), true);
  K.state.activePortal = 'CARRIER';
  assert.equal(F.canViewSecretOtp(), false, 'CARRIER portal must NEVER see Buyer secret OTP');
  K.state.activePortal = 'AUTO';
  K.state.activeUserId = 'u_drv';
  assert.equal(F.canViewSecretOtp(), false, 'Driver role must NEVER see Buyer secret OTP');
  K.state.activeUserId = 'u_owner';

  // 2. Bilingual Error Translator (Zero raw UPPER_SNAKE codes shown to users)
  K.state.lang = 'am';
  const amErr = K.formatError('INSUFFICIENT_STOCK', { item: 'Angle 40x40', available: 3 });
  assert.ok(amErr.includes('በቂ ዕቃ የለም') && amErr.includes('Angle 40x40') && !amErr.includes('INSUFFICIENT_STOCK'));
  K.state.lang = 'en';
  const enErr = K.formatError('LOAD_ALREADY_TAKEN');
  assert.ok(enErr.includes('another carrier') && !enErr.includes('LOAD_ALREADY_TAKEN'));

  // 3. Official Waybill (BOL) & Marketplace Commercial Invoice HTML generation
  const ck = C.checkoutItems([
    { id: 'inv_it_1', itemId: 'it_1', title: 'Steel Pack', seller: K.getOrgName(), qty: 4, unit: 'Carton', basePrice: 1350 }
  ], { paymentMode: 'ESCROW', buyerName: 'Buyer Audit', deliveryAddress: 'Bole', freightEtb: 1500, idempotencyKey: 'ck_v51_doc' });
  assert.equal(ck.ok, true);
  const sub = ck.subOrders[0];
  const load = K.state.frtLoads[0];
  const invHtml = C.buildSubOrderInvoiceHtml(sub);
  const bolHtml = F.buildWaybillHtml(load);
  assert.ok(invHtml.includes(sub.subOrderNo) && invHtml.includes('COMMERCIAL TAX INVOICE'));
  assert.ok(bolHtml.includes(load.loadNo) && bolHtml.includes('BILL OF LADING'));

  // 4. Static Security & Concurrency Contract Verification across modules
  const frSrc = fs.readFileSync('./kora-freight.js', 'utf8');
  const cmSrc = fs.readFileSync('./kora-commerce.js', 'utf8');
  const pdpSrc = fs.readFileSync('./kora-commerce-pdp.js', 'utf8');
  const platSrc = fs.readFileSync('./kora-platform.js', 'utf8');
  assert.ok(!frSrc.includes('fillQrDemo'), 'fillQrDemo backdoor must be permanently removed');
  assert.ok(!frSrc.includes('geoLat: load.dropLat, geoLng: load.dropLng'), 'Hardcoded dropLat GPS spoofing must be removed');
  assert.ok(frSrc.includes('captureRealGps') && frSrc.includes('scanEpodQrCamera'), 'Real GPS & Camera QR must be active');
  assert.ok(frSrc.includes('withBusy(') && cmSrc.includes('withBusy(') && pdpSrc.includes('withBusy('), 'Double-submit withBusy lock required across Commerce & Freight');
  assert.ok(!platSrc.includes("toast(r.error, 'err')"), 'Raw error codes must not leak in Platform Hub toasts');

  // 5. Deadlock-Free Atomic Checkout SQL RPC Contract
  const sql50 = fs.readFileSync('./supabase/migrations/20261226_v50_atomic_checkout_rpc.sql', 'utf8');
  assert.ok(sql50.includes('CREATE OR REPLACE FUNCTION public.rpc_checkout_confirm('));
  assert.ok(sql50.includes("ORDER BY (x->>'item_id')::UUID ASC"), 'Deterministic lock ordering required to prevent deadlocks');
  assert.ok(sql50.includes('FOR UPDATE'), 'Row-level lock required for concurrent stock checks');
});

test('v51 Client-to-Supabase 100% RPC Contract Alignment & UUID-Safe Cloud Queue', () => {
  const K = loadKoraRuntime();
  assert.equal(K.isUuid('11111111-2222-4333-8444-555555555555'), true);
  assert.equal(K.isUuid('it_1'), false);
  assert.equal(K.isUuid('ex_12345'), false);

  // Local demo branches have non-UUID IDs -> getBranchIdByName safely returns null (zero Postgres 22P02 crashes!)
  assert.equal(K.getBranchIdByName('ዋና መጋዘን'), null);

  // Cloud bootstrap with real UUIDs populates lookups cleanly
  const brUuid = '11111111-2222-4333-8444-555555555555';
  const bkUuid = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const orgUuid = '99999999-8888-4777-8666-555555555555';
  K.mapCloudBootstrapToState({
    success: true,
    organization: { id: orgUuid },
    branches: [{ id: brUuid, name: 'ዋና መጋዘን', code: 'WH1', branch_type: 'warehouse' }],
    banks: [{ id: bkUuid, name: 'ንግድ ባንክ', account_no: '1000', opening_balance: 50000, is_cash: false }],
    items: []
  });
  assert.equal(K.getBranchIdByName('ዋና መጋዘን'), brUuid);
  assert.equal(K.getBankIdByName('ንግድ ባንክ'), bkUuid);
  assert.equal(K.getCloudOrgId(), orgUuid);

  // Verify every frontend RPC name is aligned with live Supabase DB (zero dead/mismatched RPCs!)
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  const ops = fs.readFileSync('./kora-ops.js', 'utf8');
  const admin = fs.readFileSync('./kora-admin.js', 'utf8');
  const comm = fs.readFileSync('./kora-commerce.js', 'utf8');
  const sql51 = fs.readFileSync('./supabase/migrations/20261226_v51_remaining_cloud_rpcs.sql', 'utf8');

  assert.ok(trade.includes("'rpc_post_sale_v2'") && trade.includes('p_doc_no: invNo'), 'Sale sync must call live rpc_post_sale_v2');
  assert.ok(trade.includes("'rpc_post_bank_transfer'") && trade.includes('p_from_bank_id'), 'Bank transfer sync must call rpc_post_bank_transfer');
  assert.ok(!trade.includes("'rpc_toggle_purchase_void'"), 'Non-existent rpc_toggle_purchase_void must not be called');
  assert.ok(trade.includes('p_credit_id: c.id') && trade.includes('p_ft_ref:'), 'Credit sync must match live rpc_credit_action params');
  assert.ok(ops.includes("'rpc_receive_supplier_delivery'") && ops.includes("'rpc_transfer_dispatch'") && ops.includes("'rpc_submit_adjustment'"), 'Ops sync must align with live ERP RPCs');
  assert.ok(!ops.includes("'rpc_commit_tally_audit'"), 'Non-existent rpc_commit_tally_audit must be replaced by rpc_submit_adjustment');
  assert.ok(admin.includes('p_bank_id: K.getBankIdByName(bank)') && admin.includes('p_branch_id: K.getBranchIdByName(branch)'), 'Expense sync must pass UUID bank/branch IDs');
  assert.ok(comm.includes('p_branch_id: K.getBranchIdByName(targetBr)') && comm.includes("'rpc_checkout_confirm'"), 'Commerce sync must pass p_branch_id & wire rpc_checkout_confirm');
  for (const fn of ['rpc_warehouse_move', 'rpc_release_stock_reservation', 'rpc_payment_webhook_confirm', 'rpc_instant_book_load', 'rpc_accept_freight_bid', 'rpc_submit_verified_review', 'rpc_resolve_dispute_split']) {
    assert.ok(sql51.includes(`CREATE OR REPLACE FUNCTION public.${fn}(`), `Missing harmonized companion RPC ${fn}`);
  }
});

test('v51 Studio Neural Amharic Voice Pack: 44 MP3 Clips, Fetch/IDB Loader, WebAudio Playback & Gender UI', async () => {
  // 1. Verify all 44 generated MP3 clips exist, are non-empty, and male != female
  for (let i = 0; i < 22; i++) {
    const mBuf = fs.readFileSync(`./voice/male/w${i}.mp3`);
    const fBuf = fs.readFileSync(`./voice/female/w${i}.mp3`);
    assert.ok(mBuf.length > 400, `voice/male/w${i}.mp3 too small`);
    assert.ok(fBuf.length > 400, `voice/female/w${i}.mp3 too small`);
    assert.notEqual(Buffer.compare(mBuf, fBuf), 0, `male/w${i}.mp3 and female/w${i}.mp3 must differ`);
  }

  // 2. Verify runtime fetch -> decodeAudioData -> WebAudio playback (ZERO speechSynthesis fallback!)
  const fetchedUrls = [];
  const startedClips = [];
  let speechFallbackCalls = 0;
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, ArrayBuffer, Uint8Array,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => store.set(k, String(v)),
      removeItem: (k) => store.delete(k)
    },
    fetch: async (url) => {
      fetchedUrls.push(String(url));
      const base = String(url).split('?')[0];
      const clean = base.startsWith('./') ? base.slice(2) : base;
      const buf = fs.readFileSync(`./${clean}`);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      return { ok: true, status: 200, arrayBuffer: async () => ab };
    },
    AudioContext: class MockAudioContext {
      constructor() { this.state = 'running'; this.currentTime = 1.0; this.destination = {}; }
      async resume() { this.state = 'running'; }
      async decodeAudioData(ab) { return { duration: 0.35, byteLength: ab.byteLength }; }
      createBufferSource() {
        const node = {
          buffer: null, playbackRate: { value: 1 },
          connect() {},
          start(at) { startedClips.push({ at, rate: this.playbackRate.value, len: this.buffer?.byteLength || 0 }); },
          stop() {}
        };
        return node;
      }
    },
    speechSynthesis: {
      cancel() {},
      getVoices() { return []; },
      speak() { speechFallbackCalls++; }
    },
    document: {
      hidden: false,
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {},
      getElementById: () => null,
      querySelector: () => null,
      querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(fs.readFileSync('./kora-core.js', 'utf8'), sandbox, { filename: 'kora-core.js' });
  const K = sandbox.Kora;

  assert.equal(K.getVoiceClipUrl('male', 'አንድ'), './voice/male/w1.mp3');
  assert.equal(K.getVoiceClipUrl('female', 'ሃያ'), './voice/female/w12.mp3');

  // Speak 25 ("ሃያ አምስት") in female Amharic voice -> must fetch w12.mp3 & w5.mp3 and play via AudioContext!
  K.state.tallyCfg.voiceCallout = true;
  K.state.tallyCfg.voiceLang = 'am';
  K.state.tallyCfg.voiceGender = 'female';
  K.state.tallyCfg.voiceSpeed = 1.0;
  await K.speakCount(25, 125);

  assert.ok(fetchedUrls.includes('./voice/female/w12.mp3'), 'Must fetch female ሃያ (w12.mp3)');
  assert.ok(fetchedUrls.includes('./voice/female/w5.mp3'), 'Must fetch female አምስት (w5.mp3)');
  assert.equal(startedClips.length, 2, 'Both tokens of 25 must play via WebAudio');
  assert.equal(startedClips[0].rate, 1.0, 'Default playbackRate must be 1.0 for pre-sped neural clips');
  assert.equal(speechFallbackCalls, 0, 'Must NOT fall back to robotic speechSynthesis when MP3 clips load');

  // Preload full male pack -> 22/22 ready
  const pre = await K.preloadVoicePack('male');
  assert.equal(pre.ok, true);
  assert.equal(pre.loaded, 22);
  assert.equal(K.getVoicePackStatus('male').ready, true);

  // 3. Verify UI & SW voice contracts
  const opsSrc = fs.readFileSync('./kora-ops.js', 'utf8');
  const swSrc = fs.readFileSync('./sw.js', 'utf8');
  assert.ok(opsSrc.includes('id="tcVg"') && opsSrc.includes('testVoiceNow()') && opsSrc.includes('reloadVoicePack()'), 'Tally settings must expose Voice Gender, Test & Reload controls');
  assert.ok(swSrc.includes('VOICE_CACHE') && swSrc.includes("'/voice/'"), 'sw.js must cache /voice/*.mp3 offline');
});

test('v51 Marketplace Consumer & B2B UI/UX Architecture: 2-Row Header, Filter Sheet, Role Separation, Visual Cards & Zero Neon Glow', () => {
  const pdpSrc = fs.readFileSync('./kora-commerce-pdp.js', 'utf8');
  const htmlSrc = fs.readFileSync('./index.html', 'utf8');
  const commSrc = fs.readFileSync('./kora-commerce.js', 'utf8');

  // 1. 2-Row Header (Search + Inline Filter + Currency + Cart, Underline Tabs + Role Separation Toggle)
  assert.ok(pdpSrc.includes('km-head-row1') && pdpSrc.includes('km-head-row2'), 'Market header must use strict 2-row architecture');
  assert.ok(pdpSrc.includes('km-search-box') && pdpSrc.includes('km-cur-pill') && pdpSrc.includes('km-cart-btn'), 'Row 1 must include Search, Currency pill & Cart badge');
  assert.ok(pdpSrc.includes('km-tab') && pdpSrc.includes('km-role-toggle'), 'Row 2 must include underline tabs & Sell/Manage role toggle');
  assert.ok(pdpSrc.includes('openFilterSheet()') && pdpSrc.includes('koraFilterSheetOverlay'), 'Categories/Price/Sort must live inside Slide-up Filter Bottom Sheet');

  // 2. High-Density 2-Column 1:1 Cards, category placeholder SVG, subtle status & commission badges, Quick-Add + Quick-Share
  assert.ok(pdpSrc.includes('grid-template-columns: repeat(2, minmax(0, 1fr))') && pdpSrc.includes('aspect-ratio: 1 / 1'), 'Cards must use high-density 2-column 1:1 visual media grid');
  assert.ok(pdpSrc.includes('function buildCategoryPlaceholderSvg('), 'Cards must generate category-aware SVG placeholder illustrations');
  assert.ok(pdpSrc.includes('km-status-tag') && pdpSrc.includes('km-bulk-inline') && pdpSrc.includes('km-escrow-line'), 'Card hierarchy must include status tag, inline bulk tier & Escrow shield');
  assert.ok(pdpSrc.includes('km-btn-primary') && pdpSrc.includes('km-btn-ghost'), 'Card actions must use 1 Primary CTA + 1 Ghost action');
  assert.ok(!pdpSrc.includes('var(--card-highlight)'), 'Anti-template rule: zero legacy dashboard highlight glow on cards');

  // 3. Zero duplicate #subTabsBar stacking when Commerce Pro Market is active
  assert.ok(htmlSrc.includes("main === 'market' && K.state.cfg.modCommercePro !== false"), 'index.html must hide duplicate #subTabsBar on Commerce Pro Market');
  assert.ok(commSrc.includes('renderRfqsTab, renderOrdersTab, renderCartPro,'), 'kora-commerce.js must export sub-view renderers for unified 2-row shell');

  // 4. Runtime check of category placeholder SVG generator
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-commerce-pdp.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }
  const svgMetal = sandbox.KoraCommercePdp.buildCategoryPlaceholderSvg('Steel & Metal', 'Angle Iron 40x40');
  assert.ok(svgMetal.includes('<svg') && svgMetal.includes('Steel &amp; Metal'), 'Category placeholder must render clean escaped SVG');
});

test('v51 Dispatch Uber Freight UI/UX Architecture: 2-Row Header, Filter Sheet, Route Rail Card, Zero Duplicate CTA & Zero Neon Glow', () => {
  const frSrc = fs.readFileSync('./kora-freight.js', 'utf8');
  const drvSrc = fs.readFileSync('./kora-freight-driver.js', 'utf8');
  const htmlSrc = fs.readFileSync('./index.html', 'utf8');

  // 1. Floating Map Controls (Shipper|Driver Segmented Pill + Filter Funnel) & Slide-up Filter Sheet
  assert.ok(frSrc.includes('kf-float-top') && frSrc.includes('kf-tabs'), 'Dispatch must use floating map header + clean bottom sheet tabs');
  assert.ok(frSrc.includes('kf-mode-seg') && frSrc.includes('kf-funnel-btn'), 'Floating bar must include Shipper|Driver segmented pill & filter funnel');
  assert.ok(frSrc.includes('koraFreightFilterOverlay') && frSrc.includes('openFilterSheet()'), 'Status & Truck filters must live inside Slide-up Filter Sheet');
  assert.ok(htmlSrc.includes("main === 'dispatch' && K.state.cfg.modFreightBoard !== false"), 'index.html must hide duplicate #subTabsBar on Dispatch Hub');

  // 2. Zero Duplicate + Post Load CTA & Uber Freight Route Rail Card Anatomy
  assert.ok(frSrc.includes('showEmptyEstimator') && frSrc.includes('showSingleFab'), 'Empty State & FAB must be mutually exclusive (zero duplicate Post Load CTAs)');
  assert.ok(frSrc.includes('kf-rail') && frSrc.includes('kf-dot-pick') && frSrc.includes('kf-dashed-line') && frSrc.includes('kf-pin-drop'), 'Load cards must use vertical visual route rail');
  assert.ok(frSrc.includes('kfUnifiedMap') && frSrc.includes('openPostLoadFromEmpty()'), 'Dispatch must use real unified live map & route estimator');

  // 3. Anti-Template Polish: Zero neon glow & high-contrast surface hierarchy
  assert.ok(frSrc.includes('#0b0e14') && frSrc.includes('#131822') && frSrc.includes('#1b2230'), 'Dark surface hierarchy (#0b0e14 / #131822 / #1b2230) required');
  assert.ok(!drvSrc.includes('rgba(20, 184, 166, 0.28)'), 'Neon teal box-shadow glow must be removed from Driver Cockpit');
  assert.ok(!drvSrc.includes('var(--card-highlight)'), 'Legacy card-highlight glow must be removed from Driver Cockpit');

  // 4. Runtime verification of Route Rail Card HTML & Map-First Empty State HTML
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-freight-driver.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }
  const F = sandbox.KoraFreight;
  assert.equal(F.formatDuration(310), '5h 10m');
  assert.equal(F.formatDuration(45), '45m');
  const emptyHtml = F.buildMapFirstEmptyStateHtml();
  assert.ok(emptyHtml.includes('kf-est-panel') && emptyHtml.includes('openPostLoadFromEmpty()') && !emptyHtml.includes('viewBox="0 0 420 170"'), 'Empty state must render real fare estimator with zero fake SVG grid');
  const ld = F.createFreightLoad({ pickupName: 'Main WH', dropoffName: 'Adama', weightKg: 5000, vehicleReq: 'FSR', bookingMode: 'INSTANT' }).load;
  const cardHtml = F.buildLoadCardHtml(ld, []);
  assert.ok(cardHtml.includes('kf-rail') && cardHtml.includes('FSR · 5T') && cardHtml.includes('Main WH') && cardHtml.includes('Adama'), 'Load card must display Route Rail, FSR · 5T badge & stops');
});

test('v52 High-Density 2-Col Market, Zero Sticky Bleed, 5-Photo Pipeline & Affiliate/Broker Escrow Engine', () => {
  const htmlSrc = fs.readFileSync('./index.html', 'utf8');
  const pdpSrc = fs.readFileSync('./kora-commerce-pdp.js', 'utf8');
  const commSrc = fs.readFileSync('./kora-commerce.js', 'utf8');
  const mediaSrc = fs.readFileSync('./kora-media-affiliate.js', 'utf8');
  const sql52 = fs.readFileSync('./supabase/migrations/20261226_v52_media_and_broker_engine.sql', 'utf8');

  // 1. Sticky Header Bleed Fix + Duplicate Search Icon Removal
  assert.ok(htmlSrc.includes('.shell.market-mode .viewport { padding: 0'), 'Market mode must eliminate sticky header gap bleed');
  assert.ok(htmlSrc.includes("if (btn) btn.style.display = 'none';"), 'Duplicate topbar search icon must be hidden on Market tab');
  assert.ok(pdpSrc.includes('setViewMode(') && pdpSrc.includes('km-comm-tag') && pdpSrc.includes('quickAddToCart('), 'Market must include Grid/List toggle, commission badge & Quick-Add');
  assert.ok(pdpSrc.includes('renderEarnHubBody') && pdpSrc.includes('priv-blur'), 'Broker Hub must display earnings with Privacy Blur support');
  assert.ok(commSrc.includes('pubPhotoGrid') && commSrc.includes('capture="environment"') && commSrc.includes('pubAllowBrk'), 'Publish modal must include 5-photo Camera/Gallery uploader & Allow Brokers toggle');
  assert.ok(mediaSrc.includes('compressProductPhoto') && mediaSrc.includes('1080') && mediaSrc.includes('openShareKit'), 'Media/Affiliate service must include 1080px compression & One-Tap Share Kit');

  // 2. SQL Migration v52 Contract (Storage bucket, RLS, Max 5 images, Anti-fraud self-referral block)
  assert.ok(sql52.includes("'product-media'") && sql52.includes('2097152'), 'product-media bucket with 2MB limit required');
  assert.ok(sql52.includes('chk_commission_no_self_referral') && sql52.includes('fn_guard_commission_antifraud'), 'DB-level anti-fraud self-referral protection required');
  assert.ok(sql52.includes('fn_auto_void_commission_on_cancel') && sql52.includes('BROKER_PAYABLE'), 'Auto-void on cancel & BROKER_PAYABLE double-entry account required');

  // 3. End-to-End Runtime Broker Attribution, Anti-Fraud Self-Referral Block, Settlement Release & Cancel Void
  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, URLSearchParams,
    location: { origin: 'https://abdulfet.github.io', pathname: '/kora-stock/', search: '' },
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-media-affiliate.js', 'kora-commerce.js', 'kora-commerce-pdp.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const C = sandbox.KoraCommerce;
  const A = sandbox.KoraAffiliate;

  // Publish item with 5% broker commission
  const pub = C.publishItemListing({
    itemId: 'it_1', titleAm: 'አንግል ብረት 40×40', basePrice: 2000, moq: 1,
    allowBrokers: true, commissionType: 'PERCENT', commissionValue: 5
  });
  assert.equal(pub.ok, true);
  assert.equal(pub.listing.allowBrokers, true);
  assert.equal(pub.listing.commissionValue, 5);

  // Broker (u_sales) generates 1-tap referral link
  K.state.activeUserId = 'u_sales';
  const linkRes = A.getOrCreateLocalShareLink(pub.listing.id);
  assert.equal(linkRes.ok, true);
  assert.ok(linkRes.shareUrl.includes('?ref=BRK-'));

  // Anti-fraud: Same broker buying via their own link MUST be blocked!
  A.captureReferralFromUrl(`?ref=${linkRes.refCode}`);
  const selfCk = C.checkoutItems([{ id: pub.listing.id, itemId: 'it_1', title: pub.listing.title, seller: pub.listing.seller, qty: 2, unit: 'Pcs', appliedPriceEtb: 2000 }], { paymentMode: 'ESCROW', idempotencyKey: 'ck_self_fraud' });
  assert.equal(selfCk.ok, true);
  assert.equal(A.getWalletSnapshot().profile.pendingEtb, 0, 'Self-referral must earn 0 pending commission');

  // Different buyer (u_owner) buys 2 units @ 2000 = 4000 ETB -> 5% = 200 ETB PENDING!
  K.state.activeUserId = 'u_owner';
  const legitCk = C.checkoutItems([{ id: pub.listing.id, itemId: 'it_1', title: pub.listing.title, seller: pub.listing.seller, qty: 2, unit: 'Pcs', appliedPriceEtb: 2000 }], { paymentMode: 'ESCROW', idempotencyKey: 'ck_legit_brk' });
  const sub = legitCk.subOrders[0];
  K.state.activeUserId = 'u_sales';
  assert.equal(A.getWalletSnapshot().profile.pendingEtb, 200, 'Legit referral must record 200 ETB pending commission');

  // Deliver & Settle -> 200 ETB moves from Pending -> Available & Lifetime!
  K.state.activeUserId = 'u_owner';
  C.transitionSubOrder(sub.id, 'ASSIGNED', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'IN_TRANSIT', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'EPOD_VERIFIED', { expectedVersion: sub.stateVersion });
  C.transitionSubOrder(sub.id, 'SETTLED', { expectedVersion: sub.stateVersion });
  K.state.activeUserId = 'u_sales';
  const wAfter = A.getWalletSnapshot().profile;
  assert.equal(wAfter.pendingEtb, 0);
  assert.equal(wAfter.availableEtb, 200);
  assert.equal(wAfter.lifetimeEtb, 200);

  // Cancelled order auto-voids pending commission
  K.state.activeUserId = 'u_owner';
  const cancelCk = C.checkoutItems([{ id: pub.listing.id, itemId: 'it_1', title: pub.listing.title, seller: pub.listing.seller, qty: 1, unit: 'Pcs', appliedPriceEtb: 2000 }], { paymentMode: 'ESCROW', idempotencyKey: 'ck_cancel_brk' });
  const sub2 = cancelCk.subOrders[0];
  K.state.activeUserId = 'u_sales';
  assert.equal(A.getWalletSnapshot().profile.pendingEtb, 100);
  K.state.activeUserId = 'u_owner';
  C.transitionSubOrder(sub2.id, 'CANCELLED', { expectedVersion: sub2.stateVersion, note: 'Buyer changed mind' });
  K.state.activeUserId = 'u_sales';
  assert.equal(A.getWalletSnapshot().profile.pendingEtb, 0, 'Cancelled order must auto-void pending commission');
});

test('v53 Unified Document, Export (PDF/PNG/XLSX/CSV/SMS), Bilingual Templates & Multi-Channel Comm Hub', () => {
  const sql53 = fs.readFileSync('./supabase/migrations/20261226_v53_comm_audit_logs.sql', 'utf8');
  assert.ok(sql53.includes('CREATE TABLE IF NOT EXISTS public.comm_audit_logs'), 'comm_audit_logs table required');
  assert.ok(sql53.includes('ENABLE ROW LEVEL SECURITY') && sql53.includes('rpc_log_communication') && sql53.includes('rpc_get_comm_history'), 'RLS & audit RPCs required');

  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, Uint8Array, Uint32Array, DataView, ArrayBuffer,
    navigator: { onLine: true, vibrate: () => {}, userAgent: 'Android' },
    location: { origin: 'https://abdulfet.github.io', pathname: '/kora-stock/', href: 'https://abdulfet.github.io/kora-stock/', search: '' },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-doc-engine.js', 'kora-message-templates.js', 'kora-comm-hub.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const E = sandbox.KoraDocEngine;
  const T = sandbox.KoraTemplates;
  const C = sandbox.KoraComm;

  // 1. Canonical Payload + Official A4 & 80mm PDF HTML (Ethiopic font, repeating thead, zero vendor branding, no priv-blur!)
  const sample = E.normalizePayload({
    docType: 'SALE', docNo: 'INV-00412', status: 'PARTIAL',
    branding: { orgAm: 'ኮራ ስቶክ', orgEn: 'Kora Stock', branch: 'ዋና መጋዘን', phone: '0911000000' },
    recipient: { name: 'አቶ ዳዊት', phone: '0911223344', email: 'dawit@example.com' },
    lines: [
      { code: 'ANG-40', title: 'አንግል ብረት 40×40', qty: 20, unit: 'ፍሬ', unitPrice: 1350 },
      { code: 'LTZ-38', title: '38 LTZ ፕሮፋይል', qty: 10, unit: 'ፍሬ', unitPrice: 1100 }
    ],
    totals: { paid: 20000 },
    dueDateIso: '2026-12-30'
  });
  assert.equal(sample.totals.grandTotal, 38000);
  assert.equal(sample.totals.balanceDue, 18000);

  const a4Html = E.buildOfficialPdfHtml(sample, { paper: 'A4', lang: 'am', hidePrices: false });
  assert.ok(a4Html.includes('Noto Sans Ethiopic') && a4Html.includes('display: table-header-group') && a4Html.includes('break-inside: avoid'));
  assert.ok(a4Html.includes('አንግል ብረት 40×40') && !a4Html.includes('priv-blur') && !a4Html.toLowerCase().includes('jspdf'));
  const posHtml = E.buildOfficialPdfHtml(sample, { paper: '80mm', lang: 'am', hidePrices: true });
  assert.ok(posHtml.includes('80mm') && !posHtml.includes('1,350.00'), 'Hide Prices must strip unit prices for Driver/Gate Pass');

  // 2. Native Pure-JS .xlsx (PK ZIP signature + real numeric cells + live SUM formulas) & UTF-8 BOM .csv
  const xlsx = E.generateExcelXlsx(sample, { lang: 'am' });
  assert.equal(xlsx.bytes[0], 0x50); // 'P'
  assert.equal(xlsx.bytes[1], 0x4B); // 'K'
  assert.ok(xlsx.sheetXml.includes('<f>C6*E6</f>') && xlsx.sheetXml.includes('<f>SUM(F6:F7)</f>'), '.xlsx must contain live multiplication and SUM formulas');
  const csv = E.generateUtf8BomCsv(sample, { lang: 'am' });
  assert.equal(csv.text.charCodeAt(0), 0xFEFF, 'CSV must begin with UTF-8 BOM for Excel Amharic fidelity');
  assert.ok(csv.text.includes('=SUM(F5:F6)'), 'CSV must include automatic SUM row');

  // 3. Channel-Aware Smart Text & 12 Bilingual Templates (4 Credit Tiers + Logistics Hide-Prices + SMS <= 2 segments)
  assert.equal(Object.keys(T.MESSAGE_TEMPLATES).length, 12);
  assert.equal(T.selectCreditTemplate({ dueDateIso: '2026-12-20', todayIso: '2026-12-26' }), 'CREDIT_TIER3_OVERDUE');
  assert.equal(T.selectCreditTemplate({ dueDateIso: '2026-12-26', todayIso: '2026-12-26' }), 'CREDIT_TIER2_DUE_TODAY');
  assert.equal(T.selectCreditTemplate({ dueDateIso: '2026-12-29', todayIso: '2026-12-26' }), 'CREDIT_TIER1_FRIENDLY');
  assert.equal(T.selectCreditTemplate({ isPaymentReceived: true }), 'CREDIT_TIER4_PAYMENT_THANKYOU');

  const vars = T.varsFromDocPayload(sample, { payment_accounts: 'CBE: 10001122' });
  const smsRes = T.renderMessage('CREDIT_TIER3_OVERDUE', vars, { channel: 'sms', lang: 'am' });
  assert.ok(smsRes.ok && smsRes.smsMeta.segments <= 2 && smsRes.text.length <= 134, 'Amharic UCS-2 SMS must stay within 1-2 segments (<= 134 chars)');
  const drvHidden = T.renderMessage('LOGISTICS_DISPATCH_DRIVER', { ...vars, hide_prices: true, pickup_location: 'ዋና መጋዘን', dropoff_location: 'ቦሌ' }, { channel: 'chat', lang: 'am' });
  assert.ok(!drvHidden.text.includes('የጭነት ክፍያ') && drvHidden.text.includes('Gate Pass Mode'), 'Hide prices must remove freight fee from Driver chat');

  // 4. Phone Normalization (+251 & International) + Communication Audit Log Persistence
  assert.equal(C.normalizePhone('0911 22 33 44').e164, '+251911223344');
  assert.equal(C.normalizePhone('0911223344').waDigits, '251911223344');
  assert.equal(C.normalizePhone('+1 (415) 555-0199').e164, '+14155550199');
  assert.ok(C.buildWhatsAppUri('0911223344', 'Hi').startsWith('https://wa.me/251911223344?text='));

  const logged = C.logCommunication({
    docId: sample.docId, docType: 'CREDIT_REMINDER', docNo: 'INV-00412',
    recipientName: 'አቶ ዳዊት', recipientPhone: '0911223344',
    channel: 'WHATSAPP', format: 'PDF', lang: 'am', templateId: 'CREDIT_TIER3_OVERDUE'
  });
  assert.equal(logged.recipientPhone, '+251911223344');
  assert.equal(C.getDocCommHistory('INV-00412').length, 1);
});

test('v54 Smart Discovery, Configurable 5-Signal Ranking, Bilingual Synonyms, Role Carousels, Zero Dead-Ends & Signal Batching', () => {
  const sql54 = fs.readFileSync('./supabase/migrations/20261226_v54_smart_discovery_ranking.sql', 'utf8');
  assert.ok(sql54.includes('CREATE EXTENSION IF NOT EXISTS pg_trgm'), 'pg_trgm extension required for bilingual fuzzy search');
  assert.ok(sql54.includes('CREATE TABLE IF NOT EXISTS public.mkt_ranking_weights'), 'Configurable ranking weights table required');
  assert.ok(sql54.includes('CREATE TABLE IF NOT EXISTS public.mkt_search_synonyms'), 'Bilingual synonyms table required');
  assert.ok(sql54.includes('CREATE TABLE IF NOT EXISTS public.mkt_user_signals'), 'User behavioral signals table required');
  assert.ok(sql54.includes('gin_trgm_ops'), 'GIN trigram index required for < 150ms search latency');
  assert.ok(sql54.includes('rpc_discover_marketplace') && sql54.includes('rpc_ingest_user_signals_batch') && sql54.includes('rpc_get_smart_carousels'), 'All 3 discovery RPCs required');

  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, URLSearchParams,
    location: { origin: 'https://abdulfet.github.io', pathname: '/kora-stock/', search: '' },
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-media-affiliate.js', 'kora-discovery-engine.js', 'kora-commerce.js', 'kora-commerce-pdp.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const D = sandbox.KoraDiscovery;
  const now = Date.now();

  // 1. Configurable Weights sum strictly to 1.00 (30/25/20/15/10)
  const w = D.getWeights('DEFAULT_BUYER');
  assert.equal(+(w.wRelevance + w.wStockTrust + w.wEngagement + w.wPriceDeal + w.wColdStart).toFixed(2), 1.00);
  assert.equal(w.coldStartHours, 72);

  // 2. Bilingual Synonym Search ("steel" finds "አንግል ብረት", "ቱቦ" finds "D-Pipe")
  const items = [
    { id: 'lst_in', title: 'አንግል ብረት 40×40', category: 'Metal', basePrice: 1200, stockStatus: { qty: 60 }, trust: { onTimeRate: 99, tradeAssurance: true }, tiers: [{ minQty: 10, unitPrice: 1050 }], allowBrokers: true, commissionType: 'PERCENT', commissionValue: 8, createdAt: now - 3600000 * 6, _searchText: 'አንግል ብረት 40×40 Metal Kora' },
    { id: 'lst_oos', title: 'አንግል ብረት 50×50', category: 'Metal', basePrice: 1400, stockStatus: { qty: 0 }, trust: { onTimeRate: 95, tradeAssurance: true }, tiers: [], allowBrokers: false, commissionValue: 0, createdAt: now - 86400000 * 30, _searchText: 'አንግል ብረት 50×50 Metal Kora' },
    { id: 'lst_pipe', title: 'D-Pipe 25mm', category: 'Metal', basePrice: 900, stockStatus: { qty: 40 }, trust: { onTimeRate: 97, tradeAssurance: true }, tiers: [{ minQty: 20, unitPrice: 810 }], allowBrokers: true, commissionType: 'FIXED_UNIT', commissionValue: 50, createdAt: now - 86400000 * 15, _searchText: 'D-Pipe 25mm Metal Kora' }
  ];

  // Track user signals (view + cart + order) -> boosts engagement & recentlyViewed
  D.trackSignal({ signalType: 'view', listingId: 'lst_in', category: 'Metal' });
  D.trackSignal({ signalType: 'cart', listingId: 'lst_in', category: 'Metal' });
  D.trackSignal({ signalType: 'order', listingId: 'lst_in', category: 'Metal' });
  assert.ok(D.getPendingBatchCount() >= 3, 'Signals must batch for non-blocking cloud flush');

  const synSearch = D.rankListings(items, { query: 'steel', nowMs: now });
  assert.ok(synSearch.items.length >= 2, 'English "steel" must match Amharic "ብረት" via bilingual synonyms');
  assert.equal(synSearch.items[0].id, 'lst_in', 'In-stock + fresh 72h cold-start + bulk deal + high velocity must outrank OOS listing');
  assert.ok(synSearch.items[0]._score > synSearch.items.find((x) => x.id === 'lst_oos')._score * 2, 'Out-of-stock listing must be strongly demoted');

  const pipeSearch = D.rankListings(items, { query: 'ቱቦ', nowMs: now });
  assert.ok(pipeSearch.items.some((x) => x.id === 'lst_pipe'), 'Amharic "ቱቦ" must match "D-Pipe" via synonym dictionary');

  // 3. Zero Dead-Ends Fallback + Suggest RFQ when nothing matches
  const noHit = D.rankListings(items, { query: 'QuantumLaser999', nowMs: now });
  assert.equal(noHit.items.length, 0);
  assert.equal(noHit.isFallback, true);
  assert.equal(noHit.suggestRfq, true);
  assert.ok(noHit.fallbackItems.length > 0, 'Zero-match query must still return closest related fallback products');

  // 4. Role-Aware Smart Carousels (Buyer + Broker High-Convert Earn Picks)
  const carousels = D.getCarousels(items, { roleMode: 'BUYER', anchorItem: items[0] });
  assert.ok(carousels.forYou.length >= 2);
  assert.equal(carousels.recentlyViewed[0].id, 'lst_in');
  assert.ok(carousels.hotWholesaleDeals.length >= 2);
  assert.ok(carousels.frequentlyBoughtTogether.length >= 1);
  assert.ok(carousels.highConvertEarnPicks.length === 2 && carousels.highConvertEarnPicks[0].id === 'lst_in', 'Broker carousel must rank high commission × velocity first');
});

test('v55 Smart Load-to-Carrier Matching, Backhaul Detection, Dynamic Fair Pricing & Atomic Wave Dispatch (SKIP LOCKED)', () => {
  const sql55 = fs.readFileSync('./supabase/migrations/20261226_v55_freight_matching_wave_dispatch.sql', 'utf8');
  assert.ok(sql55.includes('FOR UPDATE SKIP LOCKED'), 'Atomic load claim & wave dispatch must use FOR UPDATE SKIP LOCKED');
  assert.ok(sql55.includes('CREATE TABLE IF NOT EXISTS public.frt_matching_weights'), 'Configurable matching weights table required');
  assert.ok(sql55.includes('CREATE TABLE IF NOT EXISTS public.frt_dispatch_waves'), 'Wave dispatch table required');
  assert.ok(sql55.includes('rpc_rank_carriers_for_load') && sql55.includes('rpc_find_backhaul_loads') && sql55.includes('rpc_estimate_dynamic_freight_rate') && sql55.includes('rpc_dispatch_load_wave') && sql55.includes('rpc_claim_load_atomic'), 'All 5 v55 optimization RPCs required');

  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-freight-matcher.js', 'kora-freight-driver.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const F = sandbox.KoraFreight;
  const M = sandbox.KoraFreightMatcher;

  // 1. Outbound active trip: Addis Ababa (8.98, 38.76) -> Adama (8.54, 39.27) assigned to car_3pl_1 (7T FSR)
  const outLoad = F.createFreightLoad({
    pickupName: 'Addis Main', pickupLat: 8.98, pickupLng: 38.76,
    dropoffName: 'Adama', dropLat: 8.54, dropLng: 39.27,
    weightKg: 4500, vehicleReq: 'FSR', bookingMode: 'INSTANT'
  }).load;
  assert.equal(M.claimLoadAtomic(outLoad.id, 'car_3pl_1').ok, true);
  assert.equal(F.dispatchLoadInTransit(outLoad.id).ok, true);

  // 2. Return load from Adama -> Addis Ababa (should trigger Smart Backhaul Detection for car_3pl_1!)
  const retLoad = F.createFreightLoad({
    pickupName: 'Adama Industrial', pickupLat: 8.55, pickupLng: 39.26,
    dropoffName: 'Addis Bole', dropLat: 8.99, dropLng: 38.78,
    weightKg: 4000, vehicleReq: 'FSR', bookingMode: 'INSTANT'
  }).load;

  const backhauls = M.findBackhaulLoadsForTrip(outLoad);
  assert.equal(backhauls.length, 1, 'Active driver heading to Adama must detect return load back to Addis');
  assert.equal(backhauls[0].id, retLoad.id);
  assert.ok(backhauls[0].backhaulScore >= 70);

  // Ranked carriers for retLoad must flag car_3pl_1 as isBackhaul = true with highest Match Score!
  const ranked = M.rankCarriersSmart(retLoad);
  assert.ok(ranked.length >= 2);
  assert.equal(ranked[0].id, 'car_3pl_1', 'Backhaul-matched carrier dropping off right in Adama must rank #1');
  assert.equal(ranked[0].isBackhaul, true);
  assert.ok(ranked[0].matchScore > ranked[1].matchScore);

  // 3. Dynamic Fair Price Estimator reflects corridor supply/demand & road condition
  const smoothQuote = M.estimateDynamicFairRate({ distanceKm: 95, weightKg: 5000, vehicleClass: 'FSR', roadCondition: 'SMOOTH' });
  const heavyQuote = M.estimateDynamicFairRate({ distanceKm: 95, weightKg: 5000, vehicleClass: 'FSR', roadCondition: 'HEAVY' });
  assert.ok(smoothQuote.suggestedRateEtb >= smoothQuote.minFairEtb && smoothQuote.suggestedRateEtb <= smoothQuote.maxFairEtb);
  assert.ok(heavyQuote.suggestedRateEtb > smoothQuote.suggestedRateEtb, 'Heavy road condition must raise fair suggested rate');

  // 4. Wave Dispatch Top-5 + Concurrency-Safe Atomic Claim (2nd driver rejected!)
  const wave = M.dispatchLoadWave(retLoad.id, 1);
  assert.equal(wave.ok, true);
  assert.ok(wave.notifiedCount >= 1 && wave.notifiedCount <= 5);
  assert.equal(wave.offers[0].carrierId, 'car_3pl_1');

  const claim1 = M.claimLoadAtomic(retLoad.id, 'car_3pl_1', retLoad.stateVersion);
  assert.equal(claim1.ok, true);
  const claim2 = M.claimLoadAtomic(retLoad.id, 'car_mkt_1', 1);
  assert.equal(claim2.ok, false);
  assert.equal(claim2.error, 'LOAD_LOCKED_OR_TAKEN', 'Second concurrent driver must be blocked cleanly');
});

test('v56 Proactive Intelligence & Smart Retention: Predictive Restock, Credit Health Score, High-Intent Recovery & Anti-Spam Cap/Quiet/Backoff', () => {
  const sql56 = fs.readFileSync('./supabase/migrations/20261226_v56_proactive_intelligence_retention.sql', 'utf8');
  assert.ok(sql56.includes('CREATE OR REPLACE VIEW public.v_intel_predictive_restock'), 'Predictive Restock SQL view required');
  assert.ok(sql56.includes('CREATE OR REPLACE VIEW public.v_intel_high_intent_recovery'), 'High-Intent Recovery SQL view required');
  assert.ok(sql56.includes('fn_compute_credit_health') && sql56.includes('fn_is_quiet_hours_eat'), 'Credit Health & EAT Quiet Hours functions required');
  assert.ok(sql56.includes('rpc_run_retention_sweep') && sql56.includes('rpc_record_insight_feedback') && sql56.includes('rpc_get_smart_insights'), 'All 3 v56 RPCs required');

  const store = new Map();
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder,
    navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { attrs: { 'data-theme': 'dark' }, getAttribute(k) { return this.attrs[k] || null; }, setAttribute(k, v) { this.attrs[k] = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-intelligence.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }

  const K = sandbox.Kora;
  const I = sandbox.KoraIntel;

  // Fixed reference timestamps in EAT (UTC+3):
  // 2026-12-26 14:00 EAT (11:00 UTC) -> Daytime (NOT quiet hours)
  // 2026-12-26 22:30 EAT (19:30 UTC) -> Quiet Hours (9 PM - 7 AM EAT)
  const dayMs = Date.parse('2026-12-26T11:00:00Z');
  const nightMs = Date.parse('2026-12-26T19:30:00Z');

  // 1. Predictive Restock: 40 units in stock burning ~10/day -> 4 days left -> CRITICAL!
  const br = 'ዋና መጋዘን';
  const it1 = K.state.inventory.find((x) => x.id === 'it_1');
  it1.branchStock = { [br]: 40 };
  K.state.warehouseLedger = [
    { id: 'wl_burn_1', type: 'OUT', status: 'valid', branch: br, itemId: 'it_1', outQty: 100, date: '2026-12-25' }
  ];
  K.invalidateCaches();
  const restocks = I.computePredictiveRestock(dayMs);
  assert.ok(restocks.length >= 1, 'High burn item must trigger Predictive Restock');
  assert.equal(restocks[0].urgency, 'CRITICAL');
  assert.ok(restocks[0].daysLeft <= 6 && restocks[0].suggestedQty > 0);
  assert.ok(restocks[0].titleAm.includes('ቀን ውስጥ ያልቃል'));

  // 2. Smart Dube / Credit Health Score: On-time customer = LOW risk (+limit), Overdue customer = HIGH risk (cut limit)
  K.state.creditLedger = [
    { id: 'cr_good_1', docNo: 'INV-G1', party: 'አቶ ዳዊት', type: 'receivable', total: 60000, paid: 60000, dueDate: '2026-12-20', paidDate: '2026-12-18', status: 'paid' },
    { id: 'cr_good_2', docNo: 'INV-G2', party: 'አቶ ዳዊት', type: 'receivable', total: 50000, paid: 50000, dueDate: '2026-12-25', paidDate: '2026-12-24', status: 'paid' },
    { id: 'cr_bad_1',  docNo: 'INV-B1', party: 'ብሩክ ንግድ', type: 'receivable', total: 80000, paid: 10000, dueDate: '2026-12-01', status: 'open' }
  ];
  const credits = I.computeCreditHealthScores(dayMs);
  const good = credits.find((x) => x.party === 'አቶ ዳዊት');
  const bad = credits.find((x) => x.party === 'ብሩክ ንግድ');
  assert.equal(good.riskTier, 'LOW');
  assert.ok(good.healthScore >= 85 && good.suggestedLimitEtb >= 120000);
  assert.equal(bad.riskTier, 'HIGH');
  assert.ok(bad.healthScore < 50 && bad.suggestedLimitEtb < 80000);

  // 3. High-Intent Recovery: Abandoned Cart + Unanswered RFQ
  K.state.marketCart = [{ id: 'lst_1', title: 'Angle 40x40', qty: 10, basePrice: 1350 }];
  K.state.mktRfqs = [{ id: 'rfq_1', rfqNo: 'RFQ-101', title: 'D-Pipe', baseQty: 20, targetPriceEtb: 900, status: 'OPEN', createdAt: dayMs - 5 * 3600000, expiresAt: dayMs + 24 * 3600000 }];
  const recs = I.computeHighIntentRecovery(dayMs);
  assert.equal(recs.length, 2, 'Must detect both abandoned cart and unanswered RFQ');

  // 4. Anti-Spam & Fatigue Governance: Quiet Hours (9 PM - 7 AM EAT) + Daily Cap (<=3) + Adaptive Backoff
  assert.equal(I.isQuietHours(nightMs), true, '22:30 EAT must be inside Quiet Hours');
  assert.equal(I.isQuietHours(dayMs), false, '14:00 EAT must be outside Quiet Hours');
  assert.equal(I.canDispatchProactive('RESTOCK', 'k_night', nightMs).reason, 'SUPPRESSED_QUIET');

  // Daily Cap = 3 -> 1st, 2nd, 3rd succeed; 4th is blocked by SUPPRESSED_CAP!
  assert.equal(I.recordProactiveDispatch({ insightKey: 'k1', category: 'RESTOCK' }, dayMs).ok, true);
  assert.equal(I.recordProactiveDispatch({ insightKey: 'k2', category: 'CREDIT_HEALTH' }, dayMs).ok, true);
  assert.equal(I.recordProactiveDispatch({ insightKey: 'k3', category: 'RECOVERY' }, dayMs).ok, true);
  const cap4 = I.recordProactiveDispatch({ insightKey: 'k4', category: 'RESTOCK' }, dayMs);
  assert.equal(cap4.ok, false);
  assert.equal(cap4.reason, 'SUPPRESSED_CAP');

  // Adaptive Backoff: 2 consecutive dismisses -> Level 1 (72h cooldown); ACTED resets to Level 0!
  I.recordFeedback({ insightKey: 'k1', category: 'RECOVERY', action: 'DISMISSED' }, dayMs);
  const fb2 = I.recordFeedback({ insightKey: 'k2', category: 'RECOVERY', action: 'DISMISSED' }, dayMs);
  assert.equal(fb2.backoff.level, 1);
  assert.equal(fb2.backoff.cooldownHrs, 72);
  const fbAct = I.recordFeedback({ insightKey: 'k3', category: 'RECOVERY', action: 'ACTED' }, dayMs);
  assert.equal(fbAct.backoff.level, 0, 'User acting on insight must reset backoff to 0');

  // 5. Dashboard Smart Insights Card HTML renders cleanly (Privacy Blur aware, zero neon glow)
  K.state.privacyBlur = true;
  const cardHtml = I.renderSmartInsightsCardHtml();
  assert.ok(cardHtml.includes('Smart Insights') && cardHtml.includes('priv-blur') && cardHtml.includes('ki-card'));
});

test('v57 Uber-Style Map-First Interactive Dispatch Workspace: 3 Clean Tabs, Zero Duplicate Header, 3-State Draggable Sheet, Real OSRM Routing & Auto-Synced Map Theme', () => {
  const frSrc = fs.readFileSync('./kora-freight.js', 'utf8');
  const htmlSrc = fs.readFileSync('./index.html', 'utf8');

  // 1. Eliminate Redundant "ካርታ" Tab & Duplicate Header Row
  assert.ok(!frSrc.includes("{ k: 'map', lbl: K.L('ካርታ'"), 'Redundant "ካርታ" tab must be removed completely');
  assert.ok(!frSrc.includes('kf-br-sel'), 'Duplicate branch dropdown row below Topbar must be removed');
  assert.ok(htmlSrc.includes('.shell.dispatch-mode .viewport'), 'index.html must support edge-to-edge dispatch-mode viewport');

  // 2. Real Live Map (Zero Fake SVG Grid, Zero Desktop +/- Zoom, 3 Circular Floating Glass Controls, Auto Theme Sync)
  assert.ok(frSrc.includes('id="kfUnifiedMap"') && frSrc.includes('zoomControl: false'), 'Unified Leaflet map must disable desktop +/- zoom buttons');
  assert.ok(frSrc.includes('toggleMapSatellite()') && frSrc.includes('recenterMapGps()') && frSrc.includes('toggleFullMap()'), 'Map must expose 3 circular floating controls (Layers, GPS, Expand)');
  assert.ok(frSrc.includes('dark_all') && frSrc.includes('rastertiles/voyager') && frSrc.includes('MutationObserver'), 'Map tiles must auto-sync with Light/Dark/System theme');

  // 3. 3-State Draggable Bottom Sheet (peek / half / expanded) + Dynamic fitBounds paddingBottomRight
  assert.ok(frSrc.includes('data-snap="peek"') && frSrc.includes('data-snap="half"') && frSrc.includes('data-snap="expanded"'), '3-state bottom sheet snap CSS required');
  assert.ok(frSrc.includes('paddingBottomRight:') && frSrc.includes('getSheetBottomPaddingPx()'), 'Dynamic fitBounds paddingBottomRight required so pins never clip behind sheet');
  assert.ok(frSrc.includes('bindBottomSheetDrag') && frSrc.includes('pointerdown'), 'Touch/pointer drag controller required on bottom sheet');

  // 4. Real OSRM Routing, Tap-to-Pin, Zero Manual Distance Typing by Default & Non-Repetitive Copy
  assert.ok(frSrc.includes('router.project-osrm.org/route/v1/driving/') && frSrc.includes('startTapToPin('), 'OSRM road routing & Tap-to-Pin required');
  assert.ok(frSrc.includes('toggleManualKmEdit()') && frSrc.includes('ፈጣን የዋጋ ግምት'), 'Manual km must be hidden behind Edit toggle with clean Quick Fare Estimate heading');

  // 5. Runtime Theme Tile Sync & Non-Repetitive Copy Check
  const store = new Map();
  let curTheme = 'dark';
  const sandbox = {
    console, Math, Date, Number, String, Boolean, Array, Object, Set, Map, JSON, RegExp, Error, TypeError, RangeError, Promise,
    setTimeout, clearTimeout, setInterval, clearInterval, parseFloat, parseInt, isNaN, isFinite, encodeURIComponent,
    Intl, TextEncoder, navigator: { onLine: true, vibrate: () => {} },
    localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
    document: {
      hidden: false, head: { appendChild: () => {} }, body: { appendChild: () => {} },
      createElement: () => ({ id: '', textContent: '', setAttribute: () => {}, classList: { add: () => {}, remove: () => {} } }),
      documentElement: { getAttribute(k) { return k === 'data-theme' ? curTheme : null; }, setAttribute(k, v) { if (k === 'data-theme') curTheme = v; } },
      addEventListener: () => {}, getElementById: () => null, querySelector: () => null, querySelectorAll: () => []
    },
    addEventListener: () => {}
  };
  sandbox.window = sandbox; sandbox.globalThis = sandbox;
  for (const fn of ['kora-core.js', 'kora-events.js', 'kora-escrow.js', 'kora-commerce.js', 'kora-freight.js', 'kora-freight-matcher.js']) {
    vm.runInNewContext(fs.readFileSync('./' + fn, 'utf8'), sandbox, { filename: fn });
  }
  const F = sandbox.KoraFreight;
  assert.ok(F.getTileUrlForCurrentTheme().includes('dark_all'), 'Dark mode must select Dark Matter map tiles');
  curTheme = 'light';
  assert.ok(F.getTileUrlForCurrentTheme().includes('voyager'), 'Light mode must select clean Light Voyager map tiles');
  const adama = F.resolvePlaceCoords('አዳማ', false);
  assert.equal(adama.lat, 8.54);
  const estHtml = F.buildMapFirstEmptyStateHtml();
  assert.ok(estHtml.includes('ፈጣን የዋጋ ግምት') && estHtml.includes('ጭነት አውጣ ·') && !estHtml.includes('መንገድ አስላ እና ጭነት አውጣ'), 'Estimator must use clean non-repetitive heading & fare CTA');
});
