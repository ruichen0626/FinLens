import { assetURL } from './paths.js';

export const MODEL_VERSION = 'original-sgd-70-30-v1';
export const MAX_BYTES = 25 * 1024 * 1024;
export function validateFile(file) {
  if (!file || !/\.(pdf|txt)$/i.test(file.name)) throw new Error('請選擇文字型 PDF 或 UTF-8 TXT 檔案。');
  if (file.size > MAX_BYTES) throw new Error('檔案超過 25 MB，請選擇較小的文件。');
  if (file.size === 0) throw new Error('檔案沒有內容。');
}
export async function hashBytes(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(v => v.toString(16).padStart(2, '0')).join(''); }
export async function readDocument(file) {
  validateFile(file); const bytes = await file.arrayBuffer(); const hash = await hashBytes(bytes);
  if (/\.txt$/i.test(file.name)) {
    let text; try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { throw new Error('TXT 需使用 UTF-8 編碼，請轉換後重新選擇。'); }
    if (!text.trim()) throw new Error('文件沒有可讀文字。');
    return { text, hash, pages: [] };
  }
  const pdfjs = await import(assetURL('vendor/pdfjs/build/pdf.mjs'));
  pdfjs.GlobalWorkerOptions.workerSrc = assetURL('vendor/pdfjs/build/pdf.worker.mjs');
  const pdf = await pdfjs.getDocument({ data: bytes, cMapUrl: assetURL('vendor/pdfjs/cmaps/'), cMapPacked: true, standardFontDataUrl: assetURL('vendor/pdfjs/standard_fonts/'), isEvalSupported: false }).promise;
  let text = ''; const pages = [];
  try {
    for (let page = 1; page <= pdf.numPages; page++) {
      const start = text.length; const content = await (await pdf.getPage(page)).getTextContent();
      text += content.items.map(item => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('') + '\n';
      pages.push({ page, start, end: text.length });
    }
  } finally { await pdf.destroy(); }
  if (!text.trim()) throw new Error('此 PDF 沒有可擷取的文字。掃描式文件請先做 OCR，再重新上傳。');
  return { text, hash, pages };
}
export function analyzeText(text, onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(assetURL('model/portable-worker.mjs'), { type: 'module' });
    const timer = setTimeout(() => { worker.terminate(); reject(new Error('分析逾時，請縮小文件後重試。')); }, 180_000);
    const finish = () => { clearTimeout(timer); worker.terminate(); };
    worker.onmessage = ({ data }) => {
      if (data.type === 'progress') onProgress(data.message);
      if (data.type === 'result') { finish(); resolve(data.result); }
      if (data.type === 'error') { finish(); reject(new Error(data.message)); }
    };
    worker.onerror = () => { finish(); reject(new Error('模型載入失敗，請確認網站的模型檔案完整且可讀取。')); };
    worker.postMessage({ id: 1, text });
  });
}
export function trendGroups(rows) {
  const groups = new Map();
  for (const row of rows) { const key = `${row.version}｜${row.type}`; groups.set(key, [...(groups.get(key) || []), row]); }
  return [...groups].map(([key, values]) => {
    const years = new Map(); for (const row of values.sort((a, b) => a.time.localeCompare(b.time))) years.set(row.year, row);
    const first = Math.min(...years.keys()), last = Math.max(...years.keys());
    return { key, points: Array.from({ length: last - first + 1 }, (_, i) => ({ year: first + i, score: years.get(first + i)?.score ?? null })) };
  });
}
