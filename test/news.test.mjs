import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFinanceRSS, parseFinancialList } from '../scripts/news-source.mjs';
import { selectCompanyNews, selectFinanceNews, fetchFinanceNews } from '../public/news.js';

const now = new Date('2026-11-30T12:00:00Z');
const company = { code: '2330', name: '台積電', fullName: '台灣積體電路製造股份有限公司' };
const item = (title, id, publishedAt = '2026-11-30T11:00:00Z') => ({ title, url: `https://www.cna.com.tw/news/afe/${id}.aspx`, publishedAt });

test('official RSS parsing keeps attributed, dated article links and removes duplicates or unsafe entries', () => {
  const xml = `<rss version="2.0"><channel>
    <item><title>台積電測試報導 &amp; 財經</title><link>https://www.cna.com.tw/news/afe/1.aspx</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>
    <item><title>另一則測試報導</title><link>https://www.cna.com.tw/news/afe/2.aspx</link><pubDate>Mon, 30 Nov 2026 11:30:00 GMT</pubDate></item>
    <item><title>重複</title><link>https://www.cna.com.tw/news/afe/1.aspx?utm_source=rss</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>
    <item><title>惡意連結</title><link>javascript:alert(1)</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>
    <item><title>偽造網域</title><link>https://www.cna.com.tw.evil.example/news/afe/3.aspx</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>
    <item><title>未來日期</title><link>https://www.cna.com.tw/news/afe/4.aspx</link><pubDate>Mon, 30 Nov 2036 11:00:00 GMT</pubDate></item>
  </channel></rss>`;
  const result = parseFinanceRSS(xml, now);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].url, 'https://www.cna.com.tw/news/afe/2.aspx');
  assert.equal(result.items[1].title, '台積電測試報導 & 財經');
  assert.equal(result.items[0].source, '中央通訊社');
  assert.equal(result.updatedAt, now.toISOString());
  assert.throws(() => parseFinanceRSS('<html>not an RSS feed</html>', now));
});

test('the official financial section excludes header stories and preserves its financial classification', () => {
  const html = `<header><h2>威力彩開獎</h2><div class="date">2026/11/30 19:59</div></header><ul id="jsMainList">
    <li><a href="/news/afe/1.aspx"><h2>渣打談數位化貿易前景</h2><div class="date">2026/11/30 19:00</div></a></li>
    <li><a href="/news/afe/1.aspx?utm_source=test"><h2>重複報導</h2><div class="date">2026/11/30 19:00</div></a></li>
    <li><a href="https://evil.example/news/afe/2.aspx"><h2>外部連結</h2><div class="date">2026/11/30 19:00</div></a></li>
    <li><a href="/news/afe/3.aspx"><h2>未來日期</h2><div class="date">2036/11/30 19:00</div></a></li>
  </ul>`;
  const result = parseFinancialList(html, now);
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].section, '金融');
  assert.equal(result.items[0].publishedAt, '2026-11-30T11:00:00.000Z');
  assert.equal(selectFinanceNews(result, +now).items[0].title, '渣打談數位化貿易前景');
  assert.throws(() => parseFinancialList('<html>unavailable</html>', now));
});

test('company news contains only related financial stories and never fills gaps with unrelated headlines', () => {
  const data = { version: 1, updatedAt: now.toISOString(), items: [
    item('央行利率測試', 1, '2026-11-30T11:40:00Z'),
    item('臺積電股利測試', 2, '2026-11-30T10:00:00Z'),
    item('台股成交金額23301億元測試', 3, '2026-11-30T11:20:00Z'),
    item('代號（2330）除息測試', 4, '2026-11-30T09:00:00Z'),
    item('台積電過期股價測試', 5, '2026-11-01T10:00:00Z'),
    { ...item('不安全金融新聞連結', 6), url: 'javascript:alert(1)' },
    item('台股成交金額2330億元測試', 7, '2026-11-30T11:30:00Z'),
    item('台灣積體電路製造股價測試', 8),
    item('台積電新製程量產測試', 9),
    item('威力彩開獎測試', 10),
    item('5G應用電信業連網測試', 11),
    null
  ] };
  const result = selectCompanyNews(data, company, +now);
  assert.deepEqual(result.items.map(row => row.title), ['台灣積體電路製造股價測試', '臺積電股利測試', '代號（2330）除息測試']);
  assert.deepEqual(selectCompanyNews(data, { code: '2317', name: '鴻海' }, +now).items, []);
  const general = selectFinanceNews(data, +now);
  assert.equal(general.items.length, 6);
  assert.equal(general.items[0].title, '央行利率測試');
  assert.equal(general.items[1].title, '台股成交金額2330億元測試');
  assert.equal(result.stale, false);
  const older = selectCompanyNews({ ...data, updatedAt: '2026-11-29T01:00:00Z' }, company, +now);
  assert.equal(older.stale, true);
  assert.equal(older.updatedAt, '2026-11-29T01:00:00.000Z');
});

test('financial news shows the latest 20 while company filtering searches the entire snapshot', () => {
  const data = { version: 1, updatedAt: now.toISOString(), items: Array.from({ length: 30 }, (_, i) => item(i < 23 ? `銀行消息 ${i}` : `台積電股利消息 ${i}`, i, new Date(+now - i * 60000).toISOString())) };
  assert.equal(selectFinanceNews(data, +now).items.length, 20);
  const result = selectCompanyNews(data, company, +now);
  assert.equal(result.items.length, 5);
  assert.equal(result.items[0].title, '台積電股利消息 23');
  assert.equal(result.items[4].title, '台積電股利消息 27');
});

test('news loading uses the packaged JSON and returns a real failure when it is unavailable', async () => {
  let request;
  const fixture = { version: 1, updatedAt: new Date().toISOString(), items: [item('金融新聞載入測試', 1, new Date().toISOString()), item('台積電股價載入測試', 2, new Date().toISOString())] };
  const fetcher = async (url, options) => { request = { url, options }; return new Response(JSON.stringify(fixture)); };
  const result = await fetchFinanceNews(company, { fetcher });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, '台積電股價載入測試');
  assert.equal((await fetchFinanceNews(null, { fetcher })).items.length, 2);
  assert.ok(request.url.endsWith('/public/finance-news.json'));
  assert.equal(request.options.cache, 'no-store');
  await assert.rejects(() => fetchFinanceNews(company, { fetcher: async () => new Response('', { status: 503 }) }), /新聞暫時無法取得/);
});
