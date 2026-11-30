import { readFile, writeFile } from 'node:fs/promises';
import { NEWS_SOURCE, parseFinanceRSS } from './news-source.mjs';

const output = new URL('../public/finance-news.json', import.meta.url);
let failure;
for (let attempt = 0; attempt < 2; attempt++) {
  try {
    const response = await fetch(NEWS_SOURCE.feedUrl, {
      signal: AbortSignal.timeout(20000),
      headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'FinLens/1.0 (+https://github.com/ruichen0626/FinLens)', 'Cache-Control': 'no-cache' }
    });
    if (!response.ok) throw new Error(`RSS returned HTTP ${response.status}`);
    const feed = parseFinanceRSS(await response.text());
    await writeFile(output, JSON.stringify(feed, null, 2) + '\n');
    console.log(JSON.stringify({ source: feed.source.name, items: feed.items.length, fetched_at: feed.updatedAt, newest_published_at: feed.items[0].publishedAt }));
    process.exit(0);
  } catch (error) { failure = error; }
}
if (process.argv.includes('--allow-stale')) {
  const cached = JSON.parse(await readFile(output, 'utf8'));
  if (cached.version === 1 && Array.isArray(cached.items) && cached.items.length && Number.isFinite(Date.parse(cached.updatedAt))) {
    console.warn(`News source unavailable; retaining the previous snapshot from ${cached.updatedAt}.`);
    process.exit(0);
  }
}
throw failure;
