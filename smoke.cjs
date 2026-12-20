#!/usr/bin/env node
/*
 * Hushroll frontend smoke checks (feat/desk) — offline, Node 18+, zero dependencies.
 * Run: node smoke.cjs
 * Covers shared payroll arithmetic, validation, rendering, the review API
 * state machine with a fake fetcher, local drafts and a mock-DOM boot.
 */
'use strict';

const assert = require('node:assert/strict');
const pay = require('./web/pay.js');
const review = require('./web/review-ui.js');
const ui = require('./web/ui.js');

const tests = [];
function test(name, fn) { tests.push({ name, fn }); }

const ADDR = (ch) => 'utest1' + 'q'.repeat(60) + ch.repeat(8);
const A1 = ADDR('q');
const A2 = ADDR('p');
const A3 = ADDR('r');
const REAL_A = 'utest1' + 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'.repeat(3);

function jsonResponse(status, payload) {
  return { ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(payload) };
}
function fakeStorage() {
  const data = {};
  return {
    data,
    getItem(k) { return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
    setItem(k, v) { data[k] = String(v); },
    removeItem(k) { delete data[k]; }
  };
}
function makeFetcher(routes) {
  const calls = [];
  const fetcher = async (url, options) => {
    const method = (options && options.method) || 'GET';
    const body = options && options.body ? JSON.parse(options.body) : undefined;
    calls.push({ method, url, body });
    const key = method + ' ' + url;
    let handler = routes[key];
    if (!handler) {
      for (const pattern of Object.keys(routes)) {
        if (pattern.endsWith('*') && key.startsWith(pattern.slice(0, -1))) { handler = routes[pattern]; break; }
      }
    }
    if (!handler) return jsonResponse(404, { error: { code: 'not_found', message: 'Unknown route' } });
    return typeof handler === 'function' ? handler(calls.length, body) : handler;
  };
  fetcher.calls = calls;
  return fetcher;
}

/* ---------- 1. Shared arithmetic: plan(rows, rate) ---------- */

test('plan: baseline fixture 400k + 350k + 300k at 300000 KZT/TAZ', () => {
  const result = pay([[400000, A1], [350000, A2], [300000, A3]], 300000);
  assert.deepEqual(result.amounts, ['1.33333333', '1.16666667', '1.00000000']);
  assert.equal(pay.formatZats(result.total_zats), '3.50000000');
  assert.equal(result.total_zats, '350000000');
  assert.equal(result.amount_zats[0], '133333333');
  assert.equal(result.amount_zats[1], '116666667');
  assert.equal(result.batch, 'zcash:?address=' + A1 + '&amount=1.33333333&address.1=' + A2 + '&amount.1=1.16666667&address.2=' + A3 + '&amount.2=1.00000000');
  assert.equal(result.singles.length, 3);
  assert.equal(result.singles[1], 'zcash:' + A2 + '?amount=1.16666667');
});

test('plan: rounds each line half-up to zats with BigInt (ties upward)', () => {
  const r = pay([[1, A1]], 200000000); // 1 KZT = 0.5 zat => tie => 1 zat
  assert.equal(r.amounts[0], '0.00000001');
  const r2 = pay([[1, A1]], 300000); // 333.333.. => 333 zats
  assert.equal(r2.amounts[0], '0.00000333');
  const r3 = pay([[2, A1]], 300000); // 666.666.. => 667 zats
  assert.equal(r3.amounts[0], '0.00000667');
  assert.throws(() => pay([[1, A1]], 100000000000), /rounds to zero/);
});

test('plan: rejects empty, >10 rows, zero/negative, bad rate, missing address', () => {
  assert.throws(() => pay([], 300000), /1–10 recipients/);
  const eleven = Array.from({ length: 11 }, () => [1000, A1]);
  assert.throws(() => pay(eleven, 300000), /1–10 recipients/);
  for (const amount of [0, -5, 1000.5]) assert.throws(() => pay([[amount, A1]], 300000), /whole tenge/);
  for (const rate of [0, -1, 1.5]) assert.throws(() => pay([[1000, A1]], rate), /whole-number quote/);
  assert.throws(() => pay([[1000, '']], 300000), /Testnet unified addresses/);
  assert.throws(() => pay([[1000, A1.replace('utest1', 'u1')]], 300000), /Testnet unified addresses/);
  assert.throws(() => pay([[1000, A1], [1000, A1]], 300000), /Repeated address/);
  assert.throws(() => pay([[21000001, A1]], 1), /Zcash limit/);
});

test('review: frozen snapshot, edit detection, gated fallback', () => {
  const rows = [[400000, A1], [350000, A2], [300000, A3]];
  const snapshot = pay.prepareReview(rows, 300000);
  assert.equal(snapshot.total_zats, '350000000');
  assert.equal(Object.isFrozen(snapshot), true);
  assert.equal(Object.isFrozen(snapshot.recipients[0]), true);
  assert.equal(snapshot.batchRequest(rows, 300000), pay(rows, 300000).batch);
  // edit after snapshot => refused
  const edited = [[500000, A1], [350000, A2], [300000, A3]];
  assert.throws(() => snapshot.batchRequest(edited, 300000), /Payroll changed/);
  assert.throws(() => snapshot.fallbackRequest(rows, 300000, 0, false), /never broadcast/i);
  assert.throws(() => snapshot.fallbackRequest(rows, 300000, 0), /never broadcast/i);
  assert.equal(snapshot.fallbackRequest(rows, 300000, 1, true), pay(rows, 300000).singles[1]);
  assert.throws(() => snapshot.fallbackRequest(rows, 300000, 5, true), /Select a recipient/);
  assert.throws(() => snapshot.fallbackRequest(edited, 300000, 0, true), /Payroll changed/);
});

/* ---------- 2. Deterministic summary + review API client ---------- */

test('computeSummary: baseline fixture and over-budget scenario', () => {
  assert.deepEqual(review.computeSummary({ totalKzt: 1050000, rowCount: 3 }).summary, { change_pct: 5, over_budget: false });
  assert.deepEqual(review.computeSummary({ totalKzt: 1150000, rowCount: 3 }).summary, { change_pct: 15, over_budget: true });
  assert.equal(review.computeSummary({ totalKzt: 1050000, rowCount: 2 }).eligible, false);
  assert.equal(review.computeSummary({ totalKzt: 1050000, rowCount: 3, baselineKzt: 0 }).eligible, false);
  assert.equal(review.computeSummary({ totalKzt: 0, rowCount: 3 }).eligible, false);
  assert.equal(Object.keys(review.computeSummary({ totalKzt: 1050000, rowCount: 3 }).summary).length, 2);
  assert.equal(review.isExactSummary({ change_pct: 5, over_budget: false, name: 'Alex' }), false);
  assert.equal(review.isExactSummary({ change_pct: 5.5, over_budget: false }), false);
  assert.equal(review.isExactSummary({ change_pct: 5, over_budget: 'no' }), false);
  assert.equal(review.isExactSummary({ change_pct: 5, over_budget: false }), true);
});

test('zatsToTaz and order normalization sanitize untrusted responses', () => {
  assert.equal(review.zatsToTaz(100000), '0.00100000');
  assert.equal(review.zatsToTaz(350000000), '3.50000000');
  assert.equal(review.zatsToTaz(null), null);
  const raw = {
    id: 'ord_1234567890', state: 'awaiting_payment', network: 'testnet', expected_zats: 100000,
    payment_mode: 'manual', payment_uri: 'zcash:?address=utest1abc&amount=0.00100000',
    checkout_url: 'javascript:alert(1)', verification: 'self_attested', expires_at: '2026-12-20T00:00:00Z',
    message: 'Awaiting payment', result_available: false
  };
  const order = review.normalizeOrder(raw);
  assert.equal(order.checkout_url, null, 'non-HTTPS checkout URL is stripped');
  assert.equal(order.verification, null, 'unknown verification value is stripped');
  assert.equal(order.payment_uri, raw.payment_uri);
  assert.equal(review.normalizeOrder(Object.assign({}, raw, { checkout_url: 'https://pay.example.test/i/1' })).checkout_url, 'https://pay.example.test/i/1');
  assert.equal(review.normalizeOrder(Object.assign({}, raw, { payment_uri: 'javascript:alert(1)' })).payment_uri, null);
  assert.equal(review.normalizeOrder(Object.assign({}, raw, { state: 'paid' })).state, 'unknown');
  assert.equal(review.stateInfo({ state: 'payment_confirmed' }).label, 'Payment confirmed');
  assert.equal(review.verificationLabel('operator_verified'), 'Verified by operator');
});

test('createOrder validates consent/schema without calling the network', async () => {
  const fetcher = makeFetcher({});
  await assert.rejects(() => review.createOrder({ change_pct: 5, over_budget: false }, false, fetcher), /Consent is required/i);
  await assert.rejects(() => review.createOrder({ change_pct: 5, over_budget: false, extra: 1 }, true, fetcher), /exactly/i);
  assert.equal(fetcher.calls.length, 0);
});

test('fetchConfig: unreachable service -> unavailable config, no invented fee', async () => {
  const fetcher = makeFetcher({ 'GET /api/config': jsonResponse(503, { error: { code: 'not_configured', message: 'Review service not configured.' } }) });
  const cfg = await review.fetchConfig(fetcher);
  assert.equal(cfg.available, false);
  assert.equal(cfg.report_fee_zats, null);
  assert.equal(cfg.payments_configured, false);
  assert.match(cfg.error, /not configured/i);
});

test('fetchConfig: service config is normalized (price comes from backend)', async () => {
  const fetcher = makeFetcher({ 'GET /api/config': jsonResponse(200, { network: 'testnet', payment_mode: 'manual', report_fee_zats: 100000, inference_configured: false, payments_configured: false }) });
  const cfg = await review.fetchConfig(fetcher);
  assert.equal(cfg.available, true);
  assert.equal(cfg.report_fee_zats, 100000);
});

/* ---------- 3. Validation and payroll computation ---------- */

test('initial synthetic fixture matches the acceptance fixture', () => {
  const state = ui.createInitialState();
  const calc = ui.computePayroll(state);
  assert.equal(calc.valid, true);
  assert.equal(calc.totalKzt, 1050000);
  assert.equal(calc.tazTotal, '3.50000000');
  assert.deepEqual(calc.plan.amounts, ['1.33333333', '1.16666667', '1.00000000']);
  assert.deepEqual(calc.summaryInfo.summary, { change_pct: 5, over_budget: false });
  assert.equal(calc.hasSynthetic, true, 'demo placeholder addresses are flagged, not hidden');
  assert.equal(state.payroll.status, 'draft');
  assert.equal(ui.payrollStatusInfo(state, calc).label, 'Ready');
});

test('+100000 KZT on first salary gives +15% and over budget', () => {
  const state = ui.createInitialState();
  state.employees[0].salaryKzt = 500000;
  const calc = ui.computePayroll(state);
  assert.equal(calc.totalKzt, 1150000);
  assert.equal(calc.tazTotal, '3.83333334', 'per-row half-up rounding: 1.66666667 + 1.16666667 + 1.00000000');
  assert.deepEqual(calc.plan.amounts, ['1.66666667', '1.16666667', '1.00000000']);
  assert.deepEqual(calc.summaryInfo.summary, { change_pct: 15, over_budget: true });
  assert.equal(calc.valid, true);
});

test('payroll validation: bad address, duplicate address, zero, empty, >10, bad quote', () => {
  let state = ui.createInitialState();
  state.employees[0].address = 'tmInvalidAddress';
  let calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.match(calc.errors.join(' '), /Testnet unified address/i);

  state = ui.createInitialState();
  state.employees[1].address = state.employees[0].address;
  calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.match(calc.errors.join(' '), /Duplicate recipient address/i);

  state = ui.createInitialState();
  state.employees[0].salaryKzt = 0;
  calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.ok(calc.rowErrors['emp-1'].salaryKzt);

  state = ui.createInitialState();
  state.employees.forEach((e) => { e.selected = false; });
  calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.match(calc.errors.join(' '), /at least one employee/i);

  state = ui.createInitialState();
  state.rate = NaN;
  calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.match(calc.errors.join(' '), /Demo quote/i);

  state = ui.createInitialState();
  for (let i = 0; i < 9; i++) {
    state.employees.push({ id: 'x' + i, name: 'Extra ' + i, email: 'x' + i + '@example.test', position: 'Temp', salaryKzt: 100000, currency: 'KZT', address: 'utest1' + 'q'.repeat(60) + String(i).repeat(8), status: 'active', selected: true });
  }
  calc = ui.computePayroll(state);
  assert.equal(calc.valid, false);
  assert.match(calc.errors.join(' '), /at most 10/i);
});

test('employee form validation', () => {
  const employees = ui.DEFAULT_EMPLOYEES;
  const base = { name: 'Maya Chen', email: 'maya@example.test', position: 'Product Designer', salaryAmount: '420000', currency: 'KZT', address: REAL_A, status: 'active' };
  assert.equal(ui.validateEmployeeForm(base, employees, null).ok, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { name: '' }), employees, null).errors.name !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { email: 'nope' }), employees, null).errors.email !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { address: 'utest1bad' }), employees, null).errors.address !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { address: employees[0].address }), employees, null).errors.address !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { address: employees[0].address }), employees, employees[0].id).ok, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { salaryAmount: '-5' }), employees, null).errors.salaryAmount !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { salaryAmount: '0' }), employees, null).errors.salaryAmount !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { currency: 'USD' }), employees, null).errors.currency !== undefined, true);
  assert.equal(ui.validateEmployeeForm(Object.assign({}, base, { salaryAmount: '1,250,000' }), employees, null).value.salaryKzt, 1250000);
});

test('formatting and address helpers', () => {
  assert.equal(ui.formatKzt(1050000), '1,050,000 KZT');
  assert.equal(ui.parseIntegerInput('300,000'), 300000);
  assert.ok(Number.isNaN(ui.parseIntegerInput('300k')));
  assert.equal(ui.isValidTestnetAddress(REAL_A), true);
  assert.equal(ui.isValidTestnetAddress('utest1'), false);
  assert.equal(ui.isValidTestnetAddress('u1abc'), false);
  assert.equal(ui.isSyntheticAddress(A1), true);
  assert.equal(ui.isSyntheticAddress(REAL_A), false);
  assert.match(ui.shortAddress(REAL_A), /…/);
  assert.equal(ui.shortId('1234567890abcdefghij'), '12345678…ghij');
});

test('date formatting, alert semantics and demo CSV export are honest', () => {
  const formatted = ui.formatDateTime('2026-12-20T00:00:00Z');
  assert.match(formatted, /Dec (19|20), 2026/);
  assert.equal(formatted.includes('T00:00:00Z'), false, 'raw ISO timestamp is not shown');
  assert.equal(ui.formatDateTime('not-a-date'), 'not-a-date');
  assert.equal(ui.formatDateTime(''), '—');

  const state = ui.createInitialState({ route: '/business/transactions' });
  const calc = ui.computePayroll(state);
  const csv = ui.buildPayrollCsv(state, calc);
  assert.ok(csv.startsWith('employee,email,position,salary_kzt,amount_taz,quote_kzt_per_taz,testnet_address,status,source\r\n'));
  assert.ok(csv.includes('Alex Morgan,alex.morgan@example.test,Developer,400000,1.33333333,300000,'));
  assert.ok(csv.includes('SYNTHETIC DEMO'));
  assert.equal(/Confirmed|verified/i.test(csv), false, 'CSV carries no verified status');
  state.employees[0].name = 'Alex, "A"';
  const quoted = ui.buildPayrollCsv(state, ui.computePayroll(state));
  assert.ok(quoted.includes('"Alex, ""A"""'), 'CSV cells are escaped');

  const tx = ui.renderApp(state);
  assert.ok(tx.includes('Export synthetic payroll (CSV)'));
  assert.ok(tx.includes('Demo · Synthetic only'));
  assert.ok(tx.includes('data-action="export-payroll-csv"'));
  const ctrl = ui.createController({ initialRoute: '/business/transactions', storage: fakeStorage() });
  assert.equal(ctrl.exportPayrollCsv(), false, 'graceful when download APIs are unavailable in Node');
  assert.match(ctrl.getState().toast.message, /not available in this browser/i);
});

/* ---------- 4. Rendering all routes with honest states ---------- */

test('all routes render, include Testnet indicator, never raw-insert user data', () => {
  for (const route of ui.ROUTES) {
    const state = ui.createInitialState({ route: route.path, settingsName: '<img src=x onerror=alert(1)>' });
    const html = ui.renderApp(state);
    assert.ok(html.length > 500, route.path + ' renders content');
    assert.ok(html.includes('Testnet'), route.path + ' shows Testnet indicator');
    assert.equal(html.includes('<img src=x onerror=alert(1)>'), false, route.path + ' escapes display name');
    assert.equal(html.includes('undefined'), false, route.path + ' has no undefined leakage');
    if (route.kind === 'business' || route.kind === 'personal') {
      assert.ok(html.includes('class="sidebar'), route.path + ' uses the app shell');
      assert.ok(html.includes('class="topbar'), route.path + ' has a header');
    }
  }
  const landing = ui.renderApp(ui.createInitialState({ route: '/' }));
  assert.match(landing, /Payroll without compromising privacy/);
  assert.match(landing, /One payroll\. Private paydays\./);
  assert.match(landing, /Powered by Zcash &amp; Overpay/);
  const onboarding = ui.renderApp(ui.createInitialState({ route: '/onboarding' }));
  assert.ok(onboarding.includes('Business Account') && onboarding.includes('Personal Account'));
  const personal = ui.renderApp(ui.createInitialState({ route: '/personal' }));
  assert.ok(personal.includes('<span>Send &amp; Receive</span>'), 'sidebar label is escaped exactly once');
  assert.equal(personal.includes('&amp;amp;'), false, 'no double-escaped labels');
});

test('overview and payroll show exact fixture numbers and no fake balances', () => {
  const overview = ui.renderApp(ui.createInitialState({ route: '/business' }));
  assert.ok(overview.includes('3.50000000 TAZ'));
  assert.ok(overview.includes('1,050,000 KZT'));
  assert.ok(overview.includes('Zingo PC wallet not connected'));
  assert.ok(overview.includes('Synthetic demo data'));
  assert.equal(/24\.50 ZEC|8\.45 ZEC/.test(overview), false, 'no invented balances from the mockup');

  const payroll = ui.renderApp(ui.createInitialState({ route: '/business/payroll' }));
  assert.ok(payroll.includes('Review &amp; Pay All'));
  assert.ok(payroll.includes('Privacy Mode: Shielded Payments'));
  assert.ok(payroll.includes('Placeholder demo address'));
  assert.ok(payroll.includes('Within budget'));
  assert.ok(payroll.includes('1.33333333'));
  assert.ok(payroll.includes('Save Selection'));
});

test('payroll page shows validation errors for invalid rows', () => {
  const state = ui.createInitialState({ route: '/business/payroll' });
  state.employees[0].address = 'not-a-testnet-address';
  const html = ui.renderApp(state);
  assert.ok(html.includes('must be a Zcash Testnet unified address'));
  assert.ok(html.includes('Needs attention'));
  assert.ok(html.includes('data-action="open-review" disabled'));
  assert.ok(html.includes('role="alert" aria-live="assertive"'), 'payroll errors are announced');
  assert.match(html, /class="field-error" role="alert">Address for Alex Morgan must be/);
});

test('transactions and personal pages never fabricate real history or balances', () => {
  const tx = ui.renderApp(ui.createInitialState({ route: '/business/transactions' }));
  assert.ok(tx.includes('No verified transactions yet'));
  const personal = ui.renderApp(ui.createInitialState({ route: '/personal' }));
  assert.ok(personal.includes('Wallet not connected'));
  assert.ok(personal.includes('No verified activity yet'));
  assert.equal(/8\.45 ZEC/.test(personal), false);
});

test('intelligence page: exact two-field consent preview and disabled button before consent', () => {
  const state = ui.createInitialState({ route: '/business/intelligence' });
  const html = ui.renderApp(state);
  assert.ok(html.includes('{&quot;change_pct&quot;:5,&quot;over_budget&quot;:false}'), 'exact two-field consent preview (HTML-escaped)');
  assert.ok(html.includes('Unlock Report with ZEC'));
  assert.ok(html.includes('data-action="create-order" disabled'));
  assert.ok(html.includes('Not available'), 'fee is not hardcoded when backend has not answered');
  const consented = ui.createInitialState({ route: '/business/intelligence' });
  consented.ai.consent = true;
  assert.ok(ui.renderApp(consented).includes('data-action="create-order" disabled'), 'consent cannot enable an unconfigured checkout');
  consented.ai.config = review.normalizeConfig({ network: 'testnet', payment_mode: 'manual', inference_configured: true, payments_configured: true });
  assert.ok(ui.renderApp(consented).includes('data-action="create-order" data-focus-key="create-order"'));
});

/* ---------- 5. Controller: wallet handoff, drafts, modal CRUD ---------- */

test('wallet handoff: review snapshot, copy batch, edit clears review, fallback gate', async () => {
  const copied = [];
  const storage = fakeStorage();
  const c = ui.createController({ initialRoute: '/business/payroll', storage, copyText: async (text) => { copied.push(text); return true; } });
  assert.equal(c.openReview(), true);
  let st = c.getState();
  assert.ok(st.payroll.review);
  assert.equal(st.payroll.review.total_zats, '350000000');
  const html = ui.renderApp(st);
  assert.ok(html.includes('Placeholder demo addresses detected'));
  assert.ok(html.includes('Review &amp; Pay All'));

  const ok = await c.copyBatch();
  assert.equal(ok, true);
  assert.equal(copied.length, 1);
  assert.equal(copied[0], pay([[400000, A1], [350000, A2], [300000, A3]], 300000).batch);
  st = c.getState();
  assert.equal(st.payroll.status, 'awaiting_signature');
  assert.ok(ui.renderApp(st).includes('Wallet handoff'));

  // Fallback must stay gated by explicit wallet confirmation
  c.toggleFallback(false);
  assert.equal(c.prepareFallback(), false);
  assert.equal(c.getState().payroll.singles.length, 0);
  assert.match(c.getState().payroll.copyError, /never broadcast/i);
  c.toggleFallback(true);
  assert.equal(c.prepareFallback(), true);
  assert.equal(c.getState().payroll.singles.length, 3);
  assert.equal(c.getState().payroll.singles[2], pay([[400000, A1], [350000, A2], [300000, A3]], 300000).singles[2]);
  c.toggleFallback(false);
  assert.equal(c.getState().payroll.singles.length, 0);
  assert.equal(await c.copySingle(2), false);

  // Editing a salary after review clears the snapshot and invalidates copying
  c.updateEmployeeField('emp-1', 'salaryKzt', '500000');
  st = c.getState();
  assert.equal(st.payroll.review, null);
  assert.equal(st.payroll.singles.length, 0);
  assert.equal(st.payroll.status, 'draft');
  const okAfterEdit = await c.copyBatch();
  assert.equal(okAfterEdit, false);
  assert.equal(copied.length, 1, 'nothing copied after edit');
  assert.match(st.payroll.copyError, /Prepare the payroll review first/i);
  // after edit: +15% / over budget is visible on payroll page
  const editedHtml = ui.renderApp(st);
  assert.ok(editedHtml.includes('Over budget'));
  assert.ok(editedHtml.includes('+15%'));
});

test('clipboard failure shows manual request text instead of claiming success', async () => {
  const c = ui.createController({ initialRoute: '/business/payroll', storage: fakeStorage(), copyText: async () => false });
  c.openReview();
  const ok = await c.copyBatch();
  assert.equal(ok, false);
  const st = c.getState();
  assert.ok(st.payroll.manualUri && st.payroll.manualUri.startsWith('zcash:?address='));
  assert.ok(ui.renderApp(st).includes('Clipboard unavailable'));
});

test('receipt matching checks exact amounts, confirmations and a common transaction ID', async () => {
  const storage = fakeStorage();
  const c = ui.createController({ initialRoute: '/business/payroll', storage, copyText: async () => true });
  c.toggleEmployeeSelected('emp-3');
  c.updateEmployeeField('emp-1', 'salaryKzt', '300');
  c.updateEmployeeField('emp-2', 'salaryKzt', '600');
  assert.equal(c.openReceiptCheck(), false);
  assert.equal(c.openReview(), true);
  assert.equal(await c.copyBatch(), true);
  assert.equal(c.openReceiptCheck(), true);
  assert.match(ui.renderApp(c.getState()), /Check recipient receipts/);
  const txid = 'ab'.repeat(32);
  const first = { amount: '0.001', txid, confirmed: true };
  const second = { amount: '0.00200000', txid: txid.toUpperCase(), confirmed: true };
  for (const mismatch of [
    { ...second, amount: '0.00199999' },
    { ...second, confirmed: false },
    { ...second, txid: 'cd'.repeat(32) },
    { ...second, txid: 'abcd' },
  ]) {
    assert.equal(c.matchReceipts([first, mismatch]), false);
    assert.equal(c.getState().payroll.receiptsMatched, false);
    assert.equal(c.getState().modal.type, 'payroll-receipts');
  }
  assert.equal(c.matchReceipts([first, second]), true);
  const html = ui.renderApp(c.getState());
  assert.match(html, /Receipts matched locally/);
  assert.equal(html.includes(txid), false);
  assert.deepEqual(storage.data, {});
  assert.equal(await c.copyBatch(), false);
  c.updateEmployeeField('emp-2', 'salaryKzt', '601');
  assert.equal(c.getState().payroll.receiptsMatched, false);
});

test('employee CRUD via modal: validation errors keep the modal open; valid add escapes output', () => {
  const c = ui.createController({ initialRoute: '/business/employees', storage: fakeStorage(), copyText: async () => true });
  c.addEmployee();
  c.setModalField('name', '<script>alert(1)</script>');
  c.setModalField('email', 'bad-email');
  c.setModalField('salaryAmount', 'abc');
  c.setModalField('address', 'nope');
  assert.equal(c.submitEmployeeModal(), false);
  let st = c.getState();
  assert.ok(st.modal && st.modal.errors.email && st.modal.errors.address && st.modal.errors.salaryAmount);
  c.setModalField('email', 'maya@example.test');
  c.setModalField('position', 'Product Designer');
  c.setModalField('salaryAmount', '420000');
  c.setModalField('address', REAL_A);
  assert.equal(c.submitEmployeeModal(), true);
  st = c.getState();
  assert.equal(st.employees.length, 4);
  assert.equal(st.modal, null);
  const html = ui.renderApp(Object.assign({}, st, { route: '/business/employees' }));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal(html.includes('<script>alert(1)</script>'), false);
  // duplicate address rejected
  c.addEmployee();
  c.setModalField('name', 'Dup Person');
  c.setModalField('email', 'dup@example.test');
  c.setModalField('position', 'Engineer');
  c.setModalField('salaryAmount', '200000');
  c.setModalField('address', REAL_A);
  assert.equal(c.submitEmployeeModal(), false);
  assert.match(c.getState().modal.errors.address, /already assigned/i);
  // delete
  c.closeModal();
  c.askDeleteEmployee('emp-4');
  c.confirmDeleteEmployee('emp-4');
  assert.equal(c.getState().employees.length, 3);
});

test('local drafts are opt-in, persist only synthetic payroll data, and reset cleanly', () => {
  const storage = fakeStorage();
  let c = ui.createController({ initialRoute: '/business/payroll', storage });
  assert.equal(c.saveDraft(), false, 'saving requires opt-in');
  c.toggleOptIn(true);
  c.updateEmployeeField('emp-1', 'salaryKzt', '460000');
  c.updateEmployeeField('emp-1', 'address', REAL_A);
  c.toggleEmployeeSelected('emp-1');
  c.setRate('250000');
  assert.equal(c.saveDraft(), true);
  assert.equal(storage.data['hushroll.desk.optin.v1'], '1');
  const raw = storage.data['hushroll.desk.draft.v2'];
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['savedAt', 'selection']);
  assert.equal(JSON.parse(raw).selection.length, 3);
  assert.deepEqual(JSON.parse(raw).selection, [false, true, true]);
  const savedPage = ui.renderApp(c.getState());
  assert.match(savedPage, /Last saved locally: [A-Z][a-z]{2} \d{1,2}, \d{4}/);
  assert.equal(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(savedPage), false, 'draft timestamp is formatted, not raw ISO');

  // A fresh controller restores the opted-in draft
  c = ui.createController({ initialRoute: '/business/payroll', storage });
  let st = c.getState();
  assert.equal(st.draftsOptIn, true);
  assert.equal(st.employees[0].salaryKzt, 400000);
  assert.equal(st.employees[0].address, A1);
  assert.equal(st.employees[0].selected, false);
  assert.equal(st.rate, 300000);
  assert.ok(st.draftSavedAt);
  c.resetDraft();
  st = c.getState();
  assert.equal(st.employees[0].salaryKzt, 400000);
  assert.equal(st.rate, 300000);
  assert.equal(st.draftSavedAt, null);
  assert.equal(storage.data['hushroll.desk.draft.v2'], undefined);
  assert.equal(ui.computePayroll(st).tazTotal, '3.50000000');

  // Opt-out removes the draft
  c.saveDraft();
  c.toggleOptIn(false);
  assert.equal(storage.data['hushroll.desk.draft.v2'], undefined);
});

/* ---------- 6. AI report flow with fake fetcher (offline) ---------- */

test('AI flow: order -> refresh confirmed -> generate once -> free result retrieval (escaped)', async () => {
  const state = { order: null };
  let generateCalls = 0;
  const orderBase = { id: 'order_abcdef123456', state: 'awaiting_payment', network: 'testnet', expected_zats: 100000, payment_mode: 'manual', payment_uri: null, checkout_url: 'http://insecure.example.test/x', verification: null, expires_at: '2026-12-20T00:00:00Z', message: 'Invoice created', result_available: false };
  const fetcher = makeFetcher({
    'GET /api/config': jsonResponse(200, { network: 'testnet', payment_mode: 'manual', report_fee_zats: 100000, inference_configured: true, payments_configured: true }),
    'POST /api/review/orders': (n, body) => { state.created = body; return jsonResponse(200, orderBase); },
    'POST /api/review/orders/order_abcdef123456/refresh': () => jsonResponse(200, Object.assign({}, orderBase, { state: 'payment_confirmed', verification: 'operator_verified', message: 'Verified by operator' })),
    'POST /api/review/orders/order_abcdef123456/generate': () => { generateCalls += 1; return jsonResponse(200, Object.assign({}, orderBase, { state: 'completed', verification: 'operator_verified', result_available: true })); },
    'GET /api/review/orders/order_abcdef123456/result': () => jsonResponse(200, { id: 'order_abcdef123456', text: 'Payroll rose 5%.\n<b>Within budget</b> <script>alert(1)</script>', model: 'openai/gpt-5-mini', charged_cents: 3 }),
    'GET /api/review/orders/order_abcdef123456': () => jsonResponse(200, orderBase)
  });
  const c = ui.createController({ initialRoute: '/business/intelligence', storage: fakeStorage(), fetcher });
  const cfg = await c.refreshConfig();
  assert.equal(cfg.available, true);
  assert.equal(cfg.report_fee_zats, 100000);
  let page = ui.renderApp(c.getState());
  assert.ok(page.includes('0.00100000 TAZ (100,000 zats)'), 'fee shown from /api/config');
  assert.ok(page.includes('Service online'));

  // consent off: no request
  await c.createOrder();
  assert.equal(fetcher.calls.filter((x) => x.method === 'POST').length, 0);
  assert.match(c.getState().ai.error, /Consent is required/i);

  c.setConsent(true);
  await c.createOrder();
  assert.deepEqual(state.created, { summary: { change_pct: 5, over_budget: false }, consent: true });
  assert.equal(Object.keys(state.created.summary).length, 2);
  assert.equal(JSON.stringify(state.created).includes('Alex'), false, 'no payroll rows or names sent');
  let st = c.getState();
  assert.equal(st.ai.order.state, 'awaiting_payment');
  await c.createOrder();
  assert.equal(fetcher.calls.filter((x) => x.method === 'POST' && x.url === '/api/review/orders').length, 1);
  assert.equal(st.ai.order.checkout_url, null, 'insecure checkout URL dropped');
  page = ui.renderApp(st);
  assert.ok(page.includes('Awaiting payment'));
  assert.ok(page.includes('No payment link yet'));
  assert.ok(page.includes('role="status" aria-live="polite"'), 'service notice is polite status');
  assert.equal(page.includes('2026-12-20T00:00:00Z'), false, 'raw ISO expires_at is not rendered');
  assert.match(page, /Expires: Dec (19|20), 2026/);
  assert.equal(page.includes('data-action="generate-report"'), false, 'generate is hidden before payment confirmation');

  // generate before confirmation is refused client-side without a request
  await c.generateReport();
  assert.equal(generateCalls, 0);
  assert.match(c.getState().ai.error, /only after the service confirms payment/i);

  // refresh -> operator_verified payment_confirmed
  await c.refreshOrder();
  st = c.getState();
  assert.equal(st.ai.order.state, 'payment_confirmed');
  assert.equal(st.ai.order.verification, 'operator_verified');
  page = ui.renderApp(st);
  assert.ok(page.includes('Verified by operator'));
  assert.ok(page.includes('data-action="generate-report"'));

  // generate -> completed -> result fetched automatically
  await c.generateReport();
  st = c.getState();
  assert.equal(st.ai.order.state, 'completed');
  assert.ok(st.ai.result);
  assert.equal(generateCalls, 1);
  assert.equal(st.ai.busy, '');
  page = ui.renderApp(st);
  assert.ok(page.includes('Report ready'));
  assert.ok(page.includes('openai/gpt-5-mini'));
  assert.ok(page.includes('$0.03 (3 cents)'));
  assert.ok(page.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.equal(page.includes('<script>alert(1)</script>'), false, 'AI output is escaped');
  assert.ok(page.includes('Payroll rose 5%.'));

  // repeated generate is refused (no second paid POST)
  await c.generateReport();
  assert.equal(generateCalls, 1);
  const posts = fetcher.calls.filter((x) => x.method === 'POST' && x.url.endsWith('/generate')).length;
  assert.equal(posts, 1, 'only one paid generate POST');
  const orderPosts = fetcher.calls.filter((x) => x.method === 'POST' && x.url === '/api/review/orders').length;
  assert.equal(orderPosts, 1, 'only one order POST');
});

test('AI flow: 503 / unavailable service shows honest integration-pending error', async () => {
  const fetcher = makeFetcher({
    'GET /api/config': jsonResponse(503, { error: { code: 'not_configured', message: 'Review service not configured.' } }),
    'POST /api/review/orders': jsonResponse(503, { error: { code: 'not_configured', message: 'Review service not configured.' } })
  });
  const c = ui.createController({ initialRoute: '/business/intelligence', storage: fakeStorage(), fetcher });
  const cfg = await c.refreshConfig();
  assert.equal(cfg.available, false);
  let page = ui.renderApp(c.getState());
  assert.ok(page.includes('Local review service not available'));
  assert.ok(page.includes('Review service not configured.'));
  assert.ok(page.includes('role="status" aria-live="polite"'), 'unavailable notice is announced politely');
  c.setConsent(true);
  await c.createOrder();
  const st = c.getState();
  assert.equal(st.ai.order, null);
  assert.match(st.ai.error, /Review service not configured/i);
  page = ui.renderApp(st);
  assert.ok(page.includes('Review service not configured.'));
  assert.ok(page.includes('role="alert" aria-live="assertive"'), 'AI order errors are announced');
  assert.equal(st.ai.busy, '');
});

test('AI flow: provider timeout -> needs_reconciliation, never auto-retried', async () => {
  let generateCalls = 0;
  const base = { id: 'order_timeout_0001', state: 'payment_confirmed', network: 'testnet', expected_zats: 100000, payment_mode: 'manual', payment_uri: null, checkout_url: null, verification: 'provider_confirmed', expires_at: '2026-12-20T00:00:00Z', message: 'Confirmed', result_available: false };
  const fetcher = makeFetcher({
    'POST /api/review/orders/order_timeout_0001/generate': () => { generateCalls += 1; return jsonResponse(200, Object.assign({}, base, { state: 'needs_reconciliation', message: 'Provider timeout' })); },
    'POST /api/review/orders/order_timeout_0001/refresh': () => jsonResponse(200, Object.assign({}, base, { state: 'needs_reconciliation', message: 'Provider timeout' }))
  });
  const c = ui.createController({ initialRoute: '/business/intelligence', storage: fakeStorage(), fetcher });
  c.getState().ai.order = review.normalizeOrder(base);
  c.getState().ai.config = review.normalizeConfig({ network: 'testnet', payment_mode: 'manual', report_fee_zats: 100000, inference_configured: true, payments_configured: false });
  await c.generateReport();
  let st = c.getState();
  assert.equal(st.ai.order.state, 'needs_reconciliation');
  let page = ui.renderApp(st);
  assert.ok(page.includes('Needs reconciliation'));
  assert.equal(page.includes('data-action="generate-report"'), false);
  await c.generateReport();
  assert.equal(generateCalls, 1, 'no second paid generate after timeout');
  await c.pollOrder();
  st = c.getState();
  assert.equal(st.ai.order.state, 'needs_reconciliation');
  assert.equal(generateCalls, 1);
});

/* ---------- 7. Routing + mock-DOM boot ---------- */

test('route normalization and location mapping', () => {
  assert.equal(ui.normalizePath('/business/payroll/'), '/business/payroll');
  assert.equal(ui.normalizePath('/business/payroll?x=1'), '/business/payroll');
  assert.equal(ui.normalizePath('/web/index.html'), '/');
  assert.equal(ui.normalizePath('/index.html'), '/');
  assert.equal(ui.normalizePath('/nope'), null);
  assert.equal(ui.routeFromLocation({ pathname: '/business/employees', hash: '' }, false), '/business/employees');
  assert.equal(ui.routeFromLocation({ pathname: '/', hash: '#/personal/wallet' }, false), '/personal/wallet');
  assert.equal(ui.routeFromLocation({ pathname: '/C:/Users/x/web/index.html', hash: '' }, true), '/');
  assert.equal(ui.routeInfo('/personal/salary').page, 'salary');
});

test('mock DOM boot: initApp renders the shell and routes clicks', async () => {
  const listeners = {};
  const root = {
    innerHTML: '',
    addEventListener(type, fn) { listeners[type] = fn; },
    querySelector() { return null; }
  };
  const doc = { activeElement: null, title: '', addEventListener() {}, getElementById() { return null; } };
  const win = { addEventListener() {}, setInterval() { return 1; }, setTimeout() { return 1; }, scrollTo() {} };
  const wrote = [];
  const loc = { protocol: 'http:', pathname: '/business/payroll', hash: '' };
  const hist = { pushState(a, b, url) { wrote.push(url); loc.pathname = url; } };
  const fetcher = makeFetcher({
    'GET /api/config': jsonResponse(503, { error: { code: 'not_configured', message: 'Review service not configured.' } })
  });
  const controller = ui.initApp(root, { document: doc, window: win, location: loc, history: hist, storage: fakeStorage(), fetcher, poll: false });
  assert.ok(root.innerHTML.includes('Payroll'));
  assert.equal(doc.title, 'Payroll · Hushroll');
  assert.equal(typeof listeners.click, 'function');
  assert.equal(typeof listeners.change, 'function');

  // click a nav link to the AI page
  const navEl = { getAttribute: (name) => ({ 'data-action': 'nav', 'data-route': '/business/intelligence', 'href': '/business/intelligence' }[name] || null) };
  listeners.click({ target: { closest: () => navEl }, preventDefault() {}, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false });
  assert.equal(controller.getState().route, '/business/intelligence');
  assert.equal(wrote[wrote.length - 1], '/business/intelligence');
  assert.equal(doc.title, 'AI Intelligence · Hushroll');
  assert.ok(root.innerHTML.includes('HUSHROLL INTELLIGENCE'));
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.ok(root.innerHTML.includes('Local review service not available'));

  // click Review & Pay All on payroll via controller state change
  controller.navigate('/business/payroll');
  const btn = { getAttribute: (name) => ({ 'data-action': 'open-review' }[name] || null) };
  listeners.click({ target: { closest: () => btn }, preventDefault() {}, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false });
  assert.equal(controller.getState().modal.type, 'payroll-review');
  assert.ok(root.innerHTML.includes('Placeholder demo addresses detected'));
});

/* ---------- runner ---------- */

(async () => {
  let failed = 0;
  for (const t of tests) {
    try {
      await t.fn();
      console.log('ok   - ' + t.name);
    } catch (err) {
      failed += 1;
      console.error('FAIL - ' + t.name);
      console.error(err && err.stack ? err.stack : err);
    }
  }
  console.log('\n' + (tests.length - failed) + '/' + tests.length + ' smoke checks passed');
  if (failed) process.exit(1);
})();
