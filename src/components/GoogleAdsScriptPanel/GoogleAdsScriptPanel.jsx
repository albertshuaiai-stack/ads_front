import { useState } from 'react'
import './GoogleAdsScriptPanel.css'

// 脚本服务器地址走环境变量配置(见 .env.production / .env.development.local), 未配置时回退默认域名
// Script server base URL comes from env config; falls back to the default domain
const ADS_SCRIPT_NORMAL_BASE_URL =
  import.meta.env.VITE_ADS_SCRIPT_NORMAL_BASE_URL || 'https://track.lunalvabeau.com'
const ADS_SCRIPT_MATRIX_BASE_URL =
  import.meta.env.VITE_ADS_SCRIPT_MATRIX_BASE_URL || 'https://track.lunalvabeau.com'

// 高频替换场景: setTrackingTemplate 不返回服务端结果, 失败只写进更改日志, 文本日志会一直显示成功。
// 改为 mutateAll + partialFailure, 逐条读取 isSuccessful/getErrorMessages, 并对瞬时错误自动重试。
// High-frequency sync: mutateAll exposes per-campaign server errors and retries transient failures.
function buildGoogleAdsScript(apiBaseUrl, modeLabel, reportUrl, dailyUrl, actionsUrl, actionsResultUrl) {
  return `// Google Ads auto tracking template script (high frequency safe)
// Server: ${apiBaseUrl}
// Mode: ${modeLabel}
// Note: unchanged templates are skipped, so frequent runs do not spam mutations.
// Clicks: real campaign clicks are reported first, and the server rotates links by clicks.
// Daily: per-day stats, campaign settings and search terms are reported for the daily review.
// Actions: approved actions from Ads Advisor (pause campaign / add negative keyword).
//          APPLY_ACTIONS = false only previews them (results show in Ads Advisor > Script Actions).

var API_BASE_URL = '${apiBaseUrl}';
var API_REPORT_URL = '${reportUrl}';
var API_DAILY_URL = '${dailyUrl}';
var API_ACTIONS_URL = '${actionsUrl}';
var API_ACTIONS_RESULT_URL = '${actionsResultUrl}';
// 先保持 false 看预览结果, 确认无误后改成 true 才会真正暂停/加否定词
// Keep false to preview; switch to true only after the previews look right
var APPLY_ACTIONS = false;
var DAILY_LOOKBACK_DAYS = 7;
var FIRST_SPEND_LOOKBACK_DAYS = 180;
var MAX_SEARCH_TERMS = 1000;
var BATCH_SIZE = 50;
var MAX_RETRIES = 3;
var MAX_TEMPLATE_BYTES = 2048;

function main() {
  if (isMccAccount()) {
    var accountIterator = MccApp
      .accounts()
      .withCondition('CanManageClients = FALSE')
      .get();

    while (accountIterator.hasNext()) {
      MccApp.select(accountIterator.next());
      processAccount();
    }
  } else {
    processAccount();
  }
}

function isMccAccount() {
  try {
    return MccApp.accounts().get().hasNext();
  } catch (e) {
    return false;
  }
}

// 先上报 campaign 累计真实点击数, 服务端据此换链; 上报失败不影响模板同步
// 换链只由真实点击驱动: 与上次换链时的点击数差值达到 displayNumber 才换, 与脚本执行频率无关
// 带 campaign id 和状态: 服务端按 id 记花费台账, 删除/重建同名广告后历史投入不丢; 暂停的广告只记花费不换链
// Report lifetime clicks; rotation happens only when clicks grow past the recorded base.
// Campaign id and status let the server keep a per-campaign cost ledger; paused campaigns only update cost.
function reportClicks() {
  try {
    var rows = AdsApp.search(
        'SELECT campaign.id, campaign.name, campaign.status, metrics.clicks, metrics.cost_micros FROM campaign ' +
        'WHERE campaign.status != REMOVED');
    // 花费单位是账户币种, 服务端按汇率折算 USD / cost is in account currency; the server converts it to USD
    var currency = AdsApp.currentAccount().getCurrencyCode();
    var data = [];
    while (rows.hasNext()) {
      var row = rows.next();
      // AdsApp.search 返回嵌套对象 row.campaign.name, 不是扁平键 'campaign.name'
      var name = row.campaign ? row.campaign.name : null;
      var clicks = row.metrics ? Number(row.metrics.clicks) : 0;
      var costMicros = row.metrics ? Number(row.metrics.costMicros) : 0;
      if (!name) {
        continue;
      }
      data.push({
        id: row.campaign.id != null ? String(row.campaign.id) : null,
        name: name,
        status: row.campaign.status || null,
        clicks: isNaN(clicks) ? 0 : clicks,
        cost: isNaN(costMicros) ? 0 : Math.round(costMicros / 10000) / 100,
        currency: currency
      });
    }
    console.log('click report payload=' + JSON.stringify(data));
    var response = UrlFetchApp.fetch(API_REPORT_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({data: data}),
      muteHttpExceptions: true,
      followRedirects: true
    });
    console.log('click report sent campaigns=' + data.length +
        ' http=' + response.getResponseCode());
  } catch (e) {
    console.error('click report failed: ' + e);
  }
}

// 按天 x 网络数据、广告系列设置、近 7 天搜索词, 供后台每日复盘; 失败不影响换链
// Daily stats per network, campaign settings and last-7-day search terms for the review; never blocks rotation
function reportDaily() {
  try {
    var account = AdsApp.currentAccount();
    var tz = account.getTimeZone();
    var today = Utilities.formatDate(new Date(), tz, 'yyyy-MM-dd');
    var from = Utilities.formatDate(new Date(Date.now() - DAILY_LOOKBACK_DAYS * 86400000), tz, 'yyyy-MM-dd');
    var during = "segments.date BETWEEN '" + from + "' AND '" + today + "'";

    var campaigns = {};
    var settingFields = 'campaign.name, campaign.network_settings.target_google_search, ' +
        'campaign.network_settings.target_search_network, campaign.network_settings.target_content_network, ' +
        'campaign.geo_target_type_setting.positive_geo_target_type, campaign.bidding_strategy_type, ' +
        'campaign_budget.amount_micros';
    var settingRows = safeSearch('SELECT ' + settingFields + ', campaign.target_spend.cpc_bid_ceiling_micros ' +
        'FROM campaign WHERE campaign.status = ENABLED') ||
        safeSearch('SELECT ' + settingFields + ' FROM campaign WHERE campaign.status = ENABLED') || [];
    settingRows.forEach(function (row) {
      var c = row.campaign || {};
      var ns = c.networkSettings || {};
      var geo = c.geoTargetTypeSetting || {};
      var ts = c.targetSpend || {};
      if (!c.name) {
        return;
      }
      campaigns[c.name] = {
        name: c.name,
        googleSearch: ns.targetGoogleSearch === true,
        searchPartners: ns.targetSearchNetwork === true,
        displayNetwork: ns.targetContentNetwork === true,
        geoTargetType: geo.positiveGeoTargetType || null,
        biddingStrategy: c.biddingStrategyType || null,
        dailyBudget: micros(row.campaignBudget ? row.campaignBudget.amountMicros : null),
        cpcCeiling: micros(ts.cpcBidCeilingMicros)
      };
    });

    (safeSearch('SELECT campaign.name, metrics.search_impression_share, ' +
        'metrics.search_budget_lost_impression_share, metrics.search_rank_lost_impression_share ' +
        'FROM campaign WHERE campaign.status = ENABLED AND ' + during) || []).forEach(function (row) {
      var item = row.campaign ? campaigns[row.campaign.name] : null;
      var m = row.metrics || {};
      if (!item) {
        return;
      }
      item.searchImpressionShare = ratio(m.searchImpressionShare);
      item.budgetLostShare = ratio(m.searchBudgetLostImpressionShare);
      item.rankLostShare = ratio(m.searchRankLostImpressionShare);
    });

    var daily = [];
    (safeSearch('SELECT campaign.name, segments.date, segments.ad_network_type, metrics.impressions, ' +
        'metrics.clicks, metrics.cost_micros FROM campaign WHERE campaign.status != REMOVED AND ' + during) || [])
        .forEach(function (row) {
          var m = row.metrics || {};
          if (!row.campaign || !row.segments) {
            return;
          }
          daily.push({
            name: row.campaign.name,
            date: row.segments.date,
            network: row.segments.adNetworkType || 'UNKNOWN',
            impressions: Number(m.impressions) || 0,
            clicks: Number(m.clicks) || 0,
            cost: micros(m.costMicros) || 0
          });
        });

    var terms = [];
    (safeSearch('SELECT campaign.name, search_term_view.search_term, metrics.impressions, metrics.clicks, ' +
        'metrics.cost_micros FROM search_term_view WHERE metrics.clicks > 0 AND ' + during +
        ' ORDER BY metrics.cost_micros DESC LIMIT ' + MAX_SEARCH_TERMS) || []).forEach(function (row) {
      var m = row.metrics || {};
      if (!row.campaign || !row.searchTermView) {
        return;
      }
      terms.push({
        name: row.campaign.name,
        term: row.searchTermView.searchTerm,
        impressions: Number(m.impressions) || 0,
        clicks: Number(m.clicks) || 0,
        cost: micros(m.costMicros) || 0
      });
    });

    // 每个广告系列首次产生花费的日期 = 真正上架日 / first day with spend per campaign = real launch date
    var firstSpend = {};
    var spendFrom = Utilities.formatDate(new Date(Date.now() - FIRST_SPEND_LOOKBACK_DAYS * 86400000), tz, 'yyyy-MM-dd');
    (safeSearch('SELECT campaign.name, segments.date FROM campaign WHERE campaign.status != REMOVED AND ' +
        "metrics.cost_micros > 0 AND segments.date BETWEEN '" + spendFrom + "' AND '" + today + "'") || [])
        .forEach(function (row) {
          if (!row.campaign || !row.segments) {
            return;
          }
          var name = row.campaign.name;
          if (!firstSpend[name] || row.segments.date < firstSpend[name]) {
            firstSpend[name] = row.segments.date;
          }
        });

    var payload = {
      currency: account.getCurrencyCode(),
      reportDate: today,
      campaigns: Object.keys(campaigns).map(function (key) { return campaigns[key]; }),
      daily: daily,
      searchTerms: terms,
      firstSpend: Object.keys(firstSpend).map(function (key) { return {name: key, date: firstSpend[key]}; })
    };
    var response = UrlFetchApp.fetch(API_DAILY_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify(payload),
      muteHttpExceptions: true,
      followRedirects: true
    });
    console.log('daily report sent campaigns=' + payload.campaigns.length + ' daily=' + daily.length +
        ' terms=' + terms.length + ' http=' + response.getResponseCode());
  } catch (e) {
    console.error('daily report failed: ' + e);
  }
}

function safeSearch(query) {
  try {
    var iterator = AdsApp.search(query);
    var rows = [];
    while (iterator.hasNext()) {
      rows.push(iterator.next());
    }
    return rows;
  } catch (e) {
    console.error('daily query failed: ' + e + ' query=' + query);
    return null;
  }
}

function micros(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  var number = Number(value);
  return isNaN(number) ? null : Math.round(number / 10000) / 100;
}

function ratio(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  var number = Number(value);
  return isNaN(number) ? null : number;
}

// 执行后台批准的操作; 本账户里没有的系列不回写, 留给 MCC 下的其他账户
// Run approved actions; campaigns not in this account are left for other accounts under the MCC
// 带上本账户的系列名去领: 后端只下发并锁定这些系列的操作 (15 分钟), 分账户安装或 MCC 都不会互相抢
// Claim with this account's campaign names: the server hands out and locks (15 min) only those campaigns' actions
function claimActions(names) {
  try {
    var response = UrlFetchApp.fetch(API_ACTIONS_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({campaigns: names}),
      muteHttpExceptions: true,
      followRedirects: true
    });
    if (response.getResponseCode() != 200) {
      console.error('actions claim http ' + response.getResponseCode());
      return [];
    }
    return JSON.parse(response.getContentText()).actions || [];
  } catch (e) {
    console.error('actions claim failed: ' + e);
    return [];
  }
}

function runActions() {
  var campaigns = {};
  var names = [];
  var iterator = AdsApp.campaigns().withCondition('Status != REMOVED').get();
  while (iterator.hasNext()) {
    var c = iterator.next();
    campaigns[c.getName().toLowerCase()] = c;
    names.push(c.getName());
  }
  if (names.length === 0) {
    return;
  }
  var actions = claimActions(names);
  if (actions.length === 0) {
    return;
  }

  var results = [];
  var negativeCache = {};
  var keywordCache = {};
  actions.forEach(function (action) {
    var campaign = campaigns[String(action.campaignName || '').toLowerCase()];
    if (!campaign) {
      return;
    }
    try {
      if (action.actionType === 'PAUSE_CAMPAIGN') {
        results.push(pauseAction(action, campaign));
      } else if (action.actionType === 'ADD_NEGATIVE') {
        results.push(negativeAction(action, campaign, negativeCache, keywordCache));
      } else {
        results.push({id: action.id, status: 'FAILED', message: 'unknown action type ' + action.actionType});
      }
    } catch (e) {
      results.push({id: action.id, status: 'FAILED', message: String(e)});
    }
  });
  if (results.length === 0) {
    return;
  }
  try {
    var post = UrlFetchApp.fetch(API_ACTIONS_RESULT_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({preview: !APPLY_ACTIONS, results: results}),
      muteHttpExceptions: true,
      followRedirects: true
    });
    console.log('actions ' + (APPLY_ACTIONS ? 'applied' : 'previewed') + '=' + results.length +
        ' http=' + post.getResponseCode());
  } catch (e) {
    console.error('actions result post failed: ' + e);
  }
}

function pauseAction(action, campaign) {
  if (campaign.isPaused()) {
    return {id: action.id, status: 'SKIPPED', message: 'already paused'};
  }
  if (!APPLY_ACTIONS) {
    return {id: action.id, status: 'PREVIEW', message: 'would pause campaign'};
  }
  campaign.pause();
  console.log('paused: ' + campaign.getName());
  return {id: action.id, status: 'APPLIED', message: 'campaign paused'};
}

// 否定词按 Google 规则判断会不会挡住本系列的关键词: 词组 = 连续出现, 精确 = 完全相同
// Refuse a negative that would block one of the campaign's own keywords: phrase = contiguous words, exact = same text
function negativeAction(action, campaign, negativeCache, keywordCache) {
  var text = String(action.keywordText || '').toLowerCase().trim();
  var exact = action.matchType === 'EXACT';
  var id = campaign.getId();
  // 系列自己的否定词 + 挂在系列上的共享否定词列表都算"已存在" / campaign negatives plus attached shared lists count as existing
  if (!negativeCache[id]) {
    negativeCache[id] = {};
    var negatives = campaign.negativeKeywords().get();
    while (negatives.hasNext()) {
      var n = negatives.next();
      negativeCache[id][n.getMatchType() + '|' + bareKeyword(n.getText())] = true;
    }
    var lists = campaign.negativeKeywordLists().get();
    while (lists.hasNext()) {
      var shared = lists.next().negativeKeywords().get();
      while (shared.hasNext()) {
        var s = shared.next();
        negativeCache[id][s.getMatchType() + '|' + bareKeyword(s.getText())] = true;
      }
    }
  }
  // 只有启用中的关键词会被挡: 已暂停的不拦否定词 / only enabled keywords can be blocked; paused ones do not stop a negative
  if (!keywordCache[id]) {
    keywordCache[id] = [];
    var keywords = campaign.keywords().withCondition('Status = ENABLED').get();
    while (keywords.hasNext()) {
      keywordCache[id].push(bareKeyword(keywords.next().getText()));
    }
  }
  var key = (exact ? 'EXACT' : 'PHRASE') + '|' + text;
  if (negativeCache[id][key]) {
    return {id: action.id, status: 'SKIPPED', message: 'negative already exists'};
  }
  var blocked = keywordCache[id].filter(function (kw) {
    return exact ? kw === text : (' ' + kw + ' ').indexOf(' ' + text + ' ') !== -1;
  });
  if (blocked.length > 0) {
    return {id: action.id, status: 'FAILED', message: 'would block keyword: ' + blocked.slice(0, 3).join(', ')};
  }
  var formatted = exact ? '[' + text + ']' : '"' + text + '"';
  if (!APPLY_ACTIONS) {
    return {id: action.id, status: 'PREVIEW', message: 'would add negative ' + formatted};
  }
  campaign.createNegativeKeyword(formatted);
  negativeCache[id][key] = true;
  return {id: action.id, status: 'APPLIED', message: 'added negative ' + formatted};
}

function bareKeyword(text) {
  var value = String(text || '').toLowerCase().trim();
  if (value.charAt(0) === '[' || value.charAt(0) === '"') {
    value = value.substring(1, value.length - 1);
  }
  return value.split('+').join('').trim();
}

function processAccount() {
  reportClicks();
  reportDaily();
  runActions();
  var customerId = AdsApp.currentAccount().getCustomerId().replace(/-/g, '');
  var stats = {applied: 0, unchanged: 0, failed: 0};
  var ops = [];
  var metas = [];
  var campaignIterator = AdsApp
    .campaigns()
    .withCondition('Status = ENABLED')
    .get();

  while (campaignIterator.hasNext()) {
    var campaign = campaignIterator.next();
    var campaignName = campaign.getName();

    var raw = fetchWithRetries(API_BASE_URL + encodeURIComponent(campaignName), MAX_RETRIES);
    if (!raw) {
      stats.failed++;
      console.error('fetch failed: ' + campaignName);
      continue;
    }

    var trackingTemplate = sanitizeTemplate(raw);
    var check = validateTemplate(trackingTemplate, campaign);
    if (!check.valid) {
      stats.failed++;
      console.error('invalid template [' + campaignName + ']: ' + check.reason);
      continue;
    }

    // 值相同不提交, 避免高频运行产生重复变更与并发冲突 / skip no-op writes
    if (campaign.urls().getTrackingTemplate() === trackingTemplate) {
      stats.unchanged++;
      continue;
    }

    ops.push({
      campaignOperation: {
        update: {
          resourceName: 'customers/' + customerId + '/campaigns/' + campaign.getId(),
          trackingUrlTemplate: trackingTemplate
        },
        updateMask: 'trackingUrlTemplate'
      }
    });
    metas.push({name: campaignName});

    if (ops.length >= BATCH_SIZE) {
      flush(ops, metas, stats);
      ops = [];
      metas = [];
    }
  }

  if (ops.length > 0) {
    flush(ops, metas, stats);
  }
  console.log('summary applied=' + stats.applied +
      ' unchanged=' + stats.unchanged + ' failed=' + stats.failed);
}

// 批量提交, 瞬时错误(并发冲突/内部错误/限流)自动退避重试一轮
// Batch mutate with one backoff round for transient errors
function flush(ops, metas, stats) {
  var pendingOps = ops;
  var pendingMetas = metas;

  for (var round = 1; round <= 2 && pendingOps.length > 0; round++) {
    var results = mutateWithRetries(pendingOps);
    if (!results) {
      stats.failed += pendingOps.length;
      return;
    }

    var retryOps = [];
    var retryMetas = [];
    for (var i = 0; i < results.length; i++) {
      var result = results[i];
      var name = pendingMetas[i].name;
      if (result.isSuccessful()) {
        stats.applied++;
        console.log('applied: ' + name);
        continue;
      }

      var transient = false;
      var errors = result.getErrorMessages();
      for (var j = 0; j < errors.length; j++) {
        console.error('rejected [' + name + ']: ' + errors[j]);
        if (/CONCURRENT_MODIFICATION|INTERNAL_ERROR|RESOURCE_EXHAUSTED|DEADLINE/i.test(errors[j])) {
          transient = true;
        }
      }

      if (transient && round < 2) {
        retryOps.push(pendingOps[i]);
        retryMetas.push(pendingMetas[i]);
      } else {
        stats.failed++;
      }
    }

    if (retryOps.length > 0) {
      Utilities.sleep(3000);
    }
    pendingOps = retryOps;
    pendingMetas = retryMetas;
  }
}

function mutateWithRetries(ops) {
  for (var attempt = 1; attempt <= MAX_RETRIES; attempt++) {
    try {
      return AdsApp.mutateAll(ops, {partialFailure: true});
    } catch (e) {
      console.error('mutateAll exception (attempt ' + attempt + '): ' + e);
      if (attempt < MAX_RETRIES) {
        Utilities.sleep(1000 * Math.pow(2, attempt));
      }
    }
  }
  return null;
}

// 清洗服务器返回: 去 BOM、还原 &amp;、去换行与零宽字符
// Sanitize server response: strip BOM, unescape &amp;, remove line breaks and zero-width chars
function sanitizeTemplate(text) {
  if (!text) {
    return '';
  }
  return text
    .replace(/^\\uFEFF/, '')
    .replace(/&amp;/g, '&')
    .replace(/[\\r\\n\\t]/g, '')
    .replace(/[\\u200B-\\u200D\\uFEFF]/g, '')
    .trim();
}

// 提交前拦截必然失败的模板, 避免产生垃圾变更 / reject invalid templates before mutating
function validateTemplate(template, campaign) {
  if (!template) {
    return {valid: false, reason: 'empty template'};
  }
  if (/\\s/.test(template)) {
    return {valid: false, reason: 'contains whitespace'};
  }
  if (/[<>"']/.test(template)) {
    return {valid: false, reason: 'contains illegal characters'};
  }
  if (byteLength(template) > MAX_TEMPLATE_BYTES) {
    return {valid: false, reason: 'exceeds ' + MAX_TEMPLATE_BYTES + ' bytes'};
  }
  if (template.indexOf('{lpurl}') === -1) {
    return {valid: false, reason: 'missing {lpurl}; add {lpurl} or &redirection_url={lpurl}'};
  }

  // 自定义参数必须已定义, 名称只能含字母数字, 值不能超过 200 字节
  // Custom params must exist, names alphanumeric only, values <= 200 bytes
  var custom = {};
  try {
    custom = campaign.urls().getCustomParameters() || {};
  } catch (e) {
    custom = {};
  }
  var re = /\\{_([A-Za-z0-9_]+)\\}/g;
  var match;
  while ((match = re.exec(template)) !== null) {
    var key = match[1];
    if (!/^[A-Za-z0-9]+$/.test(key)) {
      return {valid: false, reason: 'custom param name invalid: ' + key};
    }
    if (!custom.hasOwnProperty(key)) {
      return {valid: false, reason: 'custom param not defined: {_' + key + '}'};
    }
    if (byteLength(String(custom[key])) > 200) {
      return {valid: false, reason: 'custom param value too long: ' + key};
    }
  }
  return {valid: true, reason: 'ok'};
}

function fetchWithRetries(url, maxRetries) {
  for (var i = 1; i <= maxRetries; i++) {
    try {
      var response = UrlFetchApp.fetch(url, {
        muteHttpExceptions: true,
        followRedirects: true
      });
      var code = response.getResponseCode();
      if (code == 200) {
        return response.getContentText();
      }
      console.error('fetch http ' + code + ' (attempt ' + i + '/' + maxRetries + ')');
    } catch (e) {
      console.error('fetch exception (attempt ' + i + '/' + maxRetries + '): ' + e);
    }
    if (i < maxRetries) {
      Utilities.sleep(1000 * Math.pow(2, i));
    }
  }
  return null;
}

function byteLength(str) {
  return unescape(encodeURIComponent(str)).length;
}`
}

// 手动广告组同步: 按 track 上的 ads-sync 配置创建/更新广告组、关键词、否定词、RSA、站内链接
// Manual ad sync: create/update ad groups, keywords, negatives, RSA and sitelinks from track ads-sync configs
function buildAdSyncScript(fetchUrl, resultUrl) {
  return `// BonusArrive Ad Sync (MANUAL — risk checks run only when this script runs)
// Server fetch: ${fetchUrl}
// Server result: ${resultUrl}
// 1) Generate configs locally (bat 2) -> 13_push_ads_sync.bat
// 2) Paste this script into Google Ads (MCC or client account)
// 3) Keep APPLY_CHANGES = false, click Preview/Run, read logs
// 4) APPLY_RISK_PAUSES controls campaign pauses only. APPLY_CHANGES controls ad group sync only.
// 5) APPLY_BUDGET_CAPS only reduces excessive daily budgets. Schedule daily on the full MCC.
// Never enables a campaign. Run at MCC level for a combined limit across accounts.

var API_FETCH_URL = '${fetchUrl}';
var API_RESULT_URL = '${resultUrl}';
var APPLY_CHANGES = false;
var APPLY_RISK_PAUSES = false;
var APPLY_BUDGET_CAPS = false;
var RISK_TIME_ZONE = 'UTC'; // Must match the owner's risk policy on the server
var MAX_CAMPAIGNS_PER_RUN = 25;
// 2026-12-24 一个 offer 拆成多个系列 (Brand Exact / Brand Product / Brand Coupon): 账户里还没有的系列由本脚本用批量上传新建 (暂停状态)
// Since 2026-12-24 an offer is split into several campaigns; configs missing from the account are created here by bulk upload (paused)
var APPLY_CREATE_CAMPAIGNS = false;
// 新系列都已存在时暂停老系列 (老系列停掉, 历史花费保留) / pause the legacy campaign once all its split campaigns exist
var APPLY_LEGACY_PAUSE = false;
var MAX_CREATE_CAMPAIGNS_PER_RUN = 50;

function main() {
  var accounts = [];
  if (isMccAccount()) {
    var accountIterator = MccApp.accounts().withCondition('CanManageClients = FALSE').get();
    while (accountIterator.hasNext()) accounts.push(accountIterator.next());
  } else {
    accounts.push(null);
  }
  var now = new Date();
  var preview = AdsApp.getExecutionInfo().isPreview();
  var risk = {apply: APPLY_RISK_PAUSES && !preview, zone: RISK_TIME_ZONE,
      day: Utilities.formatDate(now, RISK_TIME_ZONE, 'yyyy-MM-dd'), spend: [], accountOf: Object.create(null), accountIds: []};
  var seen = Object.create(null);
  var names = [];
  // Collect the whole MCC before deciding: a later account can trip a platform-wide hold.
  accounts.forEach(function (account) {
    if (account) MccApp.select(account);
    collectSpend(now, risk, names, seen);
  });
  if (!names.length) return;
  risk.accountIds.sort();
  var decision = fetchConfigs(names, risk);
  // A failed fetch must fail the run, so a scheduled check is never reported as passed.
  if (!decision) throw new Error('ads-sync fetch failed: no risk checks applied, see log above');
  if (!decision.riskEnabled) {
    console.warn('BonusArrive risk checks disabled on server; no risk pauses applied');
    if (APPLY_RISK_PAUSES || APPLY_BUDGET_CAPS) throw new Error('Enable owner risk policy before applying risk actions');
  } else if (!Array.isArray(decision.budgets)) {
    console.warn('No budget decisions: upgrade ads_runner for automatic caps');
  }
  // All risk actions take precedence over sync, even beyond MAX_CAMPAIGNS_PER_RUN.
  accounts.forEach(function (account) {
    if (account) MccApp.select(account);
    processAccount(decision, risk.apply, preview, risk);
  });
}

function accountIdOf(account) {
  return account && account.getCustomerId ? String(account.getCustomerId()) : '';
}

function isMccAccount() {
  try {
    return MccApp.accounts().get().hasNext();
  } catch (e) {
    return false;
  }
}

function campaignKey(name) {
  return String(name || '').trim().toLowerCase();
}

function collectSpend(now, risk, names, seen) {
  var account = AdsApp.currentAccount();
  var zone = account.getTimeZone();
  var currency = account.getCurrencyCode();
  var accountId = accountIdOf(account);
  if (risk.accountIds.indexOf(accountId) < 0) risk.accountIds.push(accountId);
  var start = Utilities.formatDate(new Date(now.getTime() - 48 * 3600000), zone, 'yyyy-MM-dd');
  var end = Utilities.formatDate(now, zone, 'yyyy-MM-dd');
  var costs = Object.create(null);
  var rows = AdsApp.search('SELECT campaign.id, campaign.name, campaign.status, campaign_budget.amount_micros, ' +
      'metrics.cost_micros FROM campaign WHERE campaign.status != REMOVED');
  while (rows.hasNext()) {
    var row = rows.next();
    var id = String(row.campaign.id);
    var name = row.campaign.name;
    var key = campaignKey(name);
    // The existing sync protocol routes by name. Never guess which duplicate to pause.
    if (seen[key]) throw new Error('Duplicate campaign name across accounts: ' + name);
    seen[key] = true;
    names.push(name);
    risk.accountOf[key] = accountId;
    costs[id] = {id: id, name: name, currency: currency, today: 0,
        lifetime: Number(row.metrics.costMicros || 0) / 1000000};
    if (row.campaign.status === 'ENABLED') {
      var budget = Number(row.campaignBudget && row.campaignBudget.amountMicros || 0) / 1000000;
      if (budget > 0 && isFinite(budget)) costs[id].budget = budget;
      else {
        costs[id].budgetMissing = true;
        console.warn(name + ': daily budget unavailable, check manually');
      }
    }
    risk.spend.push(costs[id]);
  }
  var hourly = AdsApp.search('SELECT campaign.id, segments.date, segments.hour, metrics.cost_micros FROM campaign ' +
      "WHERE campaign.status != REMOVED AND segments.date BETWEEN '" + start + "' AND '" + end + "'");
  var bucket = Object.create(null);
  while (hourly.hasNext()) {
    var h = hourly.next();
    var cost = costs[String(h.campaign.id)];
    if (!cost) throw new Error('Campaigns changed during risk snapshot, please rerun');
    var hour = h.segments.date + ' ' + Number(h.segments.hour || 0);
    if (!bucket[hour]) {
      bucket[hour] = Utilities.formatDate(Utilities.parseDate(hour, zone, 'yyyy-MM-dd H'), risk.zone, 'yyyy-MM-dd');
    }
    if (bucket[hour] === risk.day) cost.today += Number(h.metrics.costMicros || 0);
  }
  Object.keys(costs).forEach(function (id) { costs[id].today /= 1000000; });
}

function checkBudget(campaign, item, apply) {
  var currency = AdsApp.currentAccount().getCurrencyCode();
  var details = 'offer=' + item.offerId + ' capUSD=' + item.capUsd +
      ' ROAS=' + (item.roas == null ? 'n/a' : item.roas) +
      ' pendingRoomUSD=' + (item.remainingPendingUsd == null ? 'unset' : item.remainingPendingUsd);
  if (item.limitingRule != null) {
    details += ' limitingRule=' + item.limitingRule + ' spentTodayUSD=' + item.spentTodayUsd +
        ' remainingTodayUSD=' + item.remainingTodayUsd + ' plannedBudgetUSD=' + item.plannedBudgetUsd +
        ' lifetimeCostUSD=' + item.lifetimeCostUsd;
  }
  if (item.pendingPaceUsd != null && item.roas != null) {
    details += ' paceScope=' + (item.platformLimited ? 'platform' : 'offer') +
        ' pendingPerDayUSD=' + item.pendingPaceUsd + ' limitingDays=' + item.paceDays;
  }
  var result = {campaignName: campaign.getName(), status: 'SKIPPED', message: details};
  try {
    if (campaign.isPaused()) return null;
    if (String(campaign.getId()) !== String(item.id) || currency !== item.currency) {
      throw new Error('campaign ID or currency changed; rerun');
    }
    var budget = campaign.getBudget();
    if (budget.getType() !== 'DAILY' || budget.isExplicitlyShared()) {
      throw new Error('shared or non-daily budget: review manually');
    }
    var current = Number(budget.getAmount());
    var max = Number(item.target);
    if (!(current > 0 && max > 0 && isFinite(current) && isFinite(max))) throw new Error('invalid budget');
    if (current <= max) {
      console.log(campaign.getName() + ' budget OK ' + current + ' ' + currency + ' ' + details);
      return null;
    }
    var units = /^(JPY|KRW|VND|CLP|ISK|PYG|XAF|XOF|XPF|BIF|DJF|GNF|KMF|RWF|UGX|VUV)$/.test(currency) ? 1 : 100;
    var target = Math.floor(Math.round(max * 1000000) / (1000000 / units)) / units;
    if (target <= 0 || target > max || target >= current) throw new Error('below currency minimum; review manually');
    details += ' ' + currency + ' ' + current + ' -> ' + target;
    result.message = 'would lower budget: ' + details;
    if (apply) {
      budget.setAmount(target);
      var check = AdsApp.campaigns().withIds([campaign.getId()]).get();
      if (!check.hasNext() || Number(check.next().getBudget().getAmount()) !== target) {
        throw new Error('budget change not confirmed');
      }
      result.status = 'APPLIED';
      result.message = 'budget lowered: ' + details;
    }
  } catch (e) {
    result.status = 'FAILED';
    result.message = 'budget check failed: ' + details + ' ' + e;
  }
  console.log(campaign.getName() + ' ' + result.message);
  return result;
}

// ---- 拆分后的系列: 新建账户里还没有的系列, 全部就位后停老系列 (2026-12-24) ----
// Split campaigns: create the ones missing from the account, then pause the legacy campaign once all exist

function legacyOf(cfg) {
  return String((cfg.payload || {}).legacyCampaignName || '');
}

// 新系列建在哪个账户: 老系列所在账户 -> 同 offer 其他系列所在账户 -> 同国家配置所在账户 -> 第一个账户
// Which account gets the new campaign: where the legacy campaign lives -> where a sibling of the same offer lives -> same country -> first account
function targetAccountFor(cfg, decision, risk) {
  var legacy = legacyOf(cfg) || String(((cfg.payload || {}).create && (cfg.payload || {}).create.budgetFrom || {}).campaignName || '');
  if (legacy && risk.accountOf[campaignKey(legacy)]) return risk.accountOf[campaignKey(legacy)];
  var sibs = (decision.campaigns || []).filter(function (c) {
    return String(c.offerId) === String(cfg.offerId) && !c.missing && risk.accountOf[campaignKey(c.campaignName)];
  });
  if (sibs.length) return risk.accountOf[campaignKey(sibs[0].campaignName)];
  var sameCountry = (decision.campaigns || []).filter(function (c) {
    return c.country === cfg.country && !c.missing && risk.accountOf[campaignKey(c.campaignName)];
  });
  if (sameCountry.length) return risk.accountOf[campaignKey(sameCountry[0].campaignName)];
  return risk.accountIds[0] || '';
}

// 新系列日预算 = 老系列日预算 x 该组在老系列近 30 天的花费占比 (没有花费按点击占比, 都没有平均分), 按币种最小单位向下取整
// New daily budget = legacy daily budget x the group's share of the legacy campaign's last-30-day spend (clicks when no spend, equal otherwise), floored to the currency unit
function splitBudgets(legacyCampaign, legacy, siblings) {
  var spend = Object.create(null);
  var clicks = Object.create(null);
  try {
    var it = AdsApp.search('SELECT ad_group.name, metrics.cost_micros, metrics.clicks FROM ad_group ' +
        'WHERE campaign.id = ' + legacyCampaign.getId() + ' AND segments.date DURING LAST_30_DAYS');
    while (it.hasNext()) {
      var row = it.next();
      var g = row.adGroup.name;
      spend[g] = (spend[g] || 0) + Number(row.metrics.costMicros || 0);
      clicks[g] = (clicks[g] || 0) + Number(row.metrics.clicks || 0);
    }
  } catch (e) {
    console.warn('ad group stats unavailable for ' + legacy + ', splitting equally: ' + e);
  }
  var groups = siblings.map(function (c) {
    var bf = ((c.payload || {}).create || {}).budgetFrom || {};
    var ag = ((c.payload || {}).adGroups || [])[0] || {};
    return bf.adGroup || ag.name || c.campaignName;
  });
  var sumSpend = 0, sumClicks = 0;
  groups.forEach(function (g) { sumSpend += spend[g] || 0; sumClicks += clicks[g] || 0; });
  var basis = sumSpend > 0 ? 'spend' : sumClicks > 0 ? 'clicks' : 'equal';
  var weights = groups.map(function (g) {
    if (basis === 'spend') return spend[g] || 0;
    if (basis === 'clicks') return clicks[g] || 0;
    return 1;
  });
  var total = weights.reduce(function (a, b) { return a + b; }, 0) || 1;
  return {groups: groups, basis: basis, share: function (i) { return weights[i] / total; }};
}

function floorBudget(amount, currency) {
  var units = /^(JPY|KRW|VND|CLP|ISK|PYG|XAF|XOF|XPF|BIF|DJF|GNF|KMF|RWF|UGX|VUV)$/.test(currency) ? 1 : 100;
  var v = Math.floor(Math.round(amount * 1000000) / (1000000 / units)) / units;
  return Math.max(1 / units, v);
}

function csvCell(v) {
  var s = String(v == null ? '' : v);
  return /[",\\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function createMissingCampaigns(decision, risk, accountId, preview, campaigns) {
  var missing = (decision.campaigns || []).filter(function (c) { return c.missing; }).slice(0, MAX_CREATE_CAMPAIGNS_PER_RUN);
  var rows = [];
  var blockedOffers = Object.create(null);
  (decision.pauses || []).forEach(function (p) { blockedOffers[String(p.offerId)] = true; });
  missing.forEach(function (cfg) {
    var name = cfg.campaignName;
    if (campaigns[campaignKey(name)]) return;
    if (targetAccountFor(cfg, decision, risk) !== accountId) return;
    if (blockedOffers[String(cfg.offerId)]) { console.log(name + ' create skipped: offer ' + cfg.offerId + ' has a risk hold'); return; }
    var legacy = legacyOf(cfg);
    var legacyCampaign = legacy ? campaigns[campaignKey(legacy)] : null;
    if (!legacyCampaign) { console.log(name + ' create skipped: legacy campaign ' + (legacy || '?') + ' not found in this account; create it manually'); return; }
    var sibs = (decision.campaigns || []).filter(function (c) { return legacyOf(c) === legacy && !blockedOffers[String(c.offerId)]; });
    var split = splitBudgets(legacyCampaign, legacy, sibs);
    var idx = sibs.indexOf(cfg);
    var currency = AdsApp.currentAccount().getCurrencyCode();
    var legacyBudget = Number(legacyCampaign.getBudget().getAmount());
    var budget = floorBudget(legacyBudget * split.share(Math.max(0, idx)), currency);
    console.log(name + ' ' + (APPLY_CREATE_CAMPAIGNS && !preview ? 'create (paused)' : 'would create (paused)') +
        ': budget ' + budget + ' ' + currency + ' = legacy ' + legacy + ' ' + legacyBudget + ' x share ' + split.share(Math.max(0, idx)).toFixed(3) + ' (' + split.basis + ')');
    rows.push({Campaign: name, 'Campaign Type': 'Search', Networks: 'Google search', Budget: budget, 'Budget type': 'Daily', 'Campaign Status': 'Paused'});
  });
  if (!rows.length) return;
  console.log('note: locations, languages and bid settings are not copied by this script; check them in Google Ads before enabling (campaigns are created Paused)');
  if (!(APPLY_CREATE_CAMPAIGNS && !preview)) return;
  var header = ['Campaign', 'Campaign Type', 'Networks', 'Budget', 'Budget type', 'Campaign Status'];
  var csv = [header.join(',')].concat(rows.map(function (r) { return header.map(function (h) { return csvCell(r[h]); }).join(','); })).join('\\n');
  try {
    var upload = AdsApp.bulkUploads().newFile('bonusarrive_split_campaigns.csv');
    upload.setContent(csv);
    upload.apply();
    console.log('bulk upload applied rows=' + rows.length + ' (next run fills ad groups and keywords)');
  } catch (e) {
    console.error('bulk upload failed: ' + e + ' csv=' + csv);
  }
}

function applyLegacyPauses(decision, risk, accountId, preview, campaigns) {
  var legs = Object.create(null);
  (decision.campaigns || []).forEach(function (c) { if (!c.missing && legacyOf(c)) legs[legacyOf(c)] = true; });
  Object.keys(legs).forEach(function (legacy) {
    var legacyCampaign = campaigns[campaignKey(legacy)];
    if (!legacyCampaign) return;
    if (risk.accountOf[campaignKey(legacy)] && risk.accountOf[campaignKey(legacy)] !== accountId) return;
    var sibs = (decision.campaigns || []).filter(function (c) { return legacyOf(c) === legacy; });
    var present = sibs.filter(function (c) { return !!campaigns[campaignKey(c.campaignName)]; });
    if (present.length !== sibs.length) {
      console.log(legacy + ' legacy pause waits: ' + present.length + '/' + sibs.length + ' split campaigns exist in this account');
      return;
    }
    var message = 'legacy campaign ' + legacy + ' has all ' + sibs.length + ' split campaigns';
    var status = 'SKIPPED';
    try {
      if (legacyCampaign.isPaused()) {
        status = 'PAUSED';
        message = 'already paused: ' + message;
      } else if (!(APPLY_LEGACY_PAUSE && !preview)) {
        message = 'would pause legacy: ' + message;
      } else {
        legacyCampaign.pause();
        var check = AdsApp.campaigns().withIds([legacyCampaign.getId()]).get();
        if (!check.hasNext() || !check.next().isPaused()) throw new Error('pause not confirmed');
        status = 'PAUSED';
        message = 'legacy paused: ' + message;
      }
    } catch (e) {
      status = 'FAILED';
      message = 'legacy pause failed: ' + message + ' ' + e;
    }
    console.log(legacy + ' ' + message);
    postResults([{campaignName: legacy, status: status, message: message}], !(APPLY_LEGACY_PAUSE && !preview || status === 'PAUSED'));
  });
}

function processAccount(decision, applyRisk, preview, risk) {
  var account = AdsApp.currentAccount();
  var accountId = accountIdOf(account);
  console.log('Ad Sync account=' + account.getName() + ' customerId=' + accountId);
  var campaigns = Object.create(null);
  var it = AdsApp.campaigns().withCondition('Status != REMOVED').get();
  while (it.hasNext()) {
    var c = it.next();
    campaigns[campaignKey(c.getName())] = c;
  }
  var pauseResults = [];
  decision.pauses.forEach(function (p) {
    var key = campaignKey(p.campaignName);
    var campaign = campaigns[key];
    if (!campaign) return;
    delete campaigns[key]; // No ad changes even if pause fails or is preview-only
    var message = 'offer=' + p.offerId + ' ' + p.state + ' ' + p.reason + ' remainingTodayUSD=0';
    var status = 'SKIPPED';
    try {
      if (campaign.isPaused()) {
        message = 'already paused: ' + message;
        status = 'PAUSED';
      } else if (!applyRisk) {
        message = 'would pause: ' + message;
      } else {
        campaign.pause();
        var check = AdsApp.campaigns().withIds([campaign.getId()]).get();
        if (!check.hasNext() || !check.next().isPaused()) throw new Error('pause not confirmed');
        message = 'paused: ' + message;
        status = 'PAUSED';
      }
    } catch (e) {
      status = 'FAILED';
      message = 'pause failed: ' + message + ' ' + e;
    }
    console.log(campaign.getName() + ' ' + message);
    pauseResults.push({campaignName: campaign.getName(), status: status, message: message});
  });
  if (pauseResults.length) postResults(pauseResults, !applyRisk);
  var applyBudget = APPLY_BUDGET_CAPS && !preview;
  var budgetResults = Object.create(null);
  if (decision.riskEnabled) (decision.budgets || []).forEach(function (item) {
    var key = campaignKey(item.campaignName);
    if (!campaigns[key]) return;
    var result = checkBudget(campaigns[key], item, applyBudget);
    if (!result) return;
    budgetResults[key] = result;
    if (result.status === 'FAILED') delete campaigns[key];
  });
  createMissingCampaigns(decision, risk, accountId, preview, campaigns);
  applyLegacyPauses(decision, risk, accountId, preview, campaigns);
  var configs = decision.campaigns.filter(function (cfg) {
    return !cfg.missing && !!campaigns[campaignKey(cfg.campaignName)];
  }).slice(0, MAX_CAMPAIGNS_PER_RUN);
  var results = [];
  for (var i = 0; i < configs.length; i++) {
    var cfg = configs[i];
    var campaign = campaigns[campaignKey(cfg.campaignName)];
    var payload = cfg.payload || {};
    if (!campaign) {
      results.push({campaignName: cfg.campaignName, status: 'SKIPPED', message: 'campaign not in account'});
      continue;
    }
    try {
      results.push(syncCampaign(campaign, payload));
    } catch (e) {
      results.push({campaignName: cfg.campaignName || campaign.getName(), status: 'FAILED', message: String(e)});
    }
  }
  // Keep both outcomes in the same campaign receipt, even on a budget-only run.
  var syncResults = [];
  results.forEach(function (result) {
    var key = campaignKey(result.campaignName);
    var budget = budgetResults[key];
    if (!budget) { syncResults.push(result); return; }
    if (APPLY_CHANGES && !preview) {
      result.message = budget.message + '; ' + result.message;
      syncResults.push(result);
      delete budgetResults[key];
    } else {
      budget.message += '; ' + result.message;
    }
  });
  if (syncResults.length) postResults(syncResults, preview || !APPLY_CHANGES);
  var receipts = Object.keys(budgetResults).map(function (key) { return budgetResults[key]; });
  if (receipts.length) postResults(receipts, !applyBudget);
}

function fetchConfigs(campaignNames, risk) {
  try {
    var response = UrlFetchApp.fetch(API_FETCH_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({campaigns: campaignNames, risk: risk}),
      muteHttpExceptions: true,
      followRedirects: true
    });
    console.log('ads-sync fetch http=' + response.getResponseCode());
    if (response.getResponseCode() !== 200) {
      console.error('ads-sync fetch body=' + response.getContentText());
      return null;
    }
    var data = JSON.parse(response.getContentText() || '{}');
    if (!Array.isArray(data.campaigns) || !Array.isArray(data.pauses)) throw new Error('Upgrade ads_runner first');
    return data;
  } catch (e) {
    console.error('ads-sync fetch failed: ' + e);
    return null;
  }
}

function postResults(results, preview) {
  try {
    var response = UrlFetchApp.fetch(API_RESULT_URL, {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({preview: preview, results: results}),
      muteHttpExceptions: true,
      followRedirects: true
    });
    console.log('ads-sync result http=' + response.getResponseCode() +
        ' preview=' + preview + ' count=' + results.length);
  } catch (e) {
    console.error('ads-sync result post failed: ' + e);
  }
}

function syncCampaign(campaign, payload) {
  var summary = {
    adGroupsCreated: 0,
    adGroupsRemoved: 0,
    keywordsAdded: 0,
    negativesAdded: 0,
    rsaCreated: 0,
    sitelinksAdded: 0,
    sitelinksUpdated: 0,
    skipped: 0,
    errors: []
  };
  var finalUrl = String(payload.finalUrl || '').trim();
  var adGroups = payload.adGroups || [];
  // 先建好 Brand Exact/Product/Coupon，再删建系列时自带的「广告组 1」
  // Create real groups first, then remove the campaign-default "Ad group 1"
  for (var i = 0; i < adGroups.length; i++) {
    syncAdGroup(campaign, adGroups[i], finalUrl, summary);
  }
  removeDefaultAdGroups(campaign, adGroups, summary);
  syncNegatives(campaign, (payload.negatives && payload.negatives.sharedAndOffer) || [], summary);
  var status = summary.errors.length ? 'PARTIAL' : 'APPLIED';
  var message = 'groups+=' + summary.adGroupsCreated +
      ' groups-=' + summary.adGroupsRemoved +
      ' kw+=' + summary.keywordsAdded +
      ' neg+=' + summary.negativesAdded +
      ' rsa+=' + summary.rsaCreated +
      ' site+=' + summary.sitelinksAdded +
      ' site~=' + summary.sitelinksUpdated +
      ' skip=' + summary.skipped +
      (summary.errors.length ? ' errors=' + summary.errors.slice(0, 3).join('; ') : '');
  if (!APPLY_CHANGES) {
    status = 'SKIPPED';
    message = 'preview: ' + message;
  }
  console.log(campaign.getName() + ' -> ' + message);
  return {campaignName: campaign.getName(), status: status, message: message};
}

// 建系列时 Google 强制带的默认组名（中/英界面）
// Default ad group names Google forces when creating a campaign (CN/EN UI)
function isDefaultAdGroupName(name) {
  var n = String(name || '').trim().toLowerCase();
  return n === '广告组 1' || n === 'ad group 1';
}

function removeDefaultAdGroups(campaign, wantedGroups, summary) {
  var keep = {};
  for (var i = 0; i < (wantedGroups || []).length; i++) {
    var wanted = String((wantedGroups[i] || {}).name || '').trim().toLowerCase();
    if (wanted) keep[wanted] = true;
  }
  var it = campaign.adGroups().withCondition('Status != REMOVED').get();
  while (it.hasNext()) {
    var ag = it.next();
    var name = ag.getName();
    if (!isDefaultAdGroupName(name)) continue;
    if (keep[String(name).trim().toLowerCase()]) continue;
    if (!APPLY_CHANGES) {
      summary.adGroupsRemoved++;
      continue;
    }
    try {
      ag.remove();
      summary.adGroupsRemoved++;
    } catch (e) {
      summary.errors.push('remove ' + name + ': ' + e);
    }
  }
}

function findAdGroup(campaign, name) {
  var it = campaign.adGroups().withCondition('Name = "' + escapeGaql(name) + '"').get();
  return it.hasNext() ? it.next() : null;
}

function syncAdGroup(campaign, groupCfg, campaignFinalUrl, summary) {
  var name = String(groupCfg.name || '').trim();
  if (!name) {
    summary.errors.push('ad group missing name');
    return;
  }
  // 广告组级落地优先 (Product/Coupon 核验子页); 否则系列首页
  // Prefer ad-group landing (verified Product/Coupon paths); else campaign homepage
  var finalUrl = String(groupCfg.finalUrl || campaignFinalUrl || '').trim();
  var adGroup = findAdGroup(campaign, name);
  if (!adGroup) {
    if (!APPLY_CHANGES) {
      summary.adGroupsCreated++;
      // Preview only: still count keywords/RSA/sitelinks that would be added
      previewMissingAdGroup(groupCfg, finalUrl, summary);
      return;
    }
    var op = campaign.newAdGroupBuilder().withName(name).withStatus('ENABLED').build();
    if (!op.isSuccessful()) {
      summary.errors.push('create ad group ' + name + ': ' + (op.getErrors() || []).join(','));
      return;
    }
    adGroup = op.getResult();
    summary.adGroupsCreated++;
  }
  syncKeywords(adGroup, groupCfg.keywords || [], summary);
  syncRsa(adGroup, groupCfg.rsa || {}, finalUrl, summary);
  syncSitelinks(adGroup, groupCfg.sitelinks || [], summary);
}

function previewMissingAdGroup(groupCfg, finalUrl, summary) {
  var keywords = groupCfg.keywords || [];
  for (var i = 0; i < keywords.length; i++) {
    if (String((keywords[i] || {}).text || '').trim()) summary.keywordsAdded++;
  }
  var rsa = groupCfg.rsa || {};
  if ((rsa.headlines || []).length >= 3 && (rsa.descriptions || []).length >= 2 && finalUrl) {
    summary.rsaCreated++;
  }
  var sitelinks = groupCfg.sitelinks || [];
  for (var j = 0; j < sitelinks.length; j++) {
    var item = sitelinks[j] || {};
    if (String(item.text || '').trim() && String(item.finalUrl || '').trim()) summary.sitelinksAdded++;
  }
}

function normalizeUrl(url) {
  var value = String(url || '').trim().toLowerCase();
  if (!value) return '';
  if (value.charAt(value.length - 1) === '/') value = value.substring(0, value.length - 1);
  return value;
}

function syncKeywords(adGroup, keywords, summary) {
  var existing = {};
  var kit = adGroup.keywords().withCondition('Status != REMOVED').get();
  while (kit.hasNext()) {
    var kw = kit.next();
    existing[bareKeyword(kw.getText()) + '|' + String(kw.getMatchType() || '').toUpperCase()] = true;
  }
  for (var i = 0; i < keywords.length; i++) {
    var item = keywords[i] || {};
    var text = String(item.text || '').toLowerCase().trim();
    var match = String(item.match || item.matchType || 'PHRASE').toUpperCase();
    if (!text) continue;
    var key = text + '|' + (match === 'EXACT' ? 'EXACT' : 'PHRASE');
    if (existing[key]) {
      summary.skipped++;
      continue;
    }
    var paste = match === 'EXACT' ? '[' + text + ']' : '"' + text + '"';
    if (!APPLY_CHANGES) {
      summary.keywordsAdded++;
      continue;
    }
    var op = adGroup.newKeywordBuilder().withText(paste).build();
    if (op.isSuccessful()) {
      existing[key] = true;
      summary.keywordsAdded++;
    } else {
      summary.errors.push('kw ' + paste + ': ' + (op.getErrors() || []).join(','));
    }
  }
}

function syncNegatives(campaign, negatives, summary) {
  var existing = {};
  var nit = campaign.negativeKeywords().get();
  while (nit.hasNext()) {
    var n = nit.next();
    existing[String(n.getMatchType() || '').toUpperCase() + '|' + bareKeyword(n.getText())] = true;
  }
  var lists = campaign.negativeKeywordLists().get();
  while (lists.hasNext()) {
    var shared = lists.next().negativeKeywords().get();
    while (shared.hasNext()) {
      var s = shared.next();
      existing[String(s.getMatchType() || '').toUpperCase() + '|' + bareKeyword(s.getText())] = true;
    }
  }
  for (var i = 0; i < negatives.length; i++) {
    var raw = String(negatives[i] || '').trim();
    if (!raw || raw.charAt(0) === '#') continue;
    var exact = raw.charAt(0) === '[';
    var text = bareKeyword(raw);
    if (!text) continue;
    var key = (exact ? 'EXACT' : 'PHRASE') + '|' + text;
    if (existing[key]) {
      summary.skipped++;
      continue;
    }
    var formatted = exact ? '[' + text + ']' : '"' + text + '"';
    if (!APPLY_CHANGES) {
      summary.negativesAdded++;
      continue;
    }
    campaign.createNegativeKeyword(formatted);
    existing[key] = true;
    summary.negativesAdded++;
  }
}

function syncRsa(adGroup, rsa, finalUrl, summary) {
  var headlines = rsa.headlines || [];
  var descriptions = rsa.descriptions || [];
  var paths = rsa.paths || [];
  if (headlines.length < 3 || descriptions.length < 2 || !finalUrl) {
    summary.skipped++;
    return;
  }
  var ads = adGroup.ads().withCondition('Type = RESPONSIVE_SEARCH_AD').withCondition('Status != REMOVED').get();
  if (ads.hasNext()) {
    summary.skipped++;
    return;
  }
  if (!APPLY_CHANGES) {
    summary.rsaCreated++;
    return;
  }
  var builder = adGroup.newAd().responsiveSearchAdBuilder()
      .withHeadlines(headlines.slice(0, 15))
      .withDescriptions(descriptions.slice(0, 4))
      .withFinalUrl(finalUrl);
  if (paths[0]) builder = builder.withPath1(String(paths[0]).slice(0, 15));
  if (paths[1]) builder = builder.withPath2(String(paths[1]).slice(0, 15));
  var op = builder.build();
  if (op.isSuccessful()) {
    summary.rsaCreated++;
  } else {
    summary.errors.push('rsa: ' + (op.getErrors() || []).join(','));
  }
}

function syncSitelinks(adGroup, sitelinks, summary) {
  var existing = {};
  var sit = adGroup.extensions().sitelinks().get();
  while (sit.hasNext()) {
    var s = sit.next();
    existing[String(s.getLinkText() || '').toLowerCase()] = s;
  }
  for (var i = 0; i < sitelinks.length; i++) {
    var item = sitelinks[i] || {};
    var text = String(item.text || '').trim();
    var url = String(item.finalUrl || '').trim();
    if (!text || !url) continue;
    var key = text.toLowerCase();
    var current = existing[key];
    if (current) {
      var currentUrl = '';
      try { currentUrl = String(current.getFinalUrl() || ''); } catch (e1) { currentUrl = ''; }
      if (normalizeUrl(currentUrl) === normalizeUrl(url)) {
        summary.skipped++;
        continue;
      }
      // 文案相同但落地页变了 (homepage → 核验子页): 更新 URL
      // Same link text but landing changed (homepage → verified path): update URL
      if (!APPLY_CHANGES) {
        summary.sitelinksUpdated++;
        continue;
      }
      try {
        if (typeof current.setFinalUrl === 'function') {
          current.setFinalUrl(url);
          summary.sitelinksUpdated++;
          continue;
        }
      } catch (e2) { /* fall through to remove+add */ }
      try { current.remove(); } catch (e3) {
        summary.errors.push('sitelink update remove ' + text + ': ' + e3);
        continue;
      }
      delete existing[key];
    }
    if (!APPLY_CHANGES) {
      summary.sitelinksAdded++;
      continue;
    }
    var builder = AdsApp.extensions().newSitelinkBuilder()
        .withLinkText(text.slice(0, 25))
        .withFinalUrl(url);
    if (item.desc1) builder = builder.withDescription1(String(item.desc1).slice(0, 35));
    if (item.desc2) builder = builder.withDescription2(String(item.desc2).slice(0, 35));
    var op = builder.build();
    if (!op.isSuccessful()) {
      summary.errors.push('sitelink ' + text + ': ' + (op.getErrors() || []).join(','));
      continue;
    }
    adGroup.addSitelink(op.getResult());
    existing[key] = op.getResult();
    if (current) summary.sitelinksUpdated++;
    else summary.sitelinksAdded++;
  }
}

function bareKeyword(text) {
  var value = String(text || '').toLowerCase().trim();
  if (value.charAt(0) === '[' || value.charAt(0) === '"') {
    value = value.substring(1, value.length - 1);
  }
  return value.split('+').join('').trim();
}

function escapeGaql(value) {
  return String(value || '').split('\\\\').join('\\\\\\\\').split('"').join('\\\\"');
}
`
}

const AD_SYNC_GOOGLE_ADS_SCRIPT = buildAdSyncScript(
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/script/ads-sync/fetch?api_key={API_KEY}`,
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/script/ads-sync/result?api_key={API_KEY}`
)

// 旧方案: 服务器返回联盟链接, 作为 campaign 级跟踪模板
// Legacy mode: server returns the affiliate link used as the campaign tracking template
const NORMAL_GOOGLE_ADS_SCRIPT = buildGoogleAdsScript(
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/normal/ads?api_key={API_KEY}&campaign_name=`,
  'normal / tracking template',
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/track/report?api_key={API_KEY}`,
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/track/daily?api_key={API_KEY}`,
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/script/actions/claim?api_key={API_KEY}`,
  `${ADS_SCRIPT_NORMAL_BASE_URL}/api/script/actions/result?api_key={API_KEY}`
)

const MATRIX_GOOGLE_ADS_SCRIPT = buildGoogleAdsScript(
  `${ADS_SCRIPT_MATRIX_BASE_URL}/api/matrix/ads?api_key={API_KEY}&campaign_name=`,
  'matrix',
  `${ADS_SCRIPT_MATRIX_BASE_URL}/api/track/report?api_key={API_KEY}`,
  `${ADS_SCRIPT_MATRIX_BASE_URL}/api/track/daily?api_key={API_KEY}`,
  `${ADS_SCRIPT_MATRIX_BASE_URL}/api/script/actions/claim?api_key={API_KEY}`,
  `${ADS_SCRIPT_MATRIX_BASE_URL}/api/script/actions/result?api_key={API_KEY}`
)

function injectApiKey(scriptTemplate, currentUserApiKey) {
  return scriptTemplate.replaceAll('{API_KEY}', currentUserApiKey || '{API_KEY}')
}

async function copyTextToClipboard(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return
    } catch {
      // Fall back for browsers or contexts that block the async Clipboard API.
    }
  }

  if (typeof document === 'undefined') {
    throw new Error('Clipboard is unavailable.')
  }

  const textArea = document.createElement('textarea')
  textArea.value = text
  textArea.setAttribute('readonly', '')
  textArea.style.position = 'fixed'
  textArea.style.top = '0'
  textArea.style.left = '0'
  textArea.style.opacity = '0'
  document.body.appendChild(textArea)
  textArea.focus()
  textArea.select()
  textArea.setSelectionRange(0, text.length)

  try {
    const copied = document.execCommand('copy')
    if (!copied) {
      throw new Error('Copy command failed.')
    }
  } finally {
    document.body.removeChild(textArea)
  }
}

function GoogleAdsScriptPanel({
  currentUserApiKey = '',
  showNormalTemplate = true,
  showMatrixTemplate = true,
}) {
  const [copyMessage, setCopyMessage] = useState('')
  const [copyError, setCopyError] = useState('')
  const [isExpanded, setIsExpanded] = useState(false)

  const scriptTemplates = [
    showNormalTemplate
      ? {
          id: 'normal',
          title: 'Normal Ads Template',
          content: injectApiKey(NORMAL_GOOGLE_ADS_SCRIPT, currentUserApiKey),
        }
      : null,
    showMatrixTemplate
      ? {
          id: 'matrix',
          title: 'Matrix Ads Template',
          content: injectApiKey(MATRIX_GOOGLE_ADS_SCRIPT, currentUserApiKey),
        }
      : null,
    showNormalTemplate
      ? {
          id: 'adsync',
          title: 'Ad Sync (Manual)',
          content: injectApiKey(AD_SYNC_GOOGLE_ADS_SCRIPT, currentUserApiKey),
        }
      : null,
  ].filter(Boolean)
  const [activeTemplateId, setActiveTemplateId] = useState(scriptTemplates[0]?.id || '')
  const activeTemplate =
    scriptTemplates.find((template) => template.id === activeTemplateId) || scriptTemplates[0]

  async function handleCopyScript(templateTitle, scriptContent) {
    setCopyMessage('')
    setCopyError('')

    try {
      await copyTextToClipboard(scriptContent)
      setCopyMessage(`${templateTitle} copied.`)
    } catch {
      setCopyError('Unable to copy script.')
    }
  }

  return (
    <section className="google-ads-script-panel">
      <div className="google-ads-script-panel__header">
        <h3>Google Ads Tracking Templates</h3>
      </div>
      {!activeTemplate ? <p className="field-help">No script template is available for this role.</p> : null}
      {!currentUserApiKey ? (
        <p className="field-help">
          API Key is not available yet. The copied script will keep the <code>{'{API_KEY}'}</code>{' '}
          placeholder.
        </p>
      ) : null}
      {copyError ? (
        <p className="status error" role="alert">
          {copyError}
        </p>
      ) : null}
      {copyMessage ? <p className="status success">{copyMessage}</p> : null}
      {activeTemplate ? (
        <>
          <div className="google-ads-script-panel__tabs" role="tablist" aria-label="Script templates">
            {scriptTemplates.map((template) => (
              <button
                key={template.id}
                type="button"
                role="tab"
                className={`google-ads-script-panel__tab${
                  template.id === activeTemplate.id ? ' google-ads-script-panel__tab--active' : ''
                }`}
                aria-selected={template.id === activeTemplate.id}
                onClick={() => setActiveTemplateId(template.id)}
              >
                {template.title}
              </button>
            ))}
          </div>

          <div className="google-ads-script-panel__templates">
            <section className="google-ads-script-panel__template" key={activeTemplate.id}>
              <div className="google-ads-script-panel__template-header">
                <div>
                  <h4>{activeTemplate.title}</h4>
                  <p className="field-help">
                    {activeTemplate.id === 'adsync'
                      ? '每日检查：APPLY_BUDGET_CAPS 仅下调超额预算，APPLY_RISK_PAUSES 控制暂停。默认预览。'
                      : 'Showing a compact preview. Expand to view the full script content.'}
                  </p>
                </div>
                <div className="google-ads-script-panel__template-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => setIsExpanded((current) => !current)}
                  >
                    {isExpanded ? 'Collapse' : 'Expand'}
                  </button>
                  <button
                    type="button"
                    className="primary"
                    onClick={() => handleCopyScript(activeTemplate.title, activeTemplate.content)}
                  >
                    Copy
                  </button>
                </div>
              </div>
              <pre
                className={`google-ads-script-panel__code${
                  isExpanded ? ' google-ads-script-panel__code--expanded' : ''
                }`}
              >
                {activeTemplate.content}
              </pre>
            </section>
          </div>
        </>
      ) : null}
    </section>
  )
}

export default GoogleAdsScriptPanel
