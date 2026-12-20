const assert = require('node:assert/strict')
const plan = require('./web/pay.js')

// Offline format fixtures only. Use wallet-generated addresses for a transfer.
const address = character => 'utest1' + character.repeat(90)
const [first, second, third] = ['a', 'c', 'd'].map(address)

const batch = plan([[1, first], [2, second]], 3)
assert.equal(batch.batch, `zcash:?address=${first}&amount=0.33333333&address.1=${second}&amount.1=0.66666667`)
assert.deepEqual(batch.singles, [
  `zcash:${first}?amount=0.33333333`,
  `zcash:${second}?amount=0.66666667`,
])
assert.deepEqual(batch.amount_zats, ['33333333', '66666667'])
assert.equal(batch.total_zats, '100000000')

const demo = plan([[400000, first], [350000, second], [300000, third]], 300000)
assert.deepEqual(demo.amounts, ['1.33333333', '1.16666667', '1.00000000'])
assert.equal(demo.total_zats, '350000000')

const tie = plan([[1, first], [1, second]], 200000000)
assert.deepEqual(tie.amount_zats, ['1', '1'])
assert.equal(tie.total_zats, '2')
assert.equal(plan([[1, first]], 1000).batch, `zcash:${first}?amount=0.00100000`)
assert.equal(plan([[21000000, first]], 1).total_zats, '2100000000000000')
const ten = plan([...('acdefghjkl')].map(letter => [1, address(letter)]), 1)
assert.match(ten.batch, /&address\.9=utest1[ql]+&amount\.9=1\.00000000$/)

for (const rows of [null, [], Array(1), Array(11), [[1]], [[1, 42]], [[1, [first]]],
  [[0, first]], [[-1, first]], [[1.5, first]], [[3, first], [1, first]],
  [[1, first.replace('utest1', 'u1')]], [[1, first + '\n']], [[1, first + '&amount.1=9']]]) {
  assert.throws(() => plan(rows, 3))
}
for (const rate of [0, -1, 1.5, NaN, Infinity, '3', Number.MAX_SAFE_INTEGER + 1]) {
  assert.throws(() => plan([[1, first]], rate), /whole-number quote/)
}

assert.throws(() => plan([[1, first]], 200000001), /rounds to zero/)
assert.throws(() => plan([[21000001, first]], 1), /Amount exceeds/)
assert.throws(() => plan([[21000000, first], [1, second]], 1), /Payroll total exceeds/)

const demoRows = [[300, first], [600, second]]
const review = plan.prepareReview(demoRows, 300000)
const windowArgs = ['2030-01-01T12:00:00Z', '2030-01-01T12:10:00Z']
const draft = review.scheduleDraft(demoRows, 300000, ...windowArgs, '0.00005', 0)
assert.equal(draft.max_debit_taz, '0.00305000')
assert.equal(draft.max_fee_zats, '5000')
assert.equal(draft.outputs.length, 2)
for (const fee of ['0', '-1', 'NaN', '0.000000001']) {
  assert.throws(() => review.scheduleDraft(demoRows, 300000, ...windowArgs, fee, 0))
}
assert.throws(() => review.scheduleDraft(demoRows, 300000, ...windowArgs, '0.01', Date.parse(windowArgs[0])))
assert.throws(() => review.scheduleDraft(demoRows, 300001, ...windowArgs, '0.01', 0))
assert.equal(review.total_taz, '0.00300000')
assert.equal(review.total_zats, '300000')
assert.deepEqual(review.recipients.map(({amount_taz}) => amount_taz), ['0.00100000', '0.00200000'])
assert.ok(Object.isFrozen(review))
assert.ok(Object.isFrozen(review.recipients))
assert.ok(review.recipients.every(Object.isFrozen))
assert.equal(review.batchRequest(demoRows, 300000), plan(demoRows, 300000).batch)
assert.equal(review.fallbackRequest(demoRows, 300000, 1, true), `zcash:${second}?amount=0.00200000`)
for (const status of [undefined, false, 'unknown', 'true']) {
  assert.throws(() => review.fallbackRequest(demoRows, 300000, 1, status), /never broadcast/)
}
for (const index of [-1, 0.5, 2, '0']) {
  assert.throws(() => review.fallbackRequest(demoRows, 300000, index, true), /Select a recipient/)
}
const singleReview = plan.prepareReview([[300, first]], 300000)
assert.throws(() => singleReview.fallbackRequest([[300, first]], 300000, 0, true), /Select a recipient/)
assert.throws(() => review.batchRequest(demoRows, 300001), /Payroll changed/)
for (const rows of [
  [[300, first], [600, third]],
  [[600, second], [300, first]],
  [[300, first]],
  Array(2),
]) {
  assert.throws(() => review.batchRequest(rows, 300000), /Payroll changed/)
}
demoRows[0][0] = 301
assert.equal(review.recipients[0].amount_kzt, 300)
assert.throws(() => review.batchRequest(demoRows, 300000), /Payroll changed/)
assert.throws(() => review.fallbackRequest(demoRows, 300000, 1, true), /Payroll changed/)

console.log('Offline ZIP-321, exact rounding, totals and validation checks passed.')
