import { JSDOM } from 'jsdom';
import { financeNewsSource, canonicalNewsURL } from '../public/news.js';

export const NEWS_SOURCE = Object.freeze({ ...financeNewsSource, feedUrl: 'https://news.cnyes.com/rss/v1/news/category/tw_stock' });

export function parseFinanceRSS(xml, now = new Date()) {
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  try {
    const seen = new Set(); const items = [];
    for (const item of dom.window.document.querySelectorAll('item')) {
      const title = item.querySelector('title')?.textContent?.trim();
      const publishedAt = new Date(item.querySelector('pubDate')?.textContent || '');
      const url = canonicalNewsURL(item.querySelector('link')?.textContent?.trim());
      if (!title || title.length > 300 || !url || !Number.isFinite(+publishedAt) || +publishedAt < +now - 7 * 86400000 || +publishedAt > +now + 3600000 || seen.has(url)) continue;
      seen.add(url);
      items.push({ title, url, source: NEWS_SOURCE.name, publishedAt: publishedAt.toISOString(), section: '台股' });
    }
    items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    if (!items.length) throw new Error('The cnYES Taiwan stock RSS did not contain usable recent news.');
    return { version: 1, updatedAt: now.toISOString(), source: NEWS_SOURCE, items: items.slice(0, 100) };
  } finally { dom.window.close(); }
}
