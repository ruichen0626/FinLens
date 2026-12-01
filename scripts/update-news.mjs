import { readFile, writeFile } from 'node:fs/promises';
import { NEWS_SOURCE, parseFinanceRSS } from './news-source.mjs';
import { isFinancialNews, selectFinanceNews } from '../public/news.js';

const output = new URL('../public/finance-news.json', import.meta.url);
let failure;
for (let attempt = 0; attempt < 2; attempt++) {
  try {
    const response = await fetch(NEWS_SOURCE.feedUrl, {
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'FinLens/1.0 (+https://github.com/ruichen0626/FinLens)', 'Cache-Control': 'no-cache' }
    });
    if (!response.ok) throw new Error('cnYES RSS returned HTTP ' + response.status);
    const feed = parseFinanceRSS(await response.text());
    await writeFile(output, JSON.stringify(feed, null, 2) + '\n');
    console.log(JSON.stringify({ source: feed.source.name, items: feed.items.length, fetched_at: feed.updatedAt, newest_published_at: feed.items[0].publishedAt }));
    process.exit(0);
  } catch (error) { failure = error; }
}
if (process.argv.includes('--allow-stale')) {
  const cached = JSON.parse(await readFile(output, 'utf8'));
  if (cached.source?.name === NEWS_SOURCE.name && cached.source?.url === NEWS_SOURCE.url && selectFinanceNews(cached).items.length) {
    cached.items = cached.items.filter(isFinancialNews);
    await writeFile(output, JSON.stringify(cached, null, 2) + '\n');
    console.warn('cnYES source unavailable; retaining the previous snapshot from ' + cached.updatedAt + '.');
    process.exit(0);
  }
}
throw failure;
