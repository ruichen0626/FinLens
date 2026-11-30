import { assetURL } from './paths.js';

export const financeNewsSource = Object.freeze({ name: '中央通訊社', url: 'https://www.cna.com.tw/list/afe.aspx' });
const week = 7 * 24 * 60 * 60 * 1000;
const normalize = value => String(value || '').replaceAll('臺', '台').toLowerCase();

export function selectCompanyNews(data, company, now = Date.now()) {
  if (data?.version !== 1 || !Array.isArray(data.items) || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('新聞資料格式不正確。');
  const names = [company.name, company.fullName?.replace(/股份有限公司$/, '')].filter(name => name && name.length >= 2).map(normalize);
  const code = /^\d{4,6}$/.test(company.code) ? new RegExp(`(^|\\D)${company.code}(?!\\d)`) : null;
  const seen = new Set(); const items = [];
  for (const item of data.items) {
    let url; try { url = new URL(item.url); } catch { continue; }
    const time = Date.parse(item.publishedAt);
    if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 300 || url.protocol !== 'https:' || url.hostname !== 'www.cna.com.tw' || !url.pathname.startsWith('/news/') || !Number.isFinite(time) || time < now - week || time > now + 3600000) continue;
    url.hash = ''; url.search = '';
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    const title = item.title.trim(); const normalizedTitle = normalize(title);
    items.push({ title, url: url.href, source: financeNewsSource.name, publishedAt: new Date(time).toISOString(), related: names.some(name => normalizedTitle.includes(name)) || Boolean(code?.test(title)) });
  }
  items.sort((a, b) => Number(b.related) - Number(a.related) || b.publishedAt.localeCompare(a.publishedAt));
  return { updatedAt: new Date(data.updatedAt).toISOString(), stale: now - Date.parse(data.updatedAt) > 3 * 3600000, items: items.slice(0, 5) };
}

export async function fetchFinanceNews(company, { fetcher = fetch, signal } = {}) {
  const response = await fetcher(assetURL('finance-news.json'), { cache: 'no-store', signal });
  if (!response.ok) throw new Error('新聞暫時無法取得。');
  return selectCompanyNews(await response.json(), company);
}

export function formatNewsTime(value) {
  return new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
