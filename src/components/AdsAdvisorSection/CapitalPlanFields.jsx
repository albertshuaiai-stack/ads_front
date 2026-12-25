import { emptyPlanRow } from './bonusRisk'

export default function CapitalPlanFields({ plan, onChange }) {
  function update(offers) {
    onChange({ ...plan, offers })
  }

  function field(row, index, key, title, mode = 'decimal') {
    return (
      <label>{title}
        <input inputMode={mode} value={row[key]}
          onChange={e => update(plan.offers.map((item, i) => i === index ? { ...item, [key]: e.target.value } : item))} />
      </label>
    )
  }

  return (
    <section className="capital-plan">
      <div>
        <h4>统一投放上限 · USD</h4>
        <p>按 Offer 汇总所有系列。取原日额度、测试余额、垫资能力和共享资金分配中的最低值。只降不升。</p>
        {plan && <>
          <p>在途 = 累计广告费 − 已收回本金。只填逐批核实的本金，不含利润、Pending 或未到账的批准佣金。没有回款填 0。</p>
          <p>用实际到账周期，不用 45 天确认期。测试上限按历史累计花费判断，首单和跨日都不重置。</p>
        </>}
      </div>
      <div>
        <label className="risk-enable">
          <input type="checkbox" checked={plan != null}
            onChange={e => onChange(e.target.checked ? { otherReserveUsd: '', offers: [emptyPlanRow] } : null)} />
          将资金限额和系列止损（Advisor STOP）纳入 Ad Sync
        </label>
        {plan ? <>
          <p className="capital-warning">启用后，缺计划的在投 Offer 会临停，未列出的历史成本全额占用资金。请列齐所有 Offer，先预览再授权执行。</p>
          <div className="risk-fields">
            <label>其他平台占用及预留
              <input inputMode="decimal" placeholder="无占用填 0" value={plan.otherReserveUsd}
                onChange={e => onChange({ ...plan, otherReserveUsd: e.target.value })} />
            </label>
          </div>
          {plan.offers.map((row, index) => (
            <fieldset key={index} className="capital-offer">
              <div className="risk-actions">
                <strong>Offer {index + 1} · {row.proven ? '已验证' : '测试期'}</strong>
                {plan.offers.length > 1 && <button type="button" className="pb-btn"
                  onClick={() => update(plan.offers.filter((_, i) => i !== index))}>移除第 {index + 1} 行</button>}
              </div>
              <div className="risk-fields">
                {field(row, index, 'offerId', 'Offer ID', 'numeric')}
                {field(row, index, 'limitUsd', '计划垫资')}
                {field(row, index, 'recoveredUsd', '累计已收回本金')}
                {field(row, index, 'days', '回款天数', 'numeric')}
                {!row.proven && field(row, index, 'testCapUsd', '累计测试上限（含历史花费）')}
              </div>
              <label className="risk-enable">
                <input type="checkbox" checked={row.proven}
                  onChange={e => update(plan.offers.map((item, i) => i === index ? { ...item, proven: e.target.checked } : item))} />
                已核实多批净实收扣全成本后仍盈利，解除该 Offer 的测试上限
              </label>
            </fieldset>
          ))}
          <button type="button" className="pb-btn" disabled={plan.offers.length >= 500}
            onClick={() => update([...plan.offers, emptyPlanRow])}>添加资金计划</button>
        </> : <p>未勾选时沿用原风控，整体最大在途资金只用于下方试算。取消勾选并保存会移除已填的资金计划。</p>}
      </div>
    </section>
  )
}
