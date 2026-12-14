import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildQueryString, formatTableValue, requestApi } from '../../lib/adsPortal'

function usd(value) {
  const number = Number(value)
  return value === null || value === undefined || !Number.isFinite(number) ? '—' : `$${number.toFixed(2)}`
}

function pct(value) {
  const number = Number(value)
  return value === null || value === undefined || !Number.isFinite(number) ? '—' : `${(number * 100).toFixed(1)}%`
}

const FORECAST_LABELS = [
  ['overdue', 'Past expected payout, still pending'],
  ['next30', 'Next 30 days'],
  ['next31to60', 'In 31-60 days'],
  ['next61to90', 'In 61-90 days'],
  ['later', 'Later'],
  ['noOrderDate', 'No order date'],
]

// 订单确认率与现金流 / order approval rate and cash flow
function ApprovalPanel({ token, owner, showOwnerFilter }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const query = useMemo(
    () => buildQueryString({ adsOwner: showOwnerFilter ? owner : undefined }),
    [owner, showOwnerFilter],
  )

  const load = useCallback(async () => {
    if (!token) {
      return
    }
    setLoading(true)
    setError('')
    try {
      setData(await requestApi(`/advisor/approval${query}`, { token }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }, [token, query])

  useEffect(() => {
    load()
  }, [load])

  const totals = data?.totals || {}
  const cash = data?.cashFlow || {}
  const forecast = cash.forecast || {}
  const offers = Array.isArray(data?.offers) ? data.offers : []
  const aging = Array.isArray(data?.pendingAging) ? data.pendingAging : []

  return (
    <div className="pb-section">
      <div className="pb-toolbar">
        <button type="button" className="pb-btn pb-btn-primary" onClick={load} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>
      </div>
      {error ? <p className="pb-status error" role="alert">{error}</p> : null}
      <p className="pb-hint">
        Approval rate = approved ÷ (approved + rejected) by order count. An offer uses its own rate once it has at
        least {formatTableValue(data?.minDecidedForObservedRate ?? 5)} decided orders, otherwise the default
        {' '}{pct(data?.defaultApprovalRate ?? 0.7)}. Expected payout date = order date + {formatTableValue(cash.payoutDays ?? 75)} days
        (validation + network payment). Net position = approved + expected from pending − lifetime spend.
        Money is in USD.
      </p>

      <div className="pb-cards">
        <div className="pb-card"><span>Orders a / p / r</span><strong>{totals.approved ?? 0} / {totals.pending ?? 0} / {totals.rejected ?? 0}</strong></div>
        <div className="pb-card"><span>Observed approval rate</span><strong>{pct(totals.observedApprovalRate)}</strong></div>
        <div className="pb-card"><span>Approved commission</span><strong>{usd(cash.approvedCommission)}</strong></div>
        <div className="pb-card"><span>Pending commission</span><strong>{usd(cash.pendingCommission)}</strong></div>
        <div className="pb-card"><span>Expected from pending</span><strong>{usd(cash.expectedFromPending)}</strong></div>
        <div className="pb-card"><span>Lifetime spend</span><strong>{usd(cash.lifetimeSpendUsd)}</strong></div>
        <div className="pb-card"><span>Spend last 30 days</span><strong>{usd(cash.spendLast30Usd)}</strong></div>
        <div className="pb-card"><span>Cash outstanding (spend − approved)</span><strong>{usd(cash.cashOutstandingUsd)}</strong></div>
        <div className="pb-card"><span>Net position</span><strong>{usd(cash.netPositionUsd)}</strong></div>
      </div>

      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr><th>Expected payout of pending commission</th><th>Amount (after approval rate)</th></tr>
          </thead>
          <tbody>
            {FORECAST_LABELS.map(([key, label]) => (
              <tr key={key}><td>{label}</td><td>{usd(forecast[key])}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr><th>Pending order age</th><th>Orders</th><th>Commission</th></tr>
          </thead>
          <tbody>
            {aging.map((row) => (
              <tr key={row.label}><td>{row.label}</td><td>{row.orders}</td><td>{usd(row.commission)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Platform</th>
              <th>Orders a/p/r</th>
              <th>Approved $</th>
              <th>Pending $</th>
              <th>Rejected $</th>
              <th>Observed rate</th>
              <th>Rate used</th>
              <th>Expected from pending</th>
              <th>Oldest pending</th>
            </tr>
          </thead>
          <tbody>
            {offers.length === 0 ? (
              <tr><td className="pb-empty" colSpan={10}>{loading ? 'Loading...' : 'No orders yet.'}</td></tr>
            ) : offers.map((row) => (
              <tr key={row.campaignName}>
                <td>{formatTableValue(row.campaignName)}</td>
                <td>{formatTableValue(row.platformName)}</td>
                <td>{row.approved}/{row.pending}/{row.rejected}</td>
                <td>{usd(row.approvedCommission)}</td>
                <td>{usd(row.pendingCommission)}</td>
                <td>{usd(row.rejectedCommission)}</td>
                <td>{pct(row.observedApprovalRate)}</td>
                <td>{pct(row.approvalRateUsed)} <small>({row.rateSource === 'OBSERVED' ? 'own' : 'default'})</small></td>
                <td>{usd(row.expectedFromPending)}</td>
                <td>{formatTableValue(row.oldestPendingDate)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default ApprovalPanel
