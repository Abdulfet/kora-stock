// KoraStock v40 Automated QA & Regression Test Suite
// Run locally or in GitHub Actions: node --test tests/korastock.v40.test.mjs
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

test('Core v40 initializes state.hr, runtimeErrors, and VERSION=v40', () => {
  const K = loadKoraRuntime();
  assert.equal(K.CONFIG.VERSION, 'v40');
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

test('All JS modules pass Node syntax compilation check & sw.js matches v40 manifest', () => {
  const jsFiles = ['kora-core.js', 'kora-grid.js', 'kora-trade.js', 'kora-ops.js', 'kora-admin.js', 'kora-design-system.js', 'sw.js'];
  for (const fn of jsFiles) {
    const src = fs.readFileSync(fn, 'utf8');
    assert.doesNotThrow(() => new vm.Script(src, { filename: fn }), `Syntax error in ${fn}`);
  }
  const sw = fs.readFileSync('sw.js', 'utf8');
  assert.ok(sw.includes('korastock-shell-v40'));
  for (const fn of jsFiles.filter((f) => f !== 'sw.js')) {
    assert.ok(sw.includes(`./${fn}`), `sw.js SHELL_ASSETS missing ${fn}`);
  }
});

test('v40 Navigation Contract: Market tab RBAC/kill-switch & Tally inside Warehouse', () => {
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

test('v40 Clean Single-Row Topbar, Collapsible Search & Zero-Duplicate UI Contract', () => {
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

test('v40 Modern Native UI Contract: Underline Subtabs, Hero Card, Bottom-Sheet Modals & Pill Nav', () => {
  const html = fs.readFileSync('./index.html', 'utf8');
  const trade = fs.readFileSync('./kora-trade.js', 'utf8');
  assert.ok(html.includes('.subtab.active::after'), 'Subtabs must use modern borderless underline indicator');
  assert.ok(html.includes('nav-ico-wrap'), 'Bottom nav must use modern icon pill indicator');
  assert.ok(html.includes('@keyframes ksSheetIn'), 'Modals must animate as modern bottom sheets');
  assert.ok(trade.includes('class="hero-card"'), 'Dashboard must render Fintech Hero card');
  assert.ok(trade.includes('class="qa-tile"'), 'Dashboard must render tactile quick action tiles');
});
