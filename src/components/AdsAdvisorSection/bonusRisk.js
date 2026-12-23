export const fields = {
  platformDailyUsd: '平台日花费',
  offerPendingUsd: '单个 Offer 待确认佣金',
  platformPendingUsd: '平台待确认佣金',
  advanceUsd: '本轮最大累计垫资',
  openingCostUsd: '本轮开始前累计广告费',
  settledUsd: '本轮实际净到账',
}

export const blankRules = {
  ...Object.fromEntries(Object.keys(fields).map(key => [key, ''])),
  windowHours: '24', lockPercent: '', blockedOffers: '', zone: 'UTC', enabled: false,
}

export function toForm(rules) {
  return Object.fromEntries(Object.keys(blankRules).map(key => {
    if (key === 'enabled') return [key, rules.enabled === true]
    if (key === 'blockedOffers') return [key, (rules.blockedOffers ?? []).join(', ')]
    return [key, String(rules[key] ?? '')]
  }))
}

export function toRules(form) {
  const rules = { enabled: form.enabled === true, zone: form.zone.trim() }
  if (!rules.zone) throw new Error('请填写脚本使用的时区。')
  for (const [key, label] of Object.entries(fields)) {
    const value = form[key].trim()
    const offset = key === 'openingCostUsd' || key === 'settledUsd'
    if (!value) {
      rules[key] = offset ? '0' : null
    } else {
      if (!/^\d{1,12}(\.\d{1,6})?$/.test(value) || (!offset && Number(value) === 0)) {
        throw new Error(`${label}：请输入${offset ? '非负数' : '正数'}，最多 6 位小数。`)
      }
      rules[key] = value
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
  return rules
}

export function draftJson(form) {
  return JSON.stringify({ type: 'bonus-risk-v2', rules: { ...toRules(form), enabled: false } }, null, 2)
}

export function readDraft(text) {
  const data = JSON.parse(text)
  const legacy = data?.type === 'bonus-risk-v1'
  const rules = legacy ? { ...data.rules, lockPercent: null } : data?.rules
  if ((!legacy && data?.type !== 'bonus-risk-v2') || !rules || !Array.isArray(rules.blockedOffers)
    || Object.keys(blankRules).some(key => !Object.hasOwn(rules, key))) {
    throw new Error('请选择从本页导出的 BonusArrive 风控 JSON。')
  }
  return toForm(toRules(toForm({ ...rules, enabled: false })))
}
