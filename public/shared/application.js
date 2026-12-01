import { icon, esc, date, score, disclaimer, button, link, empty, companyCard as defaultCompanyCard } from '../ui.js';
import { MODEL_VERSION, MAX_BYTES, validateFile, readDocument, hashBytes, analyzeText, trendGroups } from '../documents.js';
import { assetURL } from '../paths.js';
import { createCloudBackend, usesCloudBackend } from './cloud-backend.js';
import { fetchFinanceNews, financeNewsSource, formatNewsTime } from '../news.js';
import { fetchMopsReport, mopsSearchURL } from '../mops.js';

// Shared account, document and model controllers. Each client supplies its own views.
export function startFinLens({ renderShell, renderHome, renderCompanyCard = defaultCompanyCard, clientName = '網頁版', serviceWorker = '' }) {
const companyCard = renderCompanyCard;
const currentYear = Number(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Taipei', year: 'numeric' }).format(new Date()));
const app = document.querySelector('#app');
const modalRoot = document.querySelector('#modal-root');
const state = { catalogue: null, user: null, library: { reports: [], watchlist: [] }, libraryError: '', analysis: null, query: '', market: '全部市場', limit: 12, historyQuery: '', historyRisk: 'all', busy: false, backendAvailable: true };
const cloudBackend = createCloudBackend({ getCompany: code => state.catalogue?.companies.find(company => company.code === code) });
let draft = newDraft(); let toastTimer; let restoreFocus; let lastRoute = ''; let renderId = 0;
let newsController;
let analysisReturnPath = '/upload';
const sampleText = '以下為操作示範文字，不是任何公司的實際財報。本公司及子公司合併財務報告依照國際財務報導準則編製，包含資產負債表、綜合損益表、權益變動表及現金流量表。營業收入與應收帳款依會計政策認列，存貨按成本與淨變現價值孰低衡量。財務報告使用之重大會計估計與判斷，包含關係人交易、資產減損及收入認列。管理階層持續評估營運風險與內部控制，相關資訊請參閱財務報表附註。';

function newDraft(company = null) { return { company, year: state.user?.default_year || currentYear - 1, kind: 'annual', mode: 'mops', file: null, text: '', demo: false }; }
const $ = id => document.getElementById(id);
function on(id, event, handler) { $(id)?.addEventListener(event, handler); }
function route() { return location.hash.slice(1).split('?')[0] || '/'; }
function navigate(path) { if (route() === path) render(); else location.hash = path; }
function toast(message) { const el = $('toast'); el.textContent = message; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 4200); }
async function api(path, method = 'GET', data) {
  if (cloudBackend) return cloudBackend.request(path, method, data);
  const response = await fetch(assetURL(`api${path}`), { method, credentials: 'same-origin', ...(data !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) } : {}) });
  if (!response.headers.get('Content-Type')?.includes('json')) throw new Error('這是靜態網站，目前沒有會員資料庫服務。請使用完整的 Node.js 伺服器版本註冊、登入與保存紀錄。');
  const result = await response.json();
  if (!response.ok) { if (response.status === 401) { state.user = null; state.library = { reports: [], watchlist: [] }; } throw new Error(result.error || '連線失敗，請稍後重試。'); }
  return result;
}
async function refreshLibrary() {
  if (!state.user) { state.library = { reports: [], watchlist: [] }; return; }
  try { state.library = await api('/library'); state.libraryError = ''; }
  catch (error) { state.libraryError = error.message; }
}
function isWatched(code) { return state.library.watchlist.some(item => item.company_code === code); }
const nav = [ ['/', '公司搜尋', 'search'], ['/upload', '財報分析', 'scan'], ['/news', '金融新聞', 'news'], ['/watchlist', '我的追蹤', 'bookmark'], ['/history', '分析紀錄', 'history'] ];
function updateSearch() {
  const filtered = state.query.trim() || state.market !== '全部市場';
  const matches = state.catalogue.companies.filter(c => (state.market === '全部市場' || c.market === state.market) && `${c.code} ${c.name} ${c.fullName}`.toLowerCase().includes(state.query.trim().toLowerCase()));
  const rows = filtered ? matches.slice(0, state.limit) : ['2330', '2317', '2454', '2308', '2881', '6488'].map(code => state.catalogue.companies.find(c => c.code === code)).filter(Boolean);
  $('results-title').textContent = filtered ? `搜尋結果（${matches.length}）` : '常見研究標的';
  $('results-note').textContent = filtered ? '選擇公司，查看與分析財報' : '從一間公司，開始你的研究';
  $('company-results').innerHTML = rows.length ? `<div class="company-grid">${rows.map(c => companyCard(c, isWatched(c.code))).join('')}</div>${filtered && rows.length < matches.length ? `<div style="text-align:center;margin-top:20px">${button(`顯示更多（還有 ${matches.length - rows.length} 間）`, '', 'btn-small', 'id="more-companies"')}</div>` : ''}` : empty('找不到符合的公司', '請確認名稱或股票代碼，也可以切換至全部市場。', 'search');
  on('more-companies', 'click', () => { state.limit += 36; updateSearch(); });
}
function bindHome() {
  updateSearch();
  on('company-search', 'input', event => { state.query = event.target.value; state.limit = 12; updateSearch(); });
  on('search-form', 'submit', event => {
    event.preventDefault(); state.query = $('company-search').value.trim(); state.limit = 12;
    const company = /^\d{4}$/.test(state.query) && state.catalogue.companies.find(item => item.code === state.query);
    if (company) return navigate(`/company/${company.code}`);
    updateSearch(); $('company-results').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  });
  document.querySelectorAll('[data-market]').forEach(el => el.addEventListener('click', () => { state.market = el.dataset.market; state.limit = 12; render(); }));
  document.querySelectorAll('[data-query]').forEach(el => el.addEventListener('click', () => { state.query = el.dataset.query; state.limit = 12; $('company-search').value = state.query; updateSearch(); }));
}

function scannerView(selectCompany = true) {
  return `<div class="scan-layout"><section class="surface scan-panel"><div class="scan-panel-header"><h2 class="section-title">${icon('file', 18)}分析財報</h2>${button('SGD 模型', 'info', 'model-info-trigger', 'type="button" id="show-model-info" aria-haspopup="dialog" aria-label="查看本次分析使用的模型"')}</div><form id="scan-form"><fieldset id="scan-fields" style="border:0;padding:0;margin:0;min-width:0" ${state.busy ? 'disabled' : ''}>${selectCompany ? `<div class="field"><label class="field-label" for="scan-company">研究公司</label>${draft.company ? `<div class="selected-company"><span>${esc(draft.company.name)} <span class="mono">${esc(draft.company.code)}</span> · ${esc(draft.company.market)}</span>${button('更換', '', 'btn-ghost btn-small', 'type="button" id="change-company"')}</div>` : `<input id="scan-company" class="form-control" autocomplete="off" placeholder="搜尋公司名稱或股票代碼"><div id="scan-suggestions" class="search-suggestions" hidden></div>`}</div>` : ''}<div class="form-grid"><div class="field"><label class="field-label" for="report-year">西元財報年度</label><select id="report-year" class="form-control" required>${[...new Set([...Array.from({ length: currentYear - 1999 }, (_, i) => currentYear - i), draft.year])].sort((a, b) => b - a).map(year => `<option value="${year}" ${year === draft.year ? 'selected' : ''}>${year} 年</option>`).join('')}</select></div><div class="field"><label class="field-label" for="report-kind">文件類型</label><select class="form-control" id="report-kind"><option value="annual" ${draft.kind === 'annual' ? 'selected' : ''}>年度合併財報</option><option value="q4" ${draft.kind === 'q4' ? 'selected' : ''}>第四季合併財報</option></select></div></div><div class="mode-tabs" role="group" aria-label="文件輸入方式">${[['mops', 'file', '觀測站財報'], ['file', 'upload', '上傳檔案'], ['text', 'copy', '貼上文字']].map(([mode, name, title]) => `<button type="button" class="mode-tab ${draft.mode === mode ? 'active' : ''}" data-input-mode="${mode}" aria-pressed="${draft.mode === mode}">${icon(name, 16)}${title}</button>`).join('')}</div>${draft.mode === 'mops' ? mopsInputView() : draft.mode === 'file' ? `<input type="file" id="report-file" accept=".pdf,.txt" hidden aria-label="選擇財報檔案"><div class="upload-zone" id="drop-zone" role="button" tabindex="0" aria-label="選擇或拖入財報檔案"><span class="upload-icon">${icon('upload', 27)}</span><strong id="file-title">${esc(draft.file?.name || '選擇檔案，或拖曳至此處')}</strong><span class="small">文字型 PDF / UTF-8 TXT · 最大 25 MB</span></div><div class="file-meta" id="file-meta">${draft.file ? `<span>${(draft.file.size / 1024 / 1024).toFixed(2)} MB</span>${button('移除檔案', 'close', 'btn-ghost btn-small', 'type="button" id="remove-file"')}` : ''}</div>` : `<textarea id="report-text" class="form-control" rows="9" placeholder="貼上完整的年度或第四季合併財報文字…" aria-label="財報文字">${esc(draft.text)}</textarea>`}<p class="form-help">${draft.mode === 'mops' ? '系統將取得所選公司與年度的中文合併財報。年度財報對應觀測站的第四季。' : '掃描式 PDF 請先完成 OCR。文件只在本次瀏覽器工作階段中處理。'}</p>${draft.demo ? '<div class="sample-notice">目前為操作示範文字，並非這間公司的真實財報；分數由 SGD 模型即時計算。</div>' : ''}<div class="scan-confirm"><span>分析前確認</span><p id="scan-confirm">${esc(draft.company ? `${draft.company.name} ${draft.company.code}` : '尚未選擇公司')} · ${draft.year} 年 · ${draft.kind === 'annual' ? '年度' : '第四季'}合併財報</p></div><div id="scan-error" class="error-box" role="alert"></div>${button(draft.mode === 'mops' ? '取得財報並分析' : '開始財報分析', 'scan', 'btn-primary btn-wide scan-button', 'type="submit" id="run-scan"')}<button type="button" class="text-btn" id="try-sample" style="margin:13px auto 0;display:flex">使用示範文字體驗</button></fieldset></form><div id="scan-progress" class="progress-wrap" role="status" hidden><span id="scan-stage">正在讀取文件…</span><div class="progress-line"></div></div></section></div>`;
}

function mopsInputView() {
  return `<div class="mops-source"><span class="upload-icon">${icon('file', 27)}</span><div><h3>直接取得公開資訊觀測站財報</h3><p>選好公司、年度與文件類型後，按下「取得財報並分析」，系統會下載對應 PDF 並進行文字分析。</p><a id="mops-source-link" href="${esc(mopsSearchURL(draft.company?.code, draft.year))}" target="_blank" rel="noopener noreferrer">查看觀測站原始資料 ${icon('chevron', 12)}</a></div></div>`;
}
function openModelInfo() {
  mountModal(`<div class="modal-top"><span class="modal-emblem">${icon('info', 24)}</span>${button('', 'close', 'btn-ghost btn-icon', 'id="close-modal" aria-label="關閉模型說明"')}</div><h2 id="modal-title">本次分析使用的模型</h2><div class="model-info-content"><div class="model-info-block"><span>模型</span><strong>SGD 財報文字分類</strong><p class="mono">${MODEL_VERSION}</p></div><div class="model-info-block"><span>分析方式</span>字元 2–5 gram · TF-IDF<p>使用原始模型係數與分類門檻，保留可重現的決策分數。</p></div><div class="model-info-block">${icon('shield', 18)}<p>財報文字在瀏覽器中分析。<br>登入後可保存最少必要摘要，並跨頁查看研究紀錄。</p></div><div class="model-info-block muted">${icon('info', 17)}<p>${disclaimer}</p></div></div>`, 'close-modal');
}
function updateConfirm() { if ($('scan-confirm')) $('scan-confirm').textContent = `${draft.company ? `${draft.company.name} ${draft.company.code}` : '尚未選擇公司'} · ${draft.year} 年 · ${draft.kind === 'annual' ? '年度' : '第四季'}合併財報`; if ($('mops-source-link')) $('mops-source-link').href = mopsSearchURL(draft.company?.code, draft.year); }
function bindScanner() {
  on('show-model-info', 'click', openModelInfo);
  on('report-year', 'change', e => { draft.year = Number(e.target.value); updateConfirm(); });
  on('report-kind', 'change', e => { draft.kind = e.target.value; updateConfirm(); });
  on('report-text', 'input', e => { draft.text = e.target.value; if (draft.demo) { draft.demo = false; document.querySelector('.sample-notice')?.remove(); } });
  document.querySelectorAll('[data-input-mode]').forEach(el => el.addEventListener('click', () => { draft.mode = el.dataset.inputMode; if (draft.mode !== 'text') draft.demo = false; render(); }));
  on('change-company', 'click', () => { draft.company = null; render(); });
  on('scan-company', 'input', e => {
    const query = e.target.value.trim().toLowerCase(); const box = $('scan-suggestions');
    const rows = state.catalogue.companies.filter(c => `${c.name} ${c.code} ${c.fullName}`.toLowerCase().includes(query)).slice(0, 8);
    box.hidden = !query; box.innerHTML = rows.length ? rows.map(c => `<button type="button" class="suggestion" data-select-company="${c.code}">${esc(c.name)}<span>${c.code} · ${esc(c.market)}</span></button>`).join('') : '<div class="suggestion muted">沒有符合的公司</div>';
    box.querySelectorAll('[data-select-company]').forEach(el => el.addEventListener('click', () => { draft.company = state.catalogue.companies.find(c => c.code === el.dataset.selectCompany); render(); }));
  });
  async function selectFile(file) {
    try { validateFile(file); draft.file = file; draft.demo = false; render(); }
    catch (error) { $('scan-error').textContent = error.message; }
  }
  on('report-file', 'change', e => { if (e.target.files[0]) selectFile(e.target.files[0]); });
  on('drop-zone', 'click', () => { if (!state.busy) $('report-file').click(); });
  on('drop-zone', 'keydown', e => { if (['Enter', ' '].includes(e.key) && !state.busy) { e.preventDefault(); $('report-file').click(); } });
  on('drop-zone', 'dragover', e => { e.preventDefault(); e.currentTarget.classList.add('dragging'); });
  on('drop-zone', 'dragleave', e => e.currentTarget.classList.remove('dragging'));
  on('drop-zone', 'drop', e => { e.preventDefault(); if (!state.busy && e.dataTransfer.files[0]) selectFile(e.dataTransfer.files[0]); });
  on('remove-file', 'click', () => { draft.file = null; render(); });
  on('try-sample', 'click', () => { draft.mode = 'text'; draft.text = sampleText; draft.demo = true; if (!draft.company) draft.company = state.catalogue.companies.find(c => c.code === '2330'); render(); });
  on('scan-form', 'submit', runScan);
}
async function runScan(event) {
  event.preventDefault(); if (state.busy) return;
  draft.year = Number($('report-year').value); draft.kind = $('report-kind').value;
  if ($('report-text')) draft.text = $('report-text').value;
  const d = { ...draft }; const returnPath = route(); const errorEl = $('scan-error'); errorEl.textContent = '';
  try {
    if (!d.company) throw new Error('請先搜尋並選擇研究公司。');
    if (!Number.isInteger(d.year) || d.year < 1900 || d.year > 2100) throw new Error('請輸入有效的西元財報年度。');
    if (d.mode === 'file') validateFile(d.file);
    else if (d.mode === 'text' && !d.text.trim()) throw new Error('請先貼上財報文字。');
    if (d.mode === 'text' && new TextEncoder().encode(d.text).length > MAX_BYTES) throw new Error('文字內容超過 25 MB。');
    state.busy = true; $('scan-fields').disabled = true; $('scan-progress').hidden = false; $('run-scan').textContent = '正在分析…';
    const started = performance.now();
    const remote = d.mode === 'mops' ? await fetchMopsReport({ company: d.company.code, year: d.year, type: d.kind }, { onProgress: message => { if ($('scan-stage')) $('scan-stage').textContent = message; } }) : null;
    const file = remote?.file || d.file;
    const doc = d.mode !== 'text' ? await readDocument(file) : { text: d.text, hash: await hashBytes(new TextEncoder().encode(d.text)), pages: [] };
    const result = await analyzeText(doc.text, message => { if ($('scan-stage')) $('scan-stage').textContent = message; });
    state.analysis = { company: d.company, year: d.year, documentType: d.kind, filename: d.demo ? '操作示範（非公司真實財報）.txt' : d.mode !== 'text' ? file.name : '貼上的財報文字.txt', documentHash: doc.hash, analyzedAt: new Date().toISOString(), durationMs: Math.round(performance.now() - started), result, text: doc.text, pages: doc.pages, demo: d.mode === 'text' && d.demo, source: remote?.source };
    analysisReturnPath = returnPath;
    state.busy = false; navigate('/analysis');
  } catch (error) {
    const mopsFailure = state.busy && d.mode === 'mops'; state.busy = false;
    if ($('scan-error')) {
      $('scan-error').textContent = error.message; $('scan-fields').disabled = false; $('scan-progress').hidden = true; $('run-scan').innerHTML = icon('scan', 18) + '重新分析';
      if (mopsFailure) {
        $('scan-error').insertAdjacentHTML('beforeend', `<div class="error-actions"><a class="btn btn-small" href="${esc(mopsSearchURL(d.company.code, d.year))}" target="_blank" rel="noopener noreferrer">開啟觀測站原始資料 ${icon('chevron', 12)}</a>${button('改用上傳檔案', 'upload', 'btn-small', 'type="button" id="mops-upload-fallback"')}</div>`);
        on('mops-upload-fallback', 'click', () => { draft.mode = 'file'; render(); $('drop-zone')?.focus(); });
      }
    }
    else toast(error.message);
  }
}

function companyView(company) {
  return `<div class="result-navigation no-print"><a id="company-back" class="btn btn-small result-back" href="#/" aria-label="返回公司搜尋">${icon('back', 18)}返回</a><a class="back-link" href="#/">公司搜尋 ${icon('chevron', 12)} 公司研究</a></div><div class="company-heading"><div><div class="eyebrow">個股研究 / ${esc(company.market)}</div><h1 class="page-heading">${esc(company.name)} <span class="mono">${company.code}</span></h1><p>${esc(company.fullName || company.name)}</p></div>${button(isWatched(company.code) ? '已加入追蹤' : '加入追蹤', isWatched(company.code) ? 'check' : 'bookmark', isWatched(company.code) ? 'btn-soft' : '', `data-watch="${company.code}"`)}</div>${newsPanelView(company)}${scannerView(false)}<section class="company-history"><div class="section-top"><h2 class="section-title">歷年分析紀錄</h2>${link('查看全部', '#/history', '', 'text-btn')}</div>${recordsView(company.code)}</section>`;
}
function newsPanelView(company = null) {
  return `<section class="surface news-panel" aria-labelledby="finance-news-title"><div class="news-header"><div><h2 class="section-title" id="finance-news-title">${icon('news', 18)}${company ? '公司金融新聞' : '近期台股新聞'}</h2><p class="news-caption">${company ? `近 7 天與${esc(company.name)}相關的台股報導` : '鉅亨網台股新聞，依發布時間排序'}</p></div>${button('', 'refresh', 'btn-ghost btn-icon', 'type="button" id="refresh-news" aria-label="重新載入新聞"')}</div><div id="news-list" class="news-list" aria-live="polite"><p class="news-message">正在讀取新聞…</p></div><div class="news-footer"><span id="news-updated"></span><a href="${financeNewsSource.url}" target="_blank" rel="noopener noreferrer">來源：${financeNewsSource.name}</a></div></section>`;
}
function newsView() {
  return `<div class="eyebrow">FINANCIAL NEWS / 研究工作台</div><h1 class="page-heading">金融新聞</h1><p class="page-subtitle">鉅亨網台股新聞，追蹤台灣股市與上市櫃公司的最新動態。各公司的相關報導可在公司研究頁查看。</p>${newsPanelView()}`;
}
async function loadNews(company, id) {
  $('refresh-news').onclick = () => loadNews(company, renderId);
  newsController?.abort();
  const controller = new AbortController(); newsController = controller;
  const timeout = setTimeout(() => controller.abort(), 12000);
  $('refresh-news').disabled = true; $('news-list').setAttribute('aria-busy', 'true');
  $('news-updated').textContent = '正在檢查新聞更新…';
  try {
    const news = await fetchFinanceNews(company, { signal: controller.signal });
    if (id !== renderId || controller !== newsController || !$('news-list')) return;
    $('news-list').innerHTML = news.items.length ? news.items.map(item => `<article class="news-item"><a class="news-title" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">${esc(item.title)}</a><div class="news-meta"><span>${esc(item.source)}</span><time datetime="${esc(item.publishedAt)}">${formatNewsTime(item.publishedAt)}</time></div></article>`).join('') : `<p class="news-message">${company ? `近期新聞來源中，尚無${esc(company.name)}的相關報導。${link('查看金融新聞', '#/news', '', 'text-btn')}` : '目前沒有可顯示的近期新聞，可從下方來源連結查看更多報導。'}</p>`;
    $('news-updated').textContent = `${news.stale ? '資料更新較久 · ' : ''}更新於 ${formatNewsTime(news.updatedAt)}`;
  } catch {
    if (id === renderId && controller === newsController && $('news-list')) {
      $('news-list').innerHTML = `<p class="news-message">新聞暫時無法載入，可從下方來源連結查看。${company ? '財報分析仍可使用。' : ''}</p>`;
      $('news-updated').textContent = '';
    }
  } finally {
    clearTimeout(timeout);
    if (id === renderId && controller === newsController && $('refresh-news')) {
      $('refresh-news').disabled = false; $('news-list').removeAttribute('aria-busy');
    }
  }
}

function recordsView(companyCode) {
  if (!state.user) return empty('讓研究累積，成為你的洞察', '登入後即可保存分析摘要，在這裡查看你的歷年財報研究紀錄。', 'history', button('登入 / 註冊', 'user', 'btn-primary', 'data-action="login"'));
  if (state.libraryError) return `<div class="error-box">${esc(state.libraryError)} ${button('重新載入', 'refresh', 'btn-small', 'data-action="retry-library"')}</div>`;
  const records = state.library.reports.filter(r => (!companyCode || r.company_code === companyCode) && `${r.companies.name} ${r.company_code} ${r.report_year} ${r.filename}`.toLowerCase().includes(state.historyQuery.toLowerCase()) && (state.historyRisk === 'all' || r.analysis_runs.some(run => run.classification === state.historyRisk)));
  if (!records.length) return empty('還沒有分析紀錄', companyCode ? '分析這間公司的財報並保存摘要，就能在這裡比較歷年結果。' : '上傳第一份財報，建立你的研究紀錄；也可以調整搜尋條件。', 'file', link('上傳財報', '#/upload', 'upload', 'btn btn-primary'));
  return `<div class="surface records">${records.map(r => { const run = r.analysis_runs[0]; if (!run) return ''; return `<article class="record"><div class="record-main"><span class="company-symbol symbol-${Number(r.company_code) % 4}">${esc(r.companies.name.slice(0, 1))}</span><div><div class="record-title">${esc(r.companies.name)}<span class="mono">${r.company_code}</span></div><div class="record-meta">${r.report_year} 年 · ${r.document_type === 'annual' ? '年度合併' : '第四季合併'}財報<br>${esc(r.filename)} · ${date(run.analyzed_at)}</div></div></div><div class="record-actions"><span class="risk-tag ${run.classification === 'higher' ? 'higher' : ''}">${icon(run.classification === 'higher' ? 'alert' : 'shield', 13)}較${run.classification === 'higher' ? '高' : '低'}風險</span>${button('查看', '', 'btn-small', `data-open-report="${r.id}"`)}${button('', 'trash', 'btn-ghost btn-icon btn-danger', `data-delete-report="${r.id}" aria-label="刪除 ${esc(r.companies.name)} ${r.report_year} 年分析紀錄"`)}</div></article>`; }).join('')}</div>`;
}
function historyView() {
  return `<div class="eyebrow">MY RESEARCH / 分析紀錄</div><div class="heading-row"><h1 class="page-heading">每一次研究，都有跡可循。</h1>${link('新增分析', '#/upload', 'upload', 'btn btn-primary')}</div><p class="page-subtitle">查看已保存的財報摘要，追蹤不同年度的模型判讀。</p>${state.user ? `<div class="history-toolbar"><input type="search" class="form-control" id="history-query" placeholder="公司、年度或檔名" aria-label="搜尋分析紀錄" value="${esc(state.historyQuery)}"><select class="form-control" id="history-risk" aria-label="風險篩選"><option value="all">所有判讀結果</option><option value="higher" ${state.historyRisk === 'higher' ? 'selected' : ''}>較高風險</option><option value="lower" ${state.historyRisk === 'lower' ? 'selected' : ''}>較低風險</option></select><span class="small muted">已保存 ${state.library.reports.length} 份財報</span></div>` : ''}<div id="records-list">${recordsView()}</div>${state.user ? trendsView() : ''}`;
}
function trendsView() {
  const byCompany = new Map();
  for (const record of state.library.reports) {
    const rows = byCompany.get(record.company_code) || [];
    for (const run of record.analysis_runs) rows.push({ year: record.report_year, score: Number(run.decision_score_exact ?? run.decision_score), version: run.model_version, type: record.document_type, time: run.analyzed_at });
    byCompany.set(record.company_code, rows);
  }
  const charts = [];
  for (const [code, rows] of byCompany) for (const group of trendGroups(rows)) {
    if (group.points.filter(p => p.score !== null).length < 2) continue;
    const max = Math.max(...group.points.map(p => Math.abs(p.score || 0)), .1) * 1.2;
    const x = i => 40 + i * (620 / Math.max(1, group.points.length - 1)); const y = value => 80 - value / max * 52;
    let path = ''; let contiguous = false;
    group.points.forEach((p, i) => { if (p.score === null) { contiguous = false; return; } path += `${contiguous ? 'L' : 'M'}${x(i)},${y(p.score)} `; contiguous = true; });
    const company = state.catalogue.companies.find(c => c.code === code);
    charts.push(`<div class="surface trend-chart"><h3>${esc(company.name)} ${code} · ${esc(group.key.replace('annual', '年度合併財報').replace('q4', '第四季合併財報'))}</h3><svg viewBox="0 0 700 170" role="img" aria-label="${esc(company.name)} 歷年原始模型分數；缺少年份不連線"><path d="M40 80H660" stroke="#ccd8dd" stroke-dasharray="5 5"/><path d="${path}" fill="none" stroke="#168775" stroke-width="2.5"/>${group.points.map((p, i) => `<text x="${x(i)}" y="155" text-anchor="middle" font-size="11" fill="#718a96">${p.year}</text>${p.score !== null ? `<circle cx="${x(i)}" cy="${y(p.score)}" r="4" fill="${p.score > 0 ? '#bb4d42' : '#168775'}"/><text x="${x(i)}" y="${y(p.score) - 12}" text-anchor="middle" font-size="11" fill="#587683">${p.score.toFixed(4)}</text>` : `<text x="${x(i)}" y="85" text-anchor="middle" font-size="10" fill="#9cabb3">無資料</text>`}`).join('')}</svg><p class="trend-caption">依模型版本與文件類型分組；缺少年份保留空值並中斷連線。分數不是舞弊機率。</p></div>`);
  }
  return charts.length ? `<section class="trend-section"><h2 class="section-title">歷年模型分數</h2>${charts.join('')}</section>` : '';
}
function watchlistView() {
  return `<div class="eyebrow">WATCHLIST / 我的追蹤</div><h1 class="page-heading">關注的公司，放在一起。</h1><p class="page-subtitle">建立你的研究清單，隨時繼續下一次財報分析。</p>${!state.user ? empty('你的研究清單，從這裡開始', '登入帳號，即可保存追蹤公司與個人研究紀錄。', 'bookmark', button('登入 / 註冊', 'user', 'btn-primary', 'data-action="login"')) : state.libraryError ? `<div class="error-box">${esc(state.libraryError)}</div>` : state.library.watchlist.length ? `<div class="company-grid" style="margin-top:28px">${state.library.watchlist.map(w => companyCard(w.companies, true)).join('')}</div>` : empty('尚未追蹤任何公司', '在公司頁面選擇「加入追蹤」，就能在這裡快速找到你的研究標的。', 'bookmark', link('搜尋公司', '#/', 'search', 'btn btn-primary'))}`;
}
function profileView() {
  return `<div class="eyebrow">ACCOUNT / 帳號與偏好</div><h1 class="page-heading">個人資料</h1><p class="page-subtitle">調整你的研究名稱、聯絡資料與預設財報年度。</p>${!state.user ? empty('登入你的研究工作台', '帳號、追蹤清單與摘要均由這個獨立版本的資料庫管理。', 'user', button('登入 / 註冊', 'user', 'btn-primary', 'data-action="login"')) : `<form id="profile-form" class="surface profile-form"><div class="profile-summary"><span class="avatar">${esc(state.user.name.slice(0, 1))}</span><div><strong>${esc(state.user.name)}</strong><p>帳號：${esc(state.user.username)}</p></div></div><div class="field"><label class="field-label" for="profile-name">顯示名稱</label><input id="profile-name" class="form-control" value="${esc(state.user.name)}" required maxlength="40"></div><div class="field"><label class="field-label" for="profile-email">電子郵件 <span class="muted">（選填）</span></label><input id="profile-email" class="form-control" type="email" maxlength="254" autocomplete="email" value="${esc(state.user.email)}" placeholder="可以之後再填寫"><p class="form-help">電子郵件為選填聯絡資料，登入仍使用帳號與密碼。</p></div><div class="field"><label class="field-label" for="profile-year">預設財報年度（西元）</label><input id="profile-year" class="form-control" type="number" min="1900" max="2100" value="${state.user.default_year}" required></div><div id="profile-error" class="error-box" role="alert"></div>${button('保存個人資料', 'check', 'btn-primary', 'type="submit" id="save-profile"')}</form>`}`;
}

function resultView() {
  const a = state.analysis;
  if (!a) return empty('目前沒有分析結果', '原始財報僅保留在本次瀏覽器工作階段。請先上傳財報，或從分析紀錄開啟已保存的摘要。', 'file', link('開始分析', '#/upload', 'scan', 'btn btn-primary'));
  const backPath = analysisReturnPath === '/analysis' ? `/company/${a.company.code}` : analysisReturnPath;
  const { result } = a; const groups = [ { label: '提高模型分數的文字', higher: true, items: result.features.filter(f => f.contribution > 0) }, { label: '降低模型分數的文字', higher: false, items: result.features.filter(f => f.contribution < 0) } ];
  return `<div class="print-report"><strong>財報透鏡 FinLens · 財報文字分析摘要</strong><br>${disclaimer}</div><div class="result-navigation no-print"><a id="result-back" class="btn btn-small result-back" href="#${esc(backPath)}" aria-label="返回上一頁">${icon('back', 18)}返回</a><a href="#/company/${a.company.code}" class="back-link">${esc(a.company.name)} ${a.company.code} ${icon('chevron', 12)} 分析結果</a></div><div class="eyebrow">財報文字分析 / ${a.year}</div><h1 class="page-heading result-heading">${esc(a.company.name)} <span class="mono muted" style="font-size:1.3rem;font-weight:400">${a.company.code}</span></h1><p class="result-file">${a.year} 年 · ${a.documentType === 'annual' ? '年度合併財報' : '第四季合併財報'} · ${esc(a.filename)}</p>${a.source ? `<p class="form-help result-source">來源：<a href="${esc(a.source.url)}" target="_blank" rel="noopener noreferrer">公開資訊觀測站 ${icon('chevron', 12)}</a> · 財報原檔已取得，文字僅在本次瀏覽器中分析。</p>` : ''}${a.demo ? '<div class="sample-notice">操作示範：這段文字不是公司的真實財報，分數由原始 SGD 模型即時計算。示範結果不會保存進分析紀錄。</div>' : ''}<section class="score-result ${result.fraud ? 'higher' : ''}"><div><div class="score-label">${icon(result.fraud ? 'alert' : 'shield', 26)}較${result.fraud ? '高' : '低'}風險</div><p class="score-explain">${result.fraud ? '建議進一步查核財報與相關資訊。' : '仍需搭配原始財報與其他資料判讀。'}<br>模型分類不代表已證實的舞弊事實。</p></div><div><p class="score-detail">原始決策分數</p><p class="score-number mono">${result.score}</p><p class="score-detail">分數 &gt; 0：較高風險 · ≤ 0：較低風險</p></div></section><div class="result-metadata"><div><label>模型版本</label><p class="mono">${esc(result.modelVersion)}</p></div><div><label>分析字數 / 匹配特徵</label><p class="mono">${result.characters.toLocaleString()} / ${result.matchedFeatures.toLocaleString()}</p></div><div><label>分析時間 (UTC+8)</label><p>${date(a.analyzedAt)}</p></div><div><label>處理耗時</label><p class="mono">${(a.durationMs / 1000).toFixed(2)} 秒</p></div></div><div class="result-actions no-print">${button(a.savedId ? '摘要已保存' : state.user ? '保存分析摘要' : '登入後保存摘要', a.savedId ? 'check' : 'bookmark', 'btn-primary', `id="save-analysis" ${a.savedId || a.demo ? 'disabled' : ''}`)}${button(isWatched(a.company.code) ? '已加入追蹤' : '加入追蹤', 'bookmark', '', `data-watch="${a.company.code}"`)}${button('下載 PDF 摘要', 'download', '', 'id="print-summary"')}${button('JSON', 'file', 'btn-ghost', 'id="download-json"')}</div><section><div class="section-top"><h2 class="section-title">模型判讀的文字線索</h2><span class="small muted">TF-IDF 特徵值 × SGD 權重</span></div><div class="features-grid">${groups.map(group => { const max = Math.max(...group.items.map(f => Math.abs(f.contribution)), .000001); return `<div class="surface feature-panel ${group.higher ? 'higher' : ''}"><h3>${icon(group.higher ? 'alert' : 'shield', 15)} ${group.label}</h3>${group.items.length ? group.items.slice(0, 8).map(f => `<div class="feature-row"><div class="feature-term"><span class="feature-bar" style="width:${Math.max(3, Math.abs(f.contribution) / max * 65)}px"></span><button class="feature-word" data-term="${esc(f.term)}" ${!a.text ? 'disabled' : ''}>${esc(f.term)}</button></div><span class="mono feature-score" title="TF-IDF ${f.tfidf} × 原始權重 ${f.weight}">${score(f.contribution)}</span></div>`).join('') : '<p class="form-help">本次未找到此方向的可讀文字特徵。</p>'}</div>`; }).join('')}</div><p class="form-help" style="margin-top:16px">特徵貢獻表示對本次分數的方向與大小，不是舞弊機率。此處列出主要可讀特徵，不包含全部特徵與截距；解釋不會改變模型分類。</p></section><div class="notice" style="margin-top:24px">${icon('info', 17)}<p>${disclaimer}</p></div>${a.text ? `<details class="original-section" id="original-details"><summary>查看本次財報原文與文字標示</summary><p class="form-help">原文僅在本次瀏覽器記憶體保留，重新整理後需要重載同一份原檔。</p><div class="original-text" id="original-text">${highlightText(a)}</div></details>` : `<section class="original-section"><h2 class="section-title">重新載入原始財報</h2><p class="form-help">摘要不包含全文。選擇同一份原始文件，通過文件指紋、模型版本與分數比對後，可重建文字線索。</p><input type="file" id="reload-file" accept=".pdf,.txt" hidden><div class="result-actions">${button('選擇同一份原檔', 'upload', '', 'id="reload-document"')}</div><div id="reload-error" class="error-box" role="alert"></div></section>`}`;
}
function highlightText(a) {
  let cursor = 0; let html = '';
  for (const span of [...(a.result.spans || [])].sort((x, y) => x.start - y.start)) {
    if (span.start < cursor || span.end > a.text.length) continue;
    html += esc(a.text.slice(cursor, span.start)) + `<mark id="span-${span.start}" class="${span.contribution < 0 ? 'lower' : ''}">${esc(a.text.slice(span.start, span.end))}</mark>`; cursor = span.end;
  }
  return html + esc(a.text.slice(cursor));
}
async function saveAnalysis() {
  const a = state.analysis; if (!a || a.demo || a.savedId) return;
  if (!state.user) return openAuth('login', saveAnalysis);
  const btn = $('save-analysis'); btn.disabled = true; btn.textContent = '正在保存…';
  try {
    const saved = await api('/reports', 'POST', { company_code: a.company.code, report_year: a.year, filename: a.filename, document_hash: a.documentHash, document_type: a.documentType, model_version: a.result.modelVersion, decision_score: a.result.score, classification: a.result.fraud ? 'higher' : 'lower', characters: a.result.characters, analyzed_at: a.analyzedAt, duration_ms: a.durationMs, features: a.result.features.slice(0, 24), matched_features: a.result.matchedFeatures });
    a.savedId = saved.id; await refreshLibrary(); render(); toast('分析摘要已保存；原始財報未上傳。');
  } catch (error) { toast(error.message); btn.disabled = false; btn.textContent = '重新保存摘要'; }
}
function bindResult() {
  on('save-analysis', 'click', saveAnalysis);
  on('print-summary', 'click', () => window.print());
  on('download-json', 'click', () => {
    const a = state.analysis; const { text, pages, ...summary } = a; const { spans, ...model } = summary.result;
    const blob = new Blob([JSON.stringify({ ...summary, result: model, disclaimer }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob); const anchor = document.createElement('a'); anchor.href = url; anchor.download = `FinLens-${a.company.code}-${a.year}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  document.querySelectorAll('[data-term]').forEach(el => el.addEventListener('click', () => {
    const a = state.analysis; const span = a.result.spans.find(s => a.text.slice(s.start, s.end).toLowerCase().includes(el.dataset.term.toLowerCase()));
    if (!span) return; $('original-details').open = true; document.querySelectorAll('mark.focus').forEach(m => m.classList.remove('focus'));
    const mark = $(`span-${span.start}`); mark?.classList.add('focus'); mark?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }));
  on('reload-document', 'click', () => $('reload-file').click());
  on('reload-file', 'change', async event => {
    const file = event.target.files[0]; if (!file) return; const btn = $('reload-document'); btn.disabled = true; btn.textContent = '正在重建線索…'; $('reload-error').textContent = '';
    try {
      const a = state.analysis; const doc = await readDocument(file);
      if (doc.hash !== a.documentHash) throw new Error('文件指紋不一致，請使用分析時的同一份原檔。');
      const result = await analyzeText(doc.text);
      if (result.modelVersion !== a.result.modelVersion) throw new Error('目前模型版本與紀錄不同，無法重建此版本的線索。');
      if ((result.score > 0) !== a.result.fraud || Math.abs(result.score - a.result.score) > 1e-12 * Math.max(1, Math.abs(result.score))) throw new Error('重建分數不一致，請建立新分析，不覆蓋原紀錄。');
      state.analysis = { ...a, result, text: doc.text, pages: doc.pages }; render(); $('original-details').open = true; toast('已重建原文與文字線索。');
    } catch (error) { $('reload-error').textContent = error.message; btn.disabled = false; btn.textContent = '重新選擇原檔'; }
  });
}

function closeModal() { modalRoot.innerHTML = ''; document.body.style.overflow = ''; restoreFocus?.focus(); }
function mountModal(html, focusId) {
  restoreFocus = document.activeElement; document.body.style.overflow = 'hidden';
  modalRoot.innerHTML = `<div class="modal-backdrop"><section class="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title" tabindex="-1">${html}</section></div>`;
  modalRoot.firstElementChild.addEventListener('click', e => { if (e.target === e.currentTarget) closeModal(); });
  on('close-modal', 'click', closeModal); (focusId ? $(focusId) : modalRoot.querySelector('button'))?.focus();
}
function openAuth(mode = 'login', afterLogin) {
  const signup = mode === 'signup';
  const subtitle = signup ? '設定帳號與密碼，就能開始累積你的研究。電子郵件可之後在個人資料選填。' : '歡迎回來。使用帳號與密碼，繼續你的財報研究。';
  const identity = `<label class="field-label" for="auth-username">帳號</label><input id="auth-username" class="form-control" type="text" required minlength="3" maxlength="${signup ? 40 : 254}" ${signup ? 'pattern="[A-Za-z0-9_.\\-]{3,40}"' : ''} autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="輸入你的帳號">${signup ? '<p class="form-help">3–40 個字元，可用英文、數字、_、.、-。</p>' : ''}`;
  const privacy = '個人研究紀錄僅供你的帳號存取。密碼經雜湊保護；原始財報不保存。';
  mountModal(`<div class="modal-top"><span class="modal-emblem">${icon('lock', 24)}</span>${button('', 'close', 'btn-ghost btn-icon', 'id="close-modal" aria-label="關閉視窗"')}</div><h2 id="modal-title">${signup ? '建立你的研究帳號' : '登入財報透鏡'}</h2><p class="modal-subtitle">${subtitle}</p><form id="auth-form"><div class="field">${identity}</div><div class="field"><label class="field-label" for="auth-password">密碼</label><input id="auth-password" class="form-control" type="password" required minlength="8" maxlength="128" autocomplete="${signup ? 'new-password' : 'current-password'}" placeholder="至少 8 個字元"></div><div id="auth-error" class="error-box" role="alert"></div><div id="auth-message" class="notice" role="status" hidden></div>${button(signup ? '建立帳號' : '登入', '', 'btn-primary btn-wide', 'type="submit" id="auth-submit"')}</form><div class="auth-footer">${signup ? '已經有帳號？' : '還沒有帳號？'}<button id="toggle-auth" class="text-btn">${signup ? '前往登入' : '建立帳號'}</button></div><p class="modal-note">${icon('shield', 15)}<span>${privacy}</span></p>`, 'auth-username');
  on('toggle-auth', 'click', () => openAuth(signup ? 'login' : 'signup', afterLogin));
  on('auth-form', 'submit', async e => {
    e.preventDefault(); const btn = $('auth-submit'); btn.disabled = true; btn.textContent = '處理中…'; $('auth-error').textContent = '';
    try {
      const result = await api(signup ? '/register' : '/login', 'POST', { username: $('auth-username').value, password: $('auth-password').value });
      state.backendAvailable = true; state.user = result.user; await refreshLibrary(); closeModal(); render(); toast(signup ? '帳號已建立，歡迎使用財報透鏡。' : '登入成功，歡迎回來。');
      if (afterLogin) await afterLogin();
    } catch (error) { if ($('auth-error')) { $('auth-error').textContent = error.message; btn.disabled = false; btn.textContent = signup ? '建立帳號' : '登入'; } else toast(error.message); }
  });
}
async function toggleWatch(code) {
  if (!state.user) return openAuth('login', () => toggleWatch(code));
  const watch = !isWatched(code); document.querySelectorAll(`[data-watch="${code}"]`).forEach(el => el.disabled = true);
  try { await api('/watchlist', 'POST', { code, watch }); await refreshLibrary(); render(); toast(watch ? '已加入你的追蹤清單。' : '已取消追蹤。'); }
  catch (error) { toast(error.message); document.querySelectorAll(`[data-watch="${code}"]`).forEach(el => el.disabled = false); }
}
function openReport(id) {
  const r = state.library.reports.find(row => row.id === id); const run = r?.analysis_runs[0]; if (!run) return;
  analysisReturnPath = route();
  state.analysis = { company: r.companies, year: r.report_year, filename: r.filename, documentType: r.document_type, documentHash: r.document_hash, analyzedAt: run.analyzed_at, durationMs: run.duration_ms, savedId: r.id, result: { score: Number(run.decision_score_exact ?? run.decision_score), fraud: run.classification === 'higher', modelVersion: run.model_version, characters: run.characters, matchedFeatures: run.matched_features, features: run.features, spans: [] } };
  navigate('/analysis');
}
function confirmDelete(id) {
  const report = state.library.reports.find(r => r.id === id); if (!report) return;
  mountModal(`<div class="modal-top"><span class="modal-emblem">${icon('trash', 23)}</span>${button('', 'close', 'btn-ghost btn-icon', 'id="close-modal" aria-label="關閉視窗"')}</div><h2 id="modal-title">刪除這筆分析紀錄？</h2><p class="modal-subtitle">${esc(report.companies.name)} ${report.report_year} 年的摘要與分析結果將從資料庫刪除，無法復原。你裝置上的原始財報不會受影響。</p><div id="delete-error" class="error-box" role="alert"></div><div class="confirm-actions">${button('保留紀錄', '', '', 'id="cancel-delete"')}${button('刪除紀錄', 'trash', 'btn-danger', 'id="confirm-delete"')}</div>`, 'cancel-delete');
  on('cancel-delete', 'click', closeModal);
  on('confirm-delete', 'click', async e => {
    e.currentTarget.disabled = true;
    try { await api(`/reports/${id}`, 'DELETE', {}); if (state.analysis?.savedId === id) state.analysis = null; await refreshLibrary(); closeModal(); render(); toast('分析紀錄已刪除。'); }
    catch (error) { $('delete-error').textContent = error.message; $('confirm-delete').disabled = false; }
  });
}

function render() {
  renderId++;
  const path = route(); const changed = lastRoute !== path; lastRoute = path;
  newsController?.abort();
  if (!state.catalogue) return;
  let content, bind;
  if (path === '/') { content = renderHome({ state }); bind = bindHome; }
  else if (path === '/upload') { content = `<div class="eyebrow">DOCUMENT ANALYSIS / 財報分析</div><h1 class="page-heading">選擇年度，直接分析公司財報。</h1><p class="page-subtitle">選擇公司、財報年度與文件類型，直接從觀測站取得報表，讓 SGD 模型找出文字中的風險訊號。</p>${scannerView()}`; bind = bindScanner; }
  else if (/^\/company\/\d{4,6}$/.test(path)) {
    const company = state.catalogue.companies.find(c => c.code === path.split('/').at(-1));
    if (company) { if (draft.company?.code !== company.code) draft = newDraft(company); content = companyView(company); bind = () => { bindScanner(); loadNews(company, renderId); }; }
  } else if (path === '/news') { content = newsView(); bind = () => loadNews(null, renderId); }
  else if (path === '/history') { content = historyView(); bind = () => {
    on('history-query', 'input', e => { state.historyQuery = e.target.value; $('records-list').innerHTML = recordsView(); });
    on('history-risk', 'change', e => { state.historyRisk = e.target.value; $('records-list').innerHTML = recordsView(); });
  }; }
  else if (path === '/watchlist') content = watchlistView();
  else if (path === '/profile') { content = profileView(); bind = () => on('profile-form', 'submit', async event => {
    event.preventDefault(); $('save-profile').disabled = true;
    try { const result = await api('/profile', 'PUT', { name: $('profile-name').value, email: $('profile-email').value, default_year: Number($('profile-year').value) }); state.user = result.user; draft.year = result.user.default_year; render(); toast('個人資料已保存。'); }
    catch (error) { $('profile-error').textContent = error.message; $('save-profile').disabled = false; }
  }); }
  else if (path === '/analysis') { content = resultView(); bind = bindResult; }
  if (!content) content = empty('找不到這個頁面', '請返回公司搜尋，繼續你的財報研究。', 'search', link('返回公司搜尋', '#/', 'search', 'btn btn-primary'));
  document.title = `${path === '/' ? '公司搜尋' : path === '/news' ? '金融新聞' : path === '/analysis' ? '分析結果' : '財報研究'}｜財報透鏡 FinLens · ${clientName}`;
  const backendNotice = state.backendAvailable ? '' : `<div class="notice" style="margin-bottom:22px" role="status">${usesCloudBackend ? '雲端會員服務暫時無法連線，請稍後重試。公司搜尋、財報分析與匯出摘要仍可使用。' : '此頁目前以靜態網站運作，可搜尋公司、掃描 SGD 模型及匯出摘要。會員與保存紀錄需連接資料庫服務。'}</div>`;
  app.innerHTML = renderShell({ content: backendNotice + content, active: path, state, nav }); bind?.();
  if (changed) window.scrollTo({ top: 0 });
}

document.addEventListener('click', async e => {
  const el = e.target.closest('button'); if (!el || el.disabled) return;
  if (el.dataset.action === 'login') openAuth();
  if (el.dataset.action === 'logout') {
    el.disabled = true;
    try { await api('/logout', 'POST', {}); state.user = null; state.analysis = null; state.library = { reports: [], watchlist: [] }; state.libraryError = ''; draft = newDraft(); render(); toast('已登出。'); }
    catch (error) { toast(error.message); el.disabled = false; }
  }
  if (el.dataset.action === 'retry-library') { await refreshLibrary(); render(); }
  if (el.dataset.watch) toggleWatch(el.dataset.watch);
  if (el.dataset.openReport) openReport(el.dataset.openReport);
  if (el.dataset.deleteReport) confirmDelete(el.dataset.deleteReport);
});
document.addEventListener('keydown', e => {
  if (modalRoot.firstElementChild) {
    if (e.key === 'Escape') closeModal();
    if (e.key === 'Tab') {
      const els = [...modalRoot.querySelectorAll('button,input,a,select,textarea')].filter(el => !el.disabled && el.offsetParent !== null); const first = els[0], last = els.at(-1);
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    }
    return;
  }
  if (e.key === '/' && route() === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) { e.preventDefault(); $('company-search')?.focus(); }
});
window.addEventListener('hashchange', render);
window.addEventListener('pageshow', async e => { if (e.persisted) { const result = await api('/session').catch(() => ({ user: null })); state.user = result.user; await refreshLibrary(); render(); } });

async function init() {
  try {
    const [catalogue, session] = await Promise.all([fetch(assetURL('companies.json')).then(r => { if (!r.ok) throw new Error('公司名單載入失敗。'); return r.json(); }), api('/session').catch(() => { state.backendAvailable = false; return { user: null }; })]);
    state.catalogue = catalogue; state.user = session.user; draft = newDraft(); await refreshLibrary(); render();
    if (serviceWorker && 'serviceWorker' in navigator) navigator.serviceWorker.register(serviceWorker).catch(() => {});
  } catch (error) { app.innerHTML = `<main class="main-content">${empty('暫時無法開啟研究工作台', `${esc(error.message)} 請確認 Node.js 伺服器仍在執行。`, 'alert', '<a class="btn btn-primary" href="./">重新載入</a>')}</main>`; }
}
const ready = init();
return { ready, dispose() { clearTimeout(toastTimer); newsController?.abort(); } };

}
