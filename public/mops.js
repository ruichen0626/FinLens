import { assetURL } from './paths.js';
import { cloudConfig } from './cloud-config.js';
import { MAX_BYTES, validateFile } from './documents.js';

export const mopsSource = 'https://mopsov.twse.com.tw/mops/web/t57sb01_q1';
export function mopsSearchURL(company, year) {
  if (!/^\d{4,6}$/.test(company || '') || !Number.isInteger(year) || year < 2000) return mopsSource;
  const url = new URL('https://doc.twse.com.tw/server-java/t57sb01');
  url.search = new URLSearchParams({ step: '1', colorchg: '1', co_id: company, year: String(year - 1911), seamon: '', mtype: 'A' });
  return url.href;
}
// Only validated public PDFs are retained in this module's memory.
const sessionReports = new Map();
let sessionBytes = 0;
function fail(message, details = {}) { return Object.assign(new Error(message), { reportError: true, ...details }); }
function withAbort(promise, signal) {
  const work = Promise.resolve(promise);
  if (signal.aborted) { work.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    work.then(value => { signal.removeEventListener('abort', stop); resolve(value); }, error => { signal.removeEventListener('abort', stop); reject(error); });
  });
}
async function waitBeforeRetry(ms, signal) {
  let timer;
  try { await withAbort(new Promise(resolve => { timer = setTimeout(resolve, ms); }), signal); }
  finally { clearTimeout(timer); }
}
function remember(key, file, source) {
  const previous = sessionReports.get(key);
  if (previous) { sessionBytes -= previous.file.size; sessionReports.delete(key); }
  while (sessionReports.size && (sessionReports.size >= 2 || sessionBytes + file.size > 32 * 1024 * 1024)) {
    const oldest = sessionReports.keys().next().value;
    sessionBytes -= sessionReports.get(oldest).file.size; sessionReports.delete(oldest);
  }
  sessionReports.set(key, { file, source, expires: Date.now() + 5 * 60000 }); sessionBytes += file.size;
}
async function readPDF(response, signal) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) { response.body?.cancel().catch(() => {}); throw fail('財報檔案超過 25 MB，請改用較小的文件。', { retryable: false }); }
  const reader = response.body?.getReader(); if (!reader) throw fail('財報下載內容為空白，請稍後再試。', { retryable: true });
  const chunks = []; let size = 0; let complete = false;
  try {
    for (;;) {
      const { done, value } = await withAbort(reader.read(), signal);
      if (done) { complete = true; break; }
      size += value.byteLength;
      if (size > MAX_BYTES) throw fail('財報檔案超過 25 MB，請改用較小的文件。', { retryable: false });
      chunks.push(value);
    }
  } finally {
    if (complete) reader.releaseLock();
    else reader.cancel().catch(() => {}).finally(() => { try { reader.releaseLock(); } catch {} });
  }
  const bytes = new Uint8Array(size); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}
export async function fetchMopsReport({ company, year, type }, { fetcher = fetch, onProgress = () => {}, signal, useCache = true, totalTimeoutMs = 140000, retryDelayMs = 1200, maxAttempts = 2 } = {}) {
  if (!/^\d{4,6}$/.test(company || '') || !Number.isInteger(year) || year < 2000 || !['annual', 'q4'].includes(type)) throw fail('請選擇有效的公司、西元財報年度與文件類型。', { retryable: false });
  const cloud = cloudConfig.hosts?.includes(globalThis.location?.hostname);
  const url = new URL(cloud ? cloudConfig.url + '/functions/v1/mops-report' : assetURL('api/mops-report'));
  url.search = new URLSearchParams({ action: 'file', company, year: String(year), type });
  const key = url.href;
  if (signal?.aborted) throw fail('已取消取得財報。', { code: 'MOPS_CANCELLED', retryable: false });
  const cached = useCache && sessionReports.get(key);
  if (cached) {
    sessionReports.delete(key);
    if (cached.expires > Date.now()) {
      sessionReports.set(key, cached);
      onProgress('使用本次瀏覽器已取得的財報，正在擷取 PDF 文字…');
      return { file: cached.file, source: { ...cached.source } };
    }
    sessionBytes -= cached.file.size;
  }
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new DOMException('Report timeout', 'TimeoutError')), totalTimeoutMs);
  const requestSignal = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal;
  const attempts = Math.min(2, Math.max(1, maxAttempts));
  try {
    for (let attempt = 1; attempt <= attempts; attempt++) {
      onProgress(attempt === 1 ? '正在取得 ' + year + ' 年觀測站財報…' : '觀測站暫時無回應，正在重新取得財報（第 ' + attempt + ' 次）…');
      try {
        const response = await withAbort(Promise.resolve().then(() => fetcher(url.href, { cache: 'no-store', signal: requestSignal, headers: cloud ? { apikey: cloudConfig.publishableKey } : {} })).then(response => {
          if (requestSignal.aborted) { response.body?.cancel().catch(() => {}); throw requestSignal.reason; }
          return response;
        }), requestSignal);
        if (!response.ok) {
          const result = await withAbort(response.json().catch(() => ({})), requestSignal);
          if (response.status === 404 && result.code !== 'REPORT_NOT_FOUND') throw fail('觀測站取檔服務尚未啟用，請稍後再試，或改用上傳檔案。', { retryable: false });
          const message = result.code === 'MOPS_UNAVAILABLE' ? '觀測站取檔連線未完成，請稍後重試，或從原站下載後上傳分析。' : typeof result.error === 'string' ? result.error : '財報取檔服務暫時無法回應，請稍後重試。';
          // Version 2 already retries the failed upstream stage. Avoid doubling
          // its attempts; older deployments and gateway failures get one retry.
          throw fail(message, { code: result.code, stage: result.stage, retryable: result.version !== 2 && [408, 500, 502, 503, 504].includes(response.status) && result.retryable !== false });
        }
        const filename = response.headers.get('x-finlens-filename') || '';
        if (!new RegExp('^' + year + '04_' + company + '_[A-Z0-9]+\\.pdf$', 'i').test(filename) || !response.headers.get('content-type')?.includes('application/pdf')) {
          response.body?.cancel().catch(() => {});
          throw fail('取得的財報與所選公司或年度不符，已停止分析。', { retryable: false });
        }
        const bytes = await readPDF(response, requestSignal);
        if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') throw fail('觀測站回傳的內容不是有效的 PDF，已停止分析。', { retryable: false });
        const file = new File([bytes], filename, { type: 'application/pdf' }); validateFile(file);
        const source = { name: '公開資訊觀測站', url: mopsSearchURL(company, year), filename, uploadedAt: response.headers.get('x-finlens-uploaded-at') || '' };
        if (useCache) remember(key, file, source);
        onProgress('財報已取得，正在擷取 PDF 文字…');
        return { file, source };
      } catch (error) {
        if (signal?.aborted) throw fail('已取消取得財報。', { code: 'MOPS_CANCELLED', retryable: false });
        if (deadline.signal.aborted) throw fail('取得財報已達等待上限，請稍後重試，或從觀測站下載後上傳分析。', { code: 'MOPS_CLIENT_TIMEOUT', retryable: false });
        const failure = error?.reportError ? error : fail('下載財報時連線中斷，請稍後重試，或改用上傳檔案。', { retryable: true });
        if (!failure.retryable || attempt >= attempts) {
          if (failure.retryable && attempt > 1) failure.message += '（已自動重試一次）';
          throw failure;
        }
        onProgress('取檔連線暫時失敗，稍候自動重試…');
        await waitBeforeRetry(retryDelayMs, requestSignal);
      }
    }
  } catch (error) {
    if (signal?.aborted) throw fail('已取消取得財報。', { code: 'MOPS_CANCELLED', retryable: false });
    if (deadline.signal.aborted) throw fail('取得財報已達等待上限，請稍後重試，或從觀測站下載後上傳分析。', { code: 'MOPS_CLIENT_TIMEOUT', retryable: false });
    throw error;
  } finally { clearTimeout(timer); }
}
