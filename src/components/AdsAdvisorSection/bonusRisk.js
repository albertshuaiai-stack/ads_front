export const fields = {
  platformDailyUsd: '平台日花费',
  offerPendingUsd: '单个 Offer 待确认佣金',
  platformPendingUsd: '平台待确认佣金',
  advanceUsd: '本轮最大累计垫资',
  maxInFlightUsd: '整体最大在途资金',
  openingCostUsd: '本轮开始前累计广告费',
  settledUsd: '本轮实际净到账',
}

export const blankRules = {
  ...Object.fromEntries(Object.keys(fields).map(key => [key, ''])),
  windowHours: '24', lockPercent: '', blockedOffers: '', zone: 'UTC', enabled: false,
  capitalPlan: null,
}

export const emptyPlanRow = { offerId: '', limitUsd: '', days: '', recoveredUsd: '', testCapUsd: '', proven: false }

function planToForm(plan) {
  if (plan == null) return null
  if (!Array.isArray(plan.offers)) throw new Error('统一限额缺少 Offer 明细。')
  return {
    otherReserveUsd: String(plan.otherReserveUsd ?? ''),
    offers: plan.offers.map(row => Object.fromEntries(Object.keys(emptyPlanRow).map(key =>
      [key, key === 'proven' ? row[key] === true : String(row[key] ?? '')]))),
  }
}

function money(value, label, positive) {
  const text = String(value ?? '').trim()
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text) || (positive && Number(text) === 0)) {
    throw new Error(`${label}：请输入${positive ? '正数' : '非负数'}，最多 6 位小数。`)
  }
  return text
}

function planToRules(plan, pool) {
  if (plan == null) return null
  if (!pool) throw new Error('统一限额需要填写整体最大在途资金。')
  if (!plan.offers.length || plan.offers.length > 500) throw new Error('请配置 1～500 个 Offer。')
  const ids = new Set()
  return {
    otherReserveUsd: money(plan.otherReserveUsd, '其他平台占用及预留', false),
    offers: plan.offers.map((row, index) => {
      const offerId = row.offerId.trim()
      if (!/^\d{1,64}$/.test(offerId)) throw new Error(`第 ${index + 1} 行：请填写数字 Offer ID。`)
      if (ids.has(offerId)) throw new Error(`Offer ${offerId} 重复，请合并。`)
      ids.add(offerId)
      if (!/^[1-9]\d{0,8}$/.test(row.days.trim())) throw new Error(`Offer ${offerId}：回款天数须为正整数。`)
      return {
        offerId, days: Number(row.days), proven: row.proven === true,
        limitUsd: money(row.limitUsd, `Offer ${offerId} 计划垫资`, true),
        recoveredUsd: money(row.recoveredUsd, `Offer ${offerId} 已收回本金`, false),
        testCapUsd: row.proven === true ? null : money(row.testCapUsd, `Offer ${offerId} 累计测试上限`, true),
      }
    }),
  }
}

export function toForm(rules) {
  return Object.fromEntries(Object.keys(blankRules).map(key => {
    if (key === 'capitalPlan') return [key, planToForm(rules.capitalPlan)]
    if (key === 'enabled') return [key, rules.enabled === true]
    if (key === 'blockedOffers') return [key, (rules.blockedOffers ?? []).join(', ')]
    return [key, String(rules[key] ?? '')]
  }))
}

export function toRules(form) {
  const rules = { enabled: form.enabled === true, zone: form.zone.trim() }
  if (!rules.zone) throw new Error('请填写脚本使用的时区。')
  for (const [key, label] of Object.entries(fields)) {
    const value = (form[key] ?? '').trim()
    const offset = key === 'openingCostUsd' || key === 'settledUsd'
    if (!value) {
      rules[key] = offset ? '0' : null
    } else {
      rules[key] = money(value, label, !offset)
    }
  }
  const hours = form.windowHours.trim()
  if (!/^\d+$/.test(hours) || Number(hours) < 1 || Number(hours) > 2147483647) {
    throw new Error('拒单窗口须为正整数小时。')
  }
  rules.windowHours = Number(hours)
  const percent = (form.lockPercent ?? '').trim().replace(/[%％]$/, '')
  if (percent && (!/^\d{1,3}(\.\d{1,2})?$/.test(percent) || Number(percent) <= 0 || Number(percent) > 100)) {
    throw new Error('永久禁投比例须在 0.01% 到 100% 之间，最多两位小数。')
  }
  rules.lockPercent = percent ? Number(percent) : null
  rules.blockedOffers = [...new Set(form.blockedOffers.split(/[\s,，]+/).filter(Boolean))]
  if (rules.blockedOffers.length > 500 || rules.blockedOffers.some(id => !/^\d{1,64}$/.test(id))) {
    throw new Error('请填写数字 Offer ID，用逗号或空格隔开，最多 500 个。')
  }
  rules.capitalPlan = planToRules(form.capitalPlan, rules.maxInFlightUsd)
  return rules
}

export function draftJson(form) {
  return JSON.stringify({ type: 'bonus-risk-v4', rules: { ...toRules(form), enabled: false } }, null, 2)
}

export function readDraft(text) {
  const data = JSON.parse(text)
  const rules = data?.rules && { ...data.rules }
  if (rules && data.type === 'bonus-risk-v1') rules.lockPercent = null
  if (rules && ['bonus-risk-v1', 'bonus-risk-v2'].includes(data.type)) rules.maxInFlightUsd = null
  if (rules && data.type !== 'bonus-risk-v4') rules.capitalPlan = null
  if (!['bonus-risk-v1', 'bonus-risk-v2', 'bonus-risk-v3', 'bonus-risk-v4'].includes(data?.type) || !rules || !Array.isArray(rules.blockedOffers)
    || Object.keys(blankRules).some(key => !Object.hasOwn(rules, key))) {
    throw new Error('请选择从本页导出的 BonusArrive 风控 JSON。')
  }
  return toForm(toRules(toForm({ ...rules, enabled: false })))
}
