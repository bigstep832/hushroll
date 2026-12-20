/*
 * Hushroll — frontend desk (feat/desk).
 * Employer & personal UI built for docs/CONTRACT.md (issue #14) and the
 * frontend specification: dark premium fintech theme, History/hash routes,
 * reusable render components, honest states and no fabricated payments.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./pay.js'), require('./review-ui.js'));
  } else {
    var api = factory(root.HushrollPay, root.HushrollReview);
    root.HushrollUI = api;
    if (typeof document !== 'undefined') {
      var start = function () {
        var el = document.getElementById('app');
        if (el && !el.getAttribute('data-booted')) {
          el.setAttribute('data-booted', '1');
          api.initApp(el);
        }
      };
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
      else start();
    }
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (payApi, reviewUi) {
  'use strict';

  var DEFAULT_RATE = 300000;
  var BASELINE_KZT = reviewUi.BASELINE_KZT;
  var BUDGET_CAP_KZT = reviewUi.BUDGET_CAP_KZT;
  var PERIOD = 'December 2026';
  var NEXT_PAYDAY = 'December 20, 2026';
  var DRAFT_KEY = 'hushroll.desk.draft.v2';
  var OPTIN_KEY = 'hushroll.desk.optin.v1';
  var TESTNET_UA_RE = /^utest1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{60,450}$/;
  var ACTIVE_ORDER_KEY = 'hushroll.desk.active_order.v1';

  /* ---------- Consent / summary tracking ---------- */
  var lastConsentSummary = null; // stores the exact JSON string the checkbox is bound to

  /* ---------- Active-order persistence ---------- */
  function restoreActiveOrder() {
  var raw = safeGet(ACTIVE_ORDER_KEY);
  if (!raw) return null;
  try {
  var parsed = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string' && parsed.id.length >= 8) {
  return parsed;
  }
  } catch (err) { /* ignore */ }
  return null;
  }

  function persistActiveOrder(order) {
  if (!order || !order.id) return;
  safeSet(ACTIVE_ORDER_KEY, JSON.stringify({ id: order.id, created_at: order.created_at || new Date().toISOString() }));
  }

  function clearActiveOrder() {
  safeRemove(ACTIVE_ORDER_KEY);
  }

  /* ---------- Service-health tracking ---------- */
  var serviceHealth = { ready: false, error: '' };

  function updateServiceHealth(cfg) {
  if (cfg && cfg.available) {
  serviceHealth.ready = true;
  serviceHealth.error = '';
  } else if (cfg && cfg.error) {
  serviceHealth.ready = false;
  serviceHealth.error = cfg.error;
  } else {
  serviceHealth.ready = false;
  serviceHealth.error = 'Review service offline';
  }
  }

  function setServiceHealthOffline(reason) {
  serviceHealth.ready = false;
  serviceHealth.error = reason || 'Review service offline';
  var statusEl = document.querySelector('[role="status"][aria-live="polite"]');
  if (statusEl) statusEl.textContent = reason || 'Review service offline';
  }

  /* ---------- Helpers for consent-change detection and active-order restore ---------- */
  function getActiveOrderId() {
  var raw = safeGet(ACTIVE_ORDER_KEY);
  if (!raw) return null;
  try {
  var parsed = JSON.parse(raw);
  if (parsed && typeof parsed === 'object' && typeof parsed.id === 'string' && parsed.id.length >= 8) {
  return parsed.id;
  }
  } catch (err) { /* ignore */ }
  return null;
  }

  function hasActiveOrder() {
  return getActiveOrderId() !== null;
  }
  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  var SYNTHETIC_RE = /^utest1q{40,}/;

  /* Synthetic Testnet-shaped placeholders, deliberately recognizable
     (utest1 + 60 q characters) so the UI flags them as demo addresses. */
  function demoAddress(suffix) {
    return 'utest1' + 'q'.repeat(60) + suffix;
  }

  var DEFAULT_EMPLOYEES = [
    {
      id: 'emp-1', name: 'Alex Morgan', email: 'alex.morgan@example.test', position: 'Developer',
      salaryKzt: 400000, currency: 'KZT', address: demoAddress('qqqqqqqq'), status: 'active', selected: true
    },
    {
      id: 'emp-2', name: 'Sarah Miller', email: 'sarah.miller@example.test', position: 'Designer',
      salaryKzt: 350000, currency: 'KZT', address: demoAddress('pppppppp'), status: 'active', selected: true
    },
    {
      id: 'emp-3', name: 'John Wilson', email: 'john.wilson@example.test', position: 'Engineer',
      salaryKzt: 300000, currency: 'KZT', address: demoAddress('rrrrrrrr'), status: 'active', selected: true
    }
  ];

  /* Clearly labelled synthetic chart fixture for the Overview only. */
  var EXPENSE_MONTHS = [
    { month: 'Jul', kzt: 980000 }, { month: 'Aug', kzt: 1000000 }, { month: 'Sep', kzt: 1000000 },
    { month: 'Oct', kzt: 1020000 }, { month: 'Nov', kzt: 1000000 }, { month: 'Dec', kzt: 1050000 }
  ];

  var ROUTES = [
    { path: '/', kind: 'landing', title: 'Hushroll — Private payroll on Zcash' },
    { path: '/onboarding', kind: 'onboarding', title: 'Get started — Hushroll' },
    { path: '/business', kind: 'business', page: 'overview', title: 'Overview' },
    { path: '/business/payroll', kind: 'business', page: 'payroll', title: 'Payroll' },
    { path: '/business/employees', kind: 'business', page: 'employees', title: 'Employees' },
    { path: '/business/transactions', kind: 'business', page: 'transactions', title: 'Transactions' },
    { path: '/business/intelligence', kind: 'business', page: 'intelligence', title: 'AI Intelligence' },
    { path: '/business/settings', kind: 'business', page: 'settings', title: 'Settings' },
    { path: '/personal', kind: 'personal', page: 'overview', title: 'Personal Overview' },
    { path: '/personal/salary', kind: 'personal', page: 'salary', title: 'My Salary' },
    { path: '/personal/wallet', kind: 'personal', page: 'wallet', title: 'Wallet' },
    { path: '/personal/send', kind: 'personal', page: 'send', title: 'Send & Receive' },
    { path: '/personal/transactions', kind: 'personal', page: 'transactions', title: 'Transactions' },
    { path: '/personal/settings', kind: 'personal', page: 'settings', title: 'Settings' }
  ];

  var ROUTE_BY_PATH = {};
  ROUTES.forEach(function (r) { ROUTE_BY_PATH[r.path] = r; });

  function normalizePath(path) {
    if (typeof path !== 'string') return '/';
    var p = path.trim();
    var hashIndex = p.indexOf('#');
    if (hashIndex !== -1) p = p.slice(hashIndex + 1);
    var qIndex = p.indexOf('?');
    if (qIndex !== -1) p = p.slice(0, qIndex);
    if (!p) return '/';
    if (p.charAt(0) !== '/') p = '/' + p;
    p = p.replace(/\/+$/, '');
    if (!p) return '/';
    if (/^\/[^/]+\/index\.html?$/i.test(p) || /^\/index\.html?$/i.test(p)) {
      var base = p.replace(/\/index\.html?$/i, '') || '/';
      if (base === '/web') return '/';
      p = base;
    }
    var lower = p.toLowerCase();
    for (var i = 0; i < ROUTES.length; i++) {
      if (ROUTES[i].path.toLowerCase() === lower) return ROUTES[i].path;
    }
    return null;
  }

  function routeInfo(path) {
    var normalized = normalizePath(path);
    return normalized ? ROUTE_BY_PATH[normalized] : null;
  }

  function esc(value) {
    return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&#39;';
    });
  }

  function formatKzt(amount) {
    if (typeof amount !== 'number' || !Number.isFinite(amount)) return '—';
    var sign = amount < 0 ? '-' : '';
    var rounded = Math.round(Math.abs(amount));
    return sign + String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ',') + ' KZT';
  }

  function formatInt(value) {
    if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
    var sign = value < 0 ? '-' : '';
    return sign + String(Math.round(Math.abs(value))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }

  var DATE_TIME_FORMATTER = null;

  /*
   * Formats an ISO timestamp in the viewer's local timezone. Invalid or empty
   * values are returned as-is so the UI never invents a date.
   */
  function formatDateTime(value) {
    var text = String(value === null || value === undefined ? '' : value).trim();
    if (!text) return '—';
    var date = new Date(text);
    if (isNaN(date.getTime())) return text;
    try {
      if (!DATE_TIME_FORMATTER && typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
        DATE_TIME_FORMATTER = new Intl.DateTimeFormat('en-US', {
          month: 'short', day: 'numeric', year: 'numeric',
          hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
        });
      }
      return DATE_TIME_FORMATTER ? DATE_TIME_FORMATTER.format(date) : date.toISOString();
    } catch (err) {
      return text;
    }
  }

  function csvCell(value) {
    var text = String(value === null || value === undefined ? '' : value);
    return /[",\r\n]/.test(text) ? '"' + text.replace(/"/g, '""') + '"' : text;
  }

  /*
   * Client-side export of the current synthetic payroll draft. It contains only
   * visible demo rows and is explicitly labelled; it is never a transaction log.
   */
  function buildPayrollCsv(state, calc) {
    var rows = [['employee', 'email', 'position', 'salary_kzt', 'amount_taz', 'quote_kzt_per_taz', 'testnet_address', 'status', 'source']];
    (calc.active || []).forEach(function (emp, index) {
      var amount = calc.plan && calc.plan.amounts ? calc.plan.amounts[index] : '';
      rows.push([
        emp.name || '', emp.email || '', emp.position || '', emp.salaryKzt,
        amount || '', state.rate, emp.address || '', emp.status || 'active', 'SYNTHETIC DEMO'
      ]);
    });
    return rows.map(function (row) { return row.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  function downloadTextFile(filename, text) {
    try {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' ||
        typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return false;
      var blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = filename;
      link.rel = 'noopener';
      if (!document.body) return false;
      document.body.appendChild(link);
      link.click();
      if (link.parentNode) link.parentNode.removeChild(link);
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      return true;
    } catch (err) {
      return false;
    }
  }

  function parseIntegerInput(raw) {
    if (typeof raw === 'number') return Number.isSafeInteger(raw) ? raw : NaN;
    if (typeof raw !== 'string') return NaN;
    var cleaned = raw.replace(/[\s,_]/g, '');
    if (!/^\d+$/.test(cleaned)) return NaN;
    var value = Number(cleaned);
    return Number.isSafeInteger(value) ? value : NaN;
  }

  function isValidTestnetAddress(address) {
    return typeof address === 'string' && TESTNET_UA_RE.test(address.trim());
  }

  function isSyntheticAddress(address) {
    return typeof address === 'string' && SYNTHETIC_RE.test(address.trim());
  }

  function shortAddress(address) {
    if (typeof address !== 'string') return '';
    var a = address.trim();
    return a.length > 26 ? a.slice(0, 14) + '…' + a.slice(-8) : a;
  }

  function shortId(id) {
    if (typeof id !== 'string') return '';
    return id.length > 16 ? id.slice(0, 8) + '…' + id.slice(-4) : id;
  }

  function cloneEmployees(list) {
    return list.map(function (e) { return Object.assign({}, e); });
  }

  function createInitialState(overrides) {
    var state = {
      route: '/',
      shellOpen: false,
      employees: cloneEmployees(DEFAULT_EMPLOYEES),
      rate: DEFAULT_RATE,
      rateInput: String(DEFAULT_RATE),
      nextEmployeeSeq: 4,
      payroll: {
        status: 'draft', review: null, fallbackConfirmed: false, singles: [], manualUri: null, copyError: '', receiptsMatched: false
      },
      modal: null,
      toast: null,
      empSearch: '',
      empFilter: 'all',
      txSearch: '',
      txType: 'all',
      draftsOptIn: false,
      draftSavedAt: null,
      settingsName: 'Alex',
      companyName: 'Northwind Studio',
      ai: {
        configRequested: false, configLoading: false, config: null,
        consent: false, busy: '', error: '', order: null, result: null, pollCount: 0
      }
    };
    if (overrides && typeof overrides === 'object') {
      Object.keys(overrides).forEach(function (key) { state[key] = overrides[key]; });
    }
    return state;
  }

  /* ---------- Validation & deterministic payroll math ---------- */

  function validateEmployeeForm(values, employees, editingId) {
    var errors = {};
    var name = String(values.name || '').trim();
    var email = String(values.email || '').trim();
    var position = String(values.position || '').trim();
    var currency = String(values.currency || 'KZT');
    var address = String(values.address || '').trim();
    var status = String(values.status || 'active');
    var salary = parseIntegerInput(values.salaryAmount);

    if (!name) errors.name = 'Full name is required.';
    else if (name.length > 80) errors.name = 'Full name is too long.';
    if (!email) errors.email = 'Email is required.';
    else if (!EMAIL_RE.test(email)) errors.email = 'Enter a valid email address.';
    if (!position) errors.position = 'Position is required.';
    if (currency !== 'KZT') errors.currency = 'This Testnet demo calculates payroll in KZT only.';
    if (Number.isNaN(salary) || salary <= 0) errors.salaryAmount = 'Salary must be a positive whole number.';
    if (!address) errors.address = 'Testnet unified address is required.';
    else if (!isValidTestnetAddress(address)) errors.address = 'Use a Zcash Testnet unified address (utest1…).';
    else {
      var duplicate = employees.some(function (e) {
        return e.id !== editingId && String(e.address || '').trim().toLowerCase() === address.toLowerCase();
      });
      if (duplicate) errors.address = 'This address is already assigned to another employee.';
    }
    if (status !== 'active' && status !== 'inactive') errors.status = 'Unknown employment status.';

    return {
      ok: Object.keys(errors).length === 0,
      errors: errors,
      value: {
        name: name, email: email, position: position, salaryKzt: salary,
        currency: 'KZT', address: address, status: status
      }
    };
  }

  /*
   * Validates the selected payroll rows and computes display values with the
   * shared pure function plan(rows, rate). Never uses floating point for TAZ.
   */
  function computePayroll(state) {
    var employees = state.employees || [];
    var selected = employees.filter(function (e) { return e.selected; });
    var active = selected.filter(function (e) { return e.status === 'active'; });
    var rate = state.rate;
    var errors = [];
    var rowErrors = {};
    var rowWarnings = {};
    var seen = {};

    function addError(empId, field, message) {
      errors.push(message);
      if (empId) {
        if (!rowErrors[empId]) rowErrors[empId] = {};
        rowErrors[empId][field] = message;
      }
    }

    if (selected.length === 0) addError(null, 'rows', 'Select at least one employee for this payroll.');
    if (selected.length > payApi.MAX_RECIPIENTS) addError(null, 'rows', 'A single payroll request supports at most ' + payApi.MAX_RECIPIENTS + ' recipients.');
    if (typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate <= 0) {
      addError(null, 'rate', 'Demo quote must be a positive whole number of KZT per TAZ.');
    }

    var totalKzt = 0;
    active.forEach(function (e) {
      if (!String(e.name || '').trim()) addError(e.id, 'name', 'Employee name is required.');
      if (typeof e.salaryKzt !== 'number' || !Number.isSafeInteger(e.salaryKzt) || e.salaryKzt <= 0) {
        addError(e.id, 'salaryKzt', 'Salary for ' + (e.name || 'employee') + ' must be a positive whole number in KZT.');
      } else {
        totalKzt += e.salaryKzt;
      }
      var address = String(e.address || '').trim();
      if (!isValidTestnetAddress(address)) {
        addError(e.id, 'address', 'Address for ' + (e.name || 'employee') + ' must be a Zcash Testnet unified address (utest1…).');
      } else {
        var key = address.toLowerCase();
        if (seen[key]) addError(e.id, 'address', 'Duplicate recipient address: ' + (e.name || 'employee') + ' shares an address with another employee.');
        else seen[key] = e.id;
      }
      if (isSyntheticAddress(address)) {
        if (!rowWarnings[e.id]) rowWarnings[e.id] = {};
        rowWarnings[e.id].synthetic = 'Placeholder demo address — replace it with a real Testnet unified address before paying.';
      }
    });

    var validForPlan = errors.length === 0 && active.length > 0;
    var planResult = null;
    if (validForPlan) {
      try {
        var rows = active.map(function (e) { return [e.salaryKzt, String(e.address).trim()]; });
        planResult = payApi(rows, rate);
      } catch (err) {
        addError(null, 'plan', err && err.message ? err.message : 'Payroll calculation failed.');
      }
    }

    var summaryInfo = reviewUi.computeSummary({
      totalKzt: totalKzt,
      rowCount: active.length,
      baselineKzt: BASELINE_KZT,
      budgetCapKzt: BUDGET_CAP_KZT
    });

    var activeCount = employees.filter(function (e) { return e.status === 'active'; }).length;
    return {
      selected: selected,
      active: active,
      activeCount: activeCount,
      inactiveCount: employees.length - activeCount,
      rows: validForPlan ? active.map(function (e) { return [e.salaryKzt, String(e.address).trim()]; }) : [],
      valid: validForPlan && errors.length === 0,
      canPlan: validForPlan && errors.length === 0,
      errors: errors,
      rowErrors: rowErrors,
      rowWarnings: rowWarnings,
      plan: planResult,
      totalKzt: totalKzt,
      tazTotal: planResult ? tazText(planResult.total_zats) : null,
      summaryInfo: summaryInfo,
      hasSynthetic: active.some(function (e) { return isSyntheticAddress(e.address); })
    };
  }

  /* 8-decimal TAZ text from integer zats; uses pay.js formatZats when present. */
  function tazText(zats) {
    try {
      if (payApi && typeof payApi.formatZats === 'function') return payApi.formatZats(zats);
      var value = typeof zats === 'bigint' ? zats : BigInt(String(zats));
      var negative = value < 0n;
      if (negative) value = -value;
      var frac = (value % 100000000n).toString().padStart(8, '0');
      return (negative ? '-' : '') + (value / 100000000n).toString() + '.' + frac;
    } catch (err) { return '—'; }
  }

  function payrollStatusInfo(state, calc) {
    if (state.payroll.receiptsMatched) {
      return { key: 'receipts_matched', label: 'Receipts matched locally', tone: 'lime', detail: 'The amounts and transaction ID match the receipt details you entered from Zingo.' };
    }
    if (state.payroll.status === 'awaiting_signature' && state.payroll.review) {
      return { key: 'awaiting_signature', label: 'Wallet handoff', tone: 'warn', detail: 'Approve the request in Zingo. Check each recipient’s wallet history once they see the payment.' };
    }
    if (calc.valid) {
      return { key: 'ready', label: 'Ready', tone: 'lime', detail: 'All selected rows pass validation. Review the exact amounts before preparing the wallet request.' };
    }
    if (calc.selected.length === 0) {
      return { key: 'draft', label: 'Draft', tone: 'neutral', detail: 'Select employees and add salary amounts to build the payroll.' };
    }
    return { key: 'needs_attention', label: 'Needs attention', tone: 'danger', detail: 'Fix the highlighted rows before preparing a wallet request.' };
  }

  function summaryJson(summary) {
    return '{"change_pct":' + summary.change_pct + ',"over_budget":' + (summary.over_budget ? 'true' : 'false') + '}';
  }

  function canCheckReceipts(payroll) {
    return payroll.review && payroll.status === 'awaiting_signature' &&
      !payroll.fallbackConfirmed && !payroll.singles.length && !payroll.receiptsMatched;
  }

  function renderPayoutFlow(payroll) {
    var handedOff = payroll.status === 'awaiting_signature';
    return '<section class="payout-flow" aria-label="Payroll progress">' +
      '<ol><li' + (!handedOff ? ' aria-current="step"' : '') + '><strong>Prepare</strong><span>Review the selected amounts and addresses.</span></li>' +
      '<li' + (handedOff && !payroll.receiptsMatched ? ' aria-current="step"' : '') + '><strong>Send in Zingo PC</strong><span>Use Testnet and check the fee in your wallet.</span></li>' +
      '<li' + (payroll.receiptsMatched ? ' aria-current="step"' : '') + '><strong>' +
      (payroll.receiptsMatched ? 'Receipts matched locally' : 'Check receipts') + '</strong><span>Compare confirmed entries from recipient wallets.</span></li></ol>' +
      (canCheckReceipts(payroll) ? '<button type="button" class="btn btn--ghost" data-action="open-receipts">Check receipts</button>' : '') +
      '</section>';
  }

  /* ---------- Tiny inline icon set ---------- */
  function icon(name) {
    var paths = {
      overview: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
      payroll: '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><path d="M2.5 10h19"/><path d="M6 15h4"/>',
      employees: '<circle cx="9" cy="8" r="3.2"/><path d="M2.8 20c.6-3.4 3-5.2 6.2-5.2s5.6 1.8 6.2 5.2"/><circle cx="17.2" cy="9" r="2.4"/><path d="M16.4 14.9c2.8 0 4.5 1.5 4.8 4.1"/>',
      transactions: '<path d="M4 8h15l-3.5-3.5"/><path d="M20 16H5l3.5 3.5"/>',
      intelligence: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M18.5 15.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z"/>',
      settings: '<circle cx="12" cy="12" r="3.2"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M18.5 5.5l-1.7 1.7M7.2 16.8l-1.7 1.7"/>',
      wallet: '<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M3 10h18"/><circle cx="16.5" cy="14.5" r="1.2"/>',
      salary: '<circle cx="12" cy="12" r="8.5"/><path d="M14.6 9.2c-.7-.8-1.6-1.1-2.6-1.1-1.5 0-2.6.8-2.6 2 0 2.8 5.4 1.3 5.4 4.1 0 1.2-1.2 2-2.8 2-1.2 0-2.3-.4-3-1.3"/><path d="M12 6.4v11.2"/>',
      send: '<path d="M21 3L10 14"/><path d="M21 3l-6.5 18-4.3-7.2L3 9.5z"/>',
      switch: '<path d="M7 4L3 8l4 4"/><path d="M3 8h14"/><path d="M17 20l4-4-4-4"/><path d="M21 16H7"/>',
      menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      close: '<path d="M6 6l12 12M18 6L6 18"/>',
      copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 012-2h9"/>',
      check: '<path d="M4 12.5l5 5L20 6.5"/>',
      alert: '<path d="M12 4l9 16H3z"/><path d="M12 10v4"/><circle cx="12" cy="17" r=".6" fill="currentColor"/>',
      shield: '<path d="M12 3l7 3v5c0 4.6-2.8 8.2-7 10-4.2-1.8-7-5.4-7-10V6z"/><path d="M9 12l2.2 2.2L15.2 10"/>',
      lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8 10.5V7.8a4 4 0 018 0v2.7"/>',
      download: '<path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/>'
    };
    return '<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (paths[name] || '') + '</svg>';
  }

  function badge(text, tone, withDot) {
    return '<span class="badge badge--' + esc(tone || 'neutral') + '">' + (withDot ? '<span class="badge__dot"></span>' : '') + esc(text) + '</span>';
  }

  /* ---------- Shared presentational components ---------- */

  function brandMark() {
    return '<a class="brand" href="/" data-action="nav" data-route="/" aria-label="Hushroll home"><span class="brand__mark">' + icon('shield') + '</span><span>HUSHROLL</span></a>';
  }

  function statCard(label, value, sub, extraClass) {
    return '<section class="card stat-card ' + (extraClass || '') + '">' +
      '<div class="stat-card__label">' + esc(label) + '</div>' +
      '<div class="stat-card__value">' + value + '</div>' +
      '<div class="stat-card__sub">' + sub + '</div>' +
      '</section>';
  }

  function emptyState(title, message, iconName) {
    return '<div class="empty-state"><div class="empty-state__icon">' + icon(iconName || 'shield') + '</div>' +
      '<div class="empty-state__title">' + esc(title) + '</div>' +
      '<p class="empty-state__text">' + esc(message) + '</p></div>';
  }

  function alertBox(tone, html) {
    return '<div class="alert alert--' + esc(tone) + '" role="' + (tone === 'danger' ? 'alert' : 'status') +
      '" aria-live="' + (tone === 'danger' ? 'assertive' : 'polite') + '" aria-atomic="true">' +
      '<span class="alert__icon">' + icon(tone === 'ok' ? 'check' : tone === 'info' ? 'shield' : 'alert') + '</span><div>' + html + '</div></div>';
  }

  function navLink(current, target, label, iconName) {
    var active = current === target;
    return '<a class="nav-link' + (active ? ' is-active' : '') + '" href="' + esc(target) + '" data-action="nav" data-route="' + esc(target) + '"' +
      (active ? ' aria-current="page"' : '') + '>' + icon(iconName) + '<span>' + esc(label) + '</span></a>';
  }

  function renderSidebar(state, route) {
    var kind = route.kind;
    var links = '';
    if (kind === 'business') {
      links =
        '<div class="nav-group"><div class="nav-group__label">Business</div>' +
        navLink(state.route, '/business', 'Overview', 'overview') +
        navLink(state.route, '/business/payroll', 'Payroll', 'payroll') +
        navLink(state.route, '/business/employees', 'Employees', 'employees') +
        navLink(state.route, '/business/transactions', 'Transactions', 'transactions') +
        '</div>' +
        '<div class="nav-group"><div class="nav-group__label">Intelligence</div>' +
        navLink(state.route, '/business/intelligence', 'AI Assistant', 'intelligence') +
        navLink(state.route, '/business/settings', 'Settings', 'settings') +
        '</div>';
    } else {
      links =
        '<div class="nav-group"><div class="nav-group__label">Personal</div>' +
        navLink(state.route, '/personal', 'Overview', 'overview') +
        navLink(state.route, '/personal/salary', 'My Salary', 'salary') +
        navLink(state.route, '/personal/wallet', 'Wallet', 'wallet') +
        navLink(state.route, '/personal/send', 'Send & Receive', 'send') +
        navLink(state.route, '/personal/transactions', 'Transactions', 'transactions') +
        navLink(state.route, '/personal/settings', 'Settings', 'settings') +
        '</div>';
    }
    var switcher = kind === 'business'
      ? '<a class="switch-link" href="/personal" data-action="nav" data-route="/personal">' + icon('switch') + '<span>Switch to Personal</span></a>'
      : '<a class="switch-link" href="/business" data-action="nav" data-route="/business">' + icon('switch') + '<span>Switch to Business</span></a>';

    return '<aside class="sidebar' + (state.shellOpen ? ' is-open' : '') + '" id="sidebar" aria-label="Primary navigation">' +
      '<div class="sidebar__top">' + brandMark() + '</div>' +
      '<nav class="sidebar__nav">' + links + '</nav>' +
      '<div class="sidebar__footer">' + switcher +
      '<div class="sidebar__note">' + badge('Testnet', 'lime', true) + '<span>Local single-user demo. Synthetic data only.</span></div>' +
      '</div></aside><div class="sidebar-backdrop' + (state.shellOpen ? ' is-open' : '') + '" data-action="toggle-sidebar" aria-hidden="true"></div>';
  }

  function renderTopbar(state, route) {
    var displayName = String(state.settingsName || 'Alex').trim() || 'Alex';
    var initial = displayName.charAt(0).toUpperCase();
    return '<header class="topbar">' +
      '<button type="button" class="icon-btn topbar__menu" data-action="toggle-sidebar" aria-label="Toggle navigation" data-focus-key="menu-btn">' + icon('menu') + '</button>' +
      '<div class="topbar__title">' + esc(route.title) + '</div>' +
      '<div class="topbar__right">' +
      badge('Testnet', 'lime', true) +
      '<span class="topbar__wallet" title="Zingo PC is an external wallet; Hushroll never holds keys.">' + icon('wallet') + '<span>Zingo PC · external</span></span>' +
      '<div class="profile-chip" title="Demo profile"><span class="avatar">' + esc(initial) + '</span><span class="profile-chip__text"><strong>' + esc(displayName) + '</strong><small>Demo profile</small></span></div>' +
      '</div></header>';
  }

  function renderToast(state) {
    if (!state.toast) return '';
    var tone = state.toast.tone || 'info';
    return '<div class="toast toast--' + esc(tone) + '" role="status" aria-live="polite" aria-atomic="true" data-toast-id="' + esc(state.toast.id || 0) + '">' +
      '<span class="toast__icon">' + icon(tone === 'ok' ? 'check' : tone === 'danger' ? 'alert' : 'shield') + '</span>' +
      '<span>' + esc(state.toast.message) + '</span>' +
      '<button type="button" class="toast__close" data-action="dismiss-toast" aria-label="Dismiss notification">' + icon('close') + '</button></div>';
  }

  function renderShell(state, route, content) {
    return '<div class="app-shell' + (state.shellOpen ? ' shell-open' : '') + '">' +
      renderSidebar(state, route) +
      '<div class="shell-body">' + renderTopbar(state, route) +
      '<main class="main" id="main-content" tabindex="-1">' + content + '</main></div>' +
      renderModal(state) + renderToast(state) + '</div>';
  }

  /* ---------- Landing page ---------- */

  function renderLanding() {
    var previewBars = [62, 70, 68, 78, 74, 86].map(function (h, i) {
      return '<span style="height:' + h + '%" aria-hidden="true" class="hero-bars__bar' + (i === 5 ? ' is-accent' : '') + '"></span>';
    }).join('');

    return '<div class="landing">' +
      '<header class="landing-nav">' +
      brandMark() +
      '<nav class="landing-nav__links" aria-label="Landing">' +
      '<button type="button" class="link-btn" data-action="scroll" data-target="features">Features</button>' +
      '<button type="button" class="link-btn" data-action="scroll" data-target="privacy">Privacy</button>' +
      '<button type="button" class="link-btn" data-action="scroll" data-target="about">About</button>' +
      '</nav>' +
      '<a class="btn btn--primary btn--sm" href="/onboarding" data-action="nav" data-route="/onboarding">Launch App</a>' +
      '</header>' +

      '<section class="hero">' +
      '<div class="hero__copy">' +
      '<div class="eyebrow">' + badge('Zcash Build Weekend', 'lime', true) + '<span class="eyebrow__muted">Zcash Testnet demo</span></div>' +
      '<h1>Payroll without compromising privacy.</h1>' +
      '<p class="hero__lead">Private payroll. Smarter financial management. Powered by Zcash.</p>' +
      '<p class="hero__text">Hushroll prepares confidential batch payroll in Zcash and turns two approved budget aggregates into an actionable AI payroll review.</p>' +
      '<div class="hero__actions">' +
      '<a class="btn btn--primary" href="/onboarding" data-action="nav" data-route="/onboarding">Get Started</a>' +
      '<a class="btn btn--ghost" href="/business" data-action="nav" data-route="/business">Explore Product</a>' +
      '</div>' +
      '<div class="hero__meta"><span>' + icon('shield') + ' Shielded ZIP-321 payments</span><span>' + icon('lock') + ' No keys. No custody.</span></div>' +
      '</div>' +
      '<div class="hero__visual" aria-label="Dashboard preview with synthetic data">' +
      '<div class="preview-card">' +
      '<div class="preview-card__top"><span class="preview-card__label">Payroll preview</span>' + badge('Synthetic data', 'neutral') + '</div>' +
      '<div class="preview-card__amount">3.50000000 <small>TAZ</small></div>' +
      '<div class="preview-card__sub">1,050,000 KZT · demo quote 300,000 KZT/TAZ</div>' +
      '<div class="hero-bars">' + previewBars + '</div>' +
      '<div class="preview-card__row"><span>' + badge('Within budget', 'lime') + '<span class="muted">+5% vs baseline</span></span><span class="mono">3 recipients</span></div>' +
      '<div class="preview-card__row preview-card__row--split"><span>ZIP-321 batch</span><span>' + badge('Testnet', 'lime', true) + '</span></div>' +
      '</div>' +
      '</div>' +
      '</section>' +

      '<section class="feature-strip" id="features" aria-label="Features">' +
      featureItem('shield', 'Shielded Payments', 'Recipient addresses and amounts are not publicly disclosed in fully shielded Zcash transactions.') +
      featureItem('payroll', 'Batch Payroll', 'One ZIP-321 request for up to 10 recipients, reviewed and signed by you in Zingo PC.') +
      featureItem('intelligence', 'AI-powered Intelligence', 'Share only two approved budget fields and receive an Overpay-powered payroll review.') +
      '</section>' +

      '<section class="section" id="how">' +
      '<div class="section__head"><span class="kicker">How it works</span><h2>Three steps to a private payday</h2></div>' +
      '<div class="steps">' +
      stepItem('01', 'Add employees', 'Keep a local, synthetic-ready table of roles, KZT salaries and Testnet addresses.') +
      stepItem('02', 'Create payroll', 'Hushroll calculates exact TAZ amounts with integer arithmetic and validates every row.') +
      stepItem('03', 'Pay privately', 'Review the snapshot, copy the ZIP-321 request and approve the shielded transfer in Zingo PC.') +
      '</div></section>' +

      '<section class="section section--split" id="privacy">' +
      '<div>' +
      '<span class="kicker">Privacy by Design</span>' +
      '<h2>Your payroll never leaves the browser.</h2>' +
      '<p class="muted section__lead">The employer desk calculates and keeps salary rows locally. No analytics, external fonts or tracking scripts are loaded.</p>' +
      '</div>' +
      '<ul class="check-list">' +
      '<li>' + icon('check') + '<span>Payroll rows, names, addresses and raw URIs are never sent to the review service or to AI.</span></li>' +
      '<li>' + icon('check') + '<span>Only <code>change_pct</code> and <code>over_budget</code> are shared after explicit consent.</span></li>' +
      '<li>' + icon('check') + '<span>No wallet keys, seeds or viewing keys are requested or stored. Zingo PC signs every transfer.</span></li>' +
      '<li>' + icon('check') + '<span>The AI report uses a separate Testnet payment — never the payroll transaction.</span></li>' +
      '</ul>' +
      '</section>' +

      '<section class="section section--cta" id="about">' +
      '<div class="cta-card">' +
      '<span class="kicker">Powered by Zcash &amp; Overpay</span>' +
      '<h2>One payroll. Private paydays.</h2>' +
      '<p class="muted">Local single-user Testnet demo for Payments, Finance &amp; Commerce and the Overpay Challenge. Not a bank or custody service. Synthetic data only.</p>' +
      '<div class="hero__actions"><a class="btn btn--primary" href="/business" data-action="nav" data-route="/business">Open Business Desk</a>' +
      '<a class="btn btn--ghost" href="/onboarding" data-action="nav" data-route="/onboarding">Get Started</a></div>' +
      '</div></section>' +

      '<footer class="landing-footer"><span>© 2026 Hushroll · Zcash Testnet demo</span><span>No fabricated balances or transactions.</span></footer>' +
      '</div>';
  }

  function featureItem(iconName, title, text) {
    return '<div class="feature-item"><div class="feature-item__icon">' + icon(iconName) + '</div><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p></div>';
  }

  function stepItem(num, title, text) {
    return '<div class="step-card"><span class="step-card__num">' + esc(num) + '</span><h3>' + esc(title) + '</h3><p>' + esc(text) + '</p></div>';
  }

  /* ---------- Onboarding ---------- */

  function renderOnboarding() {
    return '<div class="onboarding">' +
      '<header class="landing-nav">' + brandMark() +
      '<a class="btn btn--ghost btn--sm" href="/" data-action="nav" data-route="/">Back to home</a></header>' +
      '<main class="onboarding__main">' +
      '<div class="eyebrow">' + badge('Testnet', 'lime', true) + '<span class="eyebrow__muted">Demo workspace · synthetic data</span></div>' +
      '<h1>Choose how you\'ll use Hushroll</h1>' +
      '<p class="muted onboarding__lead">Two separate experiences share the same privacy-first foundation. You can switch accounts at any time from the sidebar.</p>' +
      '<div class="onboarding-grid">' +
      '<a class="choice-card" href="/business" data-action="nav" data-route="/business">' +
      '<span class="choice-card__icon">' + icon('payroll') + '</span>' +
      '<h2>Business Account</h2>' +
      '<p>Run confidential payroll, manage employees and budgets, and unlock an AI payroll review from two approved summary fields.</p>' +
      '<ul><li>Employer desk &amp; payroll validation</li><li>ZIP-321 batch handoff to Zingo PC</li><li>Paid report with Overpay</li></ul>' +
      '<span class="btn btn--primary">Open Business Desk</span>' +
      '</a>' +
      '<a class="choice-card" href="/personal" data-action="nav" data-route="/personal">' +
      '<span class="choice-card__icon">' + icon('wallet') + '</span>' +
      '<h2>Personal Account</h2>' +
      '<p>For employees receiving shielded salaries. Only independently verified own-wallet data is ever shown.</p>' +
      '<ul><li>Personal overview &amp; salary history</li><li>Wallet status and Testnet guidance</li><li>No fabricated balances</li></ul>' +
      '<span class="btn btn--ghost">Open Personal Dashboard</span>' +
      '</a>' +
      '</div>' +
      '<p class="fine-print">No wallet keys or seeds are ever requested. All data in this demo is synthetic and runs on Zcash Testnet.</p>' +
      '</main></div>';
  }

  /* ---------- Business: Overview ---------- */

  function renderExpenseChart(calc) {
    var max = Math.max.apply(null, EXPENSE_MONTHS.map(function (m) { return m.kzt; }));
    var bars = EXPENSE_MONTHS.map(function (m) {
      var h = Math.max(8, Math.round((m.kzt / max) * 100));
      var isCurrent = m.month === 'Dec';
      return '<div class="chart__col" title="' + esc(m.month + ' · ' + formatKzt(m.kzt) + ' (synthetic)') + '">' +
        '<div class="chart__bar-wrap"><div class="chart__bar' + (isCurrent ? ' is-accent' : '') + '" style="height:' + h + '%"></div></div>' +
        '<span class="chart__label">' + esc(m.month) + '</span></div>';
    }).join('');
    return '<section class="card chart-card">' +
      '<div class="card__head"><div><h2 class="card__title">Monthly Expenses</h2><p class="card__sub">Synthetic demo payroll fund · KZT</p></div>' + badge('Synthetic demo', 'neutral') + '</div>' +
      '<div class="chart" role="img" aria-label="Synthetic monthly payroll expenses from July to December">' + bars + '</div>' +
      '<div class="chart__foot"><span class="muted">Current cycle</span><strong>' + esc(formatKzt(calc.totalKzt)) + '</strong></div>' +
      '</section>';
  }

  function renderBusinessOverview(state) {
    var calc = computePayroll(state);
    var changeText = calc.summaryInfo.eligible ? (calc.summaryInfo.summary.change_pct > 0 ? '+' : '') + calc.summaryInfo.summary.change_pct + '%' : '—';
    var budgetTone = calc.summaryInfo.eligible ? (calc.summaryInfo.summary.over_budget ? 'warn' : 'lime') : 'neutral';
    var budgetLabel = calc.summaryInfo.eligible ? (calc.summaryInfo.summary.over_budget ? 'Over budget' : 'Within budget') : 'Not enough rows';
    var overBy = calc.totalKzt > BUDGET_CAP_KZT ? calc.totalKzt - BUDGET_CAP_KZT : 0;

    return '<div class="page">' +
      '<div class="page-head">' +
      '<div><div class="eyebrow">' + badge('Business desk', 'neutral') + badge('Synthetic demo data', 'neutral') + '</div>' +
      '<h1>Good morning, ' + esc(String(state.settingsName || 'Alex').trim() || 'Alex') + '</h1>' +
      '<p class="muted">Manage your company\'s payroll privately.</p></div>' +
      '<div class="page-head__actions"><a class="btn btn--primary" href="/business/payroll" data-action="nav" data-route="/business/payroll">' + icon('payroll') + 'Open Payroll</a></div>' +
      '</div>' +

      '<div class="grid grid--4">' +
      statCard('Wallet balance', '<span class="dash">—</span>', 'Zingo PC wallet not connected. Balances are never fabricated.') +
      statCard('Payroll this cycle', esc(calc.tazTotal ? calc.tazTotal + ' TAZ' : '—'), '<span class="mono">' + esc(formatKzt(calc.totalKzt)) + '</span> · demo quote') +
      statCard('Employees', esc(String(state.employees.length)), '<span class="muted">' + esc(calc.activeCount + ' active · ' + calc.inactiveCount + ' inactive') + '</span>') +
      statCard('Budget health', esc(changeText), badge(budgetLabel, budgetTone) + (overBy ? ' <span class="muted">by ' + esc(formatKzt(overBy)) + '</span>' : ' <span class="muted">· cap ' + esc(formatKzt(BUDGET_CAP_KZT)) + '</span>')) +
      '</div>' +

      '<div class="grid grid--2-1">' +
      renderExpenseChart(calc) +
      '<section class="card next-card">' +
      '<div class="card__head"><h2 class="card__title">Next Payroll</h2>' + badge('Draft', 'neutral') + '</div>' +
      '<div class="next-card__date">' + esc(NEXT_PAYDAY) + '</div>' +
      '<p class="muted">Period: ' + esc(PERIOD) + '. Review each row and prepare the ZIP-321 request for Zingo PC.</p>' +
      '<ul class="mini-list">' +
      '<li><span>Recipients</span><strong>' + esc(String(calc.active.length)) + '</strong></li>' +
      '<li><span>Total</span><strong class="mono">' + esc(calc.tazTotal ? calc.tazTotal + ' TAZ' : '—') + '</strong></li>' +
      '<li><span>Mode</span><strong>Shielded</strong></li>' +
      '</ul>' +
      '<a class="btn btn--primary btn--block" href="/business/payroll" data-action="nav" data-route="/business/payroll">Run Payroll</a>' +
      '</section></div>' +

      '<section class="card">' +
      '<div class="card__head"><div><h2 class="card__title">Recent Transactions</h2><p class="card__sub">Only payments verified by the wallet or operator appear here.</p></div>' +
      '<a class="link-sm" href="/business/transactions" data-action="nav" data-route="/business/transactions">View all</a></div>' +
      emptyState('No verified transactions yet', 'Confirmed payroll payments and paid reports will be listed after the wallet or operator verifies them. Hushroll never simulates real transactions.', 'transactions') +
      '</section>' +
      '</div>';
  }

  /* ---------- Business: Payroll ---------- */

  function rowStatusBadge(emp, calc) {
    if (!emp.selected) return badge('Draft', 'neutral');
    if (emp.status !== 'active') return badge('Inactive', 'neutral');
    var errs = calc.rowErrors[emp.id];
    if (errs && Object.keys(errs).length) return badge('Needs attention', 'danger');
    return badge('Ready', 'lime');
  }

  function renderPayrollPage(state, calc) {
    var status = payrollStatusInfo(state, calc);
    var errorHtml = '';
    if (calc.errors.length) {
      errorHtml = alertBox('danger', '<strong>Fix these before preparing the request</strong><ul class="error-list">' +
        calc.errors.map(function (e) { return '<li>' + esc(e) + '</li>'; }).join('') + '</ul>');
    } else if (state.payroll.copyError) {
      errorHtml = alertBox('danger', esc(state.payroll.copyError));
    }

    var rowsHtml = state.employees.map(function (emp) {
      var errs = calc.rowErrors[emp.id] || {};
      var warns = calc.rowWarnings[emp.id] || {};
      var rowPlan = (emp.selected && emp.status === 'active' && !errs.salaryKzt && !errs.address && !errs.name && calc.plan) ? calc.plan : null;
      var taz = rowPlan ? rowPlan.amounts[calc.active.indexOf(emp)] : null;
      var invalidClass = Object.keys(errs).length ? ' has-error' : '';
      return '<tr class="' + (emp.selected ? '' : 'is-muted') + '">' +
        '<td><input type="checkbox" class="checkbox" data-action="toggle-employee" data-id="' + esc(emp.id) + '"' + (emp.selected ? ' checked' : '') + ' aria-label="Include ' + esc(emp.name) + ' in payroll" data-focus-key="sel-' + esc(emp.id) + '"></td>' +
        '<td><div class="cell-main">' + esc(emp.name) + '</div><div class="cell-sub">' + esc(emp.email || '') + '</div></td>' +
        '<td>' + esc(emp.position || '—') + '</td>' +
        '<td><input class="input input--table' + (errs.salaryKzt ? ' is-invalid' : '') + '" data-field="salary" data-id="' + esc(emp.id) + '" value="' + esc(String(emp.salaryKzt === null || emp.salaryKzt === undefined ? '' : emp.salaryKzt)) + '" inputmode="numeric" aria-label="Salary in KZT for ' + esc(emp.name) + '" data-focus-key="salary-' + esc(emp.id) + '">' +
        (errs.salaryKzt ? '<div class="field-error" role="alert">' + esc(errs.salaryKzt) + '</div>' : '') + '</td>' +
        '<td class="mono nowrap">' + esc(taz || '—') + '</td>' +
        '<td class="addr-cell"><input class="input input--table input--mono' + (errs.address ? ' is-invalid' : '') + '" data-field="address" data-id="' + esc(emp.id) + '" value="' + esc(emp.address || '') + '" spellcheck="false" autocomplete="off" aria-label="Testnet unified address for ' + esc(emp.name) + '" data-focus-key="address-' + esc(emp.id) + '">' +
        (errs.address ? '<div class="field-error" role="alert">' + esc(errs.address) + '</div>' : '') +
        (warns.synthetic ? '<div class="field-note field-note--warn">' + esc(warns.synthetic) + '</div>' : '') + '</td>' +
        '<td>' + rowStatusBadge(emp, calc) + '</td>' +
        '<td class="nowrap"><button type="button" class="btn btn--ghost btn--xs" data-action="edit-employee" data-id="' + esc(emp.id) + '">Edit</button> ' +
        '<button type="button" class="btn btn--ghost btn--xs btn--danger" data-action="delete-employee" data-id="' + esc(emp.id) + '">Remove</button></td>' +
        '</tr>';
    }).join('');

    var table = '<div class="table-wrap"><table class="data-table payroll-table"><thead><tr>' +
      '<th><span class="sr-only">Include</span></th><th>Employee</th><th>Role</th><th>Salary (KZT)</th><th>TAZ at demo quote</th><th>Testnet unified address</th><th>Status</th><th>Actions</th>' +
      '</tr></thead><tbody>' + (rowsHtml || '<tr><td colspan="8">' + emptyState('No employees yet', 'Add an employee to start building a payroll.', 'employees') + '</td></tr>') + '</tbody></table></div>';

    var savedNote = state.draftSavedAt
      ? '<span class="muted">Last saved locally: ' + esc(formatDateTime(state.draftSavedAt)) + '</span>'
      : '<span class="muted">No local draft saved.</span>';

    return '<div class="page">' +
      '<div class="page-head">' +
      '<div><div class="eyebrow">' + badge('Business desk', 'neutral') + badge(PERIOD, 'neutral') + '</div><h1>Payroll</h1>' +
      '<p class="muted">Create a confidential payroll request and hand it to Zingo PC for approval.</p></div>' +
      '<div class="page-head__actions"><button type="button" class="btn btn--ghost" data-action="add-employee">' + icon('plus') + 'Add employee</button>' +
      '<button type="button" class="btn btn--primary" data-action="open-review"' + (calc.canPlan && !state.payroll.receiptsMatched ? '' : ' disabled') + ' data-focus-key="open-review">Review &amp; Pay All</button></div>' +
      '</div>' +
      renderPayoutFlow(state.payroll) +

      '<div class="grid grid--4">' +
      statCard('Total Payroll', esc(calc.tazTotal ? calc.tazTotal + ' TAZ' : '—'), '<span class="mono">' + esc(formatKzt(calc.totalKzt)) + '</span>') +
      statCard('Recipients', esc(String(calc.active.length)), '<span class="muted">of ' + esc(String(state.employees.length)) + ' employees selected</span>') +
      statCard('Network Fee', '<span class="text-value">Estimated in wallet</span>', 'Zingo PC shows the exact fee before signing.') +
      statCard('Demo quote', '<span class="mono">' + esc(formatInt(state.rate) + ' KZT') + '</span>', 'per TAZ · illustrative, not a live rate') +
      '</div>' +

      '<section class="card">' +
      '<div class="card__head"><div><h2 class="card__title">Payroll Period: ' + esc(PERIOD) + '</h2><p class="card__sub">Edit salary or address inline. Use Edit for full employee details.</p></div>' +
      '<div>' + badge(status.label, status.tone, status.key === 'awaiting_signature') + '</div></div>' +
      '<div class="payroll-toolbar">' +
      '<label class="field field--inline"><span class="field__label">Demo quote (KZT per TAZ)</span>' +
      '<input class="input input--sm" data-field="rate" value="' + esc(state.rateInput) + '" inputmode="numeric" aria-label="Demo quote KZT per TAZ" data-focus-key="rate-input"></label>' +
      '<span class="hint">' + icon('shield') + ' Manual illustrative quote. No live exchange or conversion implied.</span>' +
      '</div>' +
      '<p class="muted status-line">' + esc(status.detail) + '</p>' +
      errorHtml +
      table +
      '<div class="budget-line">' +
      '<span>Previous period <strong>' + esc(formatKzt(BASELINE_KZT)) + '</strong></span>' +
      '<span>Budget cap <strong>' + esc(formatKzt(BUDGET_CAP_KZT)) + '</strong></span>' +
      (calc.summaryInfo.eligible
        ? '<span>Change <strong>' + esc((calc.summaryInfo.summary.change_pct > 0 ? '+' : '') + calc.summaryInfo.summary.change_pct + '%') + '</strong></span>' +
          '<span>' + badge(calc.summaryInfo.summary.over_budget ? 'Over budget' : 'Within budget', calc.summaryInfo.summary.over_budget ? 'warn' : 'lime') + '</span>'
        : '<span class="muted">' + esc(calc.summaryInfo.reason) + '</span>') +
      '</div>' +
      '</section>' +

      '<section class="card privacy-card">' +
      '<div class="privacy-card__icon">' + icon('shield') + '</div>' +
      '<div><h2 class="card__title">Privacy Mode: Shielded Payments</h2>' +
      '<p class="muted">Recipient addresses and amounts are not publicly disclosed in fully shielded transactions. The ZIP-321 request still contains addresses and amounts — keep it local, clear your clipboard after use, and keep it out of recordings.</p></div>' +
      '</section>' +

      '<section class="card draft-card">' +
      '<div class="card__head"><div><h2 class="card__title">Local draft</h2><p class="card__sub">Opt-in only. Saves the selected demo employees in this browser - no salary edits, wallet keys, seeds or secrets.</p></div></div>' +
      '<label class="check-row"><input type="checkbox" class="checkbox" data-action="toggle-optin"' + (state.draftsOptIn ? ' checked' : '') + ' data-focus-key="optin">' +
      '<span>Save demo employee selection on this device</span></label>' +
      '<div class="draft-card__actions">' +
      '<button type="button" class="btn btn--ghost" data-action="save-draft"' + (state.draftsOptIn ? '' : ' disabled') + '>Save Selection</button>' +
      '<button type="button" class="btn btn--ghost" data-action="reset-draft">Reset to synthetic fixture</button>' +
      savedNote +
      '</div>' +
      '</section>' +

      '<div class="sticky-actions">' +
      '<div class="sticky-actions__summary"><span class="muted">Total</span><strong class="mono">' + esc(calc.tazTotal ? calc.tazTotal + ' TAZ' : '—') + '</strong><span class="muted">' + esc(formatKzt(calc.totalKzt)) + '</span></div>' +
      '<div class="sticky-actions__buttons"><button type="button" class="btn btn--ghost" data-action="save-draft"' + (state.draftsOptIn ? '' : ' disabled') + '>Save Selection</button>' +
      '<button type="button" class="btn btn--primary" data-action="open-review"' + (calc.canPlan && !state.payroll.receiptMatched ? '' : ' disabled') + ' data-focus-key="open-review-sticky">Review &amp; Pay All</button></div>' +
      '</div>' +
      '</div>';
  }

  /* ---------- Modals ---------- */

  function modalShell(title, bodyHtml, sizeClass) {
    return '<div class="modal-backdrop" data-action="modal-backdrop">' +
      '<div class="modal ' + (sizeClass || '') + '" role="dialog" aria-modal="true" aria-labelledby="modal-title">' +
      '<div class="modal__head"><h2 class="modal__title" id="modal-title">' + esc(title) + '</h2>' +
      '<button type="button" class="icon-btn" data-action="close-modal" aria-label="Close dialog" data-focus-key="modal-close">' + icon('close') + '</button></div>' +
      '<div class="modal__body">' + bodyHtml + '</div></div></div>';
  }

  function fieldError(errors, key) {
    return errors && errors[key] ? '<div class="field-error" role="alert">' + esc(errors[key]) + '</div>' : '';
  }

  function renderEmployeeModal(state) {
    var m = state.modal;
    var v = m.values || {};
    var errors = m.errors || {};
    var editing = !!m.id;
    var body = '<form id="employee-form" class="form" novalidate>' +
      '<div class="form-grid">' +
      '<label class="field"><span class="field__label">Full Name</span>' +
      '<input class="input' + (errors.name ? ' is-invalid' : '') + '" name="name" data-modal-field="name" data-focus-key="emp-name" value="' + esc(v.name || '') + '" autocomplete="off" placeholder="e.g. Maya Chen">' + fieldError(errors, 'name') + '</label>' +
      '<label class="field"><span class="field__label">Email</span>' +
      '<input class="input' + (errors.email ? ' is-invalid' : '') + '" name="email" type="email" data-modal-field="email" data-focus-key="emp-email" value="' + esc(v.email || '') + '" autocomplete="off" placeholder="name@example.test">' + fieldError(errors, 'email') + '</label>' +
      '<label class="field"><span class="field__label">Position</span>' +
      '<input class="input' + (errors.position ? ' is-invalid' : '') + '" name="position" data-modal-field="position" data-focus-key="emp-position" value="' + esc(v.position || '') + '" autocomplete="off" placeholder="e.g. Product Designer">' + fieldError(errors, 'position') + '</label>' +
      '<label class="field"><span class="field__label">Salary Amount</span>' +
      '<input class="input' + (errors.salaryAmount ? ' is-invalid' : '') + '" name="salaryAmount" data-modal-field="salaryAmount" data-focus-key="emp-salary" value="' + esc(v.salaryAmount === undefined ? '' : String(v.salaryAmount)) + '" inputmode="numeric" autocomplete="off" placeholder="400000">' + fieldError(errors, 'salaryAmount') + '</label>' +
      '<label class="field"><span class="field__label">Currency</span>' +
      '<select class="input' + (errors.currency ? ' is-invalid' : '') + '" name="currency" data-modal-field="currency" data-focus-key="emp-currency">' +
      '<option value="KZT"' + (v.currency === 'KZT' || !v.currency ? ' selected' : '') + '>KZT — Kazakhstani tenge</option>' +
      '<option value="USD" disabled' + (v.currency === 'USD' ? ' selected' : '') + '>USD — not available in this demo</option>' +
      '<option value="ZEC" disabled' + (v.currency === 'ZEC' ? ' selected' : '') + '>ZEC — not available in this demo</option>' +
      '</select><span class="field__hint">Payroll is calculated in KZT with a manual demo quote only.</span>' + fieldError(errors, 'currency') + '</label>' +
      '<label class="field"><span class="field__label">Employment Status</span>' +
      '<select class="input" name="status" data-modal-field="status" data-focus-key="emp-status">' +
      '<option value="active"' + (v.status !== 'inactive' ? ' selected' : '') + '>Active</option>' +
      '<option value="inactive"' + (v.status === 'inactive' ? ' selected' : '') + '>Inactive</option>' +
      '</select>' + fieldError(errors, 'status') + '</label>' +
      '</div>' +
      '<label class="field"><span class="field__label">Zcash Wallet Address (Testnet unified address)</span>' +
      '<input class="input input--mono' + (errors.address ? ' is-invalid' : '') + '" name="address" data-modal-field="address" data-focus-key="emp-address" value="' + esc(v.address || '') + '" spellcheck="false" autocomplete="off" placeholder="utest1…">' +
      '<span class="field__hint">Format is checked in the browser only. Zingo PC verifies the real address and shielded route before signing.</span>' + fieldError(errors, 'address') + '</label>' +
      (errors._form ? alertBox('danger', esc(errors._form)) : '') +
      '<div class="modal__actions">' +
      '<button type="button" class="btn btn--ghost" data-action="close-modal">Cancel</button>' +
      '<button type="submit" class="btn btn--primary" data-focus-key="emp-submit">' + (editing ? 'Save changes' : 'Add employee') + '</button>' +
      '</div></form>';
    return modalShell(editing ? 'Edit employee' : 'Add employee', body);
  }

  function renderEmployeeDetailsModal(state) {
    var emp = state.employees.filter(function (e) { return e.id === state.modal.id; })[0];
    if (!emp) return modalShell('Employee', emptyState('Employee not found', 'It may have been removed.', 'employees'));
    var calc = computePayroll(state);
    var index = calc.active.indexOf(emp);
    var taz = (index !== -1 && calc.plan) ? calc.plan.amounts[index] : null;
    var body = '<div class="detail-grid">' +
      '<div><span class="detail-label">Full Name</span><div class="detail-value">' + esc(emp.name) + '</div></div>' +
      '<div><span class="detail-label">Email</span><div class="detail-value">' + esc(emp.email || '—') + '</div></div>' +
      '<div><span class="detail-label">Position</span><div class="detail-value">' + esc(emp.position || '—') + '</div></div>' +
      '<div><span class="detail-label">Salary</span><div class="detail-value mono">' + esc(formatKzt(typeof emp.salaryKzt === 'number' ? emp.salaryKzt : NaN)) + (taz ? ' · ' + esc(taz) + ' TAZ' : '') + '</div></div>' +
      '<div><span class="detail-label">Employment Status</span><div class="detail-value">' + badge(emp.status === 'active' ? 'Active' : 'Inactive', emp.status === 'active' ? 'lime' : 'neutral') + '</div></div>' +
      '<div><span class="detail-label">In current payroll</span><div class="detail-value">' + (emp.selected ? 'Selected' : 'Not selected') + '</div></div>' +
      '</div>' +
      '<div class="field"><span class="field__label">Full Testnet unified address</span>' +
      '<div class="address-box input--mono">' + esc(emp.address || '—') + '</div>' +
      (isSyntheticAddress(emp.address) ? alertBox('warn', 'Placeholder demo address. Replace it with a real Testnet unified address before approving a payment.') : '') +
      '<button type="button" class="btn btn--ghost btn--sm" data-action="copy-address" data-id="' + esc(emp.id) + '">' + icon('copy') + 'Copy address</button></div>' +
      '<div class="modal__actions">' +
      '<button type="button" class="btn btn--ghost" data-action="close-modal">Close</button>' +
      '<button type="button" class="btn btn--primary" data-action="edit-employee" data-id="' + esc(emp.id) + '">Edit employee</button></div>';
    return modalShell('Employee details', body);
  }

  function renderDeleteModal(state) {
    var emp = state.employees.filter(function (e) { return e.id === state.modal.id; })[0];
    if (!emp) return modalShell('Remove employee', emptyState('Employee not found', 'It may already have been removed.', 'employees'));
    var body = '<p>Remove <strong>' + esc(emp.name) + '</strong> from the local payroll table? Any prepared wallet review will be cleared.</p>' +
      '<div class="modal__actions"><button type="button" class="btn btn--ghost" data-action="close-modal">Cancel</button>' +
      '<button type="button" class="btn btn--danger-solid" data-action="confirm-delete" data-id="' + esc(emp.id) + '">Remove employee</button></div>';
    return modalShell('Remove employee', body);
  }

  function renderReviewModal(state, calc) {
    function localTimeIn(minutes) {
      var date = new Date(Date.now() + minutes * 60000);
      return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    }
    var snapshot = state.payroll.review;
    var status = payrollStatusInfo(state, calc);
    if (!snapshot) {
      return modalShell('Review & Pay All', alertBox('danger', 'No prepared snapshot is available. Close this dialog and review the payroll again.'));
    }
    var activeNames = calc.active.map(function (e) { return e.name; });
    var anySynthetic = snapshot.recipients.some(function (row) { return isSyntheticAddress(row.address); });
    var rowsHtml = snapshot.recipients.map(function (row, i) {
      return '<tr><td>' + esc(String(i + 1)) + '</td><td>' + esc(activeNames[i] || 'Recipient ' + (i + 1)) + '</td>' +
        '<td class="mono nowrap">' + esc(row.amount_taz) + ' TAZ</td><td class="mono muted">' + esc(shortAddress(row.address)) + '</td></tr>';
    }).join('');
    var totalTaz = snapshot.total_taz;
    var totalKzt = snapshot.recipients.reduce(function (sum, row) { return sum + row.amount_kzt; }, 0);
    var fallbackBox = '<div class="fallback-box">' +
      '<h3 class="card__title">Single-request fallback</h3>' +
      '<p class="muted">Use fallback requests only if you confirmed in Zingo PC that the batch was <strong>never broadcast</strong>. Never send both the batch and single requests.</p>' +
      '<label class="check-row"><input type="checkbox" class="checkbox" data-action="toggle-fallback"' + (state.payroll.fallbackConfirmed ? ' checked' : '') + ' data-focus-key="fallback-check">' +
      '<span>I checked in Zingo PC that the batch was never broadcast</span></label>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-action="prepare-fallback"' + (state.payroll.fallbackConfirmed ? '' : ' disabled') + '>Prepare single requests</button>' +
      (state.payroll.singles.length
        ? '<ul class="single-list">' + state.payroll.singles.map(function (uri, i) {
            return '<li><div><strong>Recipient ' + esc(String(i + 1)) + '</strong><code class="uri-preview">' + esc(uri.length > 64 ? uri.slice(0, 64) + '…' : uri) + '</code></div>' +
              '<button type="button" class="btn btn--ghost btn--xs" data-action="copy-single" data-index="' + esc(String(i)) + '">' + icon('copy') + 'Copy</button></li>';
          }).join('') + '</ul>'
        : '') +
      '</div>';

    var body =
      '<div class="review-top"><div><span class="detail-label">Status</span><div>' + badge(status.label, status.tone, status.key === 'awaiting_signature') + '</div></div>' +
      '<div><span class="detail-label">Network</span><div>' + badge('Zcash Testnet', 'lime', true) + '</div></div>' +
      '<div><span class="detail-label">Privacy</span><div>' + badge('Shielded · ZIP-321', 'info') + '</div></div></div>' +

      '<div class="summary-grid">' +
      '<div class="summary-cell"><span class="detail-label">Recipients</span><strong>' + esc(String(snapshot.recipients.length)) + ' employees</strong></div>' +
      '<div class="summary-cell"><span class="detail-label">Total amount</span><strong class="mono">' + esc(totalTaz) + ' TAZ</strong><small class="muted">' + esc(formatKzt(totalKzt)) + ' at demo quote ' + esc(formatInt(snapshot.rate)) + ' KZT/TAZ</small></div>' +
      '<div class="summary-cell"><span class="detail-label">Network fee</span><strong>Confirmed in Zingo PC</strong><small class="muted">Estimated by the wallet before you sign; fees are separate from payroll amounts.</small></div>' +
      '</div>' +

      (anySynthetic ? alertBox('warn', '<strong>Placeholder demo addresses detected.</strong> Replace them with real Testnet unified addresses from your own wallet before approving in Zingo PC. The request below is for UI demonstration only until you do.') : '') +

      '<details class="steps-box"><summary>Plan a scheduled payout</summary>' +
      '<form id="schedule-draft"><p>Prepare an unsigned draft on this device. Times use your device time zone. Automatic sending is unavailable.</p>' +
      '<label class="field">Start time<input class="input" required type="datetime-local" name="opens" value="' + localTimeIn(15) + '"></label>' +
      '<label class="field">Closing time<input class="input" required type="datetime-local" name="closes" value="' + localTimeIn(30) + '"></label>' +
      '<label class="field">Maximum network fee (TAZ)<input class="input" required name="fee" inputmode="decimal" value="0.00005"></label>' +
      '<button class="btn btn--ghost" type="submit">Check payout plan</button> ' +
      '<button class="btn btn--ghost" hidden type="button" data-action="download-plan">Download unsigned draft</button>' +
      '<p role="status" data-plan-result></p></form></details>' +

      '<div class="table-wrap"><table class="data-table"><thead><tr><th>#</th><th>Recipient</th><th>Amount</th><th>Testnet address</th></tr></thead><tbody>' + rowsHtml + '</tbody></table></div>' +

      '<div class="steps-box"><h3 class="card__title">How to pay privately with Zingo PC</h3>' +
      '<button type="button" class="btn btn--ghost" data-action="check-network">Check Custom servers</button>' +
      '<p data-network-result role="status"></p>' +
      '<ol class="steps-list">' +
      '<li>Copy the ZIP-321 request below. It stays on this device and contains recipient addresses and amounts.</li>' +
      '<li>In Zingo PC, select <strong>Testnet → Custom</strong> and use <code>https://testnet.fastz.cash:443</code> for the demo. Clear old recipients from Send, then open <strong>Wallet → Pay URI</strong> and paste the request once.</li>' +
      '<li>Compare the network (Testnet), shielded route, every recipient, amount and the fee on the wallet review screen.</li>' +
      '<li>Approve in Zingo PC. Return to <strong>Check receipts</strong> after the recipients see their confirmed payments.</li>' +
      '</ol></div>' +

      (state.payroll.copyError ? alertBox('danger', esc(state.payroll.copyError)) : '') +
      (state.payroll.manualUri ? '<div class="field"><span class="field__label">Clipboard unavailable — select and copy this request manually</span>' +
        '<textarea class="input input--mono manual-uri" readonly rows="4" data-focus-key="manual-uri">' + esc(state.payroll.manualUri) + '</textarea>' +
        '<span class="field__hint">Clear your clipboard after pasting it into Zingo PC. Do not show this text in recordings.</span></div>' : '') +
      (status.key === 'awaiting_signature' ? alertBox('info', '<strong>Wallet request prepared.</strong> Approve and sign it in Zingo PC. A payment is never shown as confirmed here without verified wallet or operator data.') : '') +

      '<div class="modal__actions modal__actions--spread">' +
      '<button type="button" class="btn btn--ghost" data-action="close-modal">Close</button>' +
      (canCheckReceipts(state.payroll) ? '<button type="button" class="btn btn--ghost" data-action="open-receipts">Check receipts</button>' : '') +
      '<button type="button" class="btn btn--primary" data-action="copy-batch" data-focus-key="copy-batch">' + icon('copy') + (status.key === 'awaiting_signature' ? 'Copy request again' : 'Copy ZIP-321 request') + '</button>' +
      '<button type="button" class="btn btn--ghost" data-action="open-zingo"' + (anySynthetic ? ' disabled' : '') + '>Review now in Zingo</button>' +
      '</div>' +
      fallbackBox;

    return modalShell('Review & Pay All', body, 'modal--wide');
  }

  function renderReceiptModal(state) {
    var modal = state.modal;
    var names = computePayroll(state).active.map(function (employee) { return employee.name; });
    var rows = state.payroll.review.recipients.map(function (recipient, index) {
      var entered = modal.receipts[index] || {};
      return '<fieldset class="receipt-row"><legend>' + esc(names[index] || 'Recipient ' + (index + 1)) + '</legend>' +
        '<span class="muted">Expected ' + esc(recipient.amount_taz) + ' TAZ</span>' +
        '<label class="field">Received TAZ<input class="input" name="amount-' + index + '" inputmode="decimal" autocomplete="off" value="' + esc(entered.amount || '') + '" required></label>' +
        '<label class="field">Transaction ID<input class="input input--mono" name="txid-' + index + '" autocomplete="off" spellcheck="false" maxlength="64" value="' + esc(entered.txid || '') + '" required></label>' +
        '<label class="check-row"><input type="checkbox" name="confirmed-' + index + '"' +
        (entered.confirmed ? ' checked' : '') + '> Zingo shows at least one confirmation</label></fieldset>';
    }).join('');
    return modalShell('Check recipient receipts',
      '<p class="muted">Use each recipient’s Testnet wallet history in Zingo. The comparison happens in this browser using the values you enter.</p>' +
      '<form id="receipt-form">' + rows + (modal.error ? alertBox('danger', esc(modal.error)) : '') +
      '<div class="modal__actions"><button type="submit" class="btn btn--primary">Match receipts</button></div></form>',
      'modal--wide');
  }

  function renderModal(state) {
    if (!state.modal) return '';
    switch (state.modal.type) {
      case 'employee': return renderEmployeeModal(state);
      case 'employee-details': return renderEmployeeDetailsModal(state);
      case 'delete-employee': return renderDeleteModal(state);
      case 'payroll-review': return renderReviewModal(state, computePayroll(state));
      case 'payroll-receipts': return renderReceiptModal(state);
      default: return '';
    }
  }

  /* ---------- Business: Employees ---------- */

  function renderEmployeesPage(state) {
    var calc = computePayroll(state);
    var query = String(state.empSearch || '').trim().toLowerCase();
    var filter = state.empFilter || 'all';
    var filtered = state.employees.filter(function (e) {
      if (filter === 'active' && e.status !== 'active') return false;
      if (filter === 'inactive' && e.status !== 'inactive') return false;
      if (!query) return true;
      return [e.name, e.email, e.position, e.address].join(' ').toLowerCase().indexOf(query) !== -1;
    });
    var rows = filtered.map(function (emp) {
      var idx = calc.active.indexOf(emp);
      var taz = (idx !== -1 && calc.plan) ? calc.plan.amounts[idx] : null;
      return '<tr><td><button type="button" class="link-btn link-btn--strong" data-action="employee-details" data-id="' + esc(emp.id) + '">' + esc(emp.name) + '</button>' +
        '<div class="cell-sub">' + esc(emp.email || '') + '</div></td>' +
        '<td>' + esc(emp.position || '—') + '</td>' +
        '<td class="nowrap"><div class="mono">' + esc(formatKzt(typeof emp.salaryKzt === 'number' ? emp.salaryKzt : NaN)) + '</div>' + (taz ? '<div class="cell-sub mono">' + esc(taz) + ' TAZ</div>' : '') + '</td>' +
        '<td><span class="mono muted" title="Open details to see the full address">' + esc(shortAddress(emp.address)) + '</span>' +
        (isSyntheticAddress(emp.address) ? ' ' + badge('Demo', 'warn') : '') + '</td>' +
        '<td>' + badge(emp.status === 'active' ? 'Active' : 'Inactive', emp.status === 'active' ? 'lime' : 'neutral') + '</td>' +
        '<td class="nowrap"><button type="button" class="btn btn--ghost btn--xs" data-action="edit-employee" data-id="' + esc(emp.id) + '">Edit</button> ' +
        '<button type="button" class="btn btn--ghost btn--xs" data-action="employee-details" data-id="' + esc(emp.id) + '">Details</button> ' +
        '<button type="button" class="btn btn--ghost btn--xs btn--danger" data-action="delete-employee" data-id="' + esc(emp.id) + '">Remove</button></td></tr>';
    }).join('');

    return '<div class="page">' +
      '<div class="page-head"><div><div class="eyebrow">' + badge('Business desk', 'neutral') + badge('Synthetic demo data', 'neutral') + '</div><h1>Employees</h1>' +
      '<p class="muted">Local employee table. Wallet addresses are shortened here and shown in full only in details.</p></div>' +
      '<div class="page-head__actions"><button type="button" class="btn btn--primary" data-action="add-employee">' + icon('plus') + 'Add Employee</button></div></div>' +

      '<div class="grid grid--3">' +
      statCard('Total', esc(String(state.employees.length)), 'employees in local table') +
      statCard('Active', esc(String(calc.activeCount)), 'included in payroll when selected') +
      statCard('Inactive', esc(String(calc.inactiveCount)), 'kept for records, never paid') +
      '</div>' +

      '<section class="card">' +
      '<div class="toolbar">' +
      '<label class="search-box"><span class="sr-only">Search employees</span>' + icon('overview') +
      '<input class="input input--sm" type="search" data-field="emp-search" value="' + esc(state.empSearch) + '" placeholder="Search employees…" data-focus-key="emp-search"></label>' +
      '<div class="segmented" role="group" aria-label="Filter employees">' +
      ['all', 'active', 'inactive'].map(function (f) {
        return '<button type="button" class="segmented__btn' + (filter === f ? ' is-active' : '') + '" data-action="set-emp-filter" data-filter="' + f + '" aria-pressed="' + (filter === f) + '">' + f.charAt(0).toUpperCase() + f.slice(1) + '</button>';
      }).join('') +
      '</div></div>' +
      (filtered.length
        ? '<div class="table-wrap"><table class="data-table"><thead><tr><th>Name</th><th>Position</th><th>Salary</th><th>Wallet address</th><th>Status</th><th>Actions</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
        : emptyState('No employees match', 'Try a different search or filter. Add an employee to grow the table.', 'employees')) +
      '</section></div>';
  }

  /* ---------- Business: Transactions ---------- */

  function renderTransactionsPage(state) {
    var body = emptyState('No verified transactions yet',
      'Hushroll lists only payroll and report payments confirmed by the wallet, operator or payment provider. Nothing is simulated or shown as real before verification.', 'transactions');
    return '<div class="page">' +
      '<div class="page-head"><div><div class="eyebrow">' + badge('Business desk', 'neutral') + badge('Synthetic demo data', 'neutral') + '</div><h1>Transactions</h1>' +
      '<p class="muted">Payroll, transfers and AI report payments — only once verified.</p></div></div>' +
      '<section class="card">' +
      '<div class="toolbar">' +
      '<label class="search-box"><span class="sr-only">Search transactions</span><input class="input input--sm" type="search" data-field="tx-search" value="' + esc(state.txSearch) + '" placeholder="Search transactions…" data-focus-key="tx-search"></label>' +
      '<label class="field field--inline"><span class="field__label">Type</span><select class="input input--sm" data-field="tx-type" aria-label="Filter by type">' +
      ['all', 'payroll', 'transfer', 'ai'].map(function (t) {
        var names = { all: 'All types', payroll: 'Payroll', transfer: 'Transfer', ai: 'AI Payment' };
        return '<option value="' + t + '"' + (state.txType === t ? ' selected' : '') + '>' + names[t] + '</option>';
      }).join('') + '</select></label>' +
      '<span class="hint">' + icon('shield') + ' No wallet is connected, so there is no verified history to display.</span>' +
      '</div>' +
      '<div class="table-wrap"><table class="data-table"><thead><tr><th>Transaction</th><th>Type</th><th>Amount</th><th>Date</th><th>Status</th><th>Privacy</th><th>Details</th></tr></thead>' +
      '<tbody><tr><td colspan="7">' + body + '</td></tr></tbody></table></div>' +
      '</section>' +
      '<section class="card">' +
      '<div class="card__head"><div><h2 class="card__title">Demo CSV export</h2>' +
      '<p class="card__sub">Demo · Synthetic only. No verified transactions exist yet, so this exports the current synthetic payroll draft — not a transaction history.</p></div></div>' +
      '<p class="muted">Inspect the exact KZT/TAZ rows in a spreadsheet. The file contains only demo employees and never wallet keys, seeds or real payments.</p>' +
      '<button type="button" class="btn btn--ghost" data-action="export-payroll-csv">' + icon('download') + 'Export synthetic payroll (CSV)</button>' +
      '</section></div>';
  }

  /* ---------- Business: Settings ---------- */

  function renderBusinessSettings(state) {
    var savedNote = state.draftSavedAt ? 'Saved locally at ' + formatDateTime(state.draftSavedAt) + '.' : 'No draft saved on this device.';
    return '<div class="page">' +
      '<div class="page-head"><div><div class="eyebrow">' + badge('Business desk', 'neutral') + '</div><h1>Settings</h1>' +
      '<p class="muted">Local demo preferences and privacy controls.</p></div></div>' +
      '<div class="grid grid--2">' +
      '<section class="card"><h2 class="card__title">Workspace</h2>' +
      '<label class="field"><span class="field__label">Display name (demo)</span>' +
      '<input class="input" data-field="settings-name" value="' + esc(state.settingsName) + '" data-focus-key="settings-name" autocomplete="off"></label>' +
      '<label class="field"><span class="field__label">Company (demo)</span>' +
      '<input class="input" data-field="company-name" value="' + esc(state.companyName) + '" data-focus-key="settings-company" autocomplete="off"></label>' +
      '<p class="muted">These labels are for the local interface only. They are never sent to the review service or AI.</p></section>' +
      '<section class="card"><h2 class="card__title">Network &amp; privacy</h2>' +
      '<ul class="mini-list"><li><span>Network</span><strong>' + badge('Zcash Testnet', 'lime', true) + '</strong></li>' +
      '<li><span>Payment verification</span><strong>Manual operator or provider (server-side)</strong></li>' +
      '<li><span>Wallet custody</span><strong>External — Zingo PC</strong></li>' +
      '<li><span>AI data boundary</span><strong>2 aggregate fields after consent</strong></li></ul>' +
      '<p class="muted">Public deployment would require authentication and tenant isolation. This is a local single-user demo.</p></section>' +
      '</div>' +
      '<section class="card"><h2 class="card__title">Local data</h2>' +
      '<p class="muted">' + esc(savedNote) + ' Saving is opt-in and remembers the selection of built-in demo employees. Payroll edits stay in this session.</p>' +
      '<div class="draft-card__actions"><button type="button" class="btn btn--ghost" data-action="reset-draft">Clear saved draft and reset fixture</button></div></section>' +
      '</div>';
  }

  /* ---------- Business: AI Intelligence ---------- */

  function reviewCheckoutReady(config) {
    return config && config.available && config.payments_configured && config.inference_configured;
  }

  function reviewOrderInProgress(order) {
    return order && ['completed', 'expired', 'failed'].indexOf(order.state) === -1;
  }

  function feeTextFromZats(zats) {
    var taz = reviewUi.zatsToTaz(zats);
    return taz ? taz + ' TAZ (' + formatInt(zats) + ' zats)' : '—';
  }

  function renderOrderPanel(state) {
    var ai = state.ai;
    var order = ai.order;
    if (!order) return '';
    var info = reviewUi.stateInfo(order);
    var canRefresh = ['awaiting_payment', 'payment_confirmed', 'generating', 'needs_reconciliation', 'expired', 'unknown'].indexOf(order.state) !== -1;
    var canGenerate = order.state === 'payment_confirmed';
    var canLoadResult = order.state === 'completed' && order.result_available && !ai.result;
    var busy = ai.busy;

    var paymentLinks = '';
    if (order.payment_uri) {
      paymentLinks += '<div class="field"><span class="field__label">Payment URI (from the local service)</span>' +
        '<div class="copy-row"><code class="uri-preview">' + esc(order.payment_uri) + '</code>' +
        '<button type="button" class="btn btn--ghost btn--xs" data-action="copy-payment-uri">' + icon('copy') + 'Copy</button></div></div>';
    }
    if (order.checkout_url) {
      paymentLinks += '<div class="field"><span class="field__label">Hosted checkout (HTTPS)</span>' +
        '<a class="btn btn--ghost btn--sm" href="' + esc(order.checkout_url) + '" target="_blank" rel="noopener noreferrer">Open checkout ↗</a></div>';
    }
    if (!paymentLinks) {
      paymentLinks = alertBox('info', order.state === 'awaiting_payment'
        ? '<strong>No payment link yet.</strong> The local service has not allocated a verified Testnet address or invoice for this order. Integration pending — nothing is fabricated.'
        : 'No payment link was returned for this order.');
    }

    return '<section class="card order-card">' +
      '<div class="card__head"><div><span class="kicker">Report invoice</span><h2 class="card__title">Order ' + esc(shortId(order.id)) + '</h2></div>' +
      badge(info.label, info.tone, order.state === 'generating') + '</div>' +
      '<p class="muted">' + esc(info.detail) + '</p>' +
      (order.message ? '<p class="status-line">' + esc(order.message) + '</p>' : '') +
      '<div class="summary-grid">' +
      '<div class="summary-cell"><span class="detail-label">Amount due</span><strong class="mono">' + esc(order.expected_zats ? reviewUi.zatsToTaz(order.expected_zats) + ' TAZ' : '—') + '</strong><small class="muted">' + esc(order.expected_zats ? formatInt(order.expected_zats) + ' zats · demo price from local service' : 'Provided by the local service') + '</small></div>' +
      '<div class="summary-cell"><span class="detail-label">Network</span><strong>' + badge('Zcash Testnet', 'lime', true) + '</strong><small class="muted">Mainnet is never used by this demo.</small></div>' +
      '<div class="summary-cell"><span class="detail-label">Payment mode</span><strong>' + esc(order.payment_mode === 'manual' ? 'Manual verification' : order.payment_mode) + '</strong><small class="muted">Expires: ' + esc(formatDateTime(order.expires_at)) + '</small></div>' +
      '<div class="summary-cell"><span class="detail-label">Verification</span><strong>' + esc(reviewUi.verificationLabel(order.verification)) + '</strong><small class="muted">No paid state is accepted from the browser.</small></div>' +
      '</div>' +
      paymentLinks +
      (order.payment_mode === 'manual' && order.state === 'awaiting_payment'
        ? '<p class="muted small">Manual verification: after you pay the exact Testnet amount, the operator checks the incoming payment in the separate service wallet and confirms it locally. This page never marks an order paid by itself.</p>'
        : '') +
      '<div class="order-actions">' +
      (canRefresh ? '<button type="button" class="btn btn--ghost" data-action="refresh-order"' + (busy ? ' disabled' : '') + ' data-focus-key="refresh-order">' + icon('transactions') + (busy === 'refresh' ? 'Refreshing…' : 'Refresh status') + '</button>' : '') +
      (canGenerate ? '<button type="button" class="btn btn--primary" data-action="generate-report"' + (busy ? ' disabled' : '') + ' data-focus-key="generate-report">' + icon('intelligence') + (busy === 'generate' ? 'Requesting…' : 'Generate AI report') + '</button>' : '') +
      (canLoadResult ? '<button type="button" class="btn btn--primary" data-action="load-result"' + (busy ? ' disabled' : '') + ' data-focus-key="load-result">' + icon('intelligence') + (busy === 'result' ? 'Loading…' : 'Load report (free)') + '</button>' : '') +
      (order.state === 'generating' ? '<span class="hint">' + icon('shield') + ' One paid request is in progress. Hushroll refreshes the order state, never places a second paid request.</span>' : '') +
      '</div>' +
      '</section>';
  }

  function renderResultPanel(state) {
    var result = state.ai.result;
    if (!result) return '';
    return '<section class="card result-card">' +
      '<div class="card__head"><div><span class="kicker">AI Report</span><h2 class="card__title">Payroll review</h2></div>' + badge('Completed', 'lime') + '</div>' +
      '<div class="result-meta">' +
      '<span>Model: <strong>' + esc(result.model || 'Not reported by provider') + '</strong></span>' +
      '<span>Observed charge: <strong>' + esc(result.charged_cents === null ? 'Not reported by provider' : '$' + (result.charged_cents / 100).toFixed(2) + ' (' + result.charged_cents + ' cents)') + '</strong></span>' +
      '</div>' +
      '<div class="result-text" data-result-text>' + esc(result.text) + '</div>' +
      '<p class="fine-print">AI output is an advisory review of two aggregate fields only. It is not a guarantee, financial advice, or an instruction to change payments.</p>' +
      '</section>';
  }

  function renderIntelligencePage(state, calc) {
    var ai = state.ai;
    var cfg = ai.config;
    var eligible = calc.summaryInfo.eligible;
    var summary = calc.summaryInfo.summary;
    var consentPreview = eligible
      ? '<pre class="consent-preview" data-consent-preview>' + esc(summaryJson(summary)) + '</pre>'
      : '<div class="alert alert--warn"><div>' + esc(calc.summaryInfo.reason) + '</div></div>';

    var configNotice = '';
    if (!ai.configRequested || (ai.configLoading && !cfg)) {
      configNotice = '<p class="hint">Checking the local review service…</p>';
    } else if (cfg && !cfg.available) {
      configNotice = alertBox('warn', '<strong>Local review service not available.</strong> ' + esc(cfg.error || 'Integration pending.') +
        ' The page calls the same-origin <code>/api/…</code> endpoints and will show real errors returned by the server. <button type="button" class="link-btn" data-action="refresh-config">Retry</button>');
    } else if (cfg && cfg.available) {
      configNotice = '<div class="cap-row">' +
        '<span class="cap">' + badge('Service online', 'lime', true) + '</span>' +
        '<span class="cap"><span class="muted">Payment mode:</span> <strong>' + esc(cfg.payment_mode) + '</strong></span>' +
        '<span class="cap"><span class="muted">Payments configured:</span> <strong>' + (cfg.payments_configured ? 'Yes' : 'No') + '</strong></span>' +
        '<span class="cap"><span class="muted">Inference configured:</span> <strong>' + (cfg.inference_configured ? 'Yes' : 'No') + '</strong></span>' +
        '</div>';
    }

    var priceZats = ai.order && ai.order.expected_zats ? ai.order.expected_zats : (cfg && cfg.report_fee_zats ? cfg.report_fee_zats : null);
    var priceHtml = priceZats
      ? '<strong class="mono">' + esc(feeTextFromZats(priceZats)) + '</strong><span class="muted"> · demo price provided by the local service</span>'
      : '<strong>Not available</strong><span class="muted"> · the fee is provided by the backend, never hardcoded in the UI</span>';

    var buttonLabel = ai.busy === 'create' ? 'Creating invoice…' : 'Unlock Report with ZEC';
    var createDisabled = !eligible || ai.consent !== true || !!ai.busy ||
      !reviewCheckoutReady(cfg) || reviewOrderInProgress(ai.order);

    return '<div class="page">' +
      '<div class="page-head"><div>' +
      '<div class="eyebrow">' + badge('HUSHROLL INTELLIGENCE', 'lime', true) + badge('Powered by Overpay', 'neutral') + '</div>' +
      '<h1>Your intelligent financial assistant.</h1>' +
      '<p class="muted">Deterministic bookkeeping plus an optional paid AI review of two approved aggregate fields.</p></div></div>' +

      '<div class="grid grid--2">' +
      '<section class="card"><div class="card__head"><h2 class="card__title">Payroll Analysis</h2>' + badge('Deterministic', 'neutral') + '</div>' +
      '<div class="big-metric">' + esc(eligible ? ((summary.change_pct > 0 ? '+' : '') + summary.change_pct + '%') : '—') + '</div>' +
      '<p class="muted">' + esc(eligible ? 'Monthly change vs previous-period baseline of ' + formatKzt(BASELINE_KZT) + '.' : calc.summaryInfo.reason) + '</p></section>' +
      '<section class="card"><div class="card__head"><h2 class="card__title">Budget Health</h2>' + badge(eligible ? (summary.over_budget ? 'Over budget' : 'Within budget') : 'Not enough rows', eligible ? (summary.over_budget ? 'warn' : 'lime') : 'neutral') + '</div>' +
      '<div class="big-metric">' + esc(formatKzt(calc.totalKzt)) + '</div>' +
      '<p class="muted">' + esc('Budget cap ' + formatKzt(BUDGET_CAP_KZT) + ' · ' + (eligible ? (summary.over_budget ? 'exceeds cap by ' + formatKzt(calc.totalKzt - BUDGET_CAP_KZT) : 'within cap by ' + formatKzt(BUDGET_CAP_KZT - calc.totalKzt)) : 'add at least 3 selected rows to evaluate.')) + '</p></section>' +
      '</div>' +

      '<section class="card ai-card">' +
      '<div class="card__head"><div><h2 class="card__title">AI Payroll Review</h2>' +
      '<p class="card__sub">Get a detailed AI-powered review of your payroll changes.</p></div>' + icon('intelligence') + '</div>' +
      '<ul class="feature-checks">' +
      '<li>' + icon('check') + '<span>Budget analysis</span></li>' +
      '<li>' + icon('check') + '<span>Expense recommendations</span></li>' +
      '<li>' + icon('check') + '<span>Financial risk assessment</span></li>' +
      '</ul>' +
      '<div class="privacy-note">' + icon('lock') + '<span><strong>Privacy:</strong> Only approved aggregate data is shared. No names, salaries, addresses, transaction IDs or raw payroll rows are sent.</span></div>' +
      '<div class="consent-box">' +
      '<div class="consent-box__head"><span class="field__label">Exact data to be shared (2 fields only)</span>' + badge('Consent required', 'info') + '</div>' +
      consentPreview +
      '<label class="check-row"><input type="checkbox" class="checkbox" data-action="toggle-consent"' + (ai.consent ? ' checked' : '') + ' data-focus-key="consent">' +
      '<span>I consent to sharing these two summary fields to generate this report.</span></label>' +
      '</div>' +
      '<div class="price-row"><span class="detail-label">Report fee</span><span>' + priceHtml + '</span></div>' +
      configNotice +
      (ai.error ? alertBox('danger', esc(ai.error)) : '') +
      '<div class="ai-actions">' +
      '<button type="button" class="btn btn--primary" data-action="create-order"' + (createDisabled ? ' disabled' : '') + ' data-focus-key="create-order">' + icon('intelligence') + esc(buttonLabel) + '</button>' +
      (cfg && cfg.available && !reviewCheckoutReady(cfg) ? '<p class="muted">Invoices are unavailable until the Testnet service wallet and Overpay are configured.</p>' : '') +
      '<span class="hint">The report is paid with a separate Testnet payment — never with the payroll payout transaction.</span>' +
      '</div>' +
      (ai.configRequested ? '<div class="config-refresh"><button type="button" class="link-btn" data-action="refresh-config">' + (ai.configLoading ? 'Checking…' : 'Refresh capabilities') + '</button></div>' : '') +
      '</section>' +

      renderOrderPanel(state) +
      renderResultPanel(state) +
      '</div>';
  }

  /* ---------- Personal dashboard ---------- */

  function renderPersonalPage(state, page) {
    var name = String(state.settingsName || 'Alex').trim() || 'Alex';
    if (page === 'overview') {
      return '<div class="page">' +
        '<div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + badge('Synthetic demo data', 'neutral') + '</div>' +
        '<h1>Hello, ' + esc(name) + '</h1><p class="muted">Only your own verified payments would appear here.</p></div></div>' +
        '<div class="grid grid--2">' +
        statCard('Total Balance', '<span class="dash">—</span>', 'Wallet not connected. Open Zingo PC to view your own balance — Hushroll never fabricates it.') +
        statCard('Last Salary', '<span class="dash">—</span>', 'Shown only after independently verified own-wallet data.') +
        '</div>' +
        '<div class="grid grid--2">' +
        '<section class="card"><div class="card__head"><h2 class="card__title">Next Payday</h2>' + badge('Scheduled by employer', 'neutral') + '</div>' +
        '<div class="next-card__date">' + esc(NEXT_PAYDAY) + '</div><p class="muted">Period ' + esc(PERIOD) + '. A date is not a payment — receipts appear only after your wallet verifies them.</p>' +
        '<div class="hero__actions"><a class="btn btn--ghost btn--sm" href="/personal/salary" data-action="nav" data-route="/personal/salary">My Salary</a>' +
        '<a class="btn btn--primary btn--sm" href="/personal/wallet" data-action="nav" data-route="/personal/wallet">Wallet</a></div></section>' +
        '<section class="card"><div class="card__head"><h2 class="card__title">Quick actions</h2></div>' +
        '<p class="muted">Send and receive directly in Zingo PC on Testnet. Hushroll does not hold keys and has no spending authority.</p>' +
        '<div class="hero__actions"><a class="btn btn--ghost btn--sm" href="/personal/send" data-action="nav" data-route="/personal/send">Send &amp; Receive</a></div></section>' +
        '</div>' +
        '<section class="card"><div class="card__head"><h2 class="card__title">Recent Activity</h2></div>' +
        emptyState('No verified activity yet', 'Salary receipts and personal transfers appear only from independently verified own-wallet data. Otherwise use your wallet UX.', 'transactions') +
        '</section></div>';
    }
    if (page === 'salary') {
      return '<div class="page"><div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + '</div><h1>My Salary</h1>' +
        '<p class="muted">Salary history visible only to you — never the employer\'s full payroll table.</p></div></div>' +
        '<section class="card"><div class="table-wrap"><table class="data-table"><thead><tr><th>Payday</th><th>Employer</th><th>Amount</th><th>Status</th><th>Verification</th></tr></thead>' +
        '<tbody><tr><td colspan="5">' + emptyState('No verified salary records yet', 'Hushroll will not fabricate incoming payments. Verified receipts from your own Zingo PC wallet will be shown here once wallet data is integrated.', 'salary') + '</td></tr></tbody></table></div></section></div>';
    }
    if (page === 'wallet') {
      return '<div class="page"><div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + '</div><h1>Wallet</h1>' +
        '<p class="muted">Zingo PC holds your keys. Hushroll never asks for a seed, private key or viewing key.</p></div></div>' +
        '<div class="grid grid--2">' +
        '<section class="card"><div class="card__head"><h2 class="card__title">Wallet status</h2>' + badge('Not connected', 'neutral') + '</div>' +
        '<div class="big-metric"><span class="dash">—</span></div><p class="muted">No wallet integration is configured in this local demo, so no balance is displayed.</p>' +
        '<ul class="mini-list"><li><span>Network</span><strong>' + badge('Testnet', 'lime', true) + '</strong></li><li><span>Custody</span><strong>External · Zingo PC</strong></li><li><span>Spending authority</span><strong>None in Hushroll</strong></li></ul></section>' +
        '<section class="card"><h2 class="card__title">How to view your Testnet balance</h2>' +
        '<ol class="steps-list"><li>Open <a class="link-inline" href="https://github.com/zingolabs/zingo-pc" target="_blank" rel="noopener noreferrer">Zingo PC</a> and switch to Zcash Testnet.</li>' +
        '<li>Use your own wallet to view balance and transaction history.</li><li>For a salary question, compare the receipt inside Zingo PC with the employer\'s payment request.</li></ol></section>' +
        '</div></div>';
    }
    if (page === 'send') {
      return '<div class="page"><div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + '</div><h1>Send &amp; Receive</h1>' +
        '<p class="muted">Personal transfers are done in your own wallet. Hushroll has no signing keys.</p></div></div>' +
        '<div class="grid grid--2">' +
        '<section class="card"><h2 class="card__title">Send</h2><p class="muted">Create and approve a shielded payment directly in Zingo PC. No send form is enabled here because personal wallet integration is not configured.</p>' +
        '<div class="field"><span class="field__label">Recipient address</span><input class="input input--mono" disabled placeholder="utest1…" aria-label="Recipient address (disabled)"></div>' +
        '<div class="field"><span class="field__label">Amount</span><input class="input" disabled placeholder="0.00000000 TAZ" aria-label="Amount (disabled)"></div>' +
        '<button type="button" class="btn btn--primary" disabled>Send with wallet (not connected)</button></section>' +
        '<section class="card"><h2 class="card__title">Receive</h2><p class="muted">Share an address from your own Zingo PC Testnet wallet to receive funds.</p>' +
        emptyState('No receive address available', 'Your wallet address is never generated or stored by Hushroll.', 'wallet') + '</section>' +
        '</div></div>';
    }
    if (page === 'transactions') {
      return '<div class="page"><div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + '</div><h1>Transactions</h1>' +
        '<p class="muted">Only independently verified own-wallet data appears here.</p></div></div>' +
        '<section class="card">' + emptyState('No verified personal transactions', 'Open Zingo PC for your wallet history. Hushroll does not invent balances, receipts or transaction lists.', 'transactions') + '</section></div>';
    }
    return '<div class="page"><div class="page-head"><div><div class="eyebrow">' + badge('Personal account', 'neutral') + '</div><h1>Settings</h1>' +
      '<p class="muted">Local demo preferences for the personal dashboard.</p></div></div>' +
      '<div class="grid grid--2"><section class="card"><h2 class="card__title">Profile (demo)</h2>' +
      '<label class="field"><span class="field__label">Display name</span><input class="input" data-field="settings-name" value="' + esc(state.settingsName) + '" data-focus-key="settings-name" autocomplete="off"></label>' +
      '<p class="muted">Used only as a greeting in this browser. Never shared with AI or the review service.</p></section>' +
      '<section class="card"><h2 class="card__title">Privacy</h2><div class="privacy-note">' + icon('lock') + '<span>You only ever see your own payments. A full employer payroll table is never exposed in the personal dashboard.</span></div>' +
      '<p class="muted">Local data: ' + esc(state.draftSavedAt ? 'browser draft enabled (synthetic employer data)' : 'no draft saved') + '.</p>' +
      '<button type="button" class="btn btn--ghost" data-action="reset-draft">Clear local demo data</button></section></div></div>';
  }

  /* ---------- Route rendering ---------- */

  function renderApp(state) {
    var route = routeInfo(state.route) || ROUTE_BY_PATH['/'];
    if (route.kind === 'landing') return renderLanding() + renderToast(state);
    if (route.kind === 'onboarding') return renderOnboarding() + renderToast(state);
    var calc = computePayroll(state);
    var content = '';
    if (route.kind === 'business') {
      switch (route.page) {
        case 'payroll': content = renderPayrollPage(state, calc); break;
        case 'employees': content = renderEmployeesPage(state); break;
        case 'transactions': content = renderTransactionsPage(state); break;
        case 'intelligence': content = renderIntelligencePage(state, calc); break;
        case 'settings': content = renderBusinessSettings(state); break;
        default: content = renderBusinessOverview(state);
      }
    } else {
      content = renderPersonalPage(state, route.page);
    }
    return renderShell(state, route, content);
  }

  /* ---------- Controller: state, validation, wallet handoff, review API ---------- */

  function defaultCopyText(text) {
    function legacyCopy() {
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        var ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return !!ok;
      } catch (err) { return false; }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(); });
    }
    return Promise.resolve(legacyCopy());
  }

  function createController(options) {
    options = options || {};
    var fetcher = options.fetcher !== undefined ? options.fetcher
      : (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    var storage = options.storage !== undefined ? options.storage
      : (typeof localStorage !== 'undefined' ? localStorage : null);
    var copyTextFn = typeof options.copyText === 'function' ? options.copyText : defaultCopyText;
    var state = createInitialState();
    if (options.initialRoute) {
      var initial = normalizePath(options.initialRoute);
      if (initial) state.route = initial;
    }
    var listeners = [];
    var toastSeq = 0;

    function emit() {
      listeners.slice().forEach(function (fn) { try { fn(state); } catch (err) { /* keep UI alive */ } });
    }
    function safeGet(key) { try { return storage ? storage.getItem(key) : null; } catch (err) { return null; } }
    function safeSet(key, value) { try { if (!storage) return false; storage.setItem(key, value); return true; } catch (err) { return false; } }
    function safeRemove(key) { try { if (storage) storage.removeItem(key); } catch (err) { /* ignore */ } }
    function notify(tone, message) { state.toast = { id: ++toastSeq, tone: tone, message: message }; }
    function errorMessage(err, fallback) {
      var text = err && err.message ? reviewUi.cleanText(err.message, 200) : '';
      return text || fallback || 'Request failed.';
    }

    function restoreDraft() {
      if (safeGet(OPTIN_KEY) !== '1') return;
      state.draftsOptIn = true;
      var raw = safeGet(DRAFT_KEY);
      if (!raw) return;
      try {
        var parsed = JSON.parse(raw);
        if (!parsed || !Array.isArray(parsed.selection) ||
          parsed.selection.length !== DEFAULT_EMPLOYEES.length ||
          parsed.selection.some(function (value) { return typeof value !== 'boolean'; })) return;
        state.employees.forEach(function (employee, index) { employee.selected = parsed.selection[index]; });
        state.draftSavedAt = reviewUi.cleanText(parsed.savedAt, 40) || null;
      } catch (err) { /* ignore corrupted draft */ }
    }

    function clearReview() {
      state.payroll.review = null;
      state.payroll.singles = [];
      state.payroll.fallbackConfirmed = false;
      state.payroll.manualUri = null;
      state.payroll.copyError = '';
      state.payroll.receiptsMatched = false;
      if (state.modal && state.modal.type === 'payroll-receipts') state.modal = null;
      if (state.payroll.status === 'awaiting_signature') state.payroll.status = 'draft';
    }

    function findEmployee(id) {
      for (var i = 0; i < state.employees.length; i++) {
        if (state.employees[i].id === id) return state.employees[i];
      }
      return null;
    }

    function withCopy(uri, okMessage, failMessage) {
      return Promise.resolve()
        .then(function () { return copyTextFn(uri); })
        .then(function (result) { return result !== false; }, function () { return false; })
        .then(function (ok) {
          if (ok) notify('ok', okMessage);
          else notify('danger', failMessage || 'Clipboard is unavailable in this browser. Select the request text and copy it manually.');
          emit();
          return ok;
        });
    }

    var controller = {
      getState: function () { return state; },
      subscribe: function (fn) { if (typeof fn === 'function') listeners.push(fn); },

      navigate: function (path) {
        var np = normalizePath(path) || '/';
        state.route = np;
        state.shellOpen = false;
        state.modal = null;
        emit();
        return np;
      },
      toggleSidebar: function () { state.shellOpen = !state.shellOpen; emit(); },
      dismissToast: function (id) {
        if (!state.toast) return;
        if (id !== undefined && id !== null && String(state.toast.id) !== String(id)) return;
        state.toast = null;
        emit();
      },

      /* Employees */
      addEmployee: function () {
        state.modal = {
          type: 'employee', id: null,
          values: { name: '', email: '', position: '', salaryAmount: '', currency: 'KZT', address: '', status: 'active' },
          errors: {}
        };
        emit();
      },
      editEmployee: function (id) {
        var emp = findEmployee(id);
        if (!emp) return;
        state.modal = {
          type: 'employee', id: emp.id,
          values: {
            name: emp.name || '', email: emp.email || '', position: emp.position || '',
            salaryAmount: emp.salaryKzt === null || emp.salaryKzt === undefined ? '' : String(emp.salaryKzt),
            currency: 'KZT', address: emp.address || '', status: emp.status || 'active'
          },
          errors: {}
        };
        emit();
      },
      viewEmployee: function (id) {
        if (!findEmployee(id)) return;
        state.modal = { type: 'employee-details', id: id };
        emit();
      },
      askDeleteEmployee: function (id) {
        if (!findEmployee(id)) return;
        state.modal = { type: 'delete-employee', id: id };
        emit();
      },
      confirmDeleteEmployee: function (id) {
        var before = state.employees.length;
        state.employees = state.employees.filter(function (e) { return e.id !== id; });
        if (state.employees.length === before) return;
        clearReview();
        state.modal = null;
        notify('ok', 'Employee removed from the local table.');
        emit();
      },
      closeModal: function () { if (state.modal) { state.modal = null; emit(); } },
      setModalField: function (field, value) {
        if (!state.modal || state.modal.type !== 'employee') return;
        if (['name', 'email', 'position', 'salaryAmount', 'currency', 'address', 'status'].indexOf(field) === -1) return;
        state.modal.values[field] = value;
      },
      submitEmployeeModal: function () {
        if (!state.modal || state.modal.type !== 'employee') return false;
        var m = state.modal;
        var result = validateEmployeeForm(m.values || {}, state.employees, m.id);
        if (!result.ok) {
          m.errors = result.errors;
          emit();
          return false;
        }
        if (m.id) {
          var emp = findEmployee(m.id);
          if (!emp) { m.errors = { _form: 'This employee no longer exists.' }; emit(); return false; }
          Object.assign(emp, result.value);
          notify('ok', 'Employee updated.');
        } else {
          if (state.employees.length >= 50) { m.errors = { _form: 'The local demo table supports at most 50 employees.' }; emit(); return false; }
          var id = 'emp-' + state.nextEmployeeSeq++;
          while (findEmployee(id)) id = 'emp-' + state.nextEmployeeSeq++;
          state.employees.push(Object.assign({ id: id, selected: true }, result.value));
          notify('ok', 'Employee added to the local table.');
        }
        clearReview();
        state.modal = null;
        emit();
        return true;
      },
      updateEmployeeField: function (id, field, rawValue) {
        var emp = findEmployee(id);
        if (!emp) return;
        if (field === 'salaryKzt') {
          var parsed = parseIntegerInput(rawValue);
          emp.salaryKzt = Number.isNaN(parsed) ? String(rawValue == null ? '' : rawValue).trim() : parsed;
        } else if (field === 'address') {
          emp.address = String(rawValue == null ? '' : rawValue).trim();
        } else return;
        clearReview();
        emit();
      },
      toggleEmployeeSelected: function (id) {
        var emp = findEmployee(id);
        if (!emp) return;
        emp.selected = !emp.selected;
        clearReview();
        emit();
      },
      setRate: function (raw) {
        state.rateInput = String(raw == null ? '' : raw);
        var parsed = parseIntegerInput(raw);
        state.rate = parsed;
        clearReview();
        emit();
      },
      setSearchEmployee: function (value) { state.empSearch = String(value == null ? '' : value).slice(0, 80); emit(); },
      setEmpFilter: function (filter) { state.empFilter = ['all', 'active', 'inactive'].indexOf(filter) !== -1 ? filter : 'all'; emit(); },
      setTxSearch: function (value) { state.txSearch = String(value == null ? '' : value).slice(0, 80); emit(); },
      setTxType: function (value) { state.txType = ['all', 'payroll', 'transfer', 'ai'].indexOf(value) !== -1 ? value : 'all'; emit(); },
      setSetting: function (field, value) {
        if (field === 'name') state.settingsName = String(value == null ? '' : value).slice(0, 40) || 'Alex';
        else if (field === 'company') state.companyName = String(value == null ? '' : value).slice(0, 60);
        else return;
        emit();
      },

      /* Payroll review + wallet handoff */
      openReview: function () {
        if (state.payroll.receiptsMatched) return false;
        var calc = computePayroll(state);
        if (!calc.canPlan) {
          notify('danger', calc.errors[0] || 'Fix validation errors before reviewing.');
          emit();
          return false;
        }
        try {
          var snapshot = payApi.prepareReview(calc.rows, state.rate);
          state.payroll.review = snapshot;
          state.payroll.fallbackConfirmed = false;
          state.payroll.singles = [];
          state.payroll.manualUri = null;
          state.payroll.copyError = '';
          state.modal = { type: 'payroll-review' };
          emit();
          return true;
        } catch (err) {
          notify('danger', errorMessage(err, 'Could not prepare the payroll review.'));
          emit();
          return false;
        }
      },
      openWallet: function (launch) {
        var review = state.payroll.review;
        if (!review || state.payroll.receiptsMatched || review.recipients.some(function (r) { return isSyntheticAddress(r.address); })) return false;
        try {
          launch(review.batchRequest(computePayroll(state).rows, state.rate));
          state.payroll.status = 'awaiting_signature';
          notify('info', 'Review the batch in Zingo. If it did not open, use Copy ZIP-321 request.');
          emit();
          return true;
        } catch (err) {
          notify('danger', 'Wallet handoff unavailable. Use Copy ZIP-321 request.');
          emit();
          return false;
        }
      },
      copyBatch: function () {
        if (state.payroll.receiptsMatched) return Promise.resolve(false);
        var calc = computePayroll(state);
        var uri;
        try {
          if (!state.payroll.review) throw new Error('Prepare the payroll review first.');
          uri = state.payroll.review.batchRequest(calc.rows, state.rate);
        } catch (err) {
          state.payroll.copyError = errorMessage(err, 'Could not prepare the batch request.');
          notify('danger', state.payroll.copyError);
          emit();
          return Promise.resolve(false);
        }
        return Promise.resolve()
          .then(function () { return copyTextFn(uri); })
          .then(function (result) { return result !== false; }, function () { return false; })
          .then(function (ok) {
            if (ok) {
              state.payroll.manualUri = null;
              state.payroll.copyError = '';
              state.payroll.status = 'awaiting_signature';
              notify('ok', 'ZIP-321 request copied. Paste it into Zingo PC → Wallet → Pay URI.');
            } else {
              state.payroll.manualUri = uri;
              state.payroll.copyError = 'Clipboard unavailable — copy the request manually and clear it from your clipboard afterwards.';
              state.payroll.status = 'awaiting_signature';
              notify('info', 'Clipboard unavailable. The request is shown for manual copying.');
            }
            emit();
            return ok;
          });
      },
      openReceiptCheck: function () {
        if (!canCheckReceipts(state.payroll)) return false;
        state.modal = { type: 'payroll-receipts', receipts: [], error: '' };
        emit();
        return true;
      },
      matchReceipts: function (receipts) {
        if (!state.modal || state.modal.type !== 'payroll-receipts' || !canCheckReceipts(state.payroll)) return false;
        try {
          var calc = computePayroll(state);
          state.payroll.review.batchRequest(calc.rows, state.rate);
          payApi.matchReceipts(state.payroll.review, receipts);
          state.payroll.receiptsMatched = true;
          state.payroll.manualUri = null;
          state.modal = null;
          notify('ok', 'Receipts matched locally using the Zingo details you entered.');
          emit();
          return true;
        } catch (err) {
          state.modal.receipts = receipts;
          state.modal.error = errorMessage(err, 'Could not match the receipts.');
          emit();
          return false;
        }
      },
      toggleFallback: function (checked) {
        state.payroll.fallbackConfirmed = checked === true;
        if (!state.payroll.fallbackConfirmed) state.payroll.singles = [];
        emit();
      },
      prepareFallback: function () {
        var calc = computePayroll(state);
        if (state.payroll.fallbackConfirmed !== true) {
          state.payroll.copyError = 'Confirm in Zingo PC that the batch was never broadcast before preparing single requests.';
          notify('danger', state.payroll.copyError);
          emit();
          return false;
        }
        try {
          // Contract helper only: one call per recipient index, gated by explicit confirmation.
          var singles = [];
          for (var i = 0; i < calc.rows.length; i++) {
            singles.push(state.payroll.review.fallbackRequest(calc.rows, state.rate, i, true));
          }
          state.payroll.singles = singles;
          state.payroll.copyError = '';
          notify('info', 'Single requests prepared. Use them only because the batch was never broadcast.');
          emit();
          return true;
        } catch (err) {
          state.payroll.singles = [];
          state.payroll.copyError = errorMessage(err, 'Could not prepare single requests.');
          emit();
          return false;
        }
      },
      copySingle: function (index) {
        if (!state.payroll.singles[index] || !state.payroll.review) return Promise.resolve(false);
        var calc = computePayroll(state);
        var uri;
        try {
          uri = state.payroll.review.fallbackRequest(calc.rows, state.rate, index, state.payroll.fallbackConfirmed);
        } catch (err) {
          notify('danger', errorMessage(err, 'Could not prepare the single request.'));
          emit();
          return Promise.resolve(false);
        }
        return withCopy(uri, 'Single request for recipient ' + (index + 1) + ' copied.', 'Clipboard unavailable — copy the single request manually.');
      },
      copyAddress: function (id) {
        var emp = findEmployee(id);
        if (!emp || !emp.address) return Promise.resolve(false);
        return withCopy(emp.address, 'Wallet address copied.', 'Clipboard unavailable.');
      },
      copyPaymentUri: function () {
        var order = state.ai.order;
        if (!order || !order.payment_uri) return Promise.resolve(false);
        return withCopy(order.payment_uri, 'Payment URI copied.', 'Clipboard unavailable.');
      },
      exportPayrollCsv: function () {
        var calc = computePayroll(state);
        if (!calc.canPlan) {
          notify('danger', calc.errors[0] || 'Fix payroll validation before exporting the demo CSV.');
          emit();
          return false;
        }
        var ok = downloadTextFile('hushroll-demo-payroll.csv', buildPayrollCsv(state, calc));
        notify(ok ? 'ok' : 'danger', ok
          ? 'Synthetic payroll CSV exported (demo only).'
          : 'CSV download is not available in this browser.');
        emit();
        return ok;
      },

      /* Local drafts (#11) */
      toggleOptIn: function (checked) {
        state.draftsOptIn = checked === true;
        if (state.draftsOptIn) safeSet(OPTIN_KEY, '1');
        else {
          safeSet(OPTIN_KEY, '0');
          safeRemove(DRAFT_KEY);
          state.draftSavedAt = null;
        }
        emit();
      },
      saveDraft: function () {
        if (!state.draftsOptIn) {
          notify('danger', 'Enable local demo selection saving first.');
          emit();
          return false;
        }
        var payload = {
          savedAt: new Date().toISOString(),
          selection: DEFAULT_EMPLOYEES.map(function (fixture) {
            var current = findEmployee(fixture.id);
            return !!current && current.selected === true;
          })
        };
        var ok = safeSet(DRAFT_KEY, JSON.stringify(payload));
        if (ok) {
          state.draftSavedAt = payload.savedAt;
          notify('ok', 'Demo employee selection saved. Payroll edits stay in this session.');
        } else {
          notify('danger', 'Could not save the draft in this browser.');
        }
        emit();
        return ok;
      },
      resetDraft: function () {
        state.employees = cloneEmployees(DEFAULT_EMPLOYEES);
        state.rate = DEFAULT_RATE;
        state.rateInput = String(DEFAULT_RATE);
        state.nextEmployeeSeq = 4;
        state.draftSavedAt = null;
        state.empSearch = '';
        state.empFilter = 'all';
        safeRemove(DRAFT_KEY);
        clearReview();
        notify('ok', 'Synthetic payroll fixture restored and local draft cleared.');
        emit();
      },

      /* AI report (Overpay) */
      setConsent: function (checked) { state.ai.consent = checked === true; emit(); },
      refreshConfig: function () {
        if (state.ai.configLoading) return Promise.resolve(state.ai.config);
        state.ai.configRequested = true;
        state.ai.configLoading = true;
        emit();
        return reviewUi.fetchConfig(fetcher).then(function (cfg) {
          state.ai.config = cfg;
          state.ai.configLoading = false;
          emit();
          return cfg;
        });
      },
      createOrder: function () {
        if (state.ai.busy || reviewOrderInProgress(state.ai.order)) return Promise.resolve(null);
        var calc = computePayroll(state);
        if (!calc.summaryInfo.eligible) {
          state.ai.error = calc.summaryInfo.reason;
          emit();
          return Promise.resolve(null);
        }
        if (state.ai.consent !== true) {
          state.ai.error = 'Consent is required before sending the two summary fields.';
          emit();
          return Promise.resolve(null);
        }
        if (!reviewCheckoutReady(state.ai.config)) {
          state.ai.error = 'Review service not configured for Testnet payments and Overpay inference.';
          emit();
          return Promise.resolve(null);
        }
        state.ai.busy = 'create';
        state.ai.error = '';
        state.ai.result = null;
        state.ai.pollCount = 0;
        emit();
        return reviewUi.createOrder(calc.summaryInfo.summary, true, fetcher).then(function (order) {
          state.ai.order = order;
          state.ai.busy = '';
          emit();
          if (order.state === 'completed' && order.result_available) return controller.loadResult().then(function () { return order; });
          return order;
        }, function (err) {
          state.ai.busy = '';
          state.ai.error = errorMessage(err, 'Could not create the report order.');
          emit();
          return null;
        });
      },
      refreshOrder: function () {
        var order = state.ai.order;
        if (!order || state.ai.busy) return Promise.resolve(null);
        state.ai.busy = 'refresh';
        state.ai.error = '';
        emit();
        return reviewUi.refreshOrder(order.id, fetcher).then(function (updated) {
          state.ai.busy = '';
          if (state.ai.order && state.ai.order.id === updated.id) {
            state.ai.order = updated;
          }
          emit();
          if (updated.state === 'completed' && updated.result_available && !state.ai.result) {
            return controller.loadResult().then(function () { return updated; });
          }
          return updated;
        }, function (err) {
          state.ai.busy = '';
          state.ai.error = errorMessage(err, 'Could not refresh the order.');
          emit();
          return null;
        });
      },
      generateReport: function () {
        var order = state.ai.order;
        if (!order || state.ai.busy) return Promise.resolve(null);
        if (order.state !== 'payment_confirmed') {
          state.ai.error = 'Report generation is available only after the service confirms payment.';
          emit();
          return Promise.resolve(null);
        }
        state.ai.busy = 'generate';
        state.ai.error = '';
        emit();
        return reviewUi.generateOrder(order.id, fetcher).then(function (updated) {
          state.ai.busy = '';
          if (state.ai.order && state.ai.order.id === updated.id) state.ai.order = updated;
          state.ai.pollCount = 0;
          emit();
          if (updated.state === 'completed' && updated.result_available) {
            return controller.loadResult().then(function () { return updated; });
          }
          return updated;
        }, function (err) {
          state.ai.busy = '';
          state.ai.error = errorMessage(err, 'Could not request the report.');
          emit();
          return null;
        });
      },
      loadResult: function () {
        var order = state.ai.order;
        if (!order || state.ai.busy) return Promise.resolve(null);
        if (order.state !== 'completed') return Promise.resolve(null);
        state.ai.busy = 'result';
        state.ai.error = '';
        emit();
        return reviewUi.getResult(order.id, fetcher).then(function (result) {
          state.ai.busy = '';
          state.ai.result = result;
          emit();
          return result;
        }, function (err) {
          state.ai.busy = '';
          state.ai.error = errorMessage(err, 'Could not load the report.');
          emit();
          return null;
        });
      },
      /* Browser polling helper: only refreshes an order already in `generating`. */
      pollOrder: function () {
        var order = state.ai.order;
        if (!order || order.state !== 'generating' || state.ai.busy || state.ai.pollCount >= 30) return Promise.resolve(null);
        state.ai.pollCount += 1;
        return controller.refreshOrder();
      }
    };

    restoreDraft();
    return controller;
  }

  /* ---------- Browser glue: DOM events, History/hash routing, focus restore ---------- */

  function routeFromLocation(loc, hashMode) {
    if (!loc) return '/';
    if (loc.hash && loc.hash.indexOf('#/') === 0) return normalizePath(loc.hash.slice(1)) || '/';
    if (hashMode) return '/';
    return normalizePath(loc.pathname || '/') || '/';
  }

  function initApp(root, options) {
    options = options || {};
    var loc = options.location || (typeof window !== 'undefined' ? window.location : null);
    var hist = options.history || (typeof window !== 'undefined' ? window.history : null);
    var win = options.window || (typeof window !== 'undefined' ? window : null);
    var doc = options.document || (typeof document !== 'undefined' ? document : null);
    var hashMode = options.hashMode !== undefined ? options.hashMode : !!(loc && loc.protocol === 'file:');

    var controller = createController(Object.assign({}, options, {
      initialRoute: options.initialRoute || routeFromLocation(loc, hashMode)
    }));

    var lastToastId = null;
    var toastTimer = null;
    var lastModal = null;
    var modalReturnKey = null;

    function render() {
      if (!root) return;
      var state = controller.getState();
      var hadModal = !!lastModal;
      var active = doc ? doc.activeElement : null;
      var focusKey = active && active.getAttribute ? active.getAttribute('data-focus-key') : null;
      var selStart = null;
      var selEnd = null;
      if (focusKey && active && typeof active.selectionStart === 'number') {
        try { selStart = active.selectionStart; selEnd = active.selectionEnd; } catch (err) { selStart = null; }
      }
      root.innerHTML = renderApp(state);
      var route = routeInfo(state.route) || ROUTE_BY_PATH['/'];
      if (doc) doc.title = route.kind === 'landing' ? route.title : route.title + ' · Hushroll';
      if (focusKey) {
        var el = root.querySelector('[data-focus-key="' + focusKey + '"]');
        if (el && typeof el.focus === 'function') {
          try { el.focus({ preventScroll: true }); } catch (err) { try { el.focus(); } catch (e2) { /* ignore */ } }
          if (selStart !== null && typeof el.setSelectionRange === 'function') {
            try { el.setSelectionRange(selStart, selEnd); } catch (err) { /* ignore */ }
          }
        }
      }
      if (state.modal && !hadModal) {
        if (focusKey && focusKey.indexOf('modal-') !== 0) modalReturnKey = focusKey;
        var openedModal = typeof root.querySelector === 'function' ? root.querySelector('.modal') : null;
        if (openedModal && typeof openedModal.querySelector === 'function') {
          var firstField = openedModal.querySelector('.modal__body input:not([type="checkbox"]):not([type="radio"]), .modal__body select, .modal__body textarea');
          var closeButton = openedModal.querySelector('[data-focus-key="modal-close"]');
          var firstButton = openedModal.querySelector('.modal__body button');
          var modalTarget = firstField || closeButton || firstButton;
          if (modalTarget && typeof modalTarget.focus === 'function') {
            try { modalTarget.focus({ preventScroll: true }); } catch (err) { try { modalTarget.focus(); } catch (e2) { /* ignore */ } }
          }
        }
      } else if (!state.modal && hadModal) {
        var returnEl = modalReturnKey && typeof root.querySelector === 'function'
          ? root.querySelector('[data-focus-key="' + modalReturnKey + '"]') : null;
        if (returnEl && typeof returnEl.focus === 'function') {
          try { returnEl.focus({ preventScroll: true }); } catch (err) { try { returnEl.focus(); } catch (e2) { /* ignore */ } }
        }
        modalReturnKey = null;
      }
      lastModal = state.modal;
      if (state.toast && state.toast.id !== lastToastId) {
        lastToastId = state.toast.id;
        if (toastTimer) clearTimeout(toastTimer);
        var toastId = state.toast.id;
        if (win && typeof win.setTimeout === 'function') {
          toastTimer = win.setTimeout(function () { controller.dismissToast(toastId); }, 4800);
        }
      }
      if (route.path === '/business/intelligence' && !state.ai.configRequested && !state.ai.configLoading) {
        controller.refreshConfig();
      }
    }

    function go(path) {
      var np = normalizePath(path) || '/';
      if (hashMode) {
        if (loc.hash === '#' + np) {
          controller.navigate(np);
        } else {
          loc.hash = '#' + np;
        }
        return;
      }
      try {
        if (hist && typeof hist.pushState === 'function') hist.pushState({}, '', np);
      } catch (err) { /* keep in-app route even if history is restricted */ }
      controller.navigate(np);
      if (win && typeof win.scrollTo === 'function') win.scrollTo(0, 0);
    }

    function checkPlan(form, download) {
      var result = form.querySelector('[data-plan-result]');
      var save = form.querySelector('[data-action="download-plan"]');
      try {
        var current = controller.getState();
        var review = current.payroll.review;
        var draft = review.scheduleDraft(computePayroll(current).rows, current.rate,
          form.elements.opens.value, form.elements.closes.value, form.elements.fee.value);
        draft.demo_addresses = review.recipients.some(function (r) { return isSyntheticAddress(r.address); });
        result.textContent = (draft.demo_addresses ? 'Demo addresses. ' : '') +
          draft.outputs.length + ' recipients. Maximum debit ' + draft.max_debit_taz +
          ' TAZ. Window (UTC) ' + draft.opens_at + ' to ' + draft.closes_at +
          '. Draft only. Download includes private recipient addresses and amounts.';
        save.hidden = false;
        if (download) {
          var link = doc.createElement('a');
          var url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], {type: 'application/json'}));
          link.href = url;
          link.download = 'hushroll-unsigned-testnet-draft.json';
          link.click();
          win.setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
        }
      } catch (err) {
        save.hidden = true;
        result.textContent = err instanceof Error ? err.message : 'Review the payroll and try again.';
      }
    }

    if (root && root.addEventListener) {
      root.addEventListener('click', function (e) {
        var target = e.target;
        var el = target && target.closest ? target.closest('[data-action]') : null;
        if (!el) return;
        var action = el.getAttribute('data-action');
        if (action === 'modal-backdrop' && target !== el) return;
        switch (action) {
          case 'nav': {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || el.getAttribute('target') === '_blank') return;
            e.preventDefault();
            go(el.getAttribute('data-route') || el.getAttribute('href'));
            break;
          }
          case 'scroll': {
            var anchor = doc ? doc.getElementById(el.getAttribute('data-target')) : null;
            if (anchor && typeof anchor.scrollIntoView === 'function') anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
            break;
          }
          case 'toggle-sidebar': controller.toggleSidebar(); break;
          case 'close-modal': case 'modal-backdrop': controller.closeModal(); break;
          case 'dismiss-toast': controller.dismissToast(el.getAttribute('data-toast-id')); break;
          case 'add-employee': controller.addEmployee(); break;
          case 'edit-employee': controller.editEmployee(el.getAttribute('data-id')); break;
          case 'employee-details': controller.viewEmployee(el.getAttribute('data-id')); break;
          case 'delete-employee': controller.askDeleteEmployee(el.getAttribute('data-id')); break;
          case 'confirm-delete': controller.confirmDeleteEmployee(el.getAttribute('data-id')); break;
          case 'open-review': controller.openReview(); break;
          case 'check-network': {
            var output = root.querySelector('[data-network-result]');
            output.textContent = 'Checking both Testnet servers…';
            el.disabled = true;
            win.fetch('/api/wallet/network', {cache: 'no-store'}).then(function (response) {
              if (!response.ok) throw new Error();
              return response.json();
            }).then(function (data) {
              output.textContent = data.servers.map(function (s) {
                return s.server + ' — ' + (s.status === 'testnet' ? 'Testnet block ' + s.height : s.status);
              }).join(' · ') + '. Checked ' + new Date(data.checked_at).toLocaleTimeString() + '.';
            }).catch(function () { output.textContent = 'Network check unavailable.'; })
              .finally(function () { el.disabled = false; });
            break;
          }
          case 'open-zingo': controller.openWallet(function (uri) { win.location.assign(uri); }); break;
          case 'download-plan': checkPlan(el.form, true); break;
          case 'copy-batch': controller.copyBatch(); break;
          case 'open-receipts': controller.openReceiptCheck(); break;
          case 'prepare-fallback': controller.prepareFallback(); break;
          case 'copy-single': controller.copySingle(Number(el.getAttribute('data-index'))); break;
          case 'save-draft': controller.saveDraft(); break;
          case 'reset-draft': controller.resetDraft(); break;
          case 'set-emp-filter': controller.setEmpFilter(el.getAttribute('data-filter')); break;
          case 'copy-address': controller.copyAddress(el.getAttribute('data-id')); break;
          case 'copy-payment-uri': controller.copyPaymentUri(); break;
          case 'export-payroll-csv': controller.exportPayrollCsv(); break;
          case 'create-order': controller.createOrder(); break;
          case 'refresh-order': controller.refreshOrder(); break;
          case 'generate-report': controller.generateReport(); break;
          case 'load-result': controller.loadResult(); break;
          case 'refresh-config': controller.refreshConfig(); break;
          default: break;
        }
      });

      root.addEventListener('change', function (e) {
        var el = e.target;
        if (!el || !el.getAttribute) return;
        var action = el.getAttribute('data-action');
        if (el.type === 'checkbox') {
          if (action === 'toggle-employee') { controller.toggleEmployeeSelected(el.getAttribute('data-id')); return; }
          if (action === 'toggle-optin') { controller.toggleOptIn(el.checked); return; }
          if (action === 'toggle-consent') { controller.setConsent(el.checked); return; }
          if (action === 'toggle-fallback') { controller.toggleFallback(el.checked); return; }
        }
        var modalField = el.getAttribute('data-modal-field');
        if (modalField) { controller.setModalField(modalField, el.value); return; }
        var field = el.getAttribute('data-field');
        if (field === 'salary') controller.updateEmployeeField(el.getAttribute('data-id'), 'salaryKzt', el.value);
        else if (field === 'address') controller.updateEmployeeField(el.getAttribute('data-id'), 'address', el.value);
        else if (field === 'rate') controller.setRate(el.value);
        else if (field === 'settings-name') controller.setSetting('name', el.value);
        else if (field === 'company-name') controller.setSetting('company', el.value);
        else if (field === 'tx-type') controller.setTxType(el.value);
      });

      root.addEventListener('input', function (e) {
        var el = e.target;
        if (el.form && el.form.id === 'schedule-draft') {
          el.form.querySelector('[data-plan-result]').textContent = '';
          el.form.querySelector('[data-action="download-plan"]').hidden = true;
        }
        if (!el || !el.getAttribute) return;
        var modalField = el.getAttribute('data-modal-field');
        if (modalField) { controller.setModalField(modalField, el.value); return; }
        var field = el.getAttribute('data-field');
        if (field === 'emp-search') controller.setSearchEmployee(el.value);
        else if (field === 'tx-search') controller.setTxSearch(el.value);
      });

      root.addEventListener('submit', function (e) {
        if (e.target && e.target.id === 'schedule-draft') {
          e.preventDefault();
          checkPlan(e.target, false);
          return;
        }
        if (e.target && e.target.id === 'receipt-form') {
          e.preventDefault();
          var form = new FormData(e.target);
          var review = controller.getState().payroll.review;
          if (review) controller.matchReceipts(review.recipients.map(function (_, index) {
            return {
              amount: form.get('amount-' + index),
              txid: form.get('txid-' + index),
              confirmed: form.has('confirmed-' + index)
            };
          }));
          return;
        }
        if (e.target && e.target.id === 'employee-form') {
          e.preventDefault();
          var fields = ['name', 'email', 'position', 'salaryAmount', 'currency', 'address', 'status'];
          if (typeof FormData !== 'undefined') {
            var fd = new FormData(e.target);
            fields.forEach(function (name) {
              var value = fd.get(name);
              controller.setModalField(name, value === null || value === undefined ? '' : String(value));
            });
          }
          controller.submitEmployeeModal();
        }
      });
    }

    if (doc && doc.addEventListener) {
      doc.addEventListener('keydown', function (e) {
        var state = controller.getState();
        if (!state.modal) return;
        if (e.key === 'Escape') {
          if (e.preventDefault) e.preventDefault();
          controller.closeModal();
          return;
        }
        if (e.key !== 'Tab' || !root || typeof root.querySelector !== 'function') return;
        var modal = root.querySelector('.modal');
        if (!modal || typeof modal.querySelectorAll !== 'function') return;
        var nodes = modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])');
        var focusables = [];
        for (var i = 0; i < nodes.length; i++) {
          var node = nodes[i];
          if (node && node.type !== 'hidden') focusables.push(node);
        }
        if (!focusables.length) return;
        var first = focusables[0];
        var last = focusables[focusables.length - 1];
        var current = doc.activeElement;
        var inside = focusables.indexOf(current) !== -1;
        if (e.shiftKey) {
          if (!inside || current === first) {
            if (e.preventDefault) e.preventDefault();
            if (typeof last.focus === 'function') last.focus();
          }
        } else if (!inside || current === last) {
          if (e.preventDefault) e.preventDefault();
          if (typeof first.focus === 'function') first.focus();
        }
      });
    }
    if (win && typeof win.addEventListener === 'function') {
      win.addEventListener('popstate', function () {
        if (hashMode) return;
        controller.navigate(routeFromLocation(loc, false));
        if (typeof win.scrollTo === 'function') win.scrollTo(0, 0);
      });
      win.addEventListener('hashchange', function () {
        if (!hashMode && !(loc.hash && loc.hash.indexOf('#/') === 0)) return;
        controller.navigate(routeFromLocation(loc, hashMode));
        if (typeof win.scrollTo === 'function') win.scrollTo(0, 0);
      });
    }

    controller.subscribe(render);
    render();

    if (win && typeof win.setInterval === 'function' && options.poll !== false) {
      win.setInterval(function () { controller.pollOrder(); }, 4000);
    }
    return controller;
  }

  return {
    ROUTES: ROUTES,
    ROUTE_BY_PATH: ROUTE_BY_PATH,
    DEFAULT_EMPLOYEES: DEFAULT_EMPLOYEES,
    DEFAULT_RATE: DEFAULT_RATE,
    BASELINE_KZT: BASELINE_KZT,
    BUDGET_CAP_KZT: BUDGET_CAP_KZT,
    createInitialState: createInitialState,
    normalizePath: normalizePath,
    routeInfo: routeInfo,
    esc: esc,
    formatKzt: formatKzt,
    formatInt: formatInt,
    formatDateTime: formatDateTime,
    buildPayrollCsv: buildPayrollCsv,
    parseIntegerInput: parseIntegerInput,
    isValidTestnetAddress: isValidTestnetAddress,
    isSyntheticAddress: isSyntheticAddress,
    shortAddress: shortAddress,
    shortId: shortId,
    validateEmployeeForm: validateEmployeeForm,
    computePayroll: computePayroll,
    payrollStatusInfo: payrollStatusInfo,
    summaryJson: summaryJson,
    renderApp: renderApp,
    createController: createController,
    routeFromLocation: routeFromLocation,
    initApp: initApp
  };
});
