import './PageHeader.css'

function PageHeader({
  title,
  runningNormalAdsCount,
  normalAdsTotalCount,
  runningMatrixAdsCount,
  matrixAdsTotalCount,
}) {
  return (
    <header className="page-header">
      <h1>{title}</h1>

      <div className="page-header__meta">
        <div className="page-header__meta-right">
          <div>
            <strong>Normal Ads Tasks:</strong> {runningNormalAdsCount} / {normalAdsTotalCount ?? '—'}
          </div>
          <div>
            <strong>Matrix Ads Tasks:</strong> {runningMatrixAdsCount} / {matrixAdsTotalCount ?? '—'}
          </div>
        </div>
      </div>
    </header>
  )
}

export default PageHeader
