import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import PaginationControls from '../PaginationControls/PaginationControls'
import { formatTableValue } from '../../lib/adsPortal'
import { formatDateTimeDisplayValueWithDashedDate } from '../../utils/formatters'
import './AffiliatePostBackManagementSection.css'

const TABS = [
  { id: 'click', label: 'Click' },
  { id: 'postback', label: 'Conversions' },
  { id: 'import', label: 'Historical Import' },
]

const IMPORT_PLATFORMS = ['BonusArrive', 'Yeahpromos', 'Partnerboost', 'Mylead']

function formatPercent(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  const number = Number(value)
  return Number.isFinite(number) ? `${(number * 100).toFixed(2)}%` : '—'
}

function asNumber(value) {
  const number = Number(value)
  return Number.isFinite(number) ? number : 0
}

function formatMoney(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  const number = Number(value)
  return Number.isFinite(number) ? number.toFixed(2) : '—'
}

// ROAS = 佣金 / 花费, 大于 1 即回本 / commission divided by cost, above 1 means profitable
function formatRoas(value) {
  if (value === null || value === undefined || value === '') {
    return '—'
  }
  const number = Number(value)
  return Number.isFinite(number) ? `${number.toFixed(2)}x` : '—'
}

function formatCost(amount, currency) {
  if (amount === null || amount === undefined || amount === '') {
    return '—'
  }
  return `${formatMoney(amount)} ${currency || 'USD'}`
}

// 各状态订单数, 如 "pending 10 · approved 5" / order count per status
function formatStatusCounts(counts) {
  if (!counts || typeof counts !== 'object') {
    return ''
  }
  return Object.entries(counts)
    .filter(([, count]) => asNumber(count) > 0)
    .map(([status, count]) => `${status} ${count}`)
    .join(' · ')
}

const CLICK_TIME_SOURCE_LABELS = {
  LINK_ACTIVATED: 'estimated from the time the click ID link went live',
  LINK_CREATED: 'estimated from the click ID link creation time (go-live was not recorded yet; the link went live shortly after)',
}

// 平台没回传点击时间时显示后端估算值, 前缀 ≈, 悬停看区间 / show the backend estimate prefixed with ≈ when the network sends none
function renderClickTime(item) {
  if (item.clickTimeSource === 'NETWORK_ORDER_TIME') {
    return (
      <span className="pb-estimated" title="The network click time equals the order time, so it is not a real click time. There is no click ID link to estimate from.">
        ? {formatDateTimeDisplayValueWithDashedDate(item.clickTime)}
      </span>
    )
  }
  if (item.clickTimeSource === 'NETWORK' || !item.estimatedClickTime) {
    return formatDateTimeDisplayValueWithDashedDate(item.clickTime)
  }
  const from = formatDateTimeDisplayValueWithDashedDate(item.clickTimeFrom)
  const to = item.clickTimeTo ? formatDateTimeDisplayValueWithDashedDate(item.clickTimeTo) : 'unknown'
  const reason = item.networkClickTimeIgnored
    ? `Network click time (${formatDateTimeDisplayValueWithDashedDate(item.clickTime)}) equals the order time, so it was ignored`
    : 'Network sent no click time'
  const title = `${reason}; ${CLICK_TIME_SOURCE_LABELS[item.clickTimeSource] || 'estimated'}. `
    + `The click happened between ${from} and ${to} (link went live → click report showed it used up).`
  return (
    <span className="pb-estimated" title={title}>
      ≈ {formatDateTimeDisplayValueWithDashedDate(item.estimatedClickTime)}
    </span>
  )
}

// offer 唯一键: 有商家ID用ID, 否则用名称, 与后端分组规则一致 / offer key: shop id, else name (matches backend grouping)
function offerKey(offer) {
  if (!offer) {
    return ''
  }
  if (offer.advertiserShopId) {
    return `id:${offer.advertiserShopId}`
  }
  return offer.advertiserShopName ? `name:${String(offer.advertiserShopName).toLowerCase()}` : ''
}

// 任务表列定义, id 同时作为排序字段 / normal task table columns, id doubles as the sort key
const TASK_COLUMNS = [
  { id: 'campainName', label: 'Campaign', text: true, render: (task) => formatTableValue(task.campainName) },
  { id: 'campainCountry', label: 'Country', text: true, render: (task) => formatTableValue(task.campainCountry) },
  { id: 'status', label: 'Status', text: true, render: (task) => formatTableValue(task.status) },
  { id: 'reportedClicks', label: 'Ad Clicks', render: (task) => formatTableValue(task.reportedClicks) },
  {
    id: 'orderCount',
    label: 'Orders',
    render: (task) => {
      const detail = formatStatusCounts(task.orderStatusCounts)
      return (
        <>
          {formatTableValue(task.orderCount)}
          {detail ? <small className="pb-status-counts">{detail}</small> : null}
        </>
      )
    },
  },
  { id: 'conversionRate', label: 'Conversion', render: (task) => formatPercent(task.conversionRate) },
  { id: 'adCostUsd', label: 'Ad Cost (USD)', render: (task) => formatMoney(task.adCostUsd) },
  { id: 'adCost', label: 'Ad Cost (orig)', render: (task) => formatCost(task.adCost, task.costCurrency) },
  { id: 'commission', label: 'Commission', render: (task) => formatTableValue(task.commission) },
  {
    id: 'profitUsd',
    label: 'Profit (USD)',
    className: (task) => (asNumber(task.profitUsd) < 0 ? 'pb-negative' : ''),
    render: (task) => formatMoney(task.profitUsd),
  },
  { id: 'roas', label: 'ROAS', render: (task) => formatRoas(task.roas) },
  { id: 'orderAmount', label: 'GMV', render: (task) => formatTableValue(task.orderAmount) },
  { id: 'normalAdsId', label: 'Task ID', render: (task) => formatTableValue(task.normalAdsId) },
  { id: 'offerId', label: 'Offer ID', text: true, render: (task) => formatTableValue(task.offerId ?? task.advertiserId) },
  { id: 'issuedClickIds', label: 'Links Issued', render: (task) => formatTableValue(task.issuedClickIds) },
  { id: 'matchedClickIds', label: 'Matched Click IDs', render: (task) => formatTableValue(task.matchedClickIds) },
]
const DEFAULT_TASK_COLUMN_ORDER = TASK_COLUMNS.map((column) => column.id)
const TASK_COLUMN_STORAGE_KEY = 'pb.normalTaskColumnOrder'

// 读取已保存的列顺序: 丢弃已不存在的列, 新增列补到末尾 / drop unknown ids, append newly added columns
function loadTaskColumnOrder() {
  try {
    const saved = JSON.parse(window.localStorage.getItem(TASK_COLUMN_STORAGE_KEY) || '[]')
    if (!Array.isArray(saved)) {
      return DEFAULT_TASK_COLUMN_ORDER
    }
    const known = [...new Set(saved.filter((id) => DEFAULT_TASK_COLUMN_ORDER.includes(id)))]
    return [...known, ...DEFAULT_TASK_COLUMN_ORDER.filter((id) => !known.includes(id))]
  } catch {
    return DEFAULT_TASK_COLUMN_ORDER
  }
}

// 按 offer 行汇总投入产出; 利润/ROAS 由合计重算, 不能直接累加 / profit and ROAS are recomputed from the sums
function sumOfferRows(rows) {
  const totals = rows.reduce((acc, row) => ({
    impressions: acc.impressions + asNumber(row.impressions),
    adClicks: acc.adClicks + asNumber(row.adClicks),
    adCostUsd: acc.adCostUsd + asNumber(row.adCostUsd),
    orderCount: acc.orderCount + asNumber(row.orderCount),
    orderAmount: acc.orderAmount + asNumber(row.orderAmount),
    commission: acc.commission + asNumber(row.commission),
  }), { impressions: 0, adClicks: 0, adCostUsd: 0, orderCount: 0, orderAmount: 0, commission: 0 })
  totals.profitUsd = totals.commission - totals.adCostUsd
  totals.roas = totals.adCostUsd > 0 ? totals.commission / totals.adCostUsd : null
  return totals
}

// 字符串按自然序(数字串按数值), 空值排最后 / natural order for strings, nulls last
function compareValues(left, right) {
  const leftEmpty = left === null || left === undefined || left === ''
  const rightEmpty = right === null || right === undefined || right === ''
  if (leftEmpty || rightEmpty) {
    return leftEmpty === rightEmpty ? 0 : leftEmpty ? 1 : -1
  }
  if (typeof left === 'string' || typeof right === 'string') {
    return String(left).localeCompare(String(right), undefined, { numeric: true })
  }
  return left > right ? 1 : left < right ? -1 : 0
}

function useSortedRows(rows, valueOf) {
  const [sortKey, setSortKey] = useState('')
  const [sortDir, setSortDir] = useState('desc')
  const sortedRows = useMemo(() => {
    if (!sortKey) {
      return rows
    }
    const direction = sortDir === 'asc' ? 1 : -1
    return [...rows].sort((a, b) => compareValues(valueOf(a, sortKey), valueOf(b, sortKey)) * direction)
  }, [rows, sortKey, sortDir, valueOf])
  // 同一列循环: 降序 → 升序 → 默认顺序 / same column cycles desc → asc → default
  const toggleSort = (key) => {
    if (sortKey !== key) {
      setSortKey(key)
      setSortDir('desc')
    } else if (sortDir === 'desc') {
      setSortDir('asc')
    } else {
      setSortKey('')
    }
  }
  const sortHeader = (label, key) => (
    <th key={key} className="pb-sortable-th" onClick={() => toggleSort(key)}>
      {label}{sortKey === key ? (sortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
    </th>
  )
  return { sortedRows, sortHeader }
}

// 前端本地分页; rows 变化(筛选/排序/刷新)或改每页条数时回到第 1 页 / back to page 1 when rows or page size change
function useLocalPagination(rows, defaultSize = 20) {
  const [page, setPage] = useState(0)
  const [size, setSize] = useState(defaultSize)

  useEffect(() => {
    setPage(0)
  }, [rows, size])

  const totalPages = Math.max(Math.ceil(rows.length / size), 1)
  const safePage = Math.min(page, totalPages - 1)
  const pagedRows = useMemo(
    () => rows.slice(safePage * size, (safePage + 1) * size),
    [rows, safePage, size],
  )
  const paginationControls = (
    <div className="pb-pagination">
      <PaginationControls
        pagination={{ page: safePage, size, totalPages, totalElements: rows.length }}
        onPageChange={setPage}
        onPageSizeChange={setSize}
      />
    </div>
  )
  return { pagedRows, paginationControls }
}

const OFFER_PERIOD_TEXT_KEYS = new Set(['campaignName', 'offerId', 'taskStatus'])

// 按天/按周共用的 offer 明细表 / per-offer table shared by the By day and By week views
function OfferPeriodTable({ rows, rowKeyPrefix, totalLabel, emptyText, showActiveDays, statusById, offerById }) {
  const totals = useMemo(() => sumOfferRows(rows), [rows])
  const columnCount = showActiveDays ? 13 : 12
  const offerIdOf = useCallback(
    (row) => row.offerId ?? offerById?.get(String(row.normalAdsId)) ?? null,
    [offerById],
  )
  const statusOf = useCallback(
    (row) => row.taskStatus || statusById?.get(String(row.normalAdsId)) || null,
    [statusById],
  )
  const valueOf = useCallback((row, key) => {
    if (key === 'offerId') return offerIdOf(row)
    if (key === 'taskStatus') return statusOf(row)
    if (OFFER_PERIOD_TEXT_KEYS.has(key)) return row[key] == null ? null : String(row[key])
    return row[key] == null ? null : asNumber(row[key])
  }, [offerIdOf, statusOf])
  const { sortedRows, sortHeader } = useSortedRows(rows, valueOf)
  const { pagedRows, paginationControls } = useLocalPagination(sortedRows)
  return (
    <>
    <div className="pb-table-wrap">
      <table className="pb-table">
        <thead>
          <tr>
            {sortHeader('Campaign / Offer', 'campaignName')}
            {sortHeader('Offer ID', 'offerId')}
            {sortHeader('Task ID', 'normalAdsId')}
            {sortHeader('Status', 'taskStatus')}
            {showActiveDays ? sortHeader('Active Days', 'activeDays') : null}
            {sortHeader('Impressions', 'impressions')}
            {sortHeader('Ad Clicks', 'adClicks')}
            {sortHeader('Ad Cost (USD)', 'adCostUsd')}
            {sortHeader('Orders', 'orderCount')}
            {sortHeader('GMV', 'orderAmount')}
            {sortHeader('Cashback (USD)', 'commission')}
            {sortHeader('Profit (USD)', 'profitUsd')}
            {sortHeader('ROAS', 'roas')}
          </tr>
        </thead>
        <tbody>
          {sortedRows.length === 0 ? (
            <tr><td className="pb-empty" colSpan={columnCount}>{emptyText}</td></tr>
          ) : pagedRows.map((row) => (
            <tr key={`${rowKeyPrefix}-${row.campaignName}-${row.normalAdsId ?? 'x'}`}>
              <td>{formatTableValue(row.campaignName)}</td>
              <td>{formatTableValue(offerIdOf(row))}</td>
              <td>{formatTableValue(row.normalAdsId)}</td>
              <td>{formatTableValue(statusOf(row))}</td>
              {showActiveDays ? <td>{formatTableValue(row.activeDays)}</td> : null}
              <td>{formatTableValue(row.impressions)}</td>
              <td>{formatTableValue(row.adClicks)}</td>
              <td>{formatMoney(row.adCostUsd)}</td>
              <td>{formatTableValue(row.orderCount)}</td>
              <td>{formatMoney(row.orderAmount)}</td>
              <td>{formatMoney(row.commission)}</td>
              <td className={asNumber(row.profitUsd) < 0 ? 'pb-negative' : ''}>{formatMoney(row.profitUsd)}</td>
              <td>{formatRoas(row.roas)}</td>
            </tr>
          ))}
        </tbody>
        {rows.length > 0 ? (
          <tfoot>
            <tr>
              <td>{totalLabel}</td>
              <td></td>
              <td></td>
              <td></td>
              {showActiveDays ? <td></td> : null}
              <td>{formatTableValue(totals.impressions)}</td>
              <td>{formatTableValue(totals.adClicks)}</td>
              <td>{formatMoney(totals.adCostUsd)}</td>
              <td>{formatTableValue(totals.orderCount)}</td>
              <td>{formatMoney(totals.orderAmount)}</td>
              <td>{formatMoney(totals.commission)}</td>
              <td className={totals.profitUsd < 0 ? 'pb-negative' : ''}>{formatMoney(totals.profitUsd)}</td>
              <td>{formatRoas(totals.roas)}</td>
            </tr>
          </tfoot>
        ) : null}
      </table>
    </div>
    {paginationControls}
    </>
  )
}

function saveTaskColumnOrderToStorage(order) {
  try {
    window.localStorage.setItem(TASK_COLUMN_STORAGE_KEY, JSON.stringify(order))
  } catch {
    // 无痕模式等无法写入时只在本次会话生效 / storage unavailable, keep the order for this session only
  }
}

function AffiliatePostBackManagementSection({
  affiliatePostBacks,
  affiliatePostBacksLoading,
  affiliatePostBacksError,
  affiliatePostBacksMessage,
  affiliatePostBackFilters,
  affiliatePostBackStatusOptions,
  affiliateSiteOptions,
  onAffiliatePostBackFiltersChange,
  onApplyAffiliatePostBackFilters,
  onReloadAffiliatePostBackFilters,
  postBackOffers,
  onFilterPostBacksByOffer,
  showOwnerFilter,
  ownerOptions,
  pagination,
  onPageChange,
  onPageSizeChange,
  postBackStats,
  postBackClickSummary,
  postBackClicks,
  postBackStatsLoading,
  postBackStatsError,
  postBackImporting,
  postBackImportMessage,
  postBackImportError,
  onReloadPostBackStats,
  onReloadClickSummary,
  onImportPostBackCsv,
  onDeletePostBack,
  onReattributePostBacks,
}) {
  const [activeTab, setActiveTab] = useState('click')
  const [csvFile, setCsvFile] = useState(null)
  const [importPlatform, setImportPlatform] = useState('BonusArrive')
  const [clickOwner, setClickOwner] = useState('')
  const [clickPlatform, setClickPlatform] = useState('')
  const [clickBrand, setClickBrand] = useState('')
  const [clickFilter, setClickFilter] = useState('all')
  const [clickSortKey, setClickSortKey] = useState('created')
  const [clickSortDir, setClickSortDir] = useState('desc')
  const [shopSort, setShopSort] = useState('default')
  const [actionError, setActionError] = useState('')
  const [reattributeMessage, setReattributeMessage] = useState('')
  // 按天/全部视图切换: Click 页签看广告日快照, Conversions 页签看订单按天明细 / daily-vs-all view toggles
  const [clicksView, setClicksView] = useState('all')
  const [statsView, setStatsView] = useState('all')
  // By day 视图选中的日期 / selected date in the By day view
  const [statsDailyDate, setStatsDailyDate] = useState('')
  // By week 视图选中的周(weekFrom) / selected week start in the By week view
  const [statsWeekFrom, setStatsWeekFrom] = useState('')
  const fileInputRef = useRef(null)

  const summaryClicks = useMemo(
    () => (Array.isArray(postBackClickSummary?.clicks) ? postBackClickSummary.clicks : []),
    [postBackClickSummary],
  )
  const ownerChoices = Array.isArray(postBackClickSummary?.owners) ? postBackClickSummary.owners : []
  const platformChoices = Array.isArray(postBackClickSummary?.platforms) ? postBackClickSummary.platforms : []
  const brandChoices = Array.isArray(postBackClickSummary?.brands) ? postBackClickSummary.brands : []

  const filteredClicks = useMemo(
    () => summaryClicks.filter((item) =>
      (!clickOwner || item.adsOwner === clickOwner)
      && (!clickPlatform || item.platformName === clickPlatform)
      && (!clickBrand || item.campainName === clickBrand)),
    [summaryClicks, clickOwner, clickPlatform, clickBrand],
  )

  const clickTotals = useMemo(() => {
    const taskClicks = new Map()
    filteredClicks.forEach((item) => {
      const key = item.normalAdsId ?? '__none__'
      if (!taskClicks.has(key)) {
        taskClicks.set(key, asNumber(item.campaignClicks))
      }
    })
    const perTask = [...taskClicks.values()]
    return {
      links: filteredClicks.length,
      activeTasks: perTask.filter((value) => value > 0).length,
      adClicks: perTask.reduce((sum, value) => sum + value, 0),
      clickedLinks: filteredClicks.filter((item) => asNumber(item.linkClicks) > 0).length,
      linkClicks: filteredClicks.reduce((sum, item) => sum + asNumber(item.linkClicks), 0),
      orders: filteredClicks.reduce((sum, item) => sum + asNumber(item.orderCount), 0),
      gmv: filteredClicks.reduce((sum, item) => sum + asNumber(item.orderAmount), 0),
      commission: filteredClicks.reduce((sum, item) => sum + asNumber(item.commission), 0),
    }
  }, [filteredClicks])

  const visibleClicks = useMemo(() => {
    const base = clickFilter === 'link'
      ? filteredClicks.filter((item) => asNumber(item.linkClicks) > 0)
      : filteredClicks
    const direction = clickSortDir === 'asc' ? 1 : -1
    return [...base].sort((a, b) => {
      const left = clickSortKey === 'created' ? String(a.createDate || '') : asNumber(a[clickSortKey])
      const right = clickSortKey === 'created' ? String(b.createDate || '') : asNumber(b[clickSortKey])
      return (left > right ? 1 : left < right ? -1 : 0) * direction
    })
  }, [filteredClicks, clickFilter, clickSortKey, clickSortDir])

  const { pagedRows: pagedClicks, paginationControls: clickPaginationControls } = useLocalPagination(visibleClicks)

  const CLICK_FILTER_LABELS = {
    link: 'Filter: link has clicks',
    all: 'Filter: all links',
  }

  const cycleClickFilter = () => {
    setClickFilter(clickFilter === 'link' ? 'all' : 'link')
  }

  const toggleClickSort = (key) => {
    if (clickSortKey === key) {
      setClickSortDir(clickSortDir === 'asc' ? 'desc' : 'asc')
    } else {
      setClickSortKey(key)
      setClickSortDir('desc')
    }
  }

  // 必须在 sortedTaskRows 之前声明, 否则渲染时 TDZ 报错白屏 / must be declared before sortedTaskRows (TDZ crash)
  const taskRows = useMemo(
    () => (Array.isArray(postBackStats?.tasks) ? postBackStats.tasks : []),
    [postBackStats],
  )

  // 品牌投入产出表排序 / sortable brand ROI table
  const [taskSortKey, setTaskSortKey] = useState('default')
  const [taskSortDir, setTaskSortDir] = useState('desc')

  const toggleTaskSort = (key) => {
    if (taskSortKey === key) {
      setTaskSortDir(taskSortDir === 'asc' ? 'desc' : 'asc')
    } else {
      setTaskSortKey(key)
      setTaskSortDir('desc')
    }
  }

  // 列头可拖动调整顺序, 点击排序 / drag headers to reorder, click to sort
  const [taskColumnOrder, setTaskColumnOrder] = useState(loadTaskColumnOrder)
  const [dragColumnId, setDragColumnId] = useState(null)
  const [dragOverColumnId, setDragOverColumnId] = useState(null)

  const taskColumns = useMemo(
    () => taskColumnOrder.map((id) => TASK_COLUMNS.find((column) => column.id === id)).filter(Boolean),
    [taskColumnOrder],
  )

  const applyTaskColumnOrder = (order) => {
    setTaskColumnOrder(order)
    saveTaskColumnOrderToStorage(order)
  }

  // 向右拖放到目标之后, 向左拖放到目标之前 / dropping rightwards lands after the target, leftwards before it
  const moveTaskColumn = (fromId, toId) => {
    const fromIndex = taskColumnOrder.indexOf(fromId)
    const toIndex = taskColumnOrder.indexOf(toId)
    if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex) {
      return
    }
    const next = [...taskColumnOrder]
    const [moved] = next.splice(fromIndex, 1)
    next.splice(toIndex, 0, moved)
    applyTaskColumnOrder(next)
  }

  const clearTaskColumnDrag = () => {
    setDragColumnId(null)
    setDragOverColumnId(null)
  }

  const isDefaultTaskColumnOrder = taskColumnOrder.join(',') === DEFAULT_TASK_COLUMN_ORDER.join(',')

  const taskValue = (task, key) => {
    if (key === 'offerId') return String(task.offerId ?? task.advertiserId ?? '')
    if (TASK_COLUMNS.some((column) => column.id === key && column.text)) return String(task[key] || '')
    return asNumber(task[key])
  }

  const sortedTaskRows = useMemo(() => {
    if (taskSortKey === 'default') {
      return taskRows
    }
    const direction = taskSortDir === 'asc' ? 1 : -1
    return [...taskRows].sort((a, b) => {
      const left = taskValue(a, taskSortKey)
      const right = taskValue(b, taskSortKey)
      return compareValues(left, right) * direction
    })
  }, [taskRows, taskSortKey, taskSortDir])
  const { pagedRows: pagedTaskRows, paginationControls: taskPaginationControls } = useLocalPagination(sortedTaskRows)

  const clickSortHeader = (label, key) => (
    <button type="button" onClick={() => toggleClickSort(key)}>
      {label}{clickSortKey === key ? (clickSortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
    </button>
  )

  const sortedOrders = useMemo(() => {
    if (shopSort === 'default') {
      return affiliatePostBacks
    }
    return [...affiliatePostBacks].sort((a, b) => {
      const left = String(a.advertiserShopName || '')
      const right = String(b.advertiserShopName || '')
      const result = left.localeCompare(right)
      return shopSort === 'asc' ? result : -result
    })
  }, [affiliatePostBacks, shopSort])

  // 常量里已知平台 + 数据里实际出现过的平台, 新平台接入后自动出现在筛选里
  // known platforms plus any platform present in the data
  const networkOptions = useMemo(() => {
    const fromConstants = (affiliateSiteOptions || []).map((option) => option.value)
    const fromData = Array.isArray(postBackStats?.platforms) ? postBackStats.platforms : []
    return [...new Set([...fromConstants, ...fromData])].filter(Boolean)
  }, [affiliateSiteOptions, postBackStats])

  const handleImportSubmit = (event) => {
    event.preventDefault()
    if (!csvFile) {
      return
    }
    onImportPostBackCsv(csvFile, importPlatform)
    setCsvFile(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
    }
  }

  const handleDelete = async (item) => {
    if (!window.confirm(`Delete order ${item.orderNo || item.id}?`)) {
      return
    }
    const error = await onDeletePostBack(item.id)
    setActionError(error || '')
  }

  const summaryCards = postBackStats
    ? [
        ['Normal Tasks', postBackStats.normalTaskCount],
        ['Links Issued', postBackStats.issuedClickIds],
        ['Ad Clicks (lifetime)', postBackStats.reportedClicks],
        ['Orders', postBackStats.orderCount, formatStatusCounts(postBackStats.orderStatusCounts)],
        ['Unmatched Orders', postBackStats.unmatchedOrderCount],
        ['GMV', postBackStats.orderAmount],
        ['Commission (USD)', postBackStats.commission],
        [
          'Ad Cost (USD)',
          formatMoney(postBackStats.adCostUsd),
          // 已删除任务的历史投入仍计入总花费 / spend of deleted tasks stays in the total
          asNumber(postBackStats.deletedTaskAdCostUsd) > 0
            ? `incl. ${formatMoney(postBackStats.deletedTaskAdCostUsd)} from ${postBackStats.deletedTaskCampaigns || 0} deleted task campaign(s)`
            : '',
        ],
        ['Profit (USD)', formatMoney(postBackStats.profitUsd)],
        ['ROAS', formatRoas(postBackStats.roas)],
      ]
    : []

  const platformRows = Array.isArray(postBackStats?.byPlatform) ? postBackStats.byPlatform : []
  // 后端 stats.daily: { days: [...最近7天], rows: [{date, campaignName, normalAdsId, impressions, adClicks,
  // adCostUsd, orderCount, orderAmount, commission, profitUsd, roas}] } / per-day per-offer rows
  const dailyDays = Array.isArray(postBackStats?.daily?.days) ? postBackStats.daily.days : []
  const dailyOfferRows = Array.isArray(postBackStats?.daily?.rows) ? postBackStats.daily.rows : []
  const selectedDailyDate = dailyDays.includes(statsDailyDate) ? statsDailyDate : dailyDays[dailyDays.length - 1] || ''
  const rowsForDate = useMemo(
    () => dailyOfferRows.filter((row) => row.date === selectedDailyDate),
    [dailyOfferRows, selectedDailyDate],
  )
  // 后端 stats.weekly: { weeks: [{weekFrom, weekTo}...旧到新], rows: [{weekFrom, weekTo, campaignName, normalAdsId,
  // activeDays, impressions, adClicks, adCostUsd, orderCount, orderAmount, commission, profitUsd, roas}] }
  // 每 7 天一段, 以今天为终点 / 7-day windows ending today, per-offer rows
  // 任务当前状态, 按天/按周行没带 taskStatus 时回退用 / current task status, fallback when a row lacks taskStatus
  const taskStatusById = useMemo(() => {
    const map = new Map()
    const statsTasks = Array.isArray(postBackStats?.tasks) ? postBackStats.tasks : []
    statsTasks.forEach((task) => {
      if (task.normalAdsId != null && task.status) {
        map.set(String(task.normalAdsId), task.status)
      }
    })
    return map
  }, [postBackStats])
  // 后端旧版本的按天/按周行没有 offerId 时回退用 / fallback when a daily/weekly row lacks offerId
  const offerIdByTask = useMemo(() => {
    const map = new Map()
    const statsTasks = Array.isArray(postBackStats?.tasks) ? postBackStats.tasks : []
    statsTasks.forEach((task) => {
      const offerId = task.offerId ?? task.advertiserId
      if (task.normalAdsId != null && offerId) {
        map.set(String(task.normalAdsId), offerId)
      }
    })
    return map
  }, [postBackStats])
  const weeklyWeeks = useMemo(
    () => (Array.isArray(postBackStats?.weekly?.weeks) ? postBackStats.weekly.weeks : []),
    [postBackStats],
  )
  const weeklyOfferRows = useMemo(
    () => (Array.isArray(postBackStats?.weekly?.rows) ? postBackStats.weekly.rows : []),
    [postBackStats],
  )
  const selectedWeek = weeklyWeeks.find((week) => week.weekFrom === statsWeekFrom)
    || weeklyWeeks[weeklyWeeks.length - 1]
    || null
  const rowsForWeek = useMemo(
    () => (selectedWeek ? weeklyOfferRows.filter((row) => row.weekFrom === selectedWeek.weekFrom) : []),
    [weeklyOfferRows, selectedWeek],
  )
  // 每周合计, 新周在上 / per-week totals, newest first
  const weeklyTotals = useMemo(() => weeklyWeeks.map((week) => {
    const rowsOfWeek = weeklyOfferRows.filter((row) => row.weekFrom === week.weekFrom)
    return {
      ...week,
      ...sumOfferRows(rowsOfWeek),
      offers: rowsOfWeek.filter((row) => asNumber(row.adClicks) > 0 || asNumber(row.adCostUsd) > 0).length,
    }
  }).reverse(), [weeklyWeeks, weeklyOfferRows])
  const weeklyTotalValue = useCallback(
    (week, key) => (key === 'weekFrom' ? week.weekFrom : week[key] == null ? null : asNumber(week[key])),
    [],
  )
  const { sortedRows: sortedWeeklyTotals, sortHeader: weeklySortHeader } = useSortedRows(weeklyTotals, weeklyTotalValue)
  // Click 页签的按天表: 每个 offer 行按天汇总 / per-day totals for the Click tab
  const dailyClickRows = useMemo(() => {
    const byDay = new Map()
    dailyOfferRows.forEach((row) => {
      const agg = byDay.get(row.date) || { date: row.date, impressions: 0, adClicks: 0, adCostUsd: 0 }
      agg.impressions += asNumber(row.impressions)
      agg.adClicks += asNumber(row.adClicks)
      agg.adCostUsd += asNumber(row.adCostUsd)
      byDay.set(row.date, agg)
    })
    return [...byDay.values()].sort((a, b) => (a.date > b.date ? 1 : -1))
  }, [dailyOfferRows])
  const health = postBackStats?.attributionHealth
  const recentSubIds = Array.isArray(health?.recentSubIds) ? health.recentSubIds : []
  const healthMessage = useMemo(() => {
    if (!health) {
      return ''
    }
    if (!asNumber(health.clickTrackCount)) {
      return 'No click IDs in the ledger yet. Auto tasks must be RUNNING and generate a new link after deploying.'
    }
    if (!asNumber(health.withSubIdCount)) {
      return 'No Sub ID received from the network. Historical bills never carry one; for new orders check that the affiliate link has a subid and that the network echoes it back.'
    }
    if (!asNumber(health.matchedCount)) {
      return 'Sub IDs are arriving but none match the ledger. The network is probably returning its own click id; a mapping is needed.'
    }
    return 'Attribution is working: new orders are matched to click IDs.'
  }, [health])
  const healthOk = healthMessage.startsWith('Attribution is working')
  const unmatchedAdvertisers = Array.isArray(postBackStats?.unmatchedByAdvertiser)
    ? postBackStats.unmatchedByAdvertiser : []
  const offerRows = useMemo(() => (Array.isArray(postBackOffers) ? postBackOffers : []), [postBackOffers])
  const selectedOfferKey = affiliatePostBackFilters.advertiserShopId
    ? `id:${affiliatePostBackFilters.advertiserShopId}`
    : affiliatePostBackFilters.advertiserShopName
      ? `name:${String(affiliatePostBackFilters.advertiserShopName).toLowerCase()}`
      : ''
  const selectedOffer = offerRows.find((offer) => offerKey(offer) === selectedOfferKey) || null
  const handleOfferSelect = (key) => {
    onFilterPostBacksByOffer?.(offerRows.find((offer) => offerKey(offer) === key) || null)
  }
  const nextShopSort = shopSort === 'default' ? 'asc' : shopSort === 'asc' ? 'desc' : 'default'
  const shopSortLabel = shopSort === 'asc' ? 'A→Z' : shopSort === 'desc' ? 'Z→A' : '↕'

  return (
    <div className="panel pb-panel">
      <div className="pb-head">
        <h3>Post Back</h3>
        <span className="pb-sub">Clicks, conversions and historical bills across all networks</span>
      </div>

      <div className="pb-tabs" role="tablist">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            className={`pb-tab ${activeTab === tab.id ? 'is-active' : ''}`}
            onClick={() => setActiveTab(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {activeTab === 'click' ? (
        <div className="pb-section">
          <div className="pb-toolbar">
            <label className="pb-field">
              Owner
              <select value={clickOwner} onChange={(event) => setClickOwner(event.target.value)}>
                <option value="">All owners</option>
                {ownerChoices.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="pb-field">
              Ad Platform
              <select value={clickPlatform} onChange={(event) => setClickPlatform(event.target.value)}>
                <option value="">All ad platforms</option>
                {platformChoices.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="pb-field">
              Brand
              <select value={clickBrand} onChange={(event) => setClickBrand(event.target.value)}>
                <option value="">All brands</option>
                {brandChoices.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="pb-btn"
              onClick={() => { setClickOwner(''); setClickPlatform(''); setClickBrand('') }}
            >
              Reset
            </button>
            <button
              type="button"
              className={`pb-btn ${clickFilter !== 'all' ? 'pb-btn-primary' : ''}`}
              onClick={cycleClickFilter}
            >
              {CLICK_FILTER_LABELS[clickFilter]}
            </button>
            <button type="button" className="pb-btn pb-btn-primary" onClick={() => onReloadClickSummary?.()}>
              Refresh
            </button>
            <span className="pb-view-toggle">
              <button
                type="button"
                className={`pb-btn ${clicksView === 'all' ? 'pb-btn-primary' : ''}`}
                onClick={() => setClicksView('all')}
              >
                All time
              </button>
              <button
                type="button"
                className={`pb-btn ${clicksView === 'daily' ? 'pb-btn-primary' : ''}`}
                onClick={() => setClicksView('daily')}
              >
                By day
              </button>
            </span>
          </div>

          <div className="pb-mini-stats">
            <span>Total links <b>{clickTotals.links}</b></span>
            <span>Clicked links <b>{clickTotals.clickedLinks}</b></span>
            <span>Link clicks <b>{clickTotals.linkClicks}</b></span>
            <span>Ad clicks (lifetime) <b>{clickTotals.adClicks}</b></span>
            <span>Orders <b>{clickTotals.orders}</b></span>
            <span>GMV <b>{clickTotals.gmv.toFixed(2)}</b></span>
            <span>Commission <b>{clickTotals.commission.toFixed(2)}</b></span>
          </div>
          {postBackClickSummary?.ordersWithClickId != null && !clickOwner && !clickPlatform && !clickBrand ? (
            <p className={`pb-hint ${clickTotals.orders !== asNumber(postBackClickSummary.ordersWithClickId) ? 'pb-warn' : ''}`}>
              Order check: {clickTotals.orders} orders in this list vs {postBackClickSummary.ordersWithClickId} orders
              matched to a click ID in total. {asNumber(postBackClickSummary.ordersWithoutClickId)} more orders have no
              click ID (PARTIAL / UNMATCHED) and only appear on the Conversions tab.
            </p>
          ) : null}
          {clicksView === 'all' ? (
            <>
              <p className="pb-hint">
                Link clicks = (Google Ads cumulative clicks at report time) − (click base reserved when the link
                became active), i.e. the click increment each link carried while active. When the active link reaches
                the click threshold, rotation switches to the newest link that has never been used; older unused links
                are skipped and purged by the daily housekeeping. The list contains every link that has been activated
                ({formatTableValue(postBackClickSummary?.reachedLinks)}) plus the newest 500 generated links; links that
                were never activated show 0. Ad clicks (lifetime) is the campaign total counted once
                per task, it is not a per-link value. Use the filter button to show only links with clicks; click a
                column header to sort.
              </p>

              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr>
                      <th>{clickSortHeader('Click ID', 'clickId')}</th>
                      <th>Owner</th>
                      <th>Ad Platform</th>
                      <th>Brand</th>
                      <th>Offer ID</th>
                      <th>Task ID</th>
                      <th>{clickSortHeader('Created', 'created')}</th>
                      <th>{clickSortHeader('Link clicks', 'linkClicks')}</th>
                      <th>{clickSortHeader('Orders', 'orderCount')}</th>
                      <th>{clickSortHeader('GMV', 'orderAmount')}</th>
                      <th>{clickSortHeader('Commission', 'commission')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleClicks.length === 0 ? (
                      <tr><td className="pb-empty" colSpan={11}>
                        {clickFilter === 'link'
                          ? 'No link has been reached by the rotation yet.'
                          : 'No click IDs recorded yet.'}
                      </td></tr>
                    ) : pagedClicks.map((item) => (
                      <tr key={item.clickId}>
                        <td>{formatTableValue(item.clickId)}</td>
                        <td>{formatTableValue(item.adsOwner)}</td>
                        <td>{formatTableValue(item.platformName)}</td>
                        <td>{formatTableValue(item.campainName)}</td>
                        <td>{formatTableValue(item.offerId)}</td>
                        <td>{formatTableValue(item.normalAdsId)}</td>
                        <td>{formatDateTimeDisplayValueWithDashedDate(item.createDate)}</td>
                        <td>{formatTableValue(item.linkClicks)}</td>
                        <td>{formatTableValue(item.orderCount)}</td>
                        <td>{formatTableValue(item.orderAmount)}</td>
                        <td>{formatTableValue(item.commission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {clickPaginationControls}
            </>
          ) : (
            <>
              <p className="pb-hint">
                By-day ad metrics come from the Google Ads script snapshots (impressions / clicks / cost, cost
                converted to USD with the latest stored rate), last 7 days. The owner /
                platform / brand filters above apply to the link table only, not to this daily view.
              </p>
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr>
                      <th>Date (account TZ)</th>
                      <th>Impressions</th>
                      <th>Ad Clicks</th>
                      <th>Ad Cost (USD)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dailyClickRows.length === 0 ? (
                      <tr><td className="pb-empty" colSpan={4}>
                        No daily data yet. The Google Ads script writes snapshots on each run; check that it still reports.
                      </td></tr>
                    ) : dailyClickRows.map((row) => (
                      <tr key={row.date}>
                        <td>{row.date}</td>
                        <td>{formatTableValue(row.impressions)}</td>
                        <td>{formatTableValue(row.adClicks)}</td>
                        <td>{formatMoney(row.adCostUsd)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      ) : null}

      {activeTab === 'postback' ? (
        <div className="pb-section">
          <div className="pb-block-title">
            Summary
            <span className="pb-view-toggle">
              <button
                type="button"
                className={`pb-btn ${statsView === 'all' ? 'pb-btn-primary' : ''}`}
                onClick={() => setStatsView('all')}
              >
                All time
              </button>
              <button
                type="button"
                className={`pb-btn ${statsView === 'daily' ? 'pb-btn-primary' : ''}`}
                onClick={() => setStatsView('daily')}
              >
                By day
              </button>
              <button
                type="button"
                className={`pb-btn ${statsView === 'weekly' ? 'pb-btn-primary' : ''}`}
                onClick={() => setStatsView('weekly')}
              >
                By week
              </button>
            </span>
            <button type="button" className="pb-btn" onClick={() => onReloadPostBackStats?.()}>
              Refresh
            </button>
          </div>
          {postBackStatsError ? <p className="pb-status error" role="alert">{postBackStatsError}</p> : null}
          {postBackStatsLoading ? <p className="pb-hint">Loading summary...</p> : null}
          {postBackStats ? (
            <div className="pb-cards">
              {summaryCards.map(([label, value, detail]) => (
                <div key={label} className="pb-card">
                  <span>{label}</span>
                  <strong>{formatTableValue(value)}</strong>
                  {detail ? <small className="pb-status-counts">{detail}</small> : null}
                </div>
              ))}
            </div>
          ) : null}

          {health ? (
            <>
              <div className="pb-block-title">
                Attribution Health
                <button
                  type="button"
                  className="pb-btn"
                  onClick={async () => setReattributeMessage(await onReattributePostBacks())}
                >
                  Re-run attribution
                </button>
              </div>
              <div className="pb-mini-stats">
                <span>Click IDs in ledger <b>{formatTableValue(health.clickTrackCount)}</b></span>
                <span>Orders <b>{formatTableValue(health.orderCount)}</b></span>
                <span>With Sub ID <b>{formatTableValue(health.withSubIdCount)}</b></span>
                <span>Matched to Click ID <b>{formatTableValue(health.matchedCount)}</b></span>
              </div>
              <p className={`pb-status ${healthOk ? 'success' : 'error'}`}>{healthMessage}</p>
              {reattributeMessage ? <p className="pb-hint">{reattributeMessage}</p> : null}
              {recentSubIds.length > 0 ? (
                <p className="pb-hint">Recent Sub IDs: {recentSubIds.join(' | ')}</p>
              ) : null}
            </>
          ) : null}

          {statsView === 'daily' ? (
            <>
              <div className="pb-block-title">
                Daily Breakdown
                <label className="pb-field">
                  Date
                  <select
                    value={selectedDailyDate}
                    onChange={(event) => setStatsDailyDate(event.target.value)}
                  >
                    {dailyDays.map((day) => <option key={day} value={day}>{day}</option>)}
                  </select>
                </label>
              </div>
              <p className="pb-hint">
                One row per offer on the selected day: which offers ran, their impressions / ad clicks / ad cost
                from the Google Ads script snapshots (cost converted to USD with the latest stored rate), plus the
                orders / GMV / cashback attributed to that offer. Unmatched orders are grouped in their own row.
                Covers the last 7 days; all-time totals are the cards above. Owner/platform/status filters below
                do not apply here.
              </p>
              <OfferPeriodTable
                rows={rowsForDate}
                rowKeyPrefix={selectedDailyDate}
                statusById={taskStatusById}
                offerById={offerIdByTask}
                totalLabel={`Total (${selectedDailyDate})`}
                emptyText="No daily data yet. The Google Ads script writes snapshots on each run; check that it still reports."
              />
            </>
          ) : null}

          {statsView === 'weekly' ? (
            <>
              <div className="pb-block-title">Weekly Trend</div>
              <p className="pb-hint">
                Each row is a 7-day window ending today (the newest row is the last 7 days including today), covering
                the last 8 windows. Same sources as By day: ad metrics from the Google Ads script snapshots (cost in
                USD at the latest stored rate) and orders by order date. Offers = offers with ad clicks or cost in that
                window. Click a row to see its per-offer breakdown below. Owner/platform/status filters below do not
                apply here.
              </p>
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr>
                      {weeklySortHeader('Week', 'weekFrom')}
                      {weeklySortHeader('Offers', 'offers')}
                      {weeklySortHeader('Impressions', 'impressions')}
                      {weeklySortHeader('Ad Clicks', 'adClicks')}
                      {weeklySortHeader('Ad Cost (USD)', 'adCostUsd')}
                      {weeklySortHeader('Orders', 'orderCount')}
                      {weeklySortHeader('GMV', 'orderAmount')}
                      {weeklySortHeader('Cashback (USD)', 'commission')}
                      {weeklySortHeader('Profit (USD)', 'profitUsd')}
                      {weeklySortHeader('ROAS', 'roas')}
                    </tr>
                  </thead>
                  <tbody>
                    {weeklyTotals.length === 0 ? (
                      <tr><td className="pb-empty" colSpan={10}>
                        No weekly data yet. The Google Ads script writes snapshots on each run; check that it still reports.
                      </td></tr>
                    ) : sortedWeeklyTotals.map((week) => (
                      <tr
                        key={week.weekFrom}
                        className={`pb-row-clickable ${week.weekFrom === selectedWeek?.weekFrom ? 'pb-row-selected' : ''}`}
                        onClick={() => setStatsWeekFrom(week.weekFrom)}
                      >
                        <td>{week.weekFrom} ~ {week.weekTo}</td>
                        <td>{formatTableValue(week.offers)}</td>
                        <td>{formatTableValue(week.impressions)}</td>
                        <td>{formatTableValue(week.adClicks)}</td>
                        <td>{formatMoney(week.adCostUsd)}</td>
                        <td>{formatTableValue(week.orderCount)}</td>
                        <td>{formatMoney(week.orderAmount)}</td>
                        <td>{formatMoney(week.commission)}</td>
                        <td className={week.profitUsd < 0 ? 'pb-negative' : ''}>{formatMoney(week.profitUsd)}</td>
                        <td>{formatRoas(week.roas)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pb-block-title">
                Weekly Breakdown
                <label className="pb-field">
                  Week
                  <select
                    value={selectedWeek?.weekFrom || ''}
                    onChange={(event) => setStatsWeekFrom(event.target.value)}
                  >
                    {[...weeklyWeeks].reverse().map((week) => (
                      <option key={week.weekFrom} value={week.weekFrom}>{week.weekFrom} ~ {week.weekTo}</option>
                    ))}
                  </select>
                </label>
              </div>
              <OfferPeriodTable
                rows={rowsForWeek}
                rowKeyPrefix={selectedWeek?.weekFrom || ''}
                statusById={taskStatusById}
                offerById={offerIdByTask}
                totalLabel={selectedWeek ? `Total (${selectedWeek.weekFrom} ~ ${selectedWeek.weekTo})` : 'Total'}
                emptyText="No data in this week."
                showActiveDays
              />
            </>
          ) : null}

          {statsView === 'all' && platformRows.length > 0 ? (
            <>
              <div className="pb-block-title">By Platform</div>
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr><th>Platform</th><th>Orders</th><th>GMV</th><th>Commission</th></tr>
                  </thead>
                  <tbody>
                    {platformRows.map((item) => (
                      <tr key={item.platform}>
                        <td>{formatTableValue(item.platform)}</td>
                        <td>{formatTableValue(item.orderCount)}</td>
                        <td>{formatTableValue(item.orderAmount)}</td>
                        <td>{formatTableValue(item.commission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {statsView === 'all' ? (
            <>
          <div className="pb-block-title">By Normal Task</div>
          <p className="pb-hint">
            Ad Cost is the Google Ads lifetime cost reported by the script in the account currency, converted to
            USD with the latest stored rate{postBackStats?.usdCnyRate ? ` (1 USD = ${postBackStats.usdCnyRate} CNY)` : ''}.
            It is kept per Google Ads campaign, so a task's cost includes earlier campaigns with the same name that
            were removed or recreated, and the total still counts tasks that have been deleted.
            Commission is treated as USD. Profit = Commission − Ad Cost (USD); ROAS = Commission ÷ Ad Cost (USD),
            above 1.00x means the brand is profitable.
            {' '}Commission here is the raw sum of every postback order (approved + pending + rejected) over the full
            lifetime, with no date filter; Daily Review instead uses effective commission
            (approved + pending x approval rate) and adds 7-day columns, so the two tables are not directly comparable.
            {asNumber(postBackStats?.unconvertedCostTasks) > 0
              ? ` ${postBackStats.unconvertedCostTasks} task(s) have no exchange rate for their currency and are excluded from the totals.`
              : ''}
            {' '}Drag a column header to move it; click a header to sort.
            {!isDefaultTaskColumnOrder ? (
              <>
                {' '}
                <button
                  type="button"
                  className="pb-inline-link"
                  onClick={() => applyTaskColumnOrder(DEFAULT_TASK_COLUMN_ORDER)}
                >
                  Reset column order
                </button>
              </>
            ) : null}
          </p>
          <div className="pb-table-wrap">
            <table className="pb-table">
              <thead>
                <tr>
                  {taskColumns.map((column) => (
                    <th
                      key={column.id}
                      draggable
                      title="Drag to move, click to sort"
                      className={[
                        'pb-draggable-th',
                        dragColumnId === column.id ? 'is-dragging' : '',
                        dragOverColumnId === column.id && dragColumnId && dragColumnId !== column.id
                          ? (taskColumnOrder.indexOf(dragColumnId) < taskColumnOrder.indexOf(column.id)
                            ? 'is-drag-over-after'
                            : 'is-drag-over-before')
                          : '',
                      ].filter(Boolean).join(' ')}
                      onClick={() => toggleTaskSort(column.id)}
                      onDragStart={(event) => {
                        event.dataTransfer.effectAllowed = 'move'
                        event.dataTransfer.setData('text/plain', column.id)
                        setDragColumnId(column.id)
                      }}
                      onDragOver={(event) => {
                        if (!dragColumnId) {
                          return
                        }
                        event.preventDefault()
                        event.dataTransfer.dropEffect = 'move'
                        if (dragOverColumnId !== column.id) {
                          setDragOverColumnId(column.id)
                        }
                      }}
                      onDrop={(event) => {
                        event.preventDefault()
                        moveTaskColumn(dragColumnId, column.id)
                        clearTaskColumnDrag()
                      }}
                      onDragEnd={clearTaskColumnDrag}
                    >
                      <span className="pb-drag-grip" aria-hidden="true">⠿</span>
                      {column.label}
                      {taskSortKey === column.id ? (taskSortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {sortedTaskRows.length === 0 ? (
                  <tr><td className="pb-empty" colSpan={taskColumns.length}>No normal tasks found.</td></tr>
                ) : pagedTaskRows.map((task) => (
                  <tr key={task.normalAdsId}>
                    {taskColumns.map((column) => (
                      <td key={column.id} className={column.className ? column.className(task) : undefined}>
                        {column.render(task)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {taskPaginationControls}
            </>
          ) : null}

          {statsView === 'all' && unmatchedAdvertisers.length > 0 ? (
            <>
              <div className="pb-block-title">Unmatched by Advertiser</div>
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr><th>Advertiser Name</th><th>Advertiser ID</th><th>Orders</th><th>GMV</th><th>Commission</th></tr>
                  </thead>
                  <tbody>
                    {unmatchedAdvertisers.map((item, index) => (
                      <tr key={`${item.advertiserShopId || 'none'}-${index}`}>
                        <td>{formatTableValue(item.advertiserShopName)}</td>
                        <td>{formatTableValue(item.advertiserShopId)}</td>
                        <td>{formatTableValue(item.orderCount)}</td>
                        <td>{formatTableValue(item.orderAmount)}</td>
                        <td>{formatTableValue(item.commission)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : null}

          {statsView === 'all' ? (
            <>
          <div className="pb-block-title">Postback Orders</div>
          <div className="pb-toolbar">
            {showOwnerFilter ? (
              <label className="pb-field">
                Owner
                <select
                  value={affiliatePostBackFilters.ownerPhoneNumber}
                  onChange={(event) => onAffiliatePostBackFiltersChange({
                    ...affiliatePostBackFilters,
                    ownerPhoneNumber: event.target.value,
                  })}
                >
                  <option value="">All owners</option>
                  {ownerOptions.map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="pb-field">
              Platform
              <select
                value={affiliatePostBackFilters.affiliateSite}
                onChange={(event) => onAffiliatePostBackFiltersChange({
                  ...affiliatePostBackFilters,
                  affiliateSite: event.target.value,
                })}
              >
                <option value="">All platforms</option>
                {networkOptions.map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              Status
              <select
                value={affiliatePostBackFilters.status}
                onChange={(event) => onAffiliatePostBackFiltersChange({
                  ...affiliatePostBackFilters,
                  status: event.target.value,
                })}
              >
                <option value="">All statuses</option>
                {affiliatePostBackStatusOptions.map((option) => (
                  <option key={option.value} value={option.value}>{option.label}</option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              Order No
              <input
                type="text"
                value={affiliatePostBackFilters.orderNo}
                onChange={(event) => onAffiliatePostBackFiltersChange({
                  ...affiliatePostBackFilters,
                  orderNo: event.target.value,
                })}
                placeholder="Search order no"
              />
            </label>
            <label className="pb-field">
              Offer
              <select value={selectedOfferKey} onChange={(event) => handleOfferSelect(event.target.value)}>
                <option value="">All offers</option>
                {selectedOfferKey && !selectedOffer ? (
                  <option value={selectedOfferKey}>
                    {affiliatePostBackFilters.advertiserShopName || affiliatePostBackFilters.advertiserShopId}
                  </option>
                ) : null}
                {offerRows.map((offer) => (
                  <option key={offerKey(offer)} value={offerKey(offer)}>
                    {formatTableValue(offer.advertiserShopName)}
                    {offer.advertiserShopId ? ` (${offer.advertiserShopId})` : ''} · {offer.orderCount}
                  </option>
                ))}
              </select>
            </label>
            <button type="button" className="pb-btn" onClick={() => setShopSort(nextShopSort)}>
              Shop Name {shopSortLabel}
            </button>
            <button type="button" className="pb-btn pb-btn-primary" onClick={onApplyAffiliatePostBackFilters}>
              Search
            </button>
            <button type="button" className="pb-btn" onClick={onReloadAffiliatePostBackFilters}>
              Reload All
            </button>
          </div>

          {selectedOffer ? (
            <div className="pb-mini-stats">
              <span>Orders <b>{formatTableValue(selectedOffer.orderCount)}</b></span>
              <span>Refunded <b>{formatTableValue(selectedOffer.refundedOrderCount)}</b></span>
              <span>Matched <b>{formatTableValue(selectedOffer.matchedOrderCount)}</b></span>
              <span>GMV <b>{formatMoney(selectedOffer.orderAmount)}</b></span>
              <span>Commission <b>{formatMoney(selectedOffer.commission)}</b></span>
              {formatStatusCounts(selectedOffer.orderStatusCounts)
                ? <span>Status <b>{formatStatusCounts(selectedOffer.orderStatusCounts)}</b></span>
                : null}
            </div>
          ) : null}

          {affiliatePostBacksError ? <p className="pb-status error" role="alert">{affiliatePostBacksError}</p> : null}
          {affiliatePostBacksMessage ? <p className="pb-status success">{affiliatePostBacksMessage}</p> : null}
          {actionError ? <p className="pb-status error" role="alert">{actionError}</p> : null}
          {affiliatePostBacksLoading ? <p className="pb-hint">Loading Post Back records...</p> : null}

          {!affiliatePostBacksLoading && sortedOrders.length === 0 ? (
            <p className="pb-hint">No Post Back records found.</p>
          ) : (
            <div className="pb-table-wrap">
              <table className="pb-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Advertiser Shop Name</th>
                    <th>Shop ID</th>
                    <th>Offer ID</th>
                    <th>Order No</th>
                    <th>Status</th>
                    <th>Order Time</th>
                    <th>GMV</th>
                    <th>Commission</th>
                    <th>Sub ID</th>
                    <th>Sub ID2</th>
                    <th>Click Time</th>
                    <th>Click ID</th>
                    <th>Normal Task ID</th>
                    <th>Match Status</th>
                    <th>Match Rule</th>
                    <th>Platform</th>
                    <th>Sign ID</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedOrders.map((item) => (
                    <tr key={item.id}>
                      <td>{item.id}</td>
                      <td>{formatTableValue(item.advertiserShopName)}</td>
                      <td>{formatTableValue(item.advertiserShopId)}</td>
                      <td>{formatTableValue(item.offerId)}</td>
                      <td>{formatTableValue(item.orderNo)}</td>
                      <td>{formatTableValue(item.status)}</td>
                      <td>{formatDateTimeDisplayValueWithDashedDate(item.orderTime)}</td>
                      <td>{formatTableValue(item.orderAmount)}</td>
                      <td>{formatTableValue(item.userCommissionAmount)}</td>
                      <td>{formatTableValue(item.subId)}</td>
                      <td>{formatTableValue(item.subId2)}</td>
                      <td>{renderClickTime(item)}</td>
                      <td>{formatTableValue(item.clickId)}</td>
                      <td>{formatTableValue(item.normalAdsId)}</td>
                      <td>{formatTableValue(item.matchStatus)}</td>
                      <td>{formatTableValue(item.matchRule)}</td>
                      <td>{formatTableValue(item.affiliateSite)}</td>
                      <td>{formatTableValue(item.signId)}</td>
                      <td>
                        <button type="button" className="pb-btn pb-btn-danger" onClick={() => handleDelete(item)}>
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="pb-pagination">
            <PaginationControls
              pagination={pagination}
              isLoading={affiliatePostBacksLoading}
              onPageChange={onPageChange}
              onPageSizeChange={onPageSizeChange}
            />
          </div>
            </>
          ) : null}
        </div>
      ) : null}

      {activeTab === 'import' ? (
        <div className="pb-section">
          <div className="pb-block-title">Import Historical Bill CSV</div>
          <p className="pb-hint">
            Upload the CSV exported from the affiliate dashboard, and pick which platform it belongs to.
            Columns: Order ID, Action Time, Status, Advertiser Name, Advertiser ID, GMV, Commission,
            Promotion Space, Sub ID, Country. Duplicate order numbers are skipped.
          </p>
          <form className="pb-toolbar" onSubmit={handleImportSubmit}>
            <label className="pb-field">
              Platform
              <select value={importPlatform} onChange={(event) => setImportPlatform(event.target.value)}>
                {[...new Set([...IMPORT_PLATFORMS, ...networkOptions])].map((value) => (
                  <option key={value} value={value}>{value}</option>
                ))}
              </select>
            </label>
            <label className="pb-field">
              CSV file
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv"
                onChange={(event) => setCsvFile(event.target.files?.[0] || null)}
              />
            </label>
            <button type="submit" className="pb-btn pb-btn-primary" disabled={postBackImporting || !csvFile}>
              {postBackImporting ? 'Importing...' : 'Import'}
            </button>
          </form>
          {postBackImportMessage ? <p className="pb-status success">{postBackImportMessage}</p> : null}
          {postBackImportError ? <p className="pb-status error" role="alert">{postBackImportError}</p> : null}
        </div>
      ) : null}
    </div>
  )
}

export default AffiliatePostBackManagementSection
