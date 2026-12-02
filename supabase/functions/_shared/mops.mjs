import { fetchRangePreservingCase } from './mops-range-transport.mjs';
// Shared by Node and Supabase. Callers choose a company/year, never a proxy URL.
export const MOPS_SOURCE = 'https://mopsov.twse.com.tw/mops/web/t57sb01_q1';
export const MOPS_DOCUMENTS = 'https://doc.twse.com.tw/server-java/t57sb01';
export const MAX_REPORT_BYTES = 25 * 1024 * 1024;
export const MOPS_PART_BYTES = 64 * 1024;
export const MOPS_VERSION = 3;
export const MOPS_REVISION = 2;
const cache = new Map();
const pdfCache = new Map();
let pdfCacheBytes = 0;
export const MOPS_FETCH_POLICY = Object.freeze({ totalMs: 110000, timeouts: { list: 12000, prepare: 20000, download: 60000 }, maxAttempts: 2, retryDelayMs: 800 });
const stageLabels = { list: '查詢財報清單', prepare: '取得 PDF 下載連結', download: '下載 PDF' };
export class MopsError extends Error {
  constructor(message, status = 502, code = 'MOPS_UNAVAILABLE', details = {}) { super(message); this.status = status; this.code = code; Object.assign(this, details); }
}
export async function fetchMopsSource(url, init) {
  if (typeof globalThis.Deno?.connectTls !== 'function' || !init.headers?.Range) return fetch(url, init);
  try { return await fetchRangePreservingCase(url, init); }
  catch (error) {
    if (error.code === 'MOPS_RANGE_PROTOCOL') throw new MopsError('觀測站分段傳輸格式異常，請重新取得財報。', 502, error.code, { retryable: false });
    throw error;
  }
}
const text = html => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&#160;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, ' ').trim();
export function validateMopsQuery(params) {
  const company = params.get('company') || ''; const rawYear = params.get('year') || ''; const type = params.get('type') || 'annual';
  const year = Number(rawYear); const currentYear = Number(new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Taipei', year: 'numeric' }));
  if (!/^\d{4,6}$/.test(company) || !/^\d{4}$/.test(rawYear) || year < 2000 || year > currentYear || !['annual', 'q4'].includes(type)) throw new MopsError('請選擇有效的公司、西元財報年度與文件類型。', 400, 'INVALID_QUERY');
  return { company, year, rocYear: year - 1911, type, quarter: 4 };
}
export function mopsQueryURL(query) {
  const url = new URL(MOPS_DOCUMENTS);
  url.search = new URLSearchParams({ step: '1', colorchg: '1', co_id: query.company, year: String(query.rocYear), seamon: '', mtype: 'A', check2858: 'Y' });
  return url.href;
}
export function mopsDocumentURL(company, filename) {
  const url = new URL(MOPS_DOCUMENTS);
  url.search = new URLSearchParams({ step: '9', kind: 'A', co_id: company, filename });
  return url.href;
}
export function parseMopsReports(html, query) {
  const reports = []; const seen = new Set();
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const call = row[1].match(/readfile2?\(\s*["']A["']\s*,\s*["'](\d{4,6})["']\s*,\s*["']([a-zA-Z0-9_.-]+\.pdf)["']\s*\)/i);
    if (!call || call[1] !== query.company) continue;
    const filename = call[2]; const parts = filename.match(/^(\d{4})(0[1-4])_(\d{4,6})_([A-Z0-9]+)\.pdf$/i);
    const description = text(row[1]);
    if (!parts || Number(parts[1]) !== query.year || Number(parts[2]) !== query.quarter || parts[3] !== query.company || !/合併(?:財報|財務(?:報告|報表)|報表)/.test(description) || /英文|英語|English/i.test(description) || seen.has(filename)) continue;
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(cell => text(cell[1]));
    const fileCell = cells.findIndex(cell => cell.includes(filename)); const size = fileCell >= 0 ? Number(cells[fileCell + 1]?.replaceAll(',', '')) : 0;
    const date = description.match(/(\d{2,3})\/(\d{2})\/(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
    const time = date ? new Date(`${Number(date[1]) + 1911}-${date[2]}-${date[3]}T${date[4]}+08:00`) : null;
    const uploadedAt = time && Number.isFinite(+time) ? time.toISOString() : '';
    seen.add(filename);
    reports.push({ filename, company: query.company, year: query.year, type: query.type, quarter: query.quarter, bytes: Number.isSafeInteger(size) && size > 0 ? size : null, uploadedAt, sourceUrl: mopsDocumentURL(query.company, filename) });
  }
  return reports.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.filename.localeCompare(b.filename));
}
function aborted(signal) {
  return signal.reason instanceof Error ? signal.reason : new DOMException('Operation cancelled', 'AbortError');
}
function withAbort(promise, signal) {
  const work = Promise.resolve(promise);
  if (signal.aborted) { work.catch(() => {}); return Promise.reject(aborted(signal)); }
  return new Promise((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(aborted(signal)); };
    signal.addEventListener('abort', stop, { once: true });
    work.then(value => { signal.removeEventListener('abort', stop); resolve(value); }, error => { signal.removeEventListener('abort', stop); reject(error); });
  });
}
async function delay(ms, signal) {
  let timer;
  try { await withAbort(new Promise(resolve => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}
async function withOperation(options, operation) {
  if (options.context) return operation(options.context);
  const policy = { ...MOPS_FETCH_POLICY, ...options.policy, timeouts: { ...MOPS_FETCH_POLICY.timeouts, ...options.policy?.timeouts } };
  policy.maxAttempts = Math.min(2, Math.max(1, policy.maxAttempts));
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new DOMException('Total timeout', 'TimeoutError')), policy.totalMs);
  const context = { policy, signal: options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal, externalSignal: options.signal, deadlineSignal: deadline.signal, logger: options.logger || console };
  try { return await operation(context); }
  finally { clearTimeout(timer); }
}
function stageError(error, stage, context, attemptSignal, attempts) {
  const label = stageLabels[stage];
  if (context.externalSignal?.aborted) return new MopsError('已取消取得財報。', 499, 'MOPS_CANCELLED', { stage, attempts, retryable: false });
  if (context.deadlineSignal.aborted) return new MopsError('取得財報已達等待上限，請稍後重試，或從觀測站下載後上傳分析。', 504, 'MOPS_TOTAL_TIMEOUT', { stage, attempts, retryable: true });
  if (attemptSignal.aborted) return new MopsError(label + '逾時，請稍後重試，或從觀測站下載後上傳分析。', 504, 'MOPS_' + stage.toUpperCase() + '_TIMEOUT', { stage, attempts, retryable: true });
  if (error instanceof MopsError) { error.stage ||= stage; error.attempts = attempts; error.retryable ??= false; return error; }
  return new MopsError(label + '時連線中斷，請稍後重試，或從觀測站下載後上傳分析。', 502, 'MOPS_' + stage.toUpperCase() + '_CONNECTION', { stage, attempts, retryable: true, causeCode: error.cause?.code || error.code });
}
async function atStage(stage, context, operation) {
  for (let attempt = 1; attempt <= context.policy.maxAttempts; attempt++) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException('Stage timeout', 'TimeoutError')), context.policy.timeouts[stage]);
    const signal = AbortSignal.any([context.signal, timeout.signal]);
    try { return await withAbort(Promise.resolve().then(() => operation(signal)), signal); }
    catch (error) {
      const failure = stageError(error, stage, context, signal, attempt);
      if (!failure.retryable || context.signal.aborted || attempt >= context.policy.maxAttempts) throw failure;
      context.logger.warn?.(JSON.stringify({ event: 'mops_retry', stage, attempt, code: failure.code, upstreamStatus: failure.upstreamStatus }));
    } finally { clearTimeout(timer); timeout.abort(); }
    try { await delay(context.policy.retryDelayMs * attempt, context.signal); }
    catch (error) { throw stageError(error, stage, context, context.signal, attempt); }
  }
}
function cancelBody(response) { response.body?.cancel().catch(() => {}); }
async function readLimited(response, limit, signal) {
  if (Number(response.headers.get('content-length')) > limit) { cancelBody(response); throw new MopsError('檔案超過允許大小，請改用較小的財報文件。', 413, 'REPORT_TOO_LARGE'); }
  const reader = response.body?.getReader(); if (!reader) throw new MopsError('觀測站回傳空白內容。', 502, 'MOPS_EMPTY_RESPONSE', { retryable: true });
  const chunks = []; let total = 0; let complete = false;
  try {
    for (;;) {
      const { done, value } = await withAbort(reader.read(), signal); if (done) { complete = true; break; }
      total += value.byteLength;
      if (total > limit) throw new MopsError('回傳內容超過允許大小，請改用上傳檔案。', 413, 'REPORT_TOO_LARGE');
      chunks.push(value);
    }
  } finally {
    if (complete) reader.releaseLock();
    else reader.cancel().catch(() => {}).finally(() => { try { reader.releaseLock(); } catch {} });
  }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
function officialURL(value, filename) {
  let target; try { target = new URL(value); } catch { throw new MopsError('觀測站回傳不支援的下載網址。', 502, 'MOPS_INVALID_LINK'); }
  const isPage = target.pathname === '/server-java/t57sb01';
  const isPDF = /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(target.pathname) && (!filename || target.pathname.startsWith('/pdf/' + filename.slice(0, -4) + '_'));
  if (target.origin !== 'https://doc.twse.com.tw' || target.username || target.password || (!isPage && !isPDF)) throw new MopsError('觀測站回傳不支援的下載網址。', 502, 'MOPS_INVALID_LINK');
  return target;
}
async function officialResponse(url, { fetcher, signal, filename, stage, headers = {} }) {
  let target = officialURL(url, filename);
  for (let redirects = 0; redirects <= 2; redirects++) {
    const response = await withAbort(Promise.resolve().then(() => fetcher(target.href, { redirect: 'manual', signal, headers: { 'User-Agent': 'FinLens/1.0 (+https://github.com/ruichen0626/FinLens)', Accept: 'text/html,application/pdf', ...headers } })).then(response => {
      if (signal.aborted) { cancelBody(response); throw aborted(signal); }
      return response;
    }), signal);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location'); cancelBody(response);
      if (!location || redirects === 2) throw new MopsError('觀測站下載連結轉址異常，請稍後重試。', 502, 'MOPS_INVALID_LINK');
      target = officialURL(new URL(location, target).href, filename); continue;
    }
    if (!response.ok) {
      cancelBody(response);
      const retryable = [408, 500, 502, 503, 504].includes(response.status);
      throw new MopsError(stageLabels[stage] + '時觀測站回應異常（' + response.status + '），請稍後再試。', response.status === 429 ? 429 : 502, 'MOPS_UPSTREAM_HTTP', { upstreamStatus: response.status, retryable });
    }
    return response;
  }
}
async function officialBytes(url, options) {
  const response = await officialResponse(url, options);
  return { bytes: await readLimited(response, options.limit, options.signal), contentType: response.headers.get('content-type') || '' };
}
const decodeHTML = result => new TextDecoder(/big5/i.test(result.contentType) ? 'big5' : 'utf-8').decode(result.bytes);
const isPDF = bytes => new TextDecoder().decode(bytes.subarray(0, 5)) === '%PDF-';
function cachedPDF(key) {
  const cached = pdfCache.get(key);
  if (!cached) return null;
  pdfCache.delete(key);
  if (cached.expires <= Date.now()) { pdfCacheBytes -= cached.bytes.byteLength; return null; }
  pdfCache.set(key, cached); return cached.bytes;
}
function rememberPDF(key, bytes) {
  const previous = pdfCache.get(key);
  if (previous) { pdfCacheBytes -= previous.bytes.byteLength; pdfCache.delete(key); }
  while (pdfCache.size && (pdfCache.size >= 2 || pdfCacheBytes + bytes.byteLength > 32 * 1024 * 1024)) {
    const oldest = pdfCache.keys().next().value;
    pdfCacheBytes -= pdfCache.get(oldest).bytes.byteLength; pdfCache.delete(oldest);
  }
  pdfCache.set(key, { bytes, expires: Date.now() + 5 * 60000 }); pdfCacheBytes += bytes.byteLength;
}
export async function getMopsReports(query, options = {}) {
  return withOperation(options, async context => {
    const { fetcher = fetchMopsSource, useCache = true } = options;
    const key = [query.company, query.year, query.type].join(':'); const cached = useCache && cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.reports;
    const reports = await atStage('list', context, async signal => {
      const html = decodeHTML(await officialBytes(mopsQueryURL(query), { fetcher, signal, limit: 2 * 1024 * 1024, stage: 'list' }));
      const reports = parseMopsReports(html, query);
      if (!reports.length && !/查無|尚無|無此|查詢無資料|電子資料查詢作業/.test(text(html))) throw new MopsError('觀測站目前無法查詢財報清單，請稍後重試。', 502, 'MOPS_LIST_INVALID', { retryable: true });
      return reports;
    });
    if (useCache && reports.length) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, { reports, expires: Date.now() + 10 * 60000 });
    }
    return reports;
  });
}
export async function getMopsPDF(query, options = {}) {
  return withOperation(options, async context => {
    const { fetcher = fetchMopsSource, filename, useCache = true } = options;
    const reports = await getMopsReports(query, { ...options, context });
    const report = filename ? reports.find(item => item.filename === filename) : reports[0];
    if (!report) throw new MopsError('尚未找到 ' + query.company + ' 的 ' + query.year + ' 年中文年度合併財報，該年度可能尚未申報。', 404, 'REPORT_NOT_FOUND');
    if (report.bytes > MAX_REPORT_BYTES) throw new MopsError('財報檔案超過 25 MB，請改用較小的文件。', 413, 'REPORT_TOO_LARGE');
    const key = [query.company, query.year, report.filename, report.uploadedAt, report.bytes].join(':');
    const cached = useCache && cachedPDF(key);
    if (cached) return { report, bytes: cached, cacheHit: true };
    const prepared = await atStage('prepare', context, async signal => {
      const result = await officialBytes(report.sourceUrl, { fetcher, signal, limit: MAX_REPORT_BYTES, filename: report.filename, stage: 'prepare' });
      if (isPDF(result.bytes)) return { bytes: result.bytes };
      const html = decodeHTML(result);
      for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
        let url; try { url = new URL(match[1].replaceAll('&amp;', '&'), MOPS_DOCUMENTS); } catch { continue; }
        if (url.origin === 'https://doc.twse.com.tw' && url.pathname.startsWith('/pdf/' + report.filename.slice(0, -4) + '_') && /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(url.pathname)) return { url: url.href };
      }
      throw new MopsError('觀測站尚未提供有效的 PDF 下載連結，請稍後重試。', 502, 'MOPS_PREPARE_INVALID', { retryable: true });
    });
    const bytes = prepared.bytes || await atStage('download', context, async signal => {
      const result = await officialBytes(prepared.url, { fetcher, signal, limit: MAX_REPORT_BYTES, filename: report.filename, stage: 'download' });
      if (!isPDF(result.bytes)) throw new MopsError('觀測站回傳的內容不是 PDF，請稍後重試。', 502, 'MOPS_DOWNLOAD_INVALID', { retryable: true });
      return result.bytes;
    });
    if (useCache) rememberPDF(key, bytes);
    return { report, bytes, cacheHit: false };
  });
}
async function selectedReport(query, options, context, filename) {
  const reports = await getMopsReports(query, { ...options, context });
  const report = filename ? reports.find(item => item.filename === filename) : reports[0];
  if (!report) throw new MopsError('尚未找到 ' + query.company + ' 的 ' + query.year + ' 年中文年度合併財報，該年度可能尚未申報。', 404, 'REPORT_NOT_FOUND');
  if (report.bytes > MAX_REPORT_BYTES) throw new MopsError('財報檔案超過 25 MB，請改用較小的文件。', 413, 'REPORT_TOO_LARGE');
  return report;
}
function invalidRange() { return new MopsError('財報分段資料不完整或版本已變更，請重新取得財報。', 502, 'MOPS_RANGE_INVALID'); }
async function readRange(url, report, start, end, expected, options, signal) {
  const validator = expected?.etag && !expected.etag.startsWith('W/') ? expected.etag : expected?.lastModified;
  const response = await officialResponse(url, { fetcher: options.fetcher || fetchMopsSource, signal, filename: report.filename, stage: 'download', headers: {
    Range: `bytes=${start}-${end}`, 'Accept-Encoding': 'identity', Connection: 'close', Referer: report.sourceUrl, ...(validator ? { 'If-Range': validator } : {})
  } });
  const range = response.headers.get('content-range')?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const total = Number(range?.[3]); const encoding = response.headers.get('content-encoding');
  const etag = response.headers.get('etag') || ''; const lastModified = response.headers.get('last-modified') || '';
  if (response.status !== 206 || !range || Number(range[1]) !== start || Number(range[2]) !== end || !Number.isSafeInteger(total) || total <= end || total > MAX_REPORT_BYTES || (report.bytes && report.bytes !== total) || (encoding && encoding !== 'identity') || !response.headers.get('content-type')?.includes('application/pdf') ||
      (expected && (total !== expected.total || etag !== expected.etag || lastModified !== expected.lastModified))) {
    cancelBody(response); throw invalidRange();
  }
  const bytes = await readLimited(response, end - start + 1, signal);
  if (bytes.byteLength !== end - start + 1) throw new MopsError('財報分段未下載完整，請重試。', 502, 'MOPS_PART_INCOMPLETE', { retryable: true });
  if (start === 0 && !isPDF(bytes)) throw invalidRange();
  return { bytes, total, etag, lastModified };
}
// Transfer a fixed file snapshot in small, bounded requests. No PDF is stored.
export async function getMopsManifest(query, options = {}) {
  return withOperation(options, async context => {
    const report = await selectedReport(query, options, context);
    const path = await atStage('prepare', context, async signal => {
      const result = await officialBytes(report.sourceUrl, { fetcher: options.fetcher || fetchMopsSource, signal, limit: 2 * 1024 * 1024, filename: report.filename, stage: 'prepare' });
      for (const match of decodeHTML(result).matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
        let target; try { target = officialURL(new URL(match[1].replaceAll('&amp;', '&'), MOPS_DOCUMENTS).href, report.filename); } catch { continue; }
        if (target.pathname.startsWith('/pdf/')) return target.pathname;
      }
      throw new MopsError('觀測站尚未提供有效的 PDF 下載連結，請稍後重試。', 502, 'MOPS_PREPARE_INVALID', { retryable: true });
    });
    const probe = await atStage('download', context, signal => readRange(new URL(path, MOPS_DOCUMENTS), report, 0, 4, null, options, signal));
    return { kind: 'mops-pdf-parts', version: MOPS_VERSION, report, path, total: probe.total, etag: probe.etag, lastModified: probe.lastModified, partBytes: MOPS_PART_BYTES };
  });
}
export async function getMopsPart(query, params, options = {}) {
  // One attempt here; the browser retries only the missing part.
  const policy = { ...options.policy, totalMs: Math.min(options.policy?.totalMs || 50000, 50000), maxAttempts: 1, timeouts: { ...options.policy?.timeouts, download: Math.min(options.policy?.timeouts?.download || 20000, 20000) } };
  return withOperation({ ...options, policy }, async context => {
    const filename = params.get('filename') || ''; const path = params.get('path') || '';
    const raw = ['start', 'end', 'total'].map(key => params.get(key) || ''); const [start, end, total] = raw.map(Number);
    const etag = params.get('etag') || ''; const lastModified = params.get('lastModified') || ''; const uploadedAt = params.get('uploadedAt') || '';
    if (!raw.every(value => /^\d{1,8}$/.test(value)) || start < 0 || end < start || end >= total || total > MAX_REPORT_BYTES || end - start + 1 > MOPS_PART_BYTES || start % MOPS_PART_BYTES !== 0 || end !== Math.min(start + MOPS_PART_BYTES, total) - 1 || etag.length > 256 || lastModified.length > 128 || /[\r\n]/.test(etag + lastModified) || !new RegExp('^' + query.year + '04_' + query.company + '_[A-Z0-9]+\\.pdf$', 'i').test(filename) || !/^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(path)) throw new MopsError('財報分段參數不正確。', 400, 'INVALID_QUERY');
    const target = officialURL(new URL(path, MOPS_DOCUMENTS).href, filename);
    const report = await selectedReport(query, options, context, filename);
    if (report.uploadedAt !== uploadedAt || (report.bytes && report.bytes !== total)) throw invalidRange();
    const part = await atStage('download', context, signal => readRange(target, report, start, end, { total, etag, lastModified }, options, signal));
    return { ...part, report, start, end };
  });
}
export function createMopsHandler({ fetcher = fetchMopsSource, allowedOrigins = ['https://ruichen0626.github.io'], useCache = true, policy, logger = console } = {}) {
  const visitors = new Map();
  return async request => {
    const origin = request.headers.get('origin');
    const allowed = !origin || allowedOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const requestId = crypto.randomUUID();
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'X-Finlens-Request-Id': requestId, 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info', 'Access-Control-Expose-Headers': 'X-Finlens-Filename, X-Finlens-Source, X-Finlens-Uploaded-At, X-Finlens-Cache, X-Finlens-Request-Id, Content-Range, ETag, Last-Modified', ...(allowed && origin ? { 'Access-Control-Allow-Origin': origin } : {}) };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
    if (!allowed) return json({ error: '此來源無法讀取財報。', code: 'ORIGIN_NOT_ALLOWED', version: MOPS_VERSION }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'GET') return json({ error: '請使用 GET 查詢財報。', code: 'METHOD_NOT_ALLOWED', version: MOPS_VERSION }, 405);
    const url = new URL(request.url);
    if (url.searchParams.get('action') === 'health') return json({ ok: true, service: 'finlens-mops-report', version: MOPS_VERSION, revision: MOPS_REVISION, partBytes: MOPS_PART_BYTES, rangeTransport: typeof globalThis.Deno?.connectTls === 'function' ? 'http1-preserve-case' : 'fetch' });
    let query;
    try {
      query = validateMopsQuery(url.searchParams); const action = url.searchParams.get('action') || 'file';
      const ip = (request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'local') + (action === 'part' ? ':parts' : ':reports');
      const visit = visitors.get(ip); const now = Date.now();
      if (visit && visit.reset > now && visit.count >= (action === 'part' ? 240 : 12)) throw new MopsError('查詢次數較多，請稍候一分鐘再試。', 429, 'RATE_LIMITED');
      if (visitors.size >= 1000) visitors.delete(visitors.keys().next().value);
      visitors.set(ip, !visit || visit.reset <= now ? { reset: now + 60000, count: 1 } : { ...visit, count: visit.count + 1 });
      const options = { fetcher, signal: request.signal, useCache, policy, logger };
      if (action === 'list') return json({ company: query.company, year: query.year, type: query.type, source: MOPS_SOURCE, reports: await getMopsReports(query, options), version: MOPS_VERSION });
      if (action === 'part') {
        const { bytes, report, start, end, total, etag, lastModified } = await getMopsPart(query, url.searchParams, options);
        return new Response(bytes, { status: 206, headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.byteLength), 'Content-Range': `bytes ${start}-${end}/${total}`, 'X-Finlens-Filename': report.filename, 'X-Finlens-Uploaded-At': report.uploadedAt, ...(etag ? { ETag: etag } : {}), ...(lastModified ? { 'Last-Modified': lastModified } : {}) } });
      }
      if (action !== 'file') throw new MopsError('不支援的財報查詢方式。', 400, 'INVALID_QUERY');
      if (url.searchParams.get('transfer') === 'parts') return json(await getMopsManifest(query, options));
      const { report, bytes, cacheHit } = await getMopsPDF(query, { ...options, filename: url.searchParams.get('filename') || undefined });
      return new Response(bytes, { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Length': String(bytes.byteLength), 'Content-Disposition': 'inline; filename="' + report.filename + '"', 'X-Finlens-Filename': report.filename, 'X-Finlens-Source': report.sourceUrl, 'X-Finlens-Uploaded-At': report.uploadedAt, 'X-Finlens-Cache': cacheHit ? 'hit' : 'miss' } });
    } catch (error) {
      const failure = error instanceof MopsError ? error : new MopsError('取檔服務發生非預期錯誤，請稍後再試。', 500, 'MOPS_INTERNAL_ERROR');
      if (failure.status >= 500) logger.warn?.(JSON.stringify({ event: 'mops_failure', requestId, company: query?.company, year: query?.year, stage: failure.stage, code: failure.code, attempts: failure.attempts, upstreamStatus: failure.upstreamStatus, causeCode: failure.causeCode, error: error.name }));
      return json({ error: failure.message, code: failure.code, stage: failure.stage, attempts: failure.attempts || 0, retryable: failure.retryable || false, requestId, version: MOPS_VERSION }, failure.status);
    }
  };
}
