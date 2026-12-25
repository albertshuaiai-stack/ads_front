import test from 'node:test'
import assert from 'node:assert/strict'
import { blankRules, draftJson, readDraft, toForm, toRules } from '../src/components/AdsAdvisorSection/bonusRisk.js'

test('empty limits are not zero; drafts never enable enforcement', () => {
  const rules = toRules(blankRules)
  assert.equal(rules.platformDailyUsd, null)
  assert.equal(rules.advanceUsd, null)
  assert.equal(rules.maxInFlightUsd, null)
  assert.equal(rules.lockPercent, null)
  assert.equal('offerDailyUsd' in rules, false)
  assert.equal(rules.settledUsd, '0')
  const text = draftJson({ ...blankRules, enabled: true, platformDailyUsd: '12.50', blockedOffers: '5994，77 5994' })
  const draft = readDraft(text.replace('"enabled": false', '"enabled": true'))
  assert.equal(draft.enabled, false)
  assert.equal(draft.platformDailyUsd, '12.50')
  assert.equal(draft.blockedOffers, '5994, 77')
  assert.equal(JSON.parse(text).rules.enabled, false)
})

test('round trip of API values keeps pending, spend, offsets and rolling limits distinct', () => {
  const api = { ...toRules(blankRules), enabled: true, windowHours: 48, lockPercent: 33.33,
    platformDailyUsd: 10, offerPendingUsd: 7, platformPendingUsd: 21,
    advanceUsd: 56, maxInFlightUsd: 110, openingCostUsd: 101.25, settledUsd: 6 }
  const saved = toRules(toForm(api))
  for (const key of Object.keys(api)) {
    if (key.endsWith('Usd')) assert.equal(saved[key], String(api[key]))
    else assert.deepEqual(saved[key], api[key])
  }
})

test('old drafts have no pool limit; new drafts keep it separate from cumulative advances', () => {
  const rules = toRules({ ...blankRules, advanceUsd: '70' })
  delete rules.maxInFlightUsd
  const legacy = readDraft(JSON.stringify({ type: 'bonus-risk-v2', rules }))
  assert.equal(legacy.maxInFlightUsd, '')
  const draft = readDraft(draftJson({ ...legacy, maxInFlightUsd: '100.25' }))
  assert.equal(draft.maxInFlightUsd, '100.25')
  assert.equal(draft.advanceUsd, '70')
  assert.throws(() => toRules({ ...legacy, maxInFlightUsd: '0' }))
})

test('invalid limits, partial imports and wildcard exclusions fail before save', () => {
  for (const invalid of [{ platformDailyUsd: '0' }, { offerPendingUsd: '-1' }, { advanceUsd: '0.0000001' },
    { settledUsd: '-0.01' }, { lockPercent: '0' }, { lockPercent: '100.01' },
    { lockPercent: '1.111' }, { windowHours: '1.5' }, { blockedOffers: '*' }]) {
    assert.throws(() => toRules({ ...blankRules, ...invalid }))
  }
  assert.throws(() => readDraft('{"type":"bonus-risk-v1","rules":{"blockedOffers":[]}}'))
})

test('legacy counts never become percentages; a new draft accepts 0.01 to 100 percent', () => {
  const rules = { ...toRules(blankRules), lockAfter: 5, offerDailyUsd: '30', offerPendingUsd: '100' }
  delete rules.lockPercent
  const form = readDraft(JSON.stringify({ type: 'bonus-risk-v1', rules }))
  assert.equal(form.lockPercent, '')
  assert.equal(form.offerPendingUsd, '100')
  assert.equal('offerDailyUsd' in form, false)
  assert.equal(toRules({ ...form, lockPercent: '0.01%' }).lockPercent, 0.01)
  assert.equal(toRules({ ...form, lockPercent: '100' }).lockPercent, 100)
})

const trial = { offerId: '111', days: '60', limitUsd: '300', testCapUsd: '12', recoveredUsd: '0', proven: false }
const planned = { ...blankRules, maxInFlightUsd: '500', enabled: true,
  capitalPlan: { otherReserveUsd: '20', offers: [trial] } }

test('unified mode requires an explicit plan; imported v3/v4 drafts never authorize execution', () => {
  const saved = toRules(planned)
  assert.equal(saved.capitalPlan.offers[0].days, 60)
  assert.deepEqual(toForm(saved), { ...planned, settledUsd: '0', openingCostUsd: '0' })
  const old = readDraft(JSON.stringify({ type: 'bonus-risk-v3', rules: saved }))
  assert.equal(old.enabled, false)
  assert.equal(old.capitalPlan, null)
  assert.equal(old.maxInFlightUsd, '500')
  const current = readDraft(draftJson(planned))
  assert.equal(current.enabled, false)
  assert.deepEqual(current.capitalPlan, planned.capitalPlan)
})

test('test-stage limits cannot be skipped by empty amounts, duplicate IDs or an invalid cycle', () => {
  const withOffers = (...offers) => toRules({ ...planned, capitalPlan: { otherReserveUsd: '0', offers } })
  for (const bad of [{ offerId: '' }, { limitUsd: '0' }, { testCapUsd: '' },
    { recoveredUsd: '-1' }, { days: '0' }, { days: '3.5' }]) {
    assert.throws(() => withOffers({ ...trial, ...bad }))
  }
  assert.throws(() => withOffers(trial, trial), /重复/)
  assert.throws(() => toRules({ ...planned, maxInFlightUsd: '' }), /最大在途/)
  assert.throws(() => toRules({ ...planned, capitalPlan: { ...planned.capitalPlan, otherReserveUsd: '' } }))
  assert.equal(withOffers({ ...trial, proven: true }).capitalPlan.offers[0].testCapUsd, null)
})
