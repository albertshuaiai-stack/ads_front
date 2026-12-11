import { useCallback, useEffect, useRef, useState } from 'react'
import { buildQueryString, extractItems, requestApi, toOptionalTrimmedString } from '../lib/adsPortal'
import { buildPaginationState, createInitialPagination } from '../utils/pagination'

export function useAffiliatePostBacks(token, defaultAdsOwner, isAdminView) {
  const [affiliatePostBacks, setAffiliatePostBacks] = useState([])
  const [affiliatePostBacksLoading, setAffiliatePostBacksLoading] = useState(false)
  const [affiliatePostBacksError, setAffiliatePostBacksError] = useState('')
  const [affiliatePostBacksMessage, setAffiliatePostBacksMessage] = useState('')
  const [affiliatePostBackPagination, setAffiliatePostBackPagination] = useState(() =>
    createInitialPagination(),
  )
  const affiliatePostBackPaginationRef = useRef(affiliatePostBackPagination)
  const [affiliatePostBackFilters, setAffiliatePostBackFilters] = useState({
    affiliateSite: '',
    orderNo: '',
    status: '',
    ownerPhoneNumber: '',
    advertiserShopId: '',
    advertiserShopName: '',
  })
  const [affiliatePostBackQueryApplied, setAffiliatePostBackQueryApplied] = useState(false)
  const affiliatePostBackFiltersRef = useRef(affiliatePostBackFilters)
  const [postBackOffers, setPostBackOffers] = useState([])

  // 导入/删除/重新归因后加一, Post Back 页各表据此重新请求当前页 / bumped after import, delete or re-attribution
  const [postBackDataVersion, setPostBackDataVersion] = useState(0)
  // 订单表按商家名排序: '' / 'asc' / 'desc', 后端排序 / server-side shop name sort of the order list
  const [affiliatePostBackShopSort, setAffiliatePostBackShopSortState] = useState('')
  const affiliatePostBackShopSortRef = useRef('')
  const postBackDataVersionRef = useRef(0)
  const offersQueryRef = useRef(null)
  const offersVersionRef = useRef(-1)
  const [postBackImporting, setPostBackImporting] = useState(false)
  const [postBackImportMessage, setPostBackImportMessage] = useState('')
  const [postBackImportError, setPostBackImportError] = useState('')

  useEffect(() => {
    affiliatePostBackFiltersRef.current = affiliatePostBackFilters
  }, [affiliatePostBackFilters])

  useEffect(() => {
    affiliatePostBackPaginationRef.current = affiliatePostBackPagination
  }, [affiliatePostBackPagination])

  const loadAffiliatePostBacks = useCallback(
    async (
      filters = affiliatePostBackFiltersRef.current,
      pageConfig = affiliatePostBackPaginationRef.current,
    ) => {
      setAffiliatePostBacksLoading(true)
      setAffiliatePostBacksError('')

      try {
        const resolvedAdsOwner = isAdminView
          ? toOptionalTrimmedString(filters.ownerPhoneNumber)
          : toOptionalTrimmedString(defaultAdsOwner)

        // offer 汇总不带 offer/订单号条件, 下拉框始终列出全部 offer; 只在 owner/平台/状态变化时重新请求, 翻页不请求
        // the offer summary ignores offer and order no filters and is only refetched when owner/platform/status change
        const offersQuery = buildQueryString({
          adsOwner: resolvedAdsOwner,
          affiliateSite: filters.affiliateSite,
          status: filters.status,
        })
        const needOffers = offersQueryRef.current !== offersQuery || offersVersionRef.current !== postBackDataVersionRef.current
        const shopSort = affiliatePostBackShopSortRef.current
        const [response, offers] = await Promise.all([
          requestApi(
            `/postback${buildQueryString({
              adsOwner: resolvedAdsOwner,
              affiliateSite: filters.affiliateSite,
              orderNo: filters.orderNo,
              status: filters.status,
              advertiserShopId: filters.advertiserShopId,
              advertiserShopName: filters.advertiserShopName,
              sortBy: shopSort ? 'advertiserShopName' : undefined,
              sortDir: shopSort || undefined,
              page: pageConfig.page,
              size: pageConfig.size,
            })}`,
            { token },
          ),
          needOffers
            ? requestApi(`/postback/offers${offersQuery}`, { token }).catch(() => null)
            : Promise.resolve(null),
        ])
        setAffiliatePostBacks(extractItems(response))
        setAffiliatePostBackPagination(buildPaginationState(response, pageConfig))
        if (needOffers && Array.isArray(offers)) {
          offersQueryRef.current = offersQuery
          offersVersionRef.current = postBackDataVersionRef.current
          setPostBackOffers(offers)
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        setAffiliatePostBacksError(message)
      } finally {
        setAffiliatePostBacksLoading(false)
      }
    },
    [defaultAdsOwner, isAdminView, token],
  )

  // admin 选 All owners 时不传 adsOwner, 后端按全部账号统计 / no owner means all owners
  const statsOwner = useCallback(() => {
    const selected = isAdminView
      ? toOptionalTrimmedString(affiliatePostBackFilters.ownerPhoneNumber)
      : null
    if (selected) {
      return selected
    }
    return isAdminView ? null : toOptionalTrimmedString(defaultAdsOwner)
  }, [defaultAdsOwner, isAdminView, affiliatePostBackFilters.ownerPhoneNumber])

  // Post Back 页各表按需请求: 只请求当前显示的那一页, 统计/排序/分页都在后端算好
  // On-demand fetcher for the Post Back tables: only the visible page is requested, computed server-side
  // params.adsOwner 为空时用当前 owner 范围 / an empty params.adsOwner falls back to the current owner scope
  const fetchPostBackData = useCallback(
    (path, params = {}) => {
      const { adsOwner, ...rest } = params
      return requestApi(
        `/postback/${path}${buildQueryString({ adsOwner: toOptionalTrimmedString(adsOwner) || statsOwner(), ...rest })}`,
        { token },
      )
    },
    [token, statsOwner],
  )

  const setAffiliatePostBackShopSort = useCallback((value) => {
    affiliatePostBackShopSortRef.current = value
    setAffiliatePostBackShopSortState(value)
  }, [])

  const refreshAll = useCallback(async () => {
    postBackDataVersionRef.current += 1
    setPostBackDataVersion(postBackDataVersionRef.current)
    await loadAffiliatePostBacks()
  }, [loadAffiliatePostBacks])

  const importPostBackCsv = useCallback(
    async (file, platform) => {
      if (!file) {
        return
      }
      setPostBackImporting(true)
      setPostBackImportMessage('')
      setPostBackImportError('')
      try {
        const formData = new FormData()
        formData.append('file', file)
        formData.append('platform', platform || 'BonusArrive')
        const response = await requestApi('/postback/import', {
          method: 'POST',
          token,
          body: formData,
        })
        setPostBackImportMessage(
          `Imported ${response?.imported ?? 0} rows; task-level ${response?.partial ?? 0}, ` +
            `unmatched ${response?.unmatched ?? 0}, skipped ${response?.skipped ?? 0}.`,
        )
        await refreshAll()
      } catch (error) {
        setPostBackImportError(error instanceof Error ? error.message : 'Unknown error')
      } finally {
        setPostBackImporting(false)
      }
    },
    [token, refreshAll],
  )

  const deletePostBack = useCallback(
    async (id) => {
      try {
        await requestApi(`/postback/${id}`, { method: 'DELETE', token })
        await refreshAll()
        return ''
      } catch (error) {
        return error instanceof Error ? error.message : 'Unknown error'
      }
    },
    [token, refreshAll],
  )

  const reattributePostBacks = useCallback(async () => {
    try {
      const query = buildQueryString({ adsOwner: statsOwner(), size: 1000 })
      const response = await requestApi(`/postback/reattribute${query}`, { method: 'POST', token })
      await refreshAll()
      return `Scanned ${response?.scanned ?? 0}; task-level ${response?.partial ?? 0}, ` +
        `exact ${response?.matched ?? 0}, changed ${response?.changed ?? 0}.`
    } catch (error) {
      return error instanceof Error ? error.message : 'Unknown error'
    }
  }, [token, statsOwner, refreshAll])

  return {
    affiliatePostBacks, setAffiliatePostBacks,
    affiliatePostBacksLoading, setAffiliatePostBacksLoading,
    affiliatePostBacksError, setAffiliatePostBacksError,
    affiliatePostBacksMessage, setAffiliatePostBacksMessage,
    affiliatePostBackPagination, setAffiliatePostBackPagination,
    affiliatePostBackPaginationRef,
    affiliatePostBackFilters, setAffiliatePostBackFilters,
    affiliatePostBackQueryApplied, setAffiliatePostBackQueryApplied,
    affiliatePostBackFiltersRef,
    loadAffiliatePostBacks,
    postBackOffers,
    fetchPostBackData, postBackDataVersion,
    affiliatePostBackShopSort, setAffiliatePostBackShopSort,
    postBackImporting, postBackImportMessage, postBackImportError,
    importPostBackCsv, deletePostBack, reattributePostBacks, refreshAll,
  }
}
