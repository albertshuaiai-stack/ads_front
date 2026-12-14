import { useCallback, useEffect, useMemo, useState } from 'react'
import { buildQueryString, formatTableValue, requestApi } from '../../lib/adsPortal'

const STATUS_FILTERS = ['PROPOSED', 'APPROVED', 'APPLIED', 'SKIPPED', 'FAILED', 'REJECTED']

const TYPE_LABELS = {
  PAUSE_CAMPAIGN: 'Pause campaign',
  ADD_NEGATIVE: 'Add negative',
}

function keywordLabel(item) {
  if (!item.keywordText) {
    return '—'
  }
  return item.matchType === 'EXACT' ? `[${item.keywordText}]` : `"${item.keywordText}"`
}

// 脚本操作队列: 生成 -> 批准 -> 脚本预览/执行 -> 回写结果
// Script action queue: generate -> approve -> script preview/apply -> results
function ScriptActionsPanel({ token, owner, showOwnerFilter }) {
  const [status, setStatus] = useState('PROPOSED')
  const [data, setData] = useState(null)
  const [selected, setSelected] = useState(() => new Set())
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const query = useMemo(
    () => buildQueryString({ adsOwner: showOwnerFilter ? owner : undefined, status }),
    [owner, showOwnerFilter, status],
  )
  const ownerQuery = useMemo(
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
      setData(await requestApi(`/script-actions${query}`, { token }))
      setSelected(new Set())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    } finally {
      setLoading(false)
    }
  }, [token, query])

  useEffect(() => {
    load()
  }, [load])

  const items = useMemo(() => (Array.isArray(data?.items) ? data.items : []), [data])
  const counts = data?.counts || {}

  const generate = async () => {
    setMessage('')
    setError('')
    try {
      const response = await requestApi(`/script-actions/generate${ownerQuery}`, { method: 'POST', token })
      setMessage(`Generated ${response?.created ?? 0} new actions from today's review.`)
      setStatus('PROPOSED')
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    }
  }

  const transition = async (action) => {
    if (selected.size === 0) {
      return
    }
    setMessage('')
    setError('')
    try {
      const response = await requestApi(`/script-actions/${action}`, {
        method: 'POST',
        token,
        body: { ids: [...selected] },
      })
      setMessage(`${action === 'approve' ? 'Approved' : 'Rejected'} ${response?.changed ?? 0} actions.`)
      await load()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unknown error')
    }
  }

  const toggle = (id) => {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(id)) {
        next.delete(id)
      } else {
        next.add(id)
      }
      return next
    })
  }

  const allSelected = items.length > 0 && items.every((item) => selected.has(item.id))
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(items.map((item) => item.id)))

  return (
    <div className="pb-section">
      <div className="pb-toolbar">
        <button type="button" className="pb-btn pb-btn-primary" onClick={generate}>
          Generate from today&apos;s review
        </button>
        <button type="button" className="pb-btn" onClick={load} disabled={loading}>
          {loading ? 'Loading...' : 'Refresh'}
        </button>
        <button type="button" className="pb-btn" disabled={selected.size === 0} onClick={() => transition('approve')}>
          Approve selected ({selected.size})
        </button>
        <button type="button" className="pb-btn" disabled={selected.size === 0} onClick={() => transition('reject')}>
          Reject selected
        </button>
      </div>
      {error ? <p className="pb-status error" role="alert">{error}</p> : null}
      {message ? <p className="pb-status success">{message}</p> : null}
      <p className="pb-hint">
        STOP campaigns become pause actions; the review&apos;s negative keyword candidates become negatives
        (login/contact style words as phrase negatives, non-brand searches as exact negatives). Nothing runs until
        you approve it. Approved actions are picked up by the Google Ads script on its next run: with
        APPLY_ACTIONS = false it only previews (the Result column shows &quot;preview: would ...&quot;); switch it to
        true in the script once the previews look right. Negatives that would block one of the campaign&apos;s own
        keywords are refused by the script. Pipeline negatives imported by push_negatives.js start as APPROVED.
      </p>

      <div className="pb-cards">
        {STATUS_FILTERS.map((value) => (
          <button
            key={value}
            type="button"
            className={`pb-card adv-card ${status === value ? 'is-active' : ''}`}
            onClick={() => setStatus(value)}
          >
            <span>{value}</span>
            <strong>{formatTableValue(counts[value] ?? 0)}</strong>
          </button>
        ))}
      </div>

      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr>
              <th><input type="checkbox" checked={allSelected} onChange={toggleAll} aria-label="Select all" /></th>
              {showOwnerFilter ? <th>Owner</th> : null}
              <th>Campaign</th>
              <th>Action</th>
              <th>Keyword</th>
              <th>Source</th>
              <th>Reason</th>
              <th>Status</th>
              <th>Result</th>
              <th>Script seen</th>
            </tr>
          </thead>
          <tbody>
            {items.length === 0 ? (
              <tr><td className="pb-empty" colSpan={showOwnerFilter ? 10 : 9}>{loading ? 'Loading...' : 'No actions.'}</td></tr>
            ) : items.map((item) => (
              <tr key={item.id}>
                <td>
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => toggle(item.id)}
                    aria-label={`Select action ${item.id}`}
                  />
                </td>
                {showOwnerFilter ? <td>{item.adsOwner}</td> : null}
                <td>{formatTableValue(item.campaignName)}</td>
                <td>{TYPE_LABELS[item.actionType] || item.actionType}</td>
                <td>{keywordLabel(item)}</td>
                <td>{formatTableValue(item.source)}</td>
                <td className="adv-reason">{formatTableValue(item.reason)}</td>
                <td>{formatTableValue(item.status)}</td>
                <td>{formatTableValue(item.resultMessage)}</td>
                <td>{formatTableValue(item.lastSeenAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default ScriptActionsPanel
