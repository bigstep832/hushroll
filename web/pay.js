/*
 * Hushroll — browser payroll arithmetic and ZIP-321 review helpers.
 *
 * NOTE (feat/desk): the foundation/repository was still empty when this
 * frontend branch was created, so this file implements the shared contract
 * from docs/CONTRACT.md (issue #14) and the handoff helpers described in
 * issues #3 and #7. If the lead's feat/wallet version of web/pay.js lands,
 * that version takes precedence — the UI only calls:
 *   plan(rows, rate)                  -> { amounts[], total_zats, batch, singles }
 *   plan.prepareReview(rows, rate)    -> frozen snapshot { rows, amounts[], total_zats, ... }
 *   review.batchRequest(rows, rate)
 *   review.fallbackRequest(rows, rate, index, walletConfirmed)  (one call per recipient)
 *   review.clear()                    (optional; guarded in the UI)
 * `formatZats` and `review.fallbackRequests` are conveniences, not required by the UI.
 *
 * No floating point is used for blockchain amounts: all zats are BigInt.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    var api = factory();
    root.HushrollPay = api;
    root.plan = api.plan;
    root.review = api.review;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var ZATS_PER_TAZ = 100000000n;
  var MAX_ROWS = 10;
  var MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

  function formatZats(zats) {
    var value = typeof zats === 'bigint' ? zats : BigInt(zats);
    var negative = value < 0n;
    var abs = negative ? -value : value;
    var whole = abs / ZATS_PER_TAZ;
    var frac = (abs % ZATS_PER_TAZ).toString().padStart(8, '0');
    return (negative ? '-' : '') + whole.toString() + '.' + frac;
  }

  /* Round numerator / denominator to the nearest integer, ties upward. */
  function roundHalfUp(numerator, denominator) {
    if (denominator <= 0n) throw new Error('Denominator must be positive.');
    return (2n * numerator + denominator) / (2n * denominator);
  }

  function validateRows(rows, rate) {
    if (!Array.isArray(rows)) throw new Error('Payroll rows must be an array.');
    if (rows.length < 1) throw new Error('Add at least one recipient.');
    if (rows.length > MAX_ROWS) throw new Error('A single payroll request supports at most ' + MAX_ROWS + ' recipients.');
    if (typeof rate !== 'number' || !Number.isSafeInteger(rate) || rate <= 0) {
      throw new Error('Rate must be a positive integer (KZT per TAZ).');
    }
    if (BigInt(rate) > MAX_SAFE) throw new Error('Rate is too large.');
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (!Array.isArray(row) || row.length < 2) throw new Error('Row ' + (i + 1) + ' is malformed.');
      var amount = row[0];
      var address = row[1];
      if (typeof amount !== 'number' || !Number.isSafeInteger(amount) || amount <= 0) {
        throw new Error('Row ' + (i + 1) + ': salary must be a positive integer in KZT.');
      }
      if (BigInt(amount) > MAX_SAFE) throw new Error('Row ' + (i + 1) + ': salary is too large.');
      if (typeof address !== 'string' || address.trim() === '') {
        throw new Error('Row ' + (i + 1) + ': a Testnet unified address is required.');
      }
    }
  }

  /**
   * Pure shared entry point.
   * rows: array of [integer amount_kzt, string testnet unified address], 1..10
   * rate: positive safe integer KZT per TAZ (illustrative manual quote)
   * returns { batch, singles, amounts, amount_zats, total_zats }
   *   amounts/amount_zats are 8-decimal strings / decimal zats strings.
   */
  function plan(rows, rate) {
    validateRows(rows, rate);
    var rateBig = BigInt(rate);
    var amounts = [];
    var amountZats = [];
    var singles = [];
    var totalZats = 0n;
    var batchQuery = [];

    for (var i = 0; i < rows.length; i++) {
      var amountKzt = BigInt(rows[i][0]);
      var address = rows[i][1].trim();
      var zats = roundHalfUp(amountKzt * ZATS_PER_TAZ, rateBig);
      var text = formatZats(zats);
      amounts.push(text);
      amountZats.push(zats.toString());
      totalZats += zats;
      singles.push('zcash:?address=' + address + '&amount=' + text);
      if (i === 0) {
        batchQuery.push('address=' + address);
        batchQuery.push('amount=' + text);
      } else {
        batchQuery.push('address.' + i + '=' + address);
        batchQuery.push('amount.' + i + '=' + text);
      }
    }

    return {
      batch: 'zcash:?' + batchQuery.join('&'),
      singles: singles,
      amounts: amounts,
      amount_zats: amountZats,
      total_zats: totalZats.toString()
    };
  }

  function snapshotRows(rows) {
    return rows.map(function (row) { return [row[0], String(row[1]).trim()]; });
  }

  function fingerprint(rows, rate) {
    return JSON.stringify({ rows: snapshotRows(rows), rate: rate });
  }

  var activeReview = null;

  function prepareReview(rows, rate) {
    var result = plan(rows, rate);
    var totalKzt = 0;
    for (var i = 0; i < rows.length; i++) totalKzt += rows[i][0];
    activeReview = Object.freeze({
      rows: Object.freeze(snapshotRows(rows).map(function (row) { return Object.freeze(row); })),
      rate: rate,
      batch: result.batch,
      singles: Object.freeze(result.singles.slice()),
      amounts: Object.freeze(result.amounts.slice()),
      amount_zats: Object.freeze(result.amount_zats.slice()),
      total_zats: result.total_zats,
      total_kzt: totalKzt,
      fingerprint: fingerprint(rows, rate)
    });
    return activeReview;
  }

  function requireUnchanged(rows, rate) {
    if (!activeReview) throw new Error('Prepare the payment review first.');
    if (fingerprint(rows, rate) !== activeReview.fingerprint) {
      throw new Error('Payroll changed after review. Review the updated values again before copying.');
    }
    return activeReview;
  }

  var review = {
    prepare: function (rows, rate) {
      return prepareReview(rows, rate);
    },
    current: function () {
      return activeReview;
    },
    clear: function () {
      activeReview = null;
    },
    /* Batch ZIP-321 URI for copying to the wallet, only while the snapshot is unchanged. */
    batchRequest: function (rows, rate) {
      return requireUnchanged(rows, rate).batch;
    },
    /*
     * Single-recipient fallback. Only valid after the user explicitly confirms
     * in the wallet that the batch was never broadcast (walletConfirmed === true).
     */
    fallbackRequest: function (rows, rate, index, walletConfirmed) {
      var frozen = requireUnchanged(rows, rate);
      if (walletConfirmed !== true) {
        throw new Error('Confirm in the wallet that the batch was never broadcast before preparing single requests.');
      }
      if (!Number.isInteger(index) || index < 0 || index >= frozen.singles.length) {
        throw new Error('Unknown recipient index for fallback request.');
      }
      return frozen.singles[index];
    },
    /* All fallback URIs, gated by the same explicit wallet confirmation. */
    fallbackRequests: function (rows, rate, walletConfirmed) {
      var frozen = requireUnchanged(rows, rate);
      if (walletConfirmed !== true) {
        throw new Error('Confirm in the wallet that the batch was never broadcast before preparing single requests.');
      }
      return frozen.singles.slice();
    }
  };

  plan.prepareReview = prepareReview;
  plan.formatZats = formatZats;
  plan.roundHalfUp = roundHalfUp;

  return {
    plan: plan,
    review: review,
    formatZats: formatZats,
    roundHalfUp: roundHalfUp,
    ZATS_PER_TAZ: ZATS_PER_TAZ,
    MAX_ROWS: MAX_ROWS
  };
});
