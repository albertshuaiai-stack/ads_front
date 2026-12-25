import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// Execute the exact script copied from the panel, with no network or real Google Ads mutations.
const panel = readFileSync(new URL('../src/components/GoogleAdsScriptPanel/GoogleAdsScriptPanel.jsx', import.meta.url), 'utf8')
const builder = panel.slice(panel.indexOf('function buildAdSyncScript('), panel.indexOf('const AD_SYNC_GOOGLE_ADS_SCRIPT'))
const script = vm.runInNewContext(builder + '\nbuildAdSyncScript("fetch", "result")')
const iterator = rows => {
  let i = 0
  return { hasNext: () => i < rows.length, next: () => rows[i++] }
}

function simulate({ apply = false, preview = false, confirm = true, paused = false, count = 1, mcc = false, current = 25,
  held = true, applyBudget = false, shared = false, target = 10, currency = 'USD', sync = false, pace = {} } = {}) {
  const requests = []
  const writes = []
  const budgets = []
  const synced = []
  let selected = 0
  const accounts = mcc ? [0, 1] : [0]
  const campaigns = accounts.map(a => Array.from({ length: count }, (_, i) => {
    const name = `Offer${a}_${i}`
    let stopped = paused
    let amount = current
    return {
      getName: () => name,
      getId: () => a * 100 + i + 1,
      isPaused: () => stopped,
      pause() { writes.push(name); stopped = confirm },
      getBudget: () => ({
        getType: () => 'DAILY', isExplicitlyShared: () => shared, getAmount: () => amount,
        setAmount(value) { budgets.push(value); if (confirm) amount = value },
      }),
    }
  }))
  const env = {
    console: { log() {}, warn() {}, error: e => assert.fail(String(e)) },
    Utilities: {
      formatDate: () => '2026-12-23',
      parseDate: () => new Date('2026-12-23T01:00:00Z'),
    },
    AdsApp: {
      getExecutionInfo: () => ({ isPreview: () => preview }),
      currentAccount: () => ({
        getName: () => String(selected), getCustomerId: () => String(selected),
        getTimeZone: () => 'UTC', getCurrencyCode: () => currency,
      }),
      search: () => iterator(campaigns[selected].map(c => ({
        campaign: { id: c.getId(), name: c.getName(), status: paused ? 'PAUSED' : 'ENABLED' },
        campaignBudget: { amountMicros: String(current * 1000000) },
        segments: { date: '2026-12-23', hour: 1 }, metrics: { costMicros: '1250000' },
      }))),
      campaigns() {
        let rows = campaigns[selected]
        return {
          withCondition() { return this },
          withIds(ids) { rows = rows.filter(c => ids.includes(c.getId())); return this },
          get() { return iterator(rows) },
        }
      },
    },
    UrlFetchApp: {
      fetch(url, opts) {
        const req = JSON.parse(opts.payload)
        requests.push(req)
        const data = url === 'fetch' ? {
          riskEnabled: true,
          pauses: held ? req.campaigns.map(name => ({ campaignName: name.toLowerCase(), offerId: '5994', state: 'LOCKED', reason: 'Rejected' })) : [],
          budgets: req.risk.spend.map(row => ({ campaignName: row.name, id: row.id,
            offerId: '5994', currency, target, capUsd: 10, roas: null, ...pace })),
          // Even a stale server payload must not sync a held campaign.
          campaigns: held || sync ? req.campaigns.map(campaignName => ({ campaignName })) : [],
        } : {}
        return { getResponseCode: () => 200, getContentText: () => JSON.stringify(data) }
      },
    },
  }
  if (mcc) {
    env.MccApp = {
      accounts: () => ({ withCondition() { return this }, get: () => iterator(accounts.map(id => ({ id }))) }),
      select: account => { selected = account.id },
    }
  }
  vm.runInNewContext(script, env)
  assert.equal(env.APPLY_CHANGES, false)
  assert.equal(env.APPLY_RISK_PAUSES, false)
  assert.equal(env.APPLY_BUDGET_CAPS, false)
  env.APPLY_RISK_PAUSES = apply
  env.APPLY_BUDGET_CAPS = applyBudget
  env.syncCampaign = c => {
    synced.push(c.getName())
    return { campaignName: c.getName(), status: 'SKIPPED', message: 'preview: groups' }
  }
  env.main()
  if (held) assert.deepEqual(synced, [])
  return { requests, writes, budgets }
}

test('default dry run and native Google preview do not pause or commit', () => {
  for (const options of [{}, { apply: true, preview: true }]) {
    const { requests, writes } = simulate(options)
    assert.deepEqual(writes, [])
    assert.equal(requests[0].risk.apply, false)
    assert.equal(requests[1].preview, true)
    assert.match(requests[1].results[0].message, /would pause/)
  }
})

test('MCC aggregates spend first and pauses all held campaigns beyond sync cap', () => {
  const { requests, writes } = simulate({ apply: true, mcc: true, count: 26 })
  assert.equal(requests[0].risk.spend.length, 52)
  assert.equal(requests[0].risk.spend[0].today, 1.25)
  assert.equal(requests[0].risk.apply, true)
  assert.equal(new Set(writes).size, 52)
  assert.equal(requests.length, 3)
  assert.ok(requests.slice(1).every(r => !r.preview && r.results.every(item => item.status === 'PAUSED')))
})

test('pause must be confirmed; already paused campaigns are not written twice', () => {
  const failed = simulate({ apply: true, confirm: false })
  assert.equal(failed.requests[1].results[0].status, 'FAILED')
  const existing = simulate({ apply: true, paused: true })
  assert.deepEqual(existing.writes, [])
  assert.equal(existing.requests[1].results[0].status, 'PAUSED')
})

test('budget caps are independent, preview-safe and never raise or adjust held campaigns', () => {
  for (const flags of [{ apply: true }, { applyBudget: true, preview: true }]) {
    const { requests, budgets } = simulate({ held: false, ...flags })
    assert.equal(requests[0].risk.spend[0].budget, 25)
    assert.deepEqual(budgets, [])
    assert.equal(requests[1].preview, true)
    assert.match(requests[1].results[0].message, /would lower budget/)
  }
  for (const options of [{ held: true }, { paused: true }, { target: 25 }, { target: 26 }]) {
    assert.deepEqual(simulate({ held: false, applyBudget: true, ...options }).budgets, [])
  }
})

test('a $20 ceiling leaves $12 and $20 alone and lowers $25 to $16 with headroom', () => {
  const pace = { pendingPaceUsd: 60, paceDays: 5, remainingPendingUsd: 300, roas: 3, capUsd: 20 }
  for (const current of [12, 20, 25]) {
    const run = simulate({ held: false, current, applyBudget: true, target: current > 20 ? 16 : current, pace })
    assert.deepEqual(run.budgets, current > 20 ? [16] : [])
    assert.deepEqual(run.writes, [])
  }
})

test('unified cap receipts distinguish full-day budget, actual room and campaign currency', () => {
  const pace = { limitingRule: 'offer capital', capUsd: 8, spentTodayUsd: 1,
    remainingTodayUsd: 7, plannedBudgetUsd: 6.4, lifetimeCostUsd: 100 }
  const run = simulate({ held: false, applyBudget: true, current: 10, target: 6.4, pace })
  assert.deepEqual(run.budgets, [6.4])
  assert.match(run.requests[1].results[0].message,
    /limitingRule=offer capital spentTodayUSD=1 remainingTodayUSD=7 plannedBudgetUSD=6.4 lifetimeCostUSD=100/)
  assert.match(simulate().requests[1].results[0].message, /remainingTodayUSD=0/)
  assert.equal(simulate({ current: 0 }).requests[0].risk.spend[0].budgetMissing, true)
})

test('budget previews show the next expected decision horizon and scope without spending', () => {
  for (const platformLimited of [false, true]) {
    const pace = { platformLimited, pendingPaceUsd: 60, paceDays: 5, roas: 3, capUsd: 20 }
    const { requests, budgets } = simulate({ held: false, target: 16, pace })
    assert.deepEqual(budgets, [])
    const message = requests[1].results[0].message
    assert.ok(message.includes(`paceScope=${platformLimited ? 'platform' : 'offer'}`))
    assert.match(message, /capUSD=20 .*pendingPerDayUSD=60 limitingDays=5 USD 25 -> 16/)
  }
})

test('a failed server check fails the run instead of passing silently', () => {
  for (const code of [400, 500]) {
    const env = {
      console: { log() {}, warn() {}, error() {} },
      Utilities: { formatDate: () => '2026-12-23', parseDate: () => new Date() },
      AdsApp: {
        getExecutionInfo: () => ({ isPreview: () => false }),
        currentAccount: () => ({ getTimeZone: () => 'UTC', getCurrencyCode: () => 'USD' }),
        search: () => iterator([{ campaign: { id: 1, name: 'One', status: 'ENABLED' },
          campaignBudget: { amountMicros: '1000000' }, segments: { date: '2026-12-23', hour: 1 },
          metrics: { costMicros: '0' } }]),
      },
      UrlFetchApp: { fetch: () => ({ getResponseCode: () => code, getContentText: () => 'Incomplete spend snapshot' }) },
    }
    vm.runInNewContext(script, env)
    assert.throws(() => env.main(), /ads-sync fetch failed/)
  }
})

test('budget-only pass covers the full MCC and keeps its receipt despite ad sync previews', () => {
  const run = simulate({ held: false, applyBudget: true, mcc: true, count: 26, target: 12.3456, sync: true })
  assert.equal(run.budgets.length, 52)
  assert.ok(run.budgets.every(amount => amount === 12.34))
  assert.deepEqual(run.writes, [])
  assert.ok(run.requests.slice(1).every(req => !req.preview && req.results.every(r => r.status === 'APPLIED')))
  assert.deepEqual(simulate({ held: false, applyBudget: true, currency: 'JPY', target: 10.8 }).budgets, [10])
})

test('shared budgets are not touched and unconfirmed reductions report failure', () => {
  const shared = simulate({ held: false, applyBudget: true, shared: true })
  assert.deepEqual(shared.budgets, [])
  assert.equal(shared.requests[1].results[0].status, 'FAILED')
  const failed = simulate({ held: false, applyBudget: true, confirm: false })
  assert.equal(failed.requests[1].results[0].status, 'FAILED')
})
