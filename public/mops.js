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
export async function fetchMopsReport({ company, year, type }, { fetcher = fetch, onProgress = () => {}, signal } = {}) {
  const cloud = cloudConfig.hosts?.includes(globalThis.location?.hostname);
  const url = new URL(cloud ? `${cloudConfig.url}/functions/v1/mops-report` : assetURL('api/mops-report'));
  url.search = new URLSearchParams({ action: 'file', company, year: String(year), type });
  onProgress(`正在取得 ${year} 年觀測站財報…`);
  let response;
  try { response = await fetcher(url.href, { cache: 'no-store', signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(110000)]) : AbortSignal.timeout(110000), headers: cloud ? { apikey: cloudConfig.publishableKey } : {} }); }
  catch { throw new Error('觀測站連線失敗或逾時，請稍後重試，或改用上傳檔案。'); }
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    if (response.status === 404 && result.code !== 'REPORT_NOT_FOUND') throw new Error('觀測站取檔服務尚未啟用，請稍後再試，或改用上傳檔案。');
    throw new Error(typeof result.error === 'string' ? result.error : '目前無法取得觀測站財報，請稍後重試。');
  }
  const filename = response.headers.get('x-finlens-filename') || '';
  if (!new RegExp(`^${year}04_${company}_[A-Z0-9]+\\.pdf$`, 'i').test(filename) || !response.headers.get('content-type')?.includes('application/pdf')) throw new Error('取得的財報與所選公司或年度不符，已停止分析。');
  if (Number(response.headers.get('content-length')) > MAX_BYTES) { await response.body?.cancel(); throw new Error('財報檔案超過 25 MB，請改用較小的文件。'); }
  const bytes = await response.arrayBuffer();
  const file = new File([bytes], filename, { type: 'application/pdf' }); validateFile(file);
  if (new TextDecoder().decode(new Uint8Array(bytes, 0, Math.min(bytes.byteLength, 5))) !== '%PDF-') throw new Error('觀測站回傳的內容不是有效的 PDF，已停止分析。');
  onProgress('財報已取得，正在擷取 PDF 文字…');
  return { file, source: { name: '公開資訊觀測站', url: mopsSearchURL(company, year), filename, uploadedAt: response.headers.get('x-finlens-uploaded-at') || '' } };
}
