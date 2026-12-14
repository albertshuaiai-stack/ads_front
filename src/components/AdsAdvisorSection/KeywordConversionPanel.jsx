import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildQueryString, formatTableValue, requestApi } from '../../lib/adsPortal'

const MATCH_LABELS = { e: 'exact', p: 'phrase', b: 'broad' }

function usd(value) {
  const number = Number(value)
  return value === null || value === undefined || !Number.isFinite(number) ? '—' : `$${number.toFixed(2)}`
}

function pct(value) {
  const number = Number(value)
  return value === null || value === undefined || !Number.isFinite(number) ? '—' : `${(number * 100).toFixed(2)}%`
}

// 关键词级转化: 只覆盖开启了 /api/click 中转的广告系列 / keyword conversions, only for campaigns using the click redirect
function KeywordConversionPanel({ token, owner, showOwnerFilter }) {
  const [days, setDays] = useState(30)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const query = useMemo(
    () => buildQueryString({ adsOwner: showOwnerFilter ? owner : undefined, days }),
    [owner, showOwnerFilter, days],
  )

  const load = useCallback(async () => {
    if (!token) {
      return
    }
    setLoading(true)
    setError('')
    try {
      setData(await requestApi(`/advisor/keywords${query}`, { token }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }, [token, query])

  useEffect(() => {
    load()
  }, [load])

  const summary = data?.summary || {}
  const rows = Array.isArray(data?.rows) ? data.rows : []

  return (
    <div className="pb-section">
      <div className="pb-toolbar">
        <label className="pb-field">
          Days
          <select value={days} onChange={(event) => setDays(Number(event.target.value))}>
            {[7, 14, 30, 60, 90].map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
        <button type="button" className="pb-btn pb-btn-primary" onClick={load} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>
      {error ? <p className="pb-status error" role="alert">{error}</p> : null}
      <p className="pb-hint">
        Only campaigns listed in the backend setting tracker.click-redirect.campaigns send clicks through
        /api/click, which records the Google Ads keyword and gclid for each click. Orders join by click id. A click id
        stays live until the next template update (about hourly), so several clicks can share one; the order is
        then split evenly between them (Orders can be fractional, Exact counts orders whose click id had a single
        click). Rejected orders are left out.
      </p>

      <div className="pb-cards">
        <div className="pb-card"><span>Clicks recorded</span><strong>{formatTableValue(summary.hits ?? 0)}</strong></div>
        <div className="pb-card"><span>Click ids</span><strong>{formatTableValue(summary.clickIds ?? 0)}</strong></div>
        <div className="pb-card"><span>Clicks per click id</span><strong>{formatTableValue(summary.avgHitsPerClickId)}</strong></div>
        <div className="pb-card"><span>Orders matched</span><strong>{formatTableValue(summary.matchedOrders ?? 0)}</strong></div>
        <div className="pb-card"><span>Matched exactly</span><strong>{formatTableValue(summary.exactOrders ?? 0)}</strong></div>
        <div className="pb-card"><span>Clicks with gclid</span><strong>{formatTableValue(summary.hitsWithGclid ?? 0)}</strong></div>
      </div>

      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Keyword</th>
              <th>Match</th>
              <th>Clicks</th>
              <th>Orders</th>
              <th>Exact</th>
              <th>Conv. rate</th>
              <th>Commission</th>
              <th>Commission / click</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="pb-empty" colSpan={9}>{loading ? 'Loading...' : 'No clicks recorded yet.'}</td></tr>
            ) : rows.map((row) => (
              <tr key={`${row.campaignName}|${row.keyword}|${row.matchType}`}>
                <td>{formatTableValue(row.campaignName)}</td>
                <td>{formatTableValue(row.keyword)}</td>
                <td>{MATCH_LABELS[row.matchType] || formatTableValue(row.matchType)}</td>
                <td>{row.hits}</td>
                <td>{formatTableValue(row.orders)}</td>
                <td>{row.exactOrders}</td>
                <td>{pct(row.conversionRate)}</td>
                <td>{usd(row.commission)}</td>
                <td>{usd(row.commissionPerHit)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default KeywordConversionPanel
