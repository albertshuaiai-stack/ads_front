// Match the six-decimal policy precision. Never round a capital ceiling up.
function usd(input, label, positive = false) {
  const text = String(input ?? '').trim()
  if (!/^\d{1,12}(\.\d{1,6})?$/.test(text)) throw new Error(`${label}：请填写非负金额，最多 6 位小数。`)
  const [whole, fraction = ''] = text.split('.')
  const amount = BigInt(whole + fraction.padEnd(6, '0'))
  if (positive && !amount) throw new Error(`${label}必须大于 0。`)
  return amount
}

function money(amount) {
  const digits = amount.toString().padStart(7, '0')
  return `$${digits.slice(0, -6)}.${digits.slice(-6, -4)}${digits.slice(-4).replace(/0+$/, '')}`
}

// A stress scenario: no new receipts during each offer's collection cycle.
// Other networks share the capital pool, but not BonusArrive's execution limits.
export function scalePreview(form, { offers, otherPeakUsd, advanceUsedUsd, verified }) {
  const maximum = usd(form.maxInFlightUsd, '整体最大在途资金', true)
  const otherPeak = usd(otherPeakUsd, '其他平台占用及预留')
  const platformLimit = form.advanceUsd ? usd(form.advanceUsd, '本轮最大累计垫资', true) : null
  const advanceUsed = platformLimit === null ? null : usd(advanceUsedUsd, '本轮已用累计垫资')
  const dailyLimit = form.platformDailyUsd ? usd(form.platformDailyUsd, '平台日花费', true) : null
  const blocked = new Set(form.blockedOffers.trim().split(/[\s,，]+/))
  const ids = new Set()
  let platformPeak = 0n
  let newSpend = 0n
  let daily = 0n
  let increase = 0n
  const reasons = []
  const rows = offers.map((row, i) => {
    const id = row.id.trim()
    if (!/^\d{1,64}$/.test(id)) throw new Error(`第 ${i + 1} 行：请填写数字 Offer ID。`)
    if (ids.has(id)) throw new Error(`Offer ${id} 重复，请先合并该 Offer 的所有系列。`)
    ids.add(id)
    const name = `Offer ${id}`
    if (!/^[1-9]\d{0,8}$/.test(row.days.trim())) throw new Error(`${name}：回款周期须为正整数天。`)
    const days = BigInt(row.days)
    const limit = usd(row.limit, `${name} 计划垫资`, true)
    const held = usd(row.held, `${name} 当前在途`)
    const current = usd(row.current, `${name} 现日投放`)
    const target = row.target.trim() ? usd(row.target, `${name} 拟日投放`) : current
    if (target < current) throw new Error(`${name}：不可用尚未执行的降额腾出资金。`)

    const peak = held + target * days
    const remaining = held < limit ? limit - held : 0n
    const dailyCap = remaining / days / 10000n * 10000n
    if (target > dailyCap || held >= limit) reasons.push(`${name} 可用垫资不足`)
    if (blocked.has(id) && target > 0n) reasons.push(`${name} 已列为禁投`)
    daily += target
    increase += target - current
    newSpend += target * days
    platformPeak += peak
    return { id, dailyCap: money(dailyCap), peak: money(peak) }
  })
  const total = otherPeak + platformPeak
  if (total >= maximum) reasons.push('整体在途预计触线')
  if (platformLimit !== null && advanceUsed + newSpend >= platformLimit) reasons.push('BonusArrive 累计垫资预计触线')
  if (dailyLimit !== null && daily >= dailyLimit) reasons.push('BonusArrive 日花费预计触线')
  if (!increase) reasons.push('未提出高于当前投放的目标')
  if (verified !== true) reasons.push('待核实完整资金占用、重复盈利及其他风控')
  return {
    rows, reasons, candidate: reasons.length === 0,
    total: money(total), maximum: money(maximum), increase: money(increase),
    platformPeak: money(platformPeak), daily: money(daily),
  }
}
