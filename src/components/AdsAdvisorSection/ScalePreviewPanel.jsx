import { useState } from 'react'
import { scalePreview } from './scalePreview'

const emptyOffer = { id: '', limit: '', held: '', days: '', current: '', target: '' }
const labels = {
  id: 'Offer ID', limit: '计划垫资', held: '当前在途', days: '回款天数', current: '当前日投', target: '拟调至日投',
}

export default function ScalePreviewPanel({ form }) {
  const [offers, setOffers] = useState([emptyOffer])
  const [other, setOther] = useState('')
  const [used, setUsed] = useState('')
  const [confirmed, setConfirmed] = useState(null)
  const [review, setReview] = useState(null)
  const result = review?.form === form ? review : null

  function reset() {
    setConfirmed(null)
    setReview(null)
  }

  function update(rows) {
    reset()
    setOffers(rows)
  }

  function preview(event) {
    event.preventDefault()
    try {
      const metrics = scalePreview(form, {
        offers, otherPeakUsd: other, advanceUsedUsd: used, verified: confirmed === form,
      })
      setReview({ form, ...metrics })
    } catch (error) {
      setReview({ form, error: error.message })
    }
  }

  return (
    <form className="bonus-risk scale-preview" onSubmit={preview}>
      <header>
        <div>
          <h3>放量预检 · 独立模拟</h3>
          <p>沿用上方资金上限和禁投名单，另填假设数据，不改执行计划。这里仅测算资金，完整限额和止损以 Ad Sync 预览为准。</p>
        </div>
        <strong>整体上限 {form.maxInFlightUsd ? `$${form.maxInFlightUsd}` : '请在上方填写'}</strong>
      </header>
      <section>
        <div><h4>资金占用</h4><p>其他平台填当前在途加本次计划预留。没有填 0，未知请留空。</p></div>
        <div className="risk-fields">
          <label>其他平台占用及预留
            <input inputMode="decimal" value={other} onChange={e => { reset(); setOther(e.target.value) }} />
          </label>
          {form.advanceUsd && <label>本轮已用累计垫资（负值填 0）
            <input inputMode="decimal" value={used} onChange={e => { reset(); setUsed(e.target.value) }} />
          </label>}
        </div>
      </section>
      <section>
        <div><h4>BonusArrive 投放计划</h4>
          <p>列齐所有在投或仍有在途的 Offer，同一 ID 合并。当前在途只扣已归属的净实收，不能扣 Pending 或 Approved。</p>
          <p>回款天数从花费算到实际到账。日投上限 =（计划垫资 − 当前在途）÷ 回款天数，向下取到分。</p>
        </div>
        <div>
          {offers.map((row, i) => (
            <fieldset key={i} className="risk-fields scale-row" aria-label={`第 ${i + 1} 个 Offer`}>
              {Object.entries(labels).map(([key, label]) => (
                <label key={key}>{label}
                  <input inputMode={key === 'days' || key === 'id' ? 'numeric' : 'decimal'}
                    placeholder={key === 'target' ? '留空维持' : ''} value={row[key]}
                    onChange={e => update(offers.map((offer, j) => j === i ? { ...offer, [key]: e.target.value } : offer))} />
                </label>
              ))}
              {offers.length > 1 && <button type="button" className="pb-btn"
                onClick={() => update(offers.filter((_, j) => j !== i))}>移除第 {i + 1} 行</button>}
            </fieldset>
          ))}
          <button type="button" className="pb-btn" onClick={() => update([...offers, emptyOffer])}>添加 Offer</button>
        </div>
      </section>
      <label className="risk-enable">
        <input type="checkbox" checked={confirmed === form}
          onChange={e => { setReview(null); setConfirmed(e.target.checked ? form : null) }} />
        已核全资金占用，拟增加的 Offer 多批实收扣全成本后仍盈利，且已通过日预算、待确认、拒单及其他风控。
      </label>
      <footer>
        <p>预计在途 = 各 Offer 的（当前在途 + 拟日投 × 回款天数）之和 + 其他平台占用及预留。</p>
        <button className="pb-btn pb-btn-primary" type="submit">测算放量空间</button>
      </footer>
      {result?.error && <p role="alert">{result.error}</p>}
      {result?.rows && <div aria-live="polite">
        <p role={result.candidate ? 'status' : 'alert'}>
          <strong>{result.candidate ? '可进入人工复核' : '暂不放量'}</strong>
          {result.reasons.length > 0 && `：${result.reasons.join('；')}`}。
        </p>
        <div className="scale-summary">
          <strong>整体预计在途 {result.total} / {result.maximum}</strong>
          <p>BonusArrive 预计在途 {result.platformPeak} · 拟日投 {result.daily}（增加 {result.increase}）</p>
          {result.rows.map(row => <p key={row.id}>Offer {row.id} · 垫资可支撑 {row.dailyCap}/天 · 预计在途 {row.peak}</p>)}
        </div>
      </div>}
    </form>
  )
}
