# ads_front — 换链系统管理后台前端

React 19 + Vite。构建产物部署到 track.lunalvabeau.com，与 ads_runner 同域。

**AI 回复一律用中文**（说明、总结、进度汇报都用中文；代码、命令、文件名、报错原文保持原样）。

## 系统全景（本仓库是其中一环）

广告联盟链接自动换链系统，共三个独立仓库（都在 GitHub，工作区通常放在 `TestTool/` 下并排）：
- **ads_front（本仓库）**：管理后台前端，Normal/Matrix 任务、ShiftLink、Post Back 统计管理，并生成贴到 Google Ads 的脚本模板。
- **ads_runner**：后端服务（Spring Boot 3 + Java 17，端口 8080，Windows 服务器 `C:\ads_app` 部署），定时生成联盟链接、换链调度（最新优先）、点击/花费上报、postback 归因。
- **lunalvabeau_site**：对外联盟导购内容站（React 静态站，lunalvabeau.com），投放落地载体。

数据流：本仓库生成的 Google Ads 脚本每小时调后端拉模板 + 上报点击/花费；联盟订单 postback 回调后端归因；本仓库的 Conversions 页展示 ROAS 等投入产出。后端接口协议详见 ads_runner 仓库的 `AGENTS.md`。

## 结构（重要：先读这个再动手）

- `src/App.jsx`：**超大集中式编排文件（6000+ 行）**，持有全部页面状态、API 调用和弹窗逻辑，把 props 分发给各 Section 组件。加功能时通常要同时改 App.jsx（状态+handler）和 Section 组件（展示+回调）。
- `src/components/<XxxSection>/`：各功能面板，只做展示与交互，通过 `onXxx` 回调调 App 的 handler。
  - `NormalAdsManagementSection` / `MatrixAdsManagementSection`：任务管理（Pause/Active/Edit/Delete）。
  - `ShiftLinkManagementSection`：链接管理（列表、批量导入、文件夹导入）。Status 列与 Pause/Active 按钮待移除（见下）。
  - `AffiliatePostBackManagementSection`：Post Back 三页签（Click / Conversions / Historical Import），投入产出统计在这里。
  - `GoogleAdsScriptPanel`：**生成贴到 Google Ads 的脚本模板**（见下）。
- `src/hooks/`：useAffiliatePostBacks、useShiftLinks 等，封装 requestApi 调用。
- `src/constants/`、`src/utils/formatters.js`（状态文案/Pause 按钮文案）、`src/lib/adsPortal.js`。

## API 约定

- `requestApi(path, { token })`：登录 token 走 header `AMtoken`。
- 对外开放接口（拉模板、点击上报）不用 token，用 `api_key` query param。

## Google Ads 脚本（GoogleAdsScriptPanel.jsx）

脚本模板是前后端协议的一部分，改它要同步考虑后端：
- 每次运行先 POST `/api/track/report`（body `{data:[{id,name,status,clicks,cost,currency}]}`，`api_key` 在 URL query）上报**累计**点击数和花费（`metrics.costMicros` 换算，账户币种 `AdsApp.currentAccount().getCurrencyCode()`）。查询 `campaign.status != REMOVED`，`id`/`status` 供后端按 campaign 记花费台账，PAUSED 行后端只记花费不换链。
- `AdsApp.search` 返回**嵌套对象**：`row.campaign.name`、`row.metrics.clicks`，不是 `row['campaign.name']`（踩过坑，全部数据变 null）。
- 再逐 campaign GET `/api/normal/ads|/api/matrix/ads?campaign_name=...&api_key=...` 拿模板（纯文本，`{lpurl}` 占位），`mutateAll` + partialFailure 写 tracking template，瞬时错误自动重试。
- 上报完 daily 后 `runActions()`：带本账户全部系列名 POST `/api/script/actions/claim` 领后台批准的操作（暂停系列 / 加否定词），POST `/api/script/actions/result` 回写。"否定词已存在"包括系列上挂的共享否定词列表；冲突检查只看启用中的关键词。脚本顶部 `APPLY_ACTIONS = false` 时只预览（回写 `preview: true`）；加否定词前检查是否会挡住本系列关键词（词组 = 连续出现，精确 = 完全相同），会挡住就回 FAILED 不加。模板是 JS 字符串，改完要用 `new Function(script)` 验一下语法。
- **Ad Sync (Manual)** 独立标签：新增缺失广告组/关键词/否定词/RSA/站内链接；RSA/站内链接优先用广告组级 `finalUrl`（Product/Coupon 核验子页）；同文案站内链接若落地 URL 变了会更新（`site~`）；建好三分组后删默认「广告组 1」/「Ad group 1」。拉 `POST /api/script/ads-sync/fetch`，回写 `POST /api/script/ads-sync/result`；配置由 `bonusarrive_offers/13_push_ads_sync.bat` 推到 `/api/ads-sync/import`。顶部 `APPLY_CHANGES = false` 默认预览；`MAX_CAMPAIGNS_PER_RUN = 25`。
- **拆分后的系列（2026-12-24）：** 一个 offer 拆成多个系列（`EufyUSExact` 等），fetch 会把账户里还没有的系列配置标 `missing: true` 一起返回。脚本用 `AdsApp.bulkUploads()` 新建（Search、仅 Google 搜索网络、Daily、状态 Paused），日预算 = 老系列日预算 × 该组在老系列近 30 天的花费占比（无花费按点击，再没有平均分）；`APPLY_CREATE_CAMPAIGNS = false` 默认只预览。`APPLY_LEGACY_PAUSE = false`：配置里 `legacyCampaignName` 指向的老系列，在其全部新系列都已存在时才暂停。位置、语言、出价设置脚本不复制，启用前在 Google Ads 核对（新建默认暂停）。`MAX_CREATE_CAMPAIGNS_PER_RUN = 50`。
- 服务器地址走 env：`VITE_ADS_SCRIPT_NORMAL_BASE_URL` / `VITE_ADS_SCRIPT_MATRIX_BASE_URL`（见 `.env.production`，默认 `https://track.lunalvabeau.com`）。
- Ads Advisor 页的 Script Actions / Approval & Cash Flow 两个标签页是独立组件（`AdsAdvisorSection/` 下的 `ScriptActionsPanel` / `ApprovalPanel`），共用页头的 Owner 筛选。
- **后端协议变化（如新增 cost 字段）后，用户必须重新复制脚本贴到 Google Ads，旧脚本不会自动更新**。

## 投入产出页（Conversions）要点

- 数据来自 `GET /postback/stats`，字段：tasks[]（每任务 adCost/adCostUsd/commission/profitUsd/roas/refundedOrderCount/conversionRate 等）和汇总。
- By Normal Task 表列头可点击排序（taskSortKey/taskSortDir），决策列在前（Campaign/Orders/Refunded/Conversion/Ad Cost USD/Profit/ROAS），参考列在后。
- 利润为负、退单>0 红色显示（`.pb-negative`）。
- Summary 切换 All time / By day / By week：By day 用 `stats.daily`（最近 7 天，每天每 offer 一行）；By week 用 `stats.weekly`（以今天为终点每 7 天一段，最近 8 段），上方 Weekly Trend 每周合计（点击行选周），下方选中周的 offer 明细。两者共用 `OfferPeriodTable`。
- **统计列表统一方案（所有统计/明细类表格都必须遵守，新增表也一样）**：
  1. **后端分页，按需请求**：前端不拿全量数据。每张表只请求当前显示的那一页，筛选、排序、分页、合计都由后端算好返回（响应同 Spring Page：`content/number/size/totalElements/totalPages`，另带 `totals`）。只有当前页签/视图可见时才请求（`usePostBackQuery` 的 `enabled`）。Post Back 页接口：`/postback/click-summary/page`、`/postback/stats/summary`、`/postback/stats/tasks`、`/postback/stats/daily`、`/postback/stats/day-totals`、`/postback/stats/weekly`，订单列表 `/postback` 支持 `sortBy=advertiserShopName`。默认 20 条/页（可选 10/20/50），筛选/排序/每页条数变化时回到第 1 页；顶部统计数字由后端按全部筛选结果算，不只算当前页。旧的全量接口 `/postback/stats` 只保留给 `pull_test_results.js`，页面不要再用。
  2. **有 Offer ID 列**：按 offer/任务分行的表都要显示 Offer ID（后端字段 `offerId`，由 `offerIdOf(affiliateUrl)` 取 `ad=`/`a=`/`advertiserid=`）。后端新增统计行时同步带 `offerId`；前端缺失时按 Task ID 从 `stats.tasks` 回退（`offerIdByTask`）。按平台/按周这类一行含多个 offer 的汇总表不加。
  - 统计表列头可点击排序（`useSortedRows`：降序 → 升序 → 默认，数字串按数值、空值排最后）。
- Postback Orders 表、Click 表、By Normal Task 表、By day / By week 明细表都有 Offer ID 列（后端 `offerId`，BonusArrive 联盟链接 `ad=`）。Click Time 在平台没回传时显示后端估算值，前缀 `≈`，悬停看区间（`renderClickTime`）。Click 页统计下方的 Order check 对比列表订单数与后端 `ordersWithClickId`，只在未选 Owner/平台/品牌筛选时显示。
- Postback Orders 区有 Offer 下拉筛选（选项来自 `GET /postback/offers`，按商家 ID 分组、无 ID 按名称，跟随 owner/平台/状态筛选）；选中后带 `advertiserShopId`/`advertiserShopName` 重查 `/postback` 列表（`filterAffiliatePostBacksByOffer`），并在订单表上方显示该 offer 的统计条。

## 落地页 / Gmail Link Rules

- Email Management 有 `browserType`（1=AdsPower Browser，2=比特浏览器）、`envSerial`（对应浏览器里的环境编号）、`platformPwd`（返利平台密码）、`twoFaUrl`，供 `lunalvabeau_site/landing_collector` 采集工具读取；采集脚本的 `targets` 可限定邮箱/平台/广告。
- Gmail Link Rules：Match ID 可留空（后端自增 `GL000001`）；Status 列按钮切换 RUNNING / DISABLED（`handleToggleGmailPlatformLinkStatus`）。原上方的 History Data Entry 表已从页面移除。
- Shift Links → Import from Folder：结构为 `CashBack/邮箱/平台/商家.txt`（`parseFolderShiftLinks` 取最后三级），整批 POST `/landing-import` 由后端处理建规则、跳过 DISABLED、去重。

## 已定设计

- ShiftLink 链接**没有状态概念**：停投/恢复只由 Normal/Matrix 任务（Ads 级）控制，列表只有 Edit/Delete。早期版本有 Status 列和 Pause/Active 按钮，已按"链接状态无意义、会导致 ads 一直用同一条链"的结论移除。
- Normal 任务有 Overall Rank / Platform Rank 两列（后端 `overallRank` / `platformRank`），编辑弹窗可改，编辑时留空提交 0 让后端清空；批量同步由 `bonusarrive_offers/10_sync_normal_ranks.bat` 做。两个排名列和 Google Ads Launched 列头可点击排序，走后端 `sortBy`/`sortDir`（`normalAdsSort`，排名先升序、投放标记先降序，第三次点击恢复默认），因为列表是后端分页。Google Ads Launched 默认由后端根据脚本上报判定；编辑弹窗可选 Auto / Yes (forced) / No (forced)（payload `googleAdsLaunchedMode`），强制设置的列表里显示 "(manual)"，之后上报不再改它，选回 Auto 才恢复自动。
- Normal/Matrix 任务编辑弹窗在 App.jsx（payload 见 `handleSaveNormalAds` 一带），字段名是后端拼写 `campainName`/`affiliteUrl`（历史拼写，别改）。
- 验证：`npm run build` 必须通过。
