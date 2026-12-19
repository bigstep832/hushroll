/*
 * Hushroll — paid AI report client (docs/CONTRACT.md, issue #14).
 *
 * Talks only to the same-origin local FastAPI service. The client never marks
 * an order as paid, never sends payroll details, and never invents a price,
 * invoice, report or successful payment. Offline fakes live only in tests.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HushrollReview = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var BASELINE_KZT = 1000000;
  var BUDGET_CAP_KZT = 1100000;
  var MIN_REPORT_ROWS = 3;
  var ORDER_STATES = [
    'awaiting_payment',
    'payment_confirmed',
    'generating',
    'completed',
    'needs_reconciliation',
    'failed',
    'expired'
  ];
  var VERIFICATIONS = ['provider_confirmed', 'operator_verified'];
  var SUMMARY_KEYS = ['change_pct', 'over_budget'];

  function ApiError(message, status, code) {
    this.name = 'ApiError';
    this.message = message;
    this.status = status || 0;
    this.code = code || 'request_failed';
    if (Error.captureStackTrace) Error.captureStackTrace(this, ApiError);
  }
  ApiError.prototype = Object.create(Error.prototype);
  ApiError.prototype.constructor = ApiError;

  function cleanText(value, max) {
    if (typeof value !== 'string') return '';
    var text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return text.slice(0, max || 180);
  }

  function isHttpsUrl(value) {
    if (typeof value !== 'string') return false;
    try {
      var url = new URL(value);
      return url.protocol === 'https:';
    } catch (err) {
      return false;
    }
  }

  function isSafePaymentUri(value) {
    if (typeof value !== 'string') return false;
    if (value.indexOf('zcash:?') === 0) return true;
    return isHttpsUrl(value);
  }

  /*
   * Deterministic bookkeeping summary (never AI):
   * baseline default 1,000,000 KZT, budget cap 1,100,000 KZT.
   * Total 1,050,000 => change_pct 5, over_budget false.
   * Total 1,150,000 => change_pct 15, over_budget true.
   * Fewer than 3 rows, baseline <= 0, or non-positive totals => no report.
   */
  function computeSummary(input) {
    var totalKzt = input && input.totalKzt;
    var baselineKzt = input && input.baselineKzt !== undefined ? input.baselineKzt : BASELINE_KZT;
    var budgetCapKzt = input && input.budgetCapKzt !== undefined ? input.budgetCapKzt : BUDGET_CAP_KZT;
    var rowCount = input && input.rowCount;
    if (typeof baselineKzt !== 'number' || !Number.isFinite(baselineKzt) || baselineKzt <= 0) {
      return { eligible: false, reason: 'Previous-period baseline must be greater than zero.', summary: null };
    }
    if (typeof totalKzt !== 'number' || !Number.isFinite(totalKzt) || totalKzt <= 0) {
      return { eligible: false, reason: 'Payroll total must be greater than zero.', summary: null };
    }
    if (typeof rowCount !== 'number' || !Number.isInteger(rowCount) || rowCount < MIN_REPORT_ROWS) {
      return { eligible: false, reason: 'A report needs at least 3 payroll rows with selected recipients.', summary: null };
    }
    if (typeof budgetCapKzt !== 'number' || !Number.isFinite(budgetCapKzt) || budgetCapKzt <= 0) {
      return { eligible: false, reason: 'Budget cap must be greater than zero.', summary: null };
    }
    return {
      eligible: true,
      reason: '',
      summary: {
        change_pct: Math.round(((totalKzt - baselineKzt) / baselineKzt) * 100),
        over_budget: totalKzt > budgetCapKzt
      }
    };
  }

  /* Strict client-side mirror of the server schema: exactly two fields. */
  function isExactSummary(summary) {
    if (!summary || typeof summary !== 'object' || Array.isArray(summary)) return false;
    var keys = Object.keys(summary);
    if (keys.length !== SUMMARY_KEYS.length) return false;
    for (var i = 0; i < SUMMARY_KEYS.length; i++) {
      if (keys.indexOf(SUMMARY_KEYS[i]) === -1) return false;
    }
    return Number.isInteger(summary.change_pct) && typeof summary.over_budget === 'boolean';
  }

  function resolveFetcher(fetcher) {
    if (typeof fetcher === 'function') return fetcher;
    if (typeof fetch === 'function') return fetch;
    return null;
  }

  function request(method, path, body, fetcher) {
    var doFetch = resolveFetcher(fetcher);
    if (!doFetch) {
      return Promise.reject(new ApiError('Local review service is not reachable from this page.', 0, 'network_error'));
    }
    var options = {
      method: method,
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    };
    if (body !== undefined) {
      options.headers['Content-Type'] = 'application/json';
      options.body = JSON.stringify(body);
    }
    return Promise.resolve()
      .then(function () { return doFetch(path, options); })
      .then(function (response) {
        return response.text().then(function (raw) {
          var data = null;
          if (raw) {
            try { data = JSON.parse(raw); } catch (err) { data = null; }
          }
          if (!response.ok) {
            var errObj = data && typeof data === 'object' && data.error && typeof data.error === 'object' ? data.error : {};
            var code = cleanText(errObj.code, 60) || 'http_' + response.status;
            var message = cleanText(errObj.message, 180) || 'Request failed with status ' + response.status + '.';
            throw new ApiError(message, response.status, code);
          }
          if (data === null || typeof data !== 'object') {
            throw new ApiError('The local review service returned an unexpected response.', response.status, 'bad_response');
          }
          return data;
        });
      }, function () {
        throw new ApiError('Cannot reach the local review service. It may not be running or configured yet.', 0, 'network_error');
      });
  }

  function normalizeConfig(raw) {
    var network = cleanText(raw && raw.network, 20) || 'testnet';
    var mode = cleanText(raw && raw.payment_mode, 20) || 'manual';
    var fee = raw && raw.report_fee_zats;
    var reportFee = Number.isInteger(fee) && fee > 0 ? fee : null;
    var available = network === 'testnet';
    return {
      available: available,
      network: network,
      payment_mode: mode,
      report_fee_zats: reportFee,
      inference_configured: !!(raw && raw.inference_configured === true),
      payments_configured: !!(raw && raw.payments_configured === true),
      error: available ? '' : 'Only Zcash Testnet is supported by this demo.'
    };
  }

  function unavailableConfig(error) {
    return {
      available: false,
      network: 'testnet',
      payment_mode: 'manual',
      report_fee_zats: null,
      inference_configured: false,
      payments_configured: false,
      error: cleanText(error, 180) || 'Local review service is not configured yet.'
    };
  }

  function fetchConfig(fetcher) {
    return request('GET', '/api/config', undefined, fetcher).then(normalizeConfig, function (err) {
      return unavailableConfig(err && err.message);
    });
  }

  function normalizeOrder(raw) {
    if (!raw || typeof raw !== 'object') {
      throw new ApiError('The local review service returned an unexpected order response.', 0, 'bad_response');
    }
    var state = cleanText(raw.state, 40);
    if (ORDER_STATES.indexOf(state) === -1) state = 'unknown';
    var verification = raw.verification === null || raw.verification === undefined ? null : cleanText(raw.verification, 40);
    if (VERIFICATIONS.indexOf(verification) === -1) verification = null;
    var paymentUri = raw.payment_uri === null || raw.payment_uri === undefined ? null : raw.payment_uri;
    if (!isSafePaymentUri(paymentUri)) paymentUri = null;
    var checkoutUrl = raw.checkout_url === null || raw.checkout_url === undefined ? null : raw.checkout_url;
    if (!isHttpsUrl(checkoutUrl)) checkoutUrl = null;
    var expected = raw.expected_zats;
    return {
      id: cleanText(raw.id, 128),
      state: state,
      network: cleanText(raw.network, 20) || 'testnet',
      expected_zats: Number.isInteger(expected) && expected > 0 ? expected : null,
      payment_mode: cleanText(raw.payment_mode, 20) || 'manual',
      payment_uri: paymentUri,
      checkout_url: checkoutUrl,
      verification: verification,
      expires_at: cleanText(raw.expires_at, 60),
      message: cleanText(raw.message, 240),
      result_available: raw.result_available === true
    };
  }

  function normalizeResult(raw) {
    if (!raw || typeof raw !== 'object' || typeof raw.text !== 'string') {
      throw new ApiError('The local review service returned an unexpected report response.', 0, 'bad_response');
    }
    var model = raw.model === null || raw.model === undefined ? null : cleanText(raw.model, 120) || null;
    var charged = raw.charged_cents;
    return {
      id: cleanText(raw.id, 128),
      text: raw.text,
      model: model,
      charged_cents: typeof charged === 'number' && Number.isFinite(charged) ? charged : null
    };
  }

  function createOrder(summary, consent, fetcher) {
    if (consent !== true) {
      return Promise.reject(new ApiError('Consent is required before sending the two summary fields.', 0, 'consent_required'));
    }
    if (!isExactSummary(summary)) {
      return Promise.reject(new ApiError('Summary must contain exactly change_pct (integer) and over_budget (boolean).', 0, 'invalid_summary'));
    }
    var body = {
      summary: { change_pct: summary.change_pct, over_budget: summary.over_budget },
      consent: true
    };
    return request('POST', '/api/review/orders', body, fetcher).then(normalizeOrder);
  }

  function orderPath(id, suffix) {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(id)) {
      throw new ApiError('Invalid order identifier.', 0, 'invalid_order_id');
    }
    return '/api/review/orders/' + encodeURIComponent(id) + (suffix || '');
  }

  function getOrder(id, fetcher) {
    return request('GET', orderPath(id), undefined, fetcher).then(normalizeOrder);
  }

  function refreshOrder(id, fetcher) {
    return request('POST', orderPath(id, '/refresh'), {}, fetcher).then(normalizeOrder);
  }

  function generateOrder(id, fetcher) {
    return request('POST', orderPath(id, '/generate'), {}, fetcher).then(normalizeOrder);
  }

  function getResult(id, fetcher) {
    return request('GET', orderPath(id, '/result'), undefined, fetcher).then(normalizeResult);
  }

  function zatsToTaz(zats) {
    if (typeof zats !== 'number' || !Number.isInteger(zats) || zats < 0) return null;
    var whole = Math.floor(zats / 100000000);
    var frac = String(zats % 100000000).padStart(8, '0');
    return whole + '.' + frac;
  }

  function stateInfo(order) {
    var state = order && order.state;
    switch (state) {
      case 'awaiting_payment':
        return { label: 'Awaiting payment', tone: 'warn', detail: 'Pay the exact invoice amount. The report stays locked until the service verifies the payment.' };
      case 'payment_confirmed':
        return { label: 'Payment confirmed', tone: 'info', detail: 'The service verified the payment. You can now request the single paid AI report.' };
      case 'generating':
        return { label: 'Generating report', tone: 'info', detail: 'One inference request is in progress. Do not pay again.' };
      case 'completed':
        return { label: 'Report ready', tone: 'ok', detail: 'The AI review is complete and stored with this order.' };
      case 'needs_reconciliation':
        return { label: 'Needs reconciliation', tone: 'warn', detail: 'The provider outcome is unknown. Hushroll will not retry or charge again automatically; refresh later.' };
      case 'failed':
        return { label: 'Generation failed', tone: 'danger', detail: 'The provider reported a failure. No automatic regeneration is attempted.' };
      case 'expired':
        return { label: 'Invoice expired', tone: 'muted', detail: 'This invoice can no longer be paid. Contact the operator for reconciliation.' };
      default:
        return { label: 'Unknown state', tone: 'muted', detail: 'Refresh the order to read the current state.' };
    }
  }

  function verificationLabel(verification) {
    if (verification === 'provider_confirmed') return 'Confirmed by payment provider';
    if (verification === 'operator_verified') return 'Verified by operator';
    return 'Not verified';
  }

  return {
    BASELINE_KZT: BASELINE_KZT,
    BUDGET_CAP_KZT: BUDGET_CAP_KZT,
    MIN_REPORT_ROWS: MIN_REPORT_ROWS,
    ORDER_STATES: ORDER_STATES,
    ApiError: ApiError,
    cleanText: cleanText,
    isHttpsUrl: isHttpsUrl,
    isSafePaymentUri: isSafePaymentUri,
    computeSummary: computeSummary,
    isExactSummary: isExactSummary,
    fetchConfig: fetchConfig,
    normalizeConfig: normalizeConfig,
    unavailableConfig: unavailableConfig,
    normalizeOrder: normalizeOrder,
    normalizeResult: normalizeResult,
    createOrder: createOrder,
    getOrder: getOrder,
    refreshOrder: refreshOrder,
    generateOrder: generateOrder,
    getResult: getResult,
    zatsToTaz: zatsToTaz,
    stateInfo: stateInfo,
    verificationLabel: verificationLabel
  };
});
