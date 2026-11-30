import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFinanceRSS } from '../scripts/news-source.mjs';
import { selectCompanyNews, fetchFinanceNews } from '../public/news.js';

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

test('finance news prioritizes company matches, rejects misleading ticker matches and preserves recency', () => {
  const data = { version: 1, updatedAt: now.toISOString(), items: [
    item('財經要聞測試', 1, '2026-11-30T11:40:00Z'),
    item('臺積電相關測試', 2, '2026-11-30T10:00:00Z'),
    item('成交金額23301億元測試', 3, '2026-11-30T11:20:00Z'),
    item('2330 公司測試', 4, '2026-11-30T09:00:00Z'),
    item('台積電過期測試', 5, '2026-11-01T10:00:00Z'),
    { ...item('不安全連結', 6), url: 'javascript:alert(1)' }
  ] };
  const result = selectCompanyNews(data, company, +now);
  assert.equal(result.items.length, 4);
  assert.deepEqual(result.items.map(row => row.related), [true, true, false, false]);
  assert.equal(result.items[0].title, '臺積電相關測試');
  assert.equal(result.items.find(row => row.title.includes('23301')).related, false);
  assert.equal(result.stale, false);
  const older = selectCompanyNews({ ...data, updatedAt: '2026-11-29T01:00:00Z' }, company, +now);
  assert.equal(older.stale, true);
  assert.equal(older.updatedAt, '2026-11-29T01:00:00.000Z');
});

test('news loading uses the packaged JSON and returns a real failure when it is unavailable', async () => {
  let request;
  const fixture = { version: 1, updatedAt: new Date().toISOString(), items: [item('財經載入測試', 1, new Date().toISOString())] };
  const result = await fetchFinanceNews(company, { fetcher: async (url, options) => { request = { url, options }; return new Response(JSON.stringify(fixture)); } });
  assert.equal(result.items.length, 1);
  assert.ok(request.url.endsWith('/public/finance-news.json'));
  assert.equal(request.options.cache, 'no-store');
  await assert.rejects(() => fetchFinanceNews(company, { fetcher: async () => new Response('', { status: 503 }) }), /新聞暫時無法取得/);
});
