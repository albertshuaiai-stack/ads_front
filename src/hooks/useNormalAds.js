// 普通广告模块状态与数据加载 / Normal ADs module state and data loading
import { useCallback, useEffect, useRef, useState } from 'react'
import { buildOwnerQueryParams, buildQueryString, extractItems, requestApi } from '../lib/adsPortal'
import { createInitialPagination, buildPaginationState } from '../utils/pagination'

export function useNormalAds(token) {
  const [normalAds, setNormalAds] = useState([])
  const [normalAdsLoading, setNormalAdsLoading] = useState(false)
  const [normalAdsError, setNormalAdsError] = useState('')
  const [normalAdsMessage, setNormalAdsMessage] = useState('')
  const [normalAdsPagination, setNormalAdsPagination] = useState(() => createInitialPagination())
  const normalAdsPaginationRef = useRef(normalAdsPagination)
  const [editingNormalAdsId, setEditingNormalAdsId] = useState(null)
  const [normalCampainName, setNormalCampainName] = useState('')
  const [normalCampainCountry, setNormalCampainCountry] = useState('')
  const [normalPlatformName, setNormalPlatformName] = useState('')
  const [normalAffiliteUrl, setNormalAffiliteUrl] = useState('')
  const [normalLandingPageUrl, setNormalLandingPageUrl] = useState('')
  const [normalDynamicProxyInfo, setNormalDynamicProxyInfo] = useState('')
  const [normalIntervalTime, setNormalIntervalTime] = useState('5')
  const [normalStatus, setNormalStatus] = useState('RUNNING')
  const [normalOverallRank, setNormalOverallRank] = useState('')
  const [normalPlatformRank, setNormalPlatformRank] = useState('')
  // AUTO = 按 Google Ads 上报判断, YES / NO = 强制设置 / AUTO follows the reports, YES / NO force the flag
  const [normalLaunchedMode, setNormalLaunchedMode] = useState('AUTO')
  const [savingNormalAds, setSavingNormalAds] = useState(false)
  const [showNormalAdsModal, setShowNormalAdsModal] = useState(false)
  const [normalAdsFilters, setNormalAdsFilters] = useState({
    campainName: '',
    platformName: '',
    status: '',
    ownerPhoneNumber: '',
  })
  const [normalAdsQueryApplied, setNormalAdsQueryApplied] = useState(false)
  const normalAdsFiltersRef = useRef(normalAdsFilters)
  // 后端排序: sortBy 为 overallRank / platformRank / googleAdsLaunched, 空值总在最后 / server-side sort, empty values last
  const [normalAdsSort, setNormalAdsSortState] = useState({ sortBy: '', sortDir: '' })
  const normalAdsSortRef = useRef(normalAdsSort)
  const setNormalAdsSort = useCallback((next) => {
    normalAdsSortRef.current = next
    setNormalAdsSortState(next)
  }, [])

  useEffect(() => {
    normalAdsFiltersRef.current = normalAdsFilters
  }, [normalAdsFilters])

  useEffect(() => {
    normalAdsPaginationRef.current = normalAdsPagination
  }, [normalAdsPagination])

  const loadNormalAds = useCallback(
    async (filters = {}, pageConfig = normalAdsPaginationRef.current) => {
      setNormalAdsLoading(true)
      setNormalAdsError('')

      try {
        const { ownerPhoneNumber, ...restFilters } = filters || {}
        const path = `/normal-ads${buildQueryString({
          ...restFilters,
          ...buildOwnerQueryParams(ownerPhoneNumber),
          ...normalAdsSortRef.current,
          page: pageConfig.page,
          size: pageConfig.size,
        })}`
        const response = await requestApi(path, { token })
        setNormalAds(extractItems(response))
        setNormalAdsPagination(buildPaginationState(response, pageConfig))
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Unknown error'
        setNormalAdsError(message)
      } finally {
        setNormalAdsLoading(false)
      }
    },
    [token],
  )

  return {
    normalAds, setNormalAds,
    normalAdsLoading, setNormalAdsLoading,
    normalAdsError, setNormalAdsError,
    normalAdsMessage, setNormalAdsMessage,
    normalAdsPagination, setNormalAdsPagination,
    normalAdsPaginationRef,
    editingNormalAdsId, setEditingNormalAdsId,
    normalCampainName, setNormalCampainName,
    normalCampainCountry, setNormalCampainCountry,
    normalPlatformName, setNormalPlatformName,
    normalAffiliteUrl, setNormalAffiliteUrl,
    normalLandingPageUrl, setNormalLandingPageUrl,
    normalDynamicProxyInfo, setNormalDynamicProxyInfo,
    normalIntervalTime, setNormalIntervalTime,
    normalStatus, setNormalStatus,
    normalOverallRank, setNormalOverallRank,
    normalPlatformRank, setNormalPlatformRank,
    normalLaunchedMode, setNormalLaunchedMode,
    savingNormalAds, setSavingNormalAds,
    showNormalAdsModal, setShowNormalAdsModal,
    normalAdsFilters, setNormalAdsFilters,
    normalAdsQueryApplied, setNormalAdsQueryApplied,
    normalAdsFiltersRef,
    normalAdsSort, setNormalAdsSort,
    loadNormalAds,
  }
}
