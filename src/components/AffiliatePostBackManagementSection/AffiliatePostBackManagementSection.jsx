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
const DEFAULT_PAGE_SIZE = 20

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

// 任务表列定义, id 同时作为后端排序字段 / normal task table columns, id doubles as the server sort key
const TASK_COLUMNS = [
  { id: 'campainName', label: 'Campaign', render: (task) => formatTableValue(task.campainName) },
  { id: 'campainCountry', label: 'Country', render: (task) => formatTableValue(task.campainCountry) },
  { id: 'status', label: 'Status', render: (task) => formatTableValue(task.status) },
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
  { id: 'offerId', label: 'Offer ID', render: (task) => formatTableValue(task.offerId ?? task.advertiserId) },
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

function saveTaskColumnOrderToStorage(order) {
  try {
    window.localStorage.setItem(TASK_COLUMN_STORAGE_KEY, JSON.stringify(order))
  } catch {
    // 无痕模式等无法写入时只在本次会话生效 / storage unavailable, keep the order for this session only
  }
}

// 按需请求: enabled 为 false 时不请求; 参数/数据版本变化时重新请求, 过期请求的结果丢弃
// On-demand query: nothing is requested while disabled; params or data version changes refetch, stale responses are dropped
function usePostBackQuery(fetcher, path, params, enabled, version) {
  const [state, setState] = useState({ data: null, loading: false, error: '' })
  const [reloadKey, setReloadKey] = useState(0)
  const paramsKey = JSON.stringify(params || {})
  useEffect(() => {
    if (!enabled || !fetcher) {
      return undefined
    }
    let cancelled = false
    setState((previous) => ({ ...previous, loading: true, error: '' }))
    fetcher(path, JSON.parse(paramsKey))
      .then((data) => {
        if (!cancelled) {
          setState({ data, loading: false, error: '' })
        }
      })
      .catch((error) => {
        if (!cancelled) {
          setState((previous) => ({
            ...previous,
            loading: false,
            error: error instanceof Error ? error.message : 'Unknown error',
          }))
        }
      })
    return () => {
      cancelled = true
    }
  }, [fetcher, path, paramsKey, enabled, version, reloadKey])
  const reload = useCallback(() => setReloadKey((key) => key + 1), [])
  return { ...state, reload }
}

// 同一列循环: 降序 → 升序 → 默认顺序 / same column cycles desc → asc → default
function nextSort(sort, key) {
  if (sort.sortBy !== key) {
    return { sortBy: key, sortDir: 'desc' }
  }
  if (sort.sortDir === 'desc') {
    return { sortBy: key, sortDir: 'asc' }
  }
  return { sortBy: '', sortDir: '' }
}

function sortMark(sort, key) {
  return sort.sortBy === key ? (sort.sortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'
}

// 后端分页响应 -> PaginationControls 的分页状态 / server page response to pagination state
function toPagination(data, size) {
  return {
    page: data?.number ?? 0,
    size: data?.size ?? size,
    totalPages: data?.totalPages ?? 0,
    totalElements: data?.totalElements ?? 0,
  }
}

function rowsOf(data) {
  return Array.isArray(data?.content) ? data.content : []
}

// 按天/按周共用的 offer 明细表: 当前页 + 后端算好的合计, 排序和翻页都请求后端
// Per-offer table shared by By day and By week: one server page plus server totals; sorting and paging go to the server
function OfferPeriodTable({
  data, loading, sort, onSortChange, pageSize, onPageChange, onPageSizeChange,
  rowKeyPrefix, totalLabel, emptyText, showActiveDays,
}) {
  const rows = rowsOf(data)
  const totals = data?.totals
  const columnCount = showActiveDays ? 13 : 12
  const header = (label, key) => (
    <th key={key} className="pb-sortable-th" onClick={() => onSortChange(nextSort(sort, key))}>
      {label}{sortMark(sort, key)}
    </th>
  )
  return (
    <>
      <div className="pb-table-wrap">
        <table className="pb-table">
          <thead>
            <tr>
              {header('Campaign / Offer', 'campaignName')}
              {header('Offer ID', 'offerId')}
              {header('Task ID', 'normalAdsId')}
              {header('Status', 'taskStatus')}
              {showActiveDays ? header('Active Days', 'activeDays') : null}
              {header('Impressions', 'impressions')}
              {header('Ad Clicks', 'adClicks')}
              {header('Ad Cost (USD)', 'adCostUsd')}
              {header('Orders', 'orderCount')}
              {header('GMV', 'orderAmount')}
              {header('Cashback (USD)', 'commission')}
              {header('Profit (USD)', 'profitUsd')}
              {header('ROAS', 'roas')}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td className="pb-empty" colSpan={columnCount}>{loading ? 'Loading...' : emptyText}</td></tr>
            ) : rows.map((row) => (
              <tr key={`${rowKeyPrefix}-${row.campaignName}-${row.normalAdsId ?? 'x'}`}>
                <td>{formatTableValue(row.campaignName)}</td>
                <td>{formatTableValue(row.offerId)}</td>
                <td>{formatTableValue(row.normalAdsId)}</td>
                <td>{formatTableValue(row.taskStatus)}</td>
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
          {rows.length > 0 && totals ? (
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
                <td className={asNumber(totals.profitUsd) < 0 ? 'pb-negative' : ''}>{formatMoney(totals.profitUsd)}</td>
                <td>{formatRoas(totals.roas)}</td>
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
      <div className="pb-pagination">
        <PaginationControls
          pagination={toPagination(data, pageSize)}
          isLoading={loading}
          onPageChange={onPageChange}
          onPageSizeChange={onPageSizeChange}
        />
      </div>
    </>
  )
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
  fetchPostBackData,
  postBackDataVersion,
  shopSort,
  onShopSortChange,
  postBackImporting,
  postBackImportMessage,
  postBackImportError,
  onImportPostBackCsv,
  onDeletePostBack,
  onReattributePostBacks,
}) {
  const [activeTab, setActiveTab] = useState('click')
  const [csvFile, setCsvFile] = useState(null)
  const [importPlatform, setImportPlatform] = useState('BonusArrive')
  const [actionError, setActionError] = useState('')
  const [reattributeMessage, setReattributeMessage] = useState('')
  // 按天/全部视图切换: Click 页签看广告日快照, Conversions 页签看订单按天明细 / daily-vs-all view toggles
  const [clicksView, setClicksView] = useState('all')
  const [statsView, setStatsView] = useState('all')
  const fileInputRef = useRef(null)

  // ===== Click 页签: 筛选/合计/排序/分页都在后端 / Click tab: filtering, totals, sorting and paging on the server =====
  const [clickOwner, setClickOwner] = useState('')
  const [clickPlatform, setClickPlatform] = useState('')
  const [clickBrand, setClickBrand] = useState('')
  const [clickFilter, setClickFilter] = useState('all')
  const [clickSort, setClickSort] = useState({ sortBy: 'created', sortDir: 'desc' })
  const [clickPage, setClickPage] = useState({ page: 0, size: DEFAULT_PAGE_SIZE })
  const clickQuery = usePostBackQuery(fetchPostBackData, 'click-summary/page', {
    adsOwner: clickOwner,
    platformName: clickPlatform,
    campainName: clickBrand,
    onlyClicked: clickFilter === 'link',
    ...clickSort,
    ...clickPage,
  }, activeTab === 'click' && clicksView === 'all', postBackDataVersion)
  const clickDayQuery = usePostBackQuery(fetchPostBackData, 'stats/day-totals', {},
    activeTab === 'click' && clicksView === 'daily', postBackDataVersion)
  const clickData = clickQuery.data
  const clickRows = rowsOf(clickData)
  const clickTotals = clickData?.totals || {}
  const platformChoices = Array.isArray(clickData?.platforms) ? clickData.platforms : []
  const brandChoices = Array.isArray(clickData?.brands) ? clickData.brands : []
  const dailyClickRows = Array.isArray(clickDayQuery.data) ? clickDayQuery.data : []
  const changeClickFilters = (apply) => {
    apply()
    setClickPage((previous) => ({ ...previous, page: 0 }))
  }

  const CLICK_FILTER_LABELS = {
    link: 'Filter: link has clicks',
    all: 'Filter: all links',
  }

  // 新列先降序, 同一列切换升降序 / a new column starts descending, the same column flips
  const toggleClickSort = (key) => {
    setClickSort((previous) => (previous.sortBy === key
      ? { sortBy: key, sortDir: previous.sortDir === 'asc' ? 'desc' : 'asc' }
      : { sortBy: key, sortDir: 'desc' }))
    setClickPage((previous) => ({ ...previous, page: 0 }))
  }

  const clickSortHeader = (label, key) => (
    <button type="button" onClick={() => toggleClickSort(key)}>
      {label}{clickSort.sortBy === key ? (clickSort.sortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
    </button>
  )

  // ===== Conversions 页签 / Conversions tab =====
  const conversionsOpen = activeTab === 'postback'
  const summaryQuery = usePostBackQuery(fetchPostBackData, 'stats/summary', {}, conversionsOpen, postBackDataVersion)
  const summary = summaryQuery.data

  // By Normal Task: 后端排序分页 / server-side sort and paging
  const [taskSort, setTaskSort] = useState({ sortBy: '', sortDir: '' })
  const [taskPage, setTaskPage] = useState({ page: 0, size: DEFAULT_PAGE_SIZE })
  const taskQuery = usePostBackQuery(fetchPostBackData, 'stats/tasks', { ...taskSort, ...taskPage },
    conversionsOpen && statsView === 'all', postBackDataVersion)
  const taskRows = rowsOf(taskQuery.data)
  // 新列先降序, 同一列切换升降序 / a new column starts descending, the same column flips
  const toggleTaskSort = (key) => {
    setTaskSort((previous) => (previous.sortBy === key
      ? { sortBy: key, sortDir: previous.sortDir === 'asc' ? 'desc' : 'asc' }
      : { sortBy: key, sortDir: 'desc' }))
    setTaskPage((previous) => ({ ...previous, page: 0 }))
  }

  // By day: 日期为空时后端取最新一天 / an empty date means the newest day
  const [statsDailyDate, setStatsDailyDate] = useState('')
  const [dailySort, setDailySort] = useState({ sortBy: '', sortDir: '' })
  const [dailyPage, setDailyPage] = useState({ page: 0, size: DEFAULT_PAGE_SIZE })
  const dailyQuery = usePostBackQuery(fetchPostBackData, 'stats/daily',
    { date: statsDailyDate, ...dailySort, ...dailyPage },
    conversionsOpen && statsView === 'daily', postBackDataVersion)
  const dailyDays = Array.isArray(dailyQuery.data?.days) ? dailyQuery.data.days : []
  const selectedDailyDate = dailyQuery.data?.date || ''

  // By week: 每周合计 (最多 8 行) + 选中周的 offer 明细分页 / weekly totals plus the selected week's paged offer rows
  const [statsWeekFrom, setStatsWeekFrom] = useState('')
  const [weekSort, setWeekSort] = useState({ sortBy: '', sortDir: '' })
  const [weeklySort, setWeeklySort] = useState({ sortBy: '', sortDir: '' })
  const [weeklyPage, setWeeklyPage] = useState({ page: 0, size: DEFAULT_PAGE_SIZE })
  const weeklyQuery = usePostBackQuery(fetchPostBackData, 'stats/weekly', {
    weekFrom: statsWeekFrom,
    weekSortBy: weekSort.sortBy,
    weekSortDir: weekSort.sortDir,
    ...weeklySort,
    ...weeklyPage,
  }, conversionsOpen && statsView === 'weekly', postBackDataVersion)
  const weeklyTotals = Array.isArray(weeklyQuery.data?.weeks) ? weeklyQuery.data.weeks : []
  const selectedWeekFrom = weeklyQuery.data?.weekFrom || ''
  const selectedWeek = weeklyTotals.find((week) => week.weekFrom === selectedWeekFrom) || null
  const weekHeader = (label, key) => (
    <th key={key} className="pb-sortable-th" onClick={() => setWeekSort(nextSort(weekSort, key))}>
      {label}{sortMark(weekSort, key)}
    </th>
  )
  const selectWeek = (weekFrom) => {
    setStatsWeekFrom(weekFrom)
    setWeeklyPage((previous) => ({ ...previous, page: 0 }))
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

  // 常量里已知平台 + 数据里实际出现过的平台, 新平台接入后自动出现在筛选里
  // known platforms plus any platform present in the data
  const networkOptions = useMemo(() => {
    const fromConstants = (affiliateSiteOptions || []).map((option) => option.value)
    const fromData = Array.isArray(summary?.platforms) ? summary.platforms : []
    return [...new Set([...fromConstants, ...fromData])].filter(Boolean)
  }, [affiliateSiteOptions, summary])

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

  const refreshConversions = () => {
    summaryQuery.reload()
    if (statsView === 'all') taskQuery.reload()
    if (statsView === 'daily') dailyQuery.reload()
    if (statsView === 'weekly') weeklyQuery.reload()
  }

  const summaryCards = summary
    ? [
        ['Normal Tasks', summary.normalTaskCount],
        ['Links Issued', summary.issuedClickIds],
        ['Ad Clicks (lifetime)', summary.reportedClicks],
        ['Orders', summary.orderCount, formatStatusCounts(summary.orderStatusCounts)],
        ['Unmatched Orders', summary.unmatchedOrderCount],
        ['GMV', summary.orderAmount],
        ['Commission (USD)', summary.commission],
        [
          'Ad Cost (USD)',
          formatMoney(summary.adCostUsd),
          // 已删除任务的历史投入仍计入总花费 / spend of deleted tasks stays in the total
          asNumber(summary.deletedTaskAdCostUsd) > 0
            ? `incl. ${formatMoney(summary.deletedTaskAdCostUsd)} from ${summary.deletedTaskCampaigns || 0} deleted task campaign(s)`
            : '',
        ],
        ['Profit (USD)', formatMoney(summary.profitUsd)],
        ['ROAS', formatRoas(summary.roas)],
      ]
    : []

  const platformRows = Array.isArray(summary?.byPlatform) ? summary.byPlatform : []
  const health = summary?.attributionHealth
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
  const unmatchedAdvertisers = Array.isArray(summary?.unmatchedByAdvertiser) ? summary.unmatchedByAdvertiser : []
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
  const nextShopSort = !shopSort ? 'asc' : shopSort === 'asc' ? 'desc' : ''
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
            {showOwnerFilter ? (
              <label className="pb-field">
                Owner
                <select value={clickOwner} onChange={(event) => changeClickFilters(() => setClickOwner(event.target.value))}>
                  <option value="">All owners</option>
                  {(ownerOptions || []).map((option) => (
                    <option key={option.value} value={option.value}>{option.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <label className="pb-field">
              Ad Platform
              <select value={clickPlatform} onChange={(event) => changeClickFilters(() => setClickPlatform(event.target.value))}>
                <option value="">All ad platforms</option>
                {platformChoices.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <label className="pb-field">
              Brand
              <select value={clickBrand} onChange={(event) => changeClickFilters(() => setClickBrand(event.target.value))}>
                <option value="">All brands</option>
                {brandChoices.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </label>
            <button
              type="button"
              className="pb-btn"
              onClick={() => changeClickFilters(() => { setClickOwner(''); setClickPlatform(''); setClickBrand('') })}
            >
              Reset
            </button>
            <button
              type="button"
              className={`pb-btn ${clickFilter !== 'all' ? 'pb-btn-primary' : ''}`}
              onClick={() => changeClickFilters(() => setClickFilter(clickFilter === 'link' ? 'all' : 'link'))}
            >
              {CLICK_FILTER_LABELS[clickFilter]}
            </button>
            <button
              type="button"
              className="pb-btn pb-btn-primary"
              onClick={() => (clicksView === 'all' ? clickQuery.reload() : clickDayQuery.reload())}
            >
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

          {clicksView === 'all' ? (
            <>
              {clickQuery.error ? <p className="pb-status error" role="alert">{clickQuery.error}</p> : null}
              <div className="pb-mini-stats">
                <span>Total links <b>{asNumber(clickTotals.links)}</b></span>
                <span>Clicked links <b>{asNumber(clickTotals.clickedLinks)}</b></span>
                <span>Link clicks <b>{asNumber(clickTotals.linkClicks)}</b></span>
                <span>Ad clicks (lifetime) <b>{asNumber(clickTotals.adClicks)}</b></span>
                <span>Orders <b>{asNumber(clickTotals.orders)}</b></span>
                <span>GMV <b>{asNumber(clickTotals.gmv).toFixed(2)}</b></span>
                <span>Commission <b>{asNumber(clickTotals.commission).toFixed(2)}</b></span>
              </div>
              {clickData?.ordersWithClickId != null && !clickOwner && !clickPlatform && !clickBrand ? (
                <p className={`pb-hint ${asNumber(clickTotals.orders) !== asNumber(clickData.ordersWithClickId) ? 'pb-warn' : ''}`}>
                  Order check: {asNumber(clickTotals.orders)} orders in this list vs {clickData.ordersWithClickId} orders
                  matched to a click ID in total. {asNumber(clickData.ordersWithoutClickId)} more orders have no
                  click ID (PARTIAL / UNMATCHED) and only appear on the Conversions tab.
                </p>
              ) : null}
              <p className="pb-hint">
                Link clicks = (Google Ads cumulative clicks at report time) − (click base reserved when the link
                became active), i.e. the click increment each link carried while active. When the active link reaches
                the click threshold, rotation switches to the newest link that has never been used; older unused links
                are skipped and purged by the daily housekeeping. The list contains every link that has been activated
                ({formatTableValue(clickData?.reachedLinks)}) plus the newest 500 generated links; links that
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
                    {clickRows.length === 0 ? (
                      <tr><td className="pb-empty" colSpan={11}>
                        {clickQuery.loading
                          ? 'Loading...'
                          : clickFilter === 'link'
                            ? 'No link has been reached by the rotation yet.'
                            : 'No click IDs recorded yet.'}
                      </td></tr>
                    ) : clickRows.map((item) => (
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
              <div className="pb-pagination">
                <PaginationControls
                  pagination={toPagination(clickData, clickPage.size)}
                  isLoading={clickQuery.loading}
                  onPageChange={(page) => setClickPage((previous) => ({ ...previous, page }))}
                  onPageSizeChange={(size) => setClickPage({ page: 0, size })}
                />
              </div>
            </>
          ) : (
            <>
              <p className="pb-hint">
                By-day ad metrics come from the Google Ads script snapshots (impressions / clicks / cost, cost
                converted to USD with the latest stored rate), last 7 days. The owner /
                platform / brand filters above apply to the link table only, not to this daily view.
              </p>
              {clickDayQuery.error ? <p className="pb-status error" role="alert">{clickDayQuery.error}</p> : null}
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
                        {clickDayQuery.loading
                          ? 'Loading...'
                          : 'No daily data yet. The Google Ads script writes snapshots on each run; check that it still reports.'}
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
            <button type="button" className="pb-btn" onClick={refreshConversions}>
              Refresh
            </button>
          </div>
          {summaryQuery.error ? <p className="pb-status error" role="alert">{summaryQuery.error}</p> : null}
          {summaryQuery.loading && !summary ? <p className="pb-hint">Loading summary...</p> : null}
          {summary ? (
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
                    onChange={(event) => {
                      setStatsDailyDate(event.target.value)
                      setDailyPage((previous) => ({ ...previous, page: 0 }))
                    }}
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
              {dailyQuery.error ? <p className="pb-status error" role="alert">{dailyQuery.error}</p> : null}
              <OfferPeriodTable
                data={dailyQuery.data}
                loading={dailyQuery.loading}
                sort={dailySort}
                onSortChange={(next) => { setDailySort(next); setDailyPage((previous) => ({ ...previous, page: 0 })) }}
                pageSize={dailyPage.size}
                onPageChange={(page) => setDailyPage((previous) => ({ ...previous, page }))}
                onPageSizeChange={(size) => setDailyPage({ page: 0, size })}
                rowKeyPrefix={selectedDailyDate}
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
              {weeklyQuery.error ? <p className="pb-status error" role="alert">{weeklyQuery.error}</p> : null}
              <div className="pb-table-wrap">
                <table className="pb-table">
                  <thead>
                    <tr>
                      {weekHeader('Week', 'weekFrom')}
                      {weekHeader('Offers', 'offers')}
                      {weekHeader('Impressions', 'impressions')}
                      {weekHeader('Ad Clicks', 'adClicks')}
                      {weekHeader('Ad Cost (USD)', 'adCostUsd')}
                      {weekHeader('Orders', 'orderCount')}
                      {weekHeader('GMV', 'orderAmount')}
                      {weekHeader('Cashback (USD)', 'commission')}
                      {weekHeader('Profit (USD)', 'profitUsd')}
                      {weekHeader('ROAS', 'roas')}
                    </tr>
                  </thead>
                  <tbody>
                    {weeklyTotals.length === 0 ? (
                      <tr><td className="pb-empty" colSpan={10}>
                        {weeklyQuery.loading
                          ? 'Loading...'
                          : 'No weekly data yet. The Google Ads script writes snapshots on each run; check that it still reports.'}
                      </td></tr>
                    ) : weeklyTotals.map((week) => (
                      <tr
                        key={week.weekFrom}
                        className={`pb-row-clickable ${week.weekFrom === selectedWeekFrom ? 'pb-row-selected' : ''}`}
                        onClick={() => selectWeek(week.weekFrom)}
                      >
                        <td>{week.weekFrom} ~ {week.weekTo}</td>
                        <td>{formatTableValue(week.offers)}</td>
                        <td>{formatTableValue(week.impressions)}</td>
                        <td>{formatTableValue(week.adClicks)}</td>
                        <td>{formatMoney(week.adCostUsd)}</td>
                        <td>{formatTableValue(week.orderCount)}</td>
                        <td>{formatMoney(week.orderAmount)}</td>
                        <td>{formatMoney(week.commission)}</td>
                        <td className={asNumber(week.profitUsd) < 0 ? 'pb-negative' : ''}>{formatMoney(week.profitUsd)}</td>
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
                  <select value={selectedWeekFrom} onChange={(event) => selectWeek(event.target.value)}>
                    {[...weeklyTotals].sort((a, b) => (a.weekFrom < b.weekFrom ? 1 : -1)).map((week) => (
                      <option key={week.weekFrom} value={week.weekFrom}>{week.weekFrom} ~ {week.weekTo}</option>
                    ))}
                  </select>
                </label>
              </div>
              <OfferPeriodTable
                data={weeklyQuery.data}
                loading={weeklyQuery.loading}
                sort={weeklySort}
                onSortChange={(next) => { setWeeklySort(next); setWeeklyPage((previous) => ({ ...previous, page: 0 })) }}
                pageSize={weeklyPage.size}
                onPageChange={(page) => setWeeklyPage((previous) => ({ ...previous, page }))}
                onPageSizeChange={(size) => setWeeklyPage({ page: 0, size })}
                rowKeyPrefix={selectedWeekFrom}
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
            USD with the latest stored rate{summary?.usdCnyRate ? ` (1 USD = ${summary.usdCnyRate} CNY)` : ''}.
            It is kept per Google Ads campaign, so a task's cost includes earlier campaigns with the same name that
            were removed or recreated, and the total still counts tasks that have been deleted.
            Commission is treated as USD. Profit = Commission − Ad Cost (USD); ROAS = Commission ÷ Ad Cost (USD),
            above 1.00x means the brand is profitable.
            {' '}Commission here is the raw sum of every postback order (approved + pending + rejected) over the full
            lifetime, with no date filter; Daily Review instead uses effective commission
            (approved + pending x approval rate) and adds 7-day columns, so the two tables are not directly comparable.
            {asNumber(summary?.unconvertedCostTasks) > 0
              ? ` ${summary.unconvertedCostTasks} task(s) have no exchange rate for their currency and are excluded from the totals.`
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
          {taskQuery.error ? <p className="pb-status error" role="alert">{taskQuery.error}</p> : null}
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
                      {taskSort.sortBy === column.id ? (taskSort.sortDir === 'asc' ? ' ▲' : ' ▼') : ' ↕'}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {taskRows.length === 0 ? (
                  <tr><td className="pb-empty" colSpan={taskColumns.length}>
                    {taskQuery.loading ? 'Loading...' : 'No normal tasks found.'}
                  </td></tr>
                ) : taskRows.map((task) => (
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
          <div className="pb-pagination">
            <PaginationControls
              pagination={toPagination(taskQuery.data, taskPage.size)}
              isLoading={taskQuery.loading}
              onPageChange={(page) => setTaskPage((previous) => ({ ...previous, page }))}
              onPageSizeChange={(size) => setTaskPage({ page: 0, size })}
            />
          </div>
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
            <button type="button" className="pb-btn" onClick={() => onShopSortChange?.(nextShopSort)}>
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

          {!affiliatePostBacksLoading && affiliatePostBacks.length === 0 ? (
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
                  {affiliatePostBacks.map((item) => (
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
