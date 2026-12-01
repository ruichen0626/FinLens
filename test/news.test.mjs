import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseFinanceRSS } from '../scripts/news-source.mjs';
import { selectCompanyNews, selectFinanceNews, fetchFinanceNews } from '../public/news.js';

const now = new Date('2026-11-30T12:00:00Z');
const company = { code: '2330', name: '台積電', fullName: '台灣積體電路製造股份有限公司' };
const item = (title, id, publishedAt = '2026-11-30T11:00:00Z') => ({ title, url: 'https://news.cnyes.com/news/id/' + id, publishedAt, section: '台股' });

test('cnYES Taiwan stock RSS preserves titles and dates while rejecting unsafe, unrelated and duplicate links', () => {
  const xml = '<rss version="2.0"><channel>' +
    '<item><title>台積電測試報導 &amp; 台股</title><link>https://news.cnyes.com/news/id/1001</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>另一則台股報導</title><link>https://news.cnyes.com/news/id/1002</link><pubDate>Mon, 30 Nov 2026 11:30:00 GMT</pubDate></item>' +
    '<item><title>重複</title><link>https://news.cnyes.com/news/id/1001?utm_source=rss</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>惡意連結</title><link>javascript:alert(1)</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>偽造網域</title><link>https://news.cnyes.com.evil.example/news/id/1003</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>舊來源</title><link>https://www.cna.com.tw/news/afe/1003.aspx</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>含憑證的連結</title><link>https://user:password@news.cnyes.com/news/id/1003</link><pubDate>Mon, 30 Nov 2026 11:00:00 GMT</pubDate></item>' +
    '<item><title>未來日期</title><link>https://news.cnyes.com/news/id/1004</link><pubDate>Mon, 30 Nov 2036 11:00:00 GMT</pubDate></item>' +
    '</channel></rss>';
  const result = parseFinanceRSS(xml, now);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].url, 'https://news.cnyes.com/news/id/1002');
  assert.equal(result.items[1].title, '台積電測試報導 & 台股');
  assert.equal(result.items[0].source, '鉅亨網');
  assert.equal(result.items[0].section, '台股');
  assert.equal(result.source.feedUrl, 'https://news.cnyes.com/rss/v1/news/category/tw_stock');
  assert.equal(result.updatedAt, now.toISOString());
  assert.throws(() => parseFinanceRSS('<html>not an RSS feed</html>', now));
});

test('company news contains only that company and includes company stories from the Taiwan stock section', () => {
  const data = { version: 1, updatedAt: now.toISOString(), items: [
    item('台股盤後測試', 1, '2026-11-30T11:40:00Z'),
    item('臺積電股利測試', 2, '2026-11-30T10:00:00Z'),
    item('台股成交金額23301億元測試', 3, '2026-11-30T11:20:00Z'),
    item('代號（2330）除息測試', 4, '2026-11-30T09:00:00Z'),
    item('台積電過期股價測試', 5, '2026-11-01T10:00:00Z'),
    { ...item('不安全新聞連結', 6), url: 'javascript:alert(1)' },
    item('台股成交金額2330億元測試', 7, '2026-11-30T11:30:00Z'),
    item('台灣積體電路製造股價測試', 8),
    item('台積電新製程量產測試', 9),
    { ...item('其他分類報導', 10), section: '國際' },
    { ...item('舊來源報導', 11), url: 'https://www.cna.com.tw/news/afe/1003.aspx' },
    null
  ] };
  const result = selectCompanyNews(data, company, +now);
  assert.deepEqual(result.items.map(row => row.title), ['台灣積體電路製造股價測試', '台積電新製程量產測試', '臺積電股利測試', '代號（2330）除息測試']);
  assert.deepEqual(selectCompanyNews(data, { code: '2317', name: '鴻海' }, +now).items, []);
  const general = selectFinanceNews(data, +now);
  assert.equal(general.items.length, 7);
  assert.equal(general.items[0].title, '台股盤後測試');
  assert.equal(general.items[1].title, '台股成交金額2330億元測試');
  assert.equal(result.stale, false);
  assert.equal(selectCompanyNews({ ...data, updatedAt: '2026-11-29T01:00:00Z' }, company, +now).stale, true);
});

test('Taiwan stock news shows the latest 20 while company filtering searches the entire snapshot', () => {
  const data = { version: 1, updatedAt: now.toISOString(), items: Array.from({ length: 30 }, (_, i) => item(i < 23 ? '台股消息 ' + i : '台積電消息 ' + i, i, new Date(+now - i * 60000).toISOString())) };
  assert.equal(selectFinanceNews(data, +now).items.length, 20);
  const result = selectCompanyNews(data, company, +now);
  assert.equal(result.items.length, 5);
  assert.equal(result.items[0].title, '台積電消息 23');
  assert.equal(result.items[4].title, '台積電消息 27');
});

test('news loading uses the packaged cnYES JSON and preserves a real failure', async () => {
  let request;
  const fixture = { version: 1, updatedAt: new Date().toISOString(), items: [item('台股新聞載入測試', 1, new Date().toISOString()), item('台積電載入測試', 2, new Date().toISOString())] };
  const fetcher = async (url, options) => { request = { url, options }; return new Response(JSON.stringify(fixture)); };
  const result = await fetchFinanceNews(company, { fetcher });
  assert.equal(result.items.length, 1);
  assert.equal(result.items[0].title, '台積電載入測試');
  assert.equal((await fetchFinanceNews(null, { fetcher })).items.length, 2);
  assert.ok(request.url.endsWith('/public/finance-news.json'));
  assert.equal(request.options.cache, 'no-store');
  await assert.rejects(() => fetchFinanceNews(company, { fetcher: async () => new Response('', { status: 503 }) }), /新聞暫時無法取得/);
});
