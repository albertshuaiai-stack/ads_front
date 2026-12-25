import { useEffect, useRef, useState } from 'react'
import { buildQueryString, requestApi } from '../../lib/adsPortal'
import { blankRules, draftJson, fields, readDraft, toForm, toRules } from './bonusRisk'
import ScalePreviewPanel from './ScalePreviewPanel'
import CapitalPlanFields from './CapitalPlanFields'
import '../AffiliatePostBackManagementSection/AffiliatePostBackManagementSection.css'
import './BonusRiskPanel.css'

const draftKey = 'bonusarrive-risk-draft-v1'

export default function BonusRiskPanel({ token, owner, local = false }) {
  const [saved, setSaved] = useState(null)
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [reload, setReload] = useState(0)
  const fileInput = useRef(null)
  const path = `/ads-sync/risk/config${buildQueryString({ adsOwner: owner || undefined })}`

  useEffect(() => {
    let active = true
    async function load() {
      setBusy(true)
      setError('')
      setMessage('')
      try {
        if (local) {
          const text = localStorage.getItem(draftKey)
          setForm(text ? readDraft(text) : blankRules)
          if (text) setMessage(text.includes('bonus-risk-v1')
            ? '已载入旧草稿。单个 Offer 日预算改为自动计算，原锁定笔数不能换算为比例，请重新填写百分比。'
            : '已载入上次保存在本浏览器的草稿。')
          return
        }
        const data = await requestApi(path, { token })
        if (!active) return
        if (!data?.owner || !data.rules || data.revision == null) throw new Error('风控接口不可用，请确认后端已更新。')
        setSaved(data)
        setForm(toForm(data.rules))
      } catch (err) {
        if (active) {
          if (local) setForm(blankRules)
          setError(err.message)
        }
      } finally {
        if (active) setBusy(false)
      }
    }
    void load()
    return () => { active = false }
  }, [local, token, path, reload])

  function change(key, value) {
    setError('')
    setMessage('')
    setForm(prev => ({ ...prev, [key]: value }))
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    setMessage('')
    try {
      if (local) {
        localStorage.setItem(draftKey, draftJson(form))
        setMessage('已保存到本浏览器。导出 JSON 后，可在管理后台导入。')
        return
      }
      const rules = toRules(form)
      if (rules.capitalPlan && !Object.hasOwn(saved.rules, 'capitalPlan')) {
        throw new Error('当前后端不支持统一限额，请更新服务并重新读取配置。')
      }
      const policyNotice = rules.capitalPlan
        ? '统一限额已选中：启用后，未配置计划、测试或资金触线及复盘 STOP 都可能触发暂停。'
        : saved.rules.capitalPlan ? '将移除统一资金计划及复盘 STOP 联动。' : ''
      if ((rules.enabled || saved.rules.enabled) && !window.confirm(
        `确认${rules.enabled ? '应用' : '关闭'} ${saved.owner} 的 BonusArrive 风控？\n${policyNotice}\n保存后后台立即使用新配置。已授权的 Ad Sync 下次运行时可能暂停广告。`
      )) return
      setBusy(true)
      const data = await requestApi(path, {
        method: 'PUT', token, body: { owner: saved.owner, revision: saved.revision, rules },
      })
      setSaved(data)
      setForm(toForm(data.rules))
      setMessage(rules.enabled ? '已启用。请先用 Ad Sync 预览，核对命中系列。' : '已保存，风控处于关闭状态。')
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function importFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    event.target.value = ''
    setBusy(true)
    setError('')
    setMessage('')
    try {
      if (file.size > 256000) throw new Error('文件过大，请选择风控配置 JSON。')
      const text = await file.text()
      setForm(readDraft(text))
      setMessage(text.includes('bonus-risk-v1')
        ? '已导入旧草稿，未保存。旧日限额和锁定笔数已移除，请重新填写禁投比例。'
        : '已导入到表单，尚未保存。请核对金额、禁投名单和开关。')
    } catch (err) {
      setError(err instanceof SyntaxError ? '无法解析 JSON，请检查文件。' : err.message)
    } finally {
      setBusy(false)
    }
  }

  function exportFile() {
    setError('')
    try {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(new Blob([draftJson(form)], { type: 'application/json' }))
      link.download = 'bonusarrive-risk.json'
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 1000)
    } catch (err) {
      setError(err.message)
    }
  }

  function input(key, label = fields[key], placeholder = '不设上限', mode = 'decimal') {
    return (
      <label key={key}>{label}
        <input inputMode={mode} value={form[key] ?? ''} placeholder={placeholder}
          onChange={e => change(key, e.target.value)} />
      </label>
    )
  }

  return (<>
    <form className="bonus-risk" onSubmit={submit}>
      <header>
        <div>
          <h3>BonusArrive 风控{local ? '草稿' : '配置'}</h3>
          <p>{local ? '仅保存在本浏览器，不连接投放账户。' : saved &&
            `Owner：${saved.owner} · 当前${saved.rules.enabled ? '已启用' : '已关闭'} · ${saved.revision ? `版本 ${saved.revision}` : '服务器默认值'}`}</p>
        </div>
        {form && <div className="risk-actions">
          <input hidden type="file" accept=".json,application/json" ref={fileInput} onChange={importFile} />
          <button className="pb-btn" type="button" disabled={busy} onClick={() => fileInput.current.click()}>导入 JSON</button>
          <button className="pb-btn" type="button" disabled={busy} onClick={exportFile}>导出 JSON</button>
        </div>}
      </header>
      {!form && busy && <p role="status">正在读取配置…</p>}
      {form && <fieldset disabled={busy}>
        <section>
          <div><h4>投放上限 · USD</h4><p>同一 Offer 共用日额度。预算超额只下调，实际花费或待确认佣金触线时临停。</p></div>
          <div className="risk-fields">
            <div className="risk-auto">单个 Offer 日预算上限<strong>自动计算 · 首单前 $10</strong></div>
            {input('platformDailyUsd')}
            {input('offerPendingUsd')}{input('platformPendingUsd')}
            <p className="risk-formula">出单后取 $10 × 毛 ROAS 与「剩余待确认额度 ÷ 毛 ROAS ÷ 距下一批确认天数」中的较低值。确认期估计 45 天，逾期仍占额度。未设单个 Offer 待确认上限时最多 $10。合计预算超限才降到最终上限的 80%。</p>
          </div>
        </section>
        <section>
          <div><h4>累计垫资 · USD</h4><p>累计广告费减去期初花费和本轮净到账。未实际收到的佣金不要抵扣。</p></div>
          <div className="risk-fields">
            {input('advanceUsd')}
            {input('settledUsd', fields.settledUsd, '0')}
            {input('openingCostUsd', fields.openingCostUsd, '0')}
            {input('zone', '日界时区（与脚本一致）', 'UTC', 'text')}
            {input('maxInFlightUsd', fields.maxInFlightUsd, '统一限额和试算必填')}
            <p className="risk-formula">整体上限覆盖共用这笔资金的所有平台。仅填写金额不会开启统一限额。</p>
          </div>
        </section>
        <CapitalPlanFields plan={form.capitalPlan} onChange={value => change('capitalPlan', value)} />
        <section>
          <div><h4>拒单与禁投</h4><p>首笔转拒即临停。窗口内至少 2 笔转拒，且比例达线才永久禁投。</p>
            <p>比例 = 新转拒单数 ÷（新转拒单数 + 剩余 Pending 单数）。</p></div>
          <div className="risk-fields">
            {input('windowHours', '滚动窗口（小时）', '正整数', 'numeric')}
            {input('lockPercent', '永久禁投比例（%）', '留空只临停')}
            {input('blockedOffers', '禁投 Offer ID', '多个 ID 用逗号隔开', 'text')}
          </div>
        </section>
        {(saved?.rules.lockAfter != null || saved?.rules.offerDailyUsd != null) &&
          <p role="alert">保存后将改用自动日额度和禁投比例。旧的固定日上限或锁定笔数将被替换，请核对后保存。</p>}
        {!local && <label className="risk-enable">
          <input type="checkbox" checked={form.enabled} onChange={e => change('enabled', e.target.checked)} />
          启用此 Owner 的风控
        </label>}
      </fieldset>}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      <footer>
        <p>{local ? '部署后，在 Ads Advisor → BonusArrive 风控中导入 JSON。'
          : '保存不直接操作 Google Ads。Ad Sync 的 APPLY_BUDGET_CAPS 控制降预算，APPLY_RISK_PAUSES 控制暂停。'}</p>
        <div className="risk-actions">
          {(!local || !form) && <button type="button" className="pb-btn" disabled={busy}
            onClick={() => setReload(n => n + 1)}>重新读取</button>}
          {form && <button type="submit" className="pb-btn pb-btn-primary" disabled={busy}>
            {local ? '保存本地草稿' : (form.enabled ? '保存并应用' : '保存为关闭状态')}
          </button>}
        </div>
      </footer>
    </form>
    {form && <ScalePreviewPanel key={saved?.owner ?? 'draft'} form={form} />}
  </>)
}
