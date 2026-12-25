// KoraStock v43 Automated QA & Regression Test Suite
// Run locally or in GitHub Actions: node --test tests/korastock.v43.test.mjs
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

test('Core v43 initializes state.hr, runtimeErrors, and VERSION=v43', () => {
  const K = loadKoraRuntime();
  assert.equal(K.CONFIG.VERSION, 'v43');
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

test('All JS modules pass Node syntax compilation check & sw.js matches v43 manifest', () => {
  const jsFiles = ['kora-core.js', 'kora-grid.js', 'kora-trade.js', 'kora-ops.js', 'kora-admin.js', 'kora-design-system.js', 'sw.js'];
  for (const fn of jsFiles) {
    const src = fs.readFileSync(fn, 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: fn }), `Syntax error in ${fn}`);
  }
  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.ok(sw.includes('korastock-shell-v43'));
  for (const fn of jsFiles.filter((f) => f !== 'sw.js')) {
    assert.ok(sw.includes(`./${fn}`), `sw.js SHELL_ASSETS missing ${fn}`);
  }
});

test('v43 Navigation Contract: Market tab RBAC/kill-switch & Tally inside Warehouse', () => {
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
  assert.ok(html.includes("{ k: 'market', ico: 'market', lbl: K.t('tMarket')"), 'Bottom nav must include Market tab');
  assert.ok(!html.includes("{ k: 'tally', ico: 'tally', lbl: K.t('tTally'), show: K.state.cfg.counter"), 'Bottom nav must not include Tally tab');
  assert.ok(html.includes("{ k: 'tally', lbl: K.t('sTally')"), 'Warehouse subtabs must include Tally');
});

test('v43 Clean Single-Row Topbar, Collapsible Search & Zero-Duplicate UI Contract', () => {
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

test('v43 Modern Native UI Contract: Underline Subtabs, Hero Card, Bottom-Sheet Modals & Pill Nav', () => {
  const html = fs.readFileSync('./index.html', 'utf8');
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  assert.ok(html.includes('.subtab.active::after'), 'Subtabs must use modern borderless underline indicator');
  assert.ok(html.includes('nav-ico-wrap'), 'Bottom nav must use modern icon pill indicator');
  assert.ok(html.includes('@keyframes ksSheetIn'), 'Modals must animate as modern bottom sheets');
  assert.ok(trade.includes('class="hero-card"'), 'Dashboard must render Fintech Hero card');
  assert.ok(trade.includes('class="qa-tile"'), 'Dashboard must render tactile quick action tiles');
});

test('v43 Phase 1 Security: Salted SHA-256 PINs (zero plaintext) & XSS Image Sanitizer', () => {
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

test('v43 Phase 1 Reliability: Persistent marketCart, Cloud Sync Queue, Purchase/Expense Void', () => {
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

test('v43 Phase 2 Performance Benchmark: 1,000 SKUs + 5,000 Ledger Rows O(N+M) < 150ms', () => {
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

test('v43 Phase 2 Architecture: Targeted Tally DOM Patcher, Search Debounce, Zero Fetch Monkey-Patch', () => {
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

test('v43 Phase 3 Polish & WCAG 2.2 AA Contract: Print Iframe, Swipe-Down, Category Chips & ARIA', () => {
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

test('v43 End-to-End Business Workflow: Sale -> Partial Load -> Gate Pass -> Stock & Bank Accounting', () => {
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
