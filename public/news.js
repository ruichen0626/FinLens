import { assetURL } from './paths.js';

export const financeNewsSource = Object.freeze({ name: '中央通訊社', url: 'https://www.cna.com.tw/list/abk.aspx' });
const week = 7 * 24 * 60 * 60 * 1000;
const normalize = value => String(value || '').replaceAll('臺', '台').toLowerCase();
const financialTopics = /金融|銀行|央行|金管會|金控|壽險|產險|保險|證券|股市|台股|美股|港股|日股|韓股|亞股|歐股|陸股|股票|股價|股利|股息|配息|除息|外資|投信|投顧|基金|ETF|期貨|債券|公債|美債|殖利率|匯率|外匯|新台幣|新臺幣|利率|利差|通膨|通縮|升息|降息|聯準會|貨幣政策|理財|資產管理|貸款|授信|存款|放款|存放款|網銀|純網銀|虛擬資產|加密貨幣|比特幣|數位貨幣|資本市場|加權指數|櫃買指數|證交所|交易所/i;

export function isFinancialNews(item) {
  return typeof item?.title === 'string' && (item.section === '金融' || financialTopics.test(item.title));
}

function readNewsSnapshot(data, now) {
  if (data?.version !== 1 || !Array.isArray(data.items) || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('新聞資料格式不正確。');
  const seen = new Set(); const items = [];
  for (const item of data.items) {
    if (!isFinancialNews(item)) continue;
    let url; try { url = new URL(item.url); } catch { continue; }
    const time = Date.parse(item.publishedAt);
    if (typeof item.title !== 'string' || !item.title.trim() || item.title.length > 300 || url.protocol !== 'https:' || url.hostname !== 'www.cna.com.tw' || !url.pathname.startsWith('/news/') || !Number.isFinite(time) || time < now - week || time > now + 3600000) continue;
    url.hash = ''; url.search = '';
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    items.push({ title: item.title.trim(), url: url.href, source: financeNewsSource.name, publishedAt: new Date(time).toISOString() });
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
