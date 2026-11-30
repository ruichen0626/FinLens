import { JSDOM } from 'jsdom';

export const NEWS_SOURCE = Object.freeze({ name: '中央通訊社', url: 'https://www.cna.com.tw/list/abk.aspx', feedUrl: 'https://feeds.feedburner.com/rsscna/finance' });

export function parseFinanceRSS(xml, now = new Date()) {
  const dom = new JSDOM(xml, { contentType: 'text/xml' });
  try {
    const seen = new Set();
    const items = [];
    for (const item of dom.window.document.querySelectorAll('item')) {
      const title = item.querySelector('title')?.textContent?.trim();
      const publishedAt = new Date(item.querySelector('pubDate')?.textContent || '');
      let url;
      try { url = new URL(item.querySelector('link')?.textContent?.trim()); } catch { continue; }
      if (!title || title.length > 300 || url.protocol !== 'https:' || url.hostname !== 'www.cna.com.tw' || !url.pathname.startsWith('/news/') || !Number.isFinite(+publishedAt) || +publishedAt > +now + 3600000) continue;
      url.hash = ''; url.search = '';
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      items.push({ title, url: url.href, source: NEWS_SOURCE.name, publishedAt: publishedAt.toISOString() });
    }
    items.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
    if (!items.length) throw new Error('The finance RSS did not contain usable news items.');
    return { version: 1, updatedAt: now.toISOString(), source: NEWS_SOURCE, items: items.slice(0, 50) };
  } finally { dom.window.close(); }
}

export function parseFinancialList(html, now = new Date()) {
  const dom = new JSDOM(html);
  try {
    const items = []; const seen = new Set();
    for (const entry of dom.window.document.querySelectorAll('#jsMainList li')) {
      const title = entry.querySelector('h2')?.textContent?.trim();
      const time = entry.querySelector('.date')?.textContent?.trim();
      if (!title || title.length > 300 || !/^\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}$/.test(time || '')) continue;
      const publishedAt = new Date(`${time.replaceAll('/', '-').replace(' ', 'T')}:00+08:00`);
      let url; try { url = new URL(entry.querySelector('a[href]')?.getAttribute('href'), NEWS_SOURCE.url); } catch { continue; }
      if (url.protocol !== 'https:' || url.hostname !== 'www.cna.com.tw' || !url.pathname.startsWith('/news/') || !Number.isFinite(+publishedAt) || +publishedAt > +now + 3600000) continue;
      url.hash = ''; url.search = '';
      if (seen.has(url.href)) continue;
      seen.add(url.href);
      items.push({ title, url: url.href, source: NEWS_SOURCE.name, publishedAt: publishedAt.toISOString(), section: '金融' });
    }
    if (!items.length) throw new Error('The official financial section did not contain usable news items.');
    return { version: 1, updatedAt: now.toISOString(), source: NEWS_SOURCE, items };
  } finally { dom.window.close(); }
}
