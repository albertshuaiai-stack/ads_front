import test from 'node:test'
import assert from 'node:assert/strict'
import { blankRules } from '../src/components/AdsAdvisorSection/bonusRisk.js'
import { scalePreview } from '../src/components/AdsAdvisorSection/scalePreview.js'

const form = { ...blankRules, maxInFlightUsd: '500' }
const a = { id: '11', limit: '300', held: '60', days: '30', current: '5', target: '8' }
const b = { id: '22', limit: '200', held: '30', days: '20', current: '4', target: '6' }
const plan = { offers: [a, b], otherPeakUsd: '50', verified: true }

test('two feasible increases together exhaust the pool; exact contact blocks', () => {
  for (const row of [a, b]) {
    assert.equal(scalePreview(form, { ...plan, offers: [row] }).candidate, true)
  }
  const result = scalePreview(form, plan)
  assert.deepEqual(result.rows[0], { id: '11', dailyCap: '$8.00', peak: '$300.00' })
  assert.equal(result.total, '$500.00')
  assert.equal(result.increase, '$5.00')
  assert.deepEqual(result.reasons, ['整体在途预计触线'])
  assert.equal(result.candidate, false)
  assert.equal(scalePreview(form, { ...plan, otherPeakUsd: '49.999999' }).candidate, true)
  assert.equal(scalePreview(form, { ...plan, otherPeakUsd: '50.000001' }).candidate, false)
})

test('maintained offers reserve capital; no credit for a hypothetical decrease or future receipts', () => {
  const steady = { ...b, target: '' }
  const result = scalePreview({ ...form, settledUsd: '2000' }, { ...plan, offers: [a, steady] })
  assert.equal(result.total, '$460.00')
  assert.equal(result.candidate, true)
  assert.equal(scalePreview(form, { ...plan, offers: [steady] }).candidate, false)
  assert.throws(() => scalePreview(form, { ...plan, offers: [a, { ...b, target: '3' }] }), /降额/)
})

test('a slower collection cycle, existing exposure and cent rounding constrain each offer', () => {
  for (const change of [{ days: '31' }, { held: '60.000001' }, { target: '8.01' }, { held: '300' }]) {
    const result = scalePreview(form, { ...plan, offers: [{ ...a, ...change }] })
    assert.match(result.reasons[0], /可用垫资不足/)
  }
  const capped = scalePreview(form, { ...plan, offers: [{ ...a, limit: '299.999999' }] })
  assert.equal(capped.rows[0].dailyCap, '$7.99')
})

test('profit, risk confirmation, blocklist and platform limits are independent gates', () => {
  const single = { ...plan, offers: [a] }
  assert.equal(scalePreview(form, { ...single, verified: false }).candidate, false)
  assert.equal(scalePreview({ ...form, blockedOffers: '1，11' }, single).candidate, false)
  assert.equal(scalePreview({ ...form, platformDailyUsd: '8' }, single).candidate, false)
  const limits = { ...form, advanceUsd: '350' }
  assert.throws(() => scalePreview(limits, single), /已用累计垫资/)
  assert.equal(scalePreview(limits, { ...single, advanceUsedUsd: '110' }).candidate, false)
  assert.equal(scalePreview(limits, { ...single, advanceUsedUsd: '109.99' }).candidate, true)
})

test('missing data, invalid days, duplicate offers and invalid amounts cannot produce clearance', () => {
  assert.throws(() => scalePreview(blankRules, plan), /最大在途/)
  assert.throws(() => scalePreview(form, { ...plan, otherPeakUsd: '' }), /其他平台/)
  assert.throws(() => scalePreview(form, { ...plan, offers: [a, a] }), /重复/)
  for (const invalid of [{ days: '0' }, { days: '3.5' }, { held: '' }, { current: '-1' },
    { limit: '0' }, { target: '5.0000001' }, { target: '1e2' }, { id: '' }]) {
    assert.throws(() => scalePreview(form, { ...plan, offers: [{ ...a, ...invalid }] }))
  }
})
