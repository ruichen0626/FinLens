import { assetURL } from './paths.js';

export const financeNewsSource = Object.freeze({ name: '鉅亨網', url: 'https://news.cnyes.com/news/cat/tw_stock' });
const week = 7 * 24 * 60 * 60 * 1000;
const normalize = value => String(value || '').replaceAll('臺', '台').toLowerCase();
export function canonicalNewsURL(value) {
  let url; try { url = new URL(value); } catch { return null; }
  const match = url.pathname.match(/^\/news\/id\/(\d+)\/?$/);
  if (url.protocol !== 'https:' || url.hostname !== 'news.cnyes.com' || url.port || url.username || url.password || !match) return null;
  return `https://news.cnyes.com/news/id/${match[1]}`;
}

export function isFinancialNews(item) {
  return typeof item?.title === 'string' && item.section === '台股' && Boolean(canonicalNewsURL(item.url));
}

function readNewsSnapshot(data, now) {
  if (data?.version !== 1 || !Array.isArray(data.items) || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('新聞資料格式不正確。');
  const seen = new Set(); const items = [];
  for (const item of data.items) {
    if (!isFinancialNews(item)) continue;
    const url = canonicalNewsURL(item.url);
    const time = Date.parse(item.publishedAt);
    if (!item.title.trim() || item.title.length > 300 || !Number.isFinite(time) || time < now - week || time > now + 3600000) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    items.push({ title: item.title.trim(), url, source: financeNewsSource.name, publishedAt: new Date(time).toISOString() });
  }
  items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  return { updatedAt: new Date(data.updatedAt).toISOString(), stale: now - Date.parse(data.updatedAt) > 3 * 3600000, items };
}

export function selectFinanceNews(data, now = Date.now()) {
  const news = readNewsSnapshot(data, now);
  return { ...news, items: news.items.slice(0, 20) };
}

export function selectCompanyNews(data, company, now = Date.now()) {
  const news = readNewsSnapshot(data, now);
  const names = [company.name, company.fullName?.replace(/股份有限公司$/, '')].filter(name => name && name.length >= 2).map(normalize);
  const code = /^\d{4,6}$/.test(company.code) ? new RegExp(`[（(]${company.code}[）)]|\\b${company.code}\\.(?:TW|TWO)\\b`, 'i') : null;
  const items = news.items.filter(item => names.some(name => normalize(item.title).includes(name)) || Boolean(code?.test(item.title)));
  return { ...news, items: items.slice(0, 5) };
}

export async function fetchFinanceNews(company = null, { fetcher = fetch, signal } = {}) {
  const response = await fetcher(assetURL('finance-news.json'), { cache: 'no-store', signal });
  if (!response.ok) throw new Error('新聞暫時無法取得。');
  const data = await response.json();
  return company ? selectCompanyNews(data, company) : selectFinanceNews(data);
}

export function formatNewsTime(value) {
  return new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
}
