import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

// 拆分后的 Ad Sync: 新建缺失系列 (预览只列出), 全部系列就位后停老系列
// Split Ad Sync: list missing campaigns to create in preview; pause the legacy campaign once all split campaigns exist
const panel = readFileSync(new URL('../src/components/GoogleAdsScriptPanel/GoogleAdsScriptPanel.jsx', import.meta.url), 'utf8')
const builder = panel.slice(panel.indexOf('function buildAdSyncScript('), panel.indexOf('const AD_SYNC_GOOGLE_ADS_SCRIPT'))
const script = vm.runInNewContext(builder + '\nbuildAdSyncScript("fetch", "result")')
const iterator = rows => { let i = 0; return { hasNext: () => i < rows.length, next: () => rows[i++] } }

function simulate({ children = ['EufyUSExact'], applyCreate = false, applyLegacy = false, preview = false } = {}) {
  const logs = []
  const writes = []
  const uploads = []
  const results = []
  const legacyGroups = [
    { name: 'Brand Exact', cost: 100e6, clicks: 100 },
    { name: 'Brand Product', cost: 300e6, clicks: 900 },
  ]
  const allNames = ['EufyUS', ...children]
  const campaigns = allNames.map((name, i) => {
    let stopped = false
    return {
      getName: () => name, getId: () => i + 1, isPaused: () => stopped,
      pause() { stopped = true; writes.push(name) },
      getBudget: () => ({ getAmount: () => 100, getType: () => 'DAILY', isExplicitlyShared: () => false }),
    }
  })
  const payload = (name, extra) => ({ campaignName: name, offerId: '503753', country: 'US', payload: { campaignName: name, ...extra } })
  const configs = [
    payload('EufyUS', {}),
    payload('EufyUSExact', { legacyCampaignName: 'EufyUS', adGroups: [{ name: 'Brand Exact' }] }),
    payload('EufyUSProduct', { legacyCampaignName: 'EufyUS', adGroups: [{ name: 'Brand Product' }], create: { budgetFrom: { campaignName: 'EufyUS', adGroup: 'Brand Product' } } }),
    payload('EufyUSCoupon', { legacyCampaignName: 'EufyUS', adGroups: [{ name: 'Brand Coupon' }], create: { budgetFrom: { campaignName: 'EufyUS', adGroup: 'Brand Coupon' } } }),
  ].map(c => ({ ...c, ...(children.includes(c.campaignName) || c.campaignName === 'EufyUS' ? {} : { missing: true }) }))
  const env = {
    console: { log: (...a) => logs.push(a.join(' ')), warn: (...a) => logs.push('WARN ' + a.join(' ')), error: (...a) => logs.push('ERR ' + a.join(' ')) },
    Utilities: { formatDate: () => '2026-12-24', parseDate: () => new Date('2026-12-24T01:00:00Z') },
    AdsApp: {
      getExecutionInfo: () => ({ isPreview: () => preview }),
      currentAccount: () => ({ getName: () => 'acc', getCustomerId: () => '111', getTimeZone: () => 'UTC', getCurrencyCode: () => 'USD' }),
      search: (query) => {
        if (query.includes('FROM ad_group')) {
          return iterator(legacyGroups.map(g => ({ adGroup: { name: g.name }, metrics: { costMicros: String(g.cost), clicks: g.clicks } })))
        }
        return iterator(campaigns.map(c => ({
          campaign: { id: c.getId(), name: c.getName(), status: c.isPaused() ? 'PAUSED' : 'ENABLED' },
          campaignBudget: { amountMicros: '100000000' }, segments: {}, metrics: { costMicros: '0' },
        })))
      },
      campaigns() {
        return {
          withCondition() { return this }, withIds(ids) { return this },
          get() { return iterator(campaigns.filter(c => c.getName() !== 'REMOVED')) },
        }
      },
      bulkUploads: () => ({
        newFile: (name) => ({
          name, setContent(csv) { uploads.push({ name, csv }); },
          apply() { uploads.applied = true }, preview() { uploads.previewed = true },
        }),
      }),
    },
    UrlFetchApp: {
      fetch(url, opts) {
        if (url === 'fetch') {
          return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ riskEnabled: false, pauses: [], budgets: [], campaigns: configs }) }
        }
        results.push(...JSON.parse(opts.payload).results)
        return { getResponseCode: () => 200, getContentText: () => '{}' }
      },
    },
  }
  vm.runInNewContext(script, env)
  env.APPLY_CREATE_CAMPAIGNS = applyCreate
  env.APPLY_LEGACY_PAUSE = applyLegacy
  env.syncCampaign = c => ({ campaignName: c.getName(), status: 'SKIPPED', message: 'preview: stub' })
  env.main()
  return { logs, writes, uploads, results }
}

test('preview lists missing split campaigns with budget shares and never applies', () => {
  const { logs, writes, uploads } = simulate()
  assert.match(logs.join('\n'), /EufyUSProduct would create \(paused\): budget 75 USD = legacy EufyUS 100 x share 0\.750 \(spend\)/)
  assert.match(logs.join('\n'), /EufyUSCoupon would create \(paused\): budget 0\.01 USD/)
  assert.match(logs.join('\n'), /EufyUS legacy pause waits: 1\/3 split campaigns exist/)
  assert.deepEqual(writes, [])
  assert.equal(uploads.applied, undefined)
})

test('apply creates the missing campaigns paused via bulk upload', () => {
  const { logs, uploads, writes } = simulate({ applyCreate: true })
  assert.equal(uploads.length, 1)
  assert.equal(uploads.applied, true)
  assert.match(uploads[0].csv, /^Campaign,Campaign Type,Networks,Budget,Budget type,Campaign Status/)
  assert.match(uploads[0].csv, /EufyUSProduct,Search,Google search,75,Daily,Paused/)
  assert.deepEqual(writes, [])
  assert.match(logs.join('\n'), /bulk upload applied rows=2/)
})

test('legacy campaign is paused only when every split campaign exists', () => {
  const waiting = simulate({ children: ['EufyUSExact', 'EufyUSProduct'], applyLegacy: true })
  assert.match(waiting.logs.join('\n'), /EufyUS legacy pause waits: 2\/3/)
  assert.deepEqual(waiting.writes, [])
  const ready = simulate({ children: ['EufyUSExact', 'EufyUSProduct', 'EufyUSCoupon'], applyLegacy: true })
  assert.match(ready.logs.join('\n'), /EufyUS legacy paused: legacy campaign EufyUS has all 3 split campaigns/)
  assert.deepEqual(ready.writes, ['EufyUS'])
  // 默认不暂停 / preview-by-default: nothing is paused until APPLY_LEGACY_PAUSE is turned on
  const previewOnly = simulate({ children: ['EufyUSExact', 'EufyUSProduct', 'EufyUSCoupon'] })
  assert.deepEqual(previewOnly.writes, [])
  assert.match(previewOnly.logs.join('\n'), /would pause legacy/)
})
