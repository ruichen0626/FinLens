import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { Worker as NodeWorker } from 'node:worker_threads';
import { JSDOM } from 'jsdom';

let server, base;
const prefix = '/example-repository/';
const root = new URL('../', import.meta.url);
before(async () => {
  server = createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://localhost').pathname;
      if (!pathname.startsWith(prefix)) throw new Error('wrong repository prefix');
      const path = pathname.slice(prefix.length);
      if (path && !path.startsWith('public/')) throw new Error('not a public asset');
      const target = new URL(path.endsWith('/') || !path ? `${path}index.html` : path, root);
      if (!target.href.startsWith(root.href)) throw new Error('outside project');
      const bytes = await readFile(target);
      res.setHeader('Content-Type', path.endsWith('.json') || path.endsWith('.webmanifest') ? 'application/json' : /\.m?js$/.test(path) ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'text/html');
      res.end(bytes);
    } catch { res.writeHead(404, { 'Content-Type': 'text/html' }); res.end('<html><body>GitHub Pages: file not found</body></html>'); }
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}${prefix}`;
});
after(() => new Promise(resolve => server.close(resolve)));

test('root index.html and all linked assets resolve beneath an arbitrary GitHub repository name', async () => {
  const homepage = await (await fetch(base)).text(); assert.match(homepage, /src="\.\/public\/entry.js"/);
  await readFile(new URL('.nojekyll', root));
  for (const client of ['web', 'mobile']) {
    const pageURL = `${base}public/${client}/`; const html = await (await fetch(pageURL)).text();
    for (const match of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      const asset = new URL(match[1], pageURL); assert.ok(asset.href.startsWith(base));
      assert.equal((await fetch(asset)).status, 200, asset.href);
    }
  }
  for (const file of ['public/companies.json', 'public/news.js', 'public/mops.js', 'public/finance-news.json', 'public/model/sgd.json', 'public/model/portable-worker.mjs', 'public/model/model-worker.mjs', 'public/vendor/pdfjs/build/pdf.mjs', 'public/vendor/pdfjs/build/pdf.worker.mjs']) {
    assert.equal((await fetch(base + file)).status, 200, file);
  }
});

for (const client of ['web', 'mobile']) test(`Pages ${client}: loads without an API, searches and runs the original model under the repository prefix`, async () => {
  const dom = new JSDOM('<div id="app"></div><div id="modal-root"></div><div id="toast"></div>', { url: `${base}public/${client}/`, pretendToBeVisual: true });
  const descriptors = new Map(); const nativeFetch = globalThis.fetch; const workers = new Set();
  const globals = {
    window: dom.window, document: dom.window.document, navigator: dom.window.navigator, location: dom.window.location,
    fetch: (input, init) => {
      const url = new URL(input, base);
      if (url.pathname === `${prefix}public/finance-news.json`) {
        const timestamp = new Date().toISOString();
        return Promise.resolve(new Response(JSON.stringify({ version: 1, updatedAt: timestamp, items: [{ title: '台積電股價新聞靜態網站測試', url: 'https://news.cnyes.com/news/id/202611300001', publishedAt: timestamp, section: '台股' }] }), { headers: { 'Content-Type': 'application/json' } }));
      }
      return nativeFetch(url, init);
    },
    Worker: class {
      constructor(url) {
        assert.equal(String(url), `${base}public/model/portable-worker.mjs`);
        this.thread = new NodeWorker(new URL('./fixtures/worker-bridge.mjs', import.meta.url), { workerData: { base: `${base}public/`, module: new URL('../public/model/portable-worker.mjs', import.meta.url).href } });
        workers.add(this.thread); this.thread.on('message', data => this.onmessage?.({ data })); this.thread.on('error', error => this.onerror?.(error));
      }
      postMessage(data) { this.thread.postMessage(data); }
      terminate() { workers.delete(this.thread); this.thread.terminate(); }
    }
  };
  for (const [key, value] of Object.entries(globals)) { descriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true }); }
  dom.window.scrollTo = () => {}; dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const $ = selector => dom.window.document.querySelector(selector);
  const input = (selector, value) => { $(selector).value = value; $(selector).dispatchEvent(new dom.window.Event('input', { bubbles: true })); };
  const until = async condition => { for (let i = 0; i < 250; i++) { if (condition()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error('Pages UI did not reach the expected state'); };
  let application;
  try {
    ({ application } = await import(`../public/${client}/app.js?pages`)); await application.ready;
    assert.ok($('#company-search')); assert.match($('#app').textContent, /靜態網站/);
    input('#company-search', '2330'); assert.equal(dom.window.document.querySelectorAll('.company-card').length, 1);
    $('#search-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => $('.company-heading h1')?.textContent.includes('2330'));
    assert.equal(dom.window.location.hash, '#/company/2330');
    if (client === 'web') assert.equal($('.device-link').href, `${base}public/mobile/`);
    dom.window.location.hash = '/upload'; await until(() => $('#scan-company') || $('#change-company'));
    if ($('#change-company')) $('#change-company').click();
    input('#scan-company', '2330'); $('[data-select-company="2330"]').click(); $('[data-input-mode="text"]').click();
    input('#report-text', '本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。');
    $('#scan-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => $('#save-analysis')); assert.equal($('.score-number').textContent, '-0.8462456444298838');
    $('#save-analysis').click(); $('#toggle-auth').click(); input('#auth-username', 'pages-user'); input('#auth-password', 'Password-1234');
    input('#auth-password-confirm', 'Password-1234');
    $('#auth-form').dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
    await until(() => $('#auth-error')?.textContent); assert.match($('#auth-error').textContent, /靜態網站.*會員資料庫/);
    $('#close-modal').click(); dom.window.location.hash = '/company/2330';
    await until(() => $('.news-title'));
    assert.equal($('.quote-panel'), null);
    assert.match($('.news-title').textContent, /台積電股價新聞靜態網站測試/);
    assert.equal($('.news-title').href, 'https://news.cnyes.com/news/id/202611300001');
    assert.match($('.news-meta').textContent, /鉅亨網/);
    dom.window.location.hash = '/company/2317';
    await until(() => $('#news-list')?.textContent.includes('尚無鴻海的相關報導'));
    assert.equal($('.news-title'), null);
    $('#news-list a').click();
    await until(() => $('.page-heading')?.textContent === '金融新聞' && $('.news-title'));
    assert.equal($('nav a[aria-current="page"]').getAttribute('href'), '#/news');
    assert.match($('.news-title').textContent, /台積電股價新聞靜態網站測試/);
    assert.equal($('#scan-form'), null);
  } finally {
    application?.dispose(); for (const worker of workers) await worker.terminate(); dom.window.close();
    for (const [key, descriptor] of descriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
  }
});
