import { readFile, writeFile } from 'node:fs/promises';
import { NEWS_SOURCE, parseFinanceRSS, parseFinancialList } from './news-source.mjs';
import { isFinancialNews } from '../public/news.js';

const output = new URL('../public/finance-news.json', import.meta.url);
let failure;
for (let attempt = 0; attempt < 2; attempt++) {
  try {
    const results = await Promise.allSettled([
      [NEWS_SOURCE.feedUrl, parseFinanceRSS], [NEWS_SOURCE.url, parseFinancialList]
    ].map(async ([url, parse]) => {
      const response = await fetch(url, {
        signal: AbortSignal.timeout(20000),
        headers: { Accept: 'application/rss+xml, application/xml, text/xml, text/html', 'User-Agent': 'FinLens/1.0 (+https://github.com/ruichen0626/FinLens)', 'Cache-Control': 'no-cache' }
      });
      if (!response.ok) throw new Error(`News source returned HTTP ${response.status}`);
      return parse(await response.text());
    }));
    const now = new Date(); const articles = new Map();
    for (const result of results) {
      if (result.status === 'rejected') { console.warn(`A news source could not be refreshed: ${result.reason.message}`); continue; }
      for (const item of result.value.items) {
        if (!isFinancialNews(item) || Date.parse(item.publishedAt) < +now - 7 * 86400000) continue;
        const existing = articles.get(item.url);
        articles.set(item.url, existing ? { ...item, publishedAt: existing.publishedAt } : item);
      }
    }
    const items = [...articles.values()].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 100);
    if (!items.length) throw new Error('No recent financial news was available from the official sources.');
    const feed = { version: 1, updatedAt: now.toISOString(), source: NEWS_SOURCE, items };
    await writeFile(output, JSON.stringify(feed, null, 2) + '\n');
    console.log(JSON.stringify({ source: feed.source.name, items: feed.items.length, fetched_at: feed.updatedAt, newest_published_at: feed.items[0].publishedAt }));
    process.exit(0);
  } catch (error) { failure = error; }
}
if (process.argv.includes('--allow-stale')) {
  const cached = JSON.parse(await readFile(output, 'utf8'));
  if (cached.version === 1 && Array.isArray(cached.items) && cached.items.some(isFinancialNews) && Number.isFinite(Date.parse(cached.updatedAt))) {
    cached.items = cached.items.filter(isFinancialNews);
    cached.source = NEWS_SOURCE;
    await writeFile(output, JSON.stringify(cached, null, 2) + '\n');
    console.warn(`News source unavailable; retaining the previous snapshot from ${cached.updatedAt}.`);
    process.exit(0);
  }
}
throw failure;
