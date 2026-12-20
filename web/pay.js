const ZATS_PER_TAZ = 100000000n
const MAX_RECIPIENTS = 10
const MAX_ZCASH_ZATS = 21000000n * ZATS_PER_TAZ
const TESTNET_UA = /^utest1[qpzry9x8gf2tvdw0s3jn54khce6mua7l]{60,450}$/

function formatTaz(zats) {
  const fraction = String(zats % ZATS_PER_TAZ).padStart(8, '0')
  return `${zats / ZATS_PER_TAZ}.${fraction}`
}

function plan(rows, rate) {
  if (!Number.isSafeInteger(rate) || rate <= 0) {
    throw new Error('Use a positive whole-number quote.')
  }
  if (!Array.isArray(rows) || rows.length < 1 || rows.length > MAX_RECIPIENTS) {
    throw new Error('Use 1–10 recipients.')
  }

  const quote = BigInt(rate)
  const seen = new Set()
  const payments = Array.from(rows, row => {
    if (!Array.isArray(row) || row.length !== 2) {
      throw new Error('Enter one amount and Testnet address per recipient.')
    }
    const [tenge, address] = row
    if (!Number.isSafeInteger(tenge) || tenge < 1 || tenge > 1e9) {
      throw new Error('Check whole tenge amounts (1 to 1 billion).')
    }
    if (typeof address !== 'string' || address.trim() !== address || !TESTNET_UA.test(address)) {
      throw new Error('Enter Testnet unified addresses only. Check each in Zingo.')
    }
    if (seen.has(address)) {
      throw new Error('Repeated address. Review payroll.')
    }
    seen.add(address)

    const zats = (BigInt(tenge) * ZATS_PER_TAZ + quote / 2n) / quote
    if (zats < 1n) throw new Error('Amount rounds to zero.')
    if (zats > MAX_ZCASH_ZATS) throw new Error('Amount exceeds the Zcash limit.')
    return {address, zats, amount: formatTaz(zats)}
  })

  const total = payments.reduce((sum, payment) => sum + payment.zats, 0n)
  if (total > MAX_ZCASH_ZATS) throw new Error('Payroll total exceeds the Zcash limit.')

  const singles = payments.map(({address, amount}) => `zcash:${address}?amount=${amount}`)
  const batchParams = payments.map(({address, amount}, index) => {
    const suffix = index === 0 ? '' : `.${index}`
    return `address${suffix}=${address}&amount${suffix}=${amount}`
  })
  return {
    batch: payments.length === 1 ? singles[0] : `zcash:?${batchParams.join('&')}`,
    singles,
    amounts: payments.map(payment => payment.amount),
    amount_zats: payments.map(payment => String(payment.zats)),
    total_zats: String(total),
  }
}

plan.MAX_RECIPIENTS = MAX_RECIPIENTS
plan.formatZats = zats => formatTaz(BigInt(zats))

plan.matchReceipts = function matchReceipts(review, receipts) {
  if (!review || !Array.isArray(receipts) || receipts.length !== review.recipients.length) {
    throw new Error('Enter a receipt for each reviewed recipient.')
  }
  let batchTxid
  for (const [index, receipt] of receipts.entries()) {
    const label = `Recipient ${index + 1}`
    const amount = typeof receipt?.amount === 'string' && /^([0-9]{1,8})(?:\.([0-9]{1,8}))?$/.exec(receipt.amount.trim())
    if (!amount) throw new Error(`${label}: enter the received TAZ amount.`)
    const zats = BigInt(amount[1]) * ZATS_PER_TAZ + BigInt((amount[2] || '').padEnd(8, '0'))
    if (String(zats) !== review.recipients[index].amount_zats) {
      throw new Error(`${label}: the received amount differs from the reviewed payroll.`)
    }
    const txid = typeof receipt.txid === 'string' && receipt.txid.trim().toLowerCase()
    if (!txid || !/^[0-9a-f]{64}$/.test(txid)) throw new Error(`${label}: enter the full transaction ID.`)
    if (receipt.confirmed !== true) throw new Error(`${label}: check that Zingo shows at least one confirmation.`)
    if (batchTxid && batchTxid !== txid) throw new Error('The receipts refer to different transactions.')
    batchTxid = txid
  }
  return true
}

plan.prepareReview = function prepareReview(rows, rate) {
  const payment = plan(rows, rate)
  const recipients = Object.freeze(rows.map(([tenge, address], index) => Object.freeze({
    address,
    amount_kzt: tenge,
    amount_taz: payment.amounts[index],
    amount_zats: payment.amount_zats[index],
  })))

  function verifyDraft(currentRows, currentRate) {
    const unchanged = currentRate === rate &&
      Array.isArray(currentRows) &&
      currentRows.length === recipients.length &&
      recipients.every(({amount_kzt, address}, index) => {
        const row = currentRows[index]
        return Array.isArray(row) && row.length === 2 &&
          row[0] === amount_kzt && row[1] === address
      })
    if (!unchanged) throw new Error('Payroll changed. Prepare and review a new wallet request.')
  }

  return Object.freeze({
    rate,
    recipients,
    total_taz: formatTaz(BigInt(payment.total_zats)),
    total_zats: payment.total_zats,
    scheduleDraft(currentRows, currentRate, opens, closes, maxFee, now = Date.now()) {
      verifyDraft(currentRows, currentRate)
      const start = Date.parse(opens), end = Date.parse(closes)
      if (!Number.isFinite(start) || !Number.isFinite(end) || start <= now || end <= start) {
        throw new Error('Choose a future start and a closing time after it.')
      }
      if (!/^(0|[1-9]\d*)(\.\d{1,8})?$/.test(maxFee) || maxFee.length > 18) {
        throw new Error('Enter the fee cap in TAZ with up to eight decimal places.')
      }
      const [whole, fraction = ''] = maxFee.split('.')
      const fee = BigInt(whole) * ZATS_PER_TAZ + BigInt(fraction.padEnd(8, '0'))
      if (fee <= 0n || fee + BigInt(payment.total_zats) > MAX_ZCASH_ZATS) {
        throw new Error('Choose a positive fee cap within the Testnet amount limit.')
      }
      return {
        version: 1, kind: 'unsigned_payroll_draft', network: 'testnet',
        opens_at: new Date(start).toISOString(), closes_at: new Date(end).toISOString(),
        outputs: recipients.map(r => ({address: r.address, zats: r.amount_zats})),
        total_zats: payment.total_zats, max_fee_zats: String(fee),
        max_debit_taz: formatTaz(BigInt(payment.total_zats) + fee),
      }
    },
    batchRequest(currentRows, currentRate) {
      verifyDraft(currentRows, currentRate)
      return payment.batch
    },
    fallbackRequest(currentRows, currentRate, index, batchNotBroadcast) {
      verifyDraft(currentRows, currentRate)
      if (batchNotBroadcast !== true) {
        throw new Error('Verify in the wallet that the batch was never broadcast.')
      }
      if (recipients.length < 2 || !Number.isInteger(index) || index < 0 || index >= recipients.length) {
        throw new Error('Select a recipient from the batch.')
      }
      return payment.singles[index]
    },
  })
}

if (typeof module !== 'undefined') module.exports = plan
else globalThis.HushrollPay = plan
