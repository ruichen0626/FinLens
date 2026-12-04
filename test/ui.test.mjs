import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { Worker as NodeWorker } from 'node:worker_threads';
import { JSDOM } from 'jsdom';
import { createApplication } from '../server.mjs';

for (const client of ['web', 'mobile']) test(`${client}: independent navigation, search, real worker analysis, inline signup, save, history, preferences and logout`, async () => {
  const { server, db } = await createApplication({ databasePath: ':memory:' });
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); const base = `http://127.0.0.1:${server.address().port}`;
  const dom = new JSDOM('<div id="app"></div><div id="modal-root"></div><div id="toast"></div>', { url: `${base}/${client}/`, pretendToBeVisual: true });
  const oldDescriptors = new Map(); let cookie = '';
  const nativeFetch = globalThis.fetch;
  let failNews = false; let newsRequests = 0;
  let mopsRequest; let hangMops = false;
  const authRequests = [];
  const workers = new Set();
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, location: dom.window.location,
    ResizeObserver: class { observe() {} disconnect() {} },
    fetch: async (input, init = {}) => {
      const path = new URL(input, base).pathname;
      if (['/api/register', '/api/login'].includes(path)) authRequests.push({ path, body: JSON.parse(init.body) });
      if (new URL(input, base).pathname === '/api/mops-report') {
        mopsRequest = new URL(input, base);
        if (hangMops) return new Promise(() => {});
        return Response.json({ error: '尚未找到所選年度財報', code: 'REPORT_NOT_FOUND' }, { status: 404 });
      }
      if (new URL(input, base).pathname === '/finance-news.json') {
        newsRequests++;
        if (failNews) return new Response('', { status: 503 });
        const timestamp = new Date().toISOString();
        return new Response(JSON.stringify({ version: 1, updatedAt: timestamp, items: [
          { title: '台積電股價測試 <img src=x onerror=alert(1)>', url: 'https://news.cnyes.com/news/id/202611300001', publishedAt: timestamp, section: '台股' },
          { title: '整體金融市場測試', url: 'https://news.cnyes.com/news/id/202611300002', publishedAt: timestamp, section: '台股' },
          { title: '鴻海股利新聞測試', url: 'https://news.cnyes.com/news/id/202611300003', publishedAt: timestamp, section: '台股' },
          { title: '台積電新製程量產測試', url: 'https://news.cnyes.com/news/id/202611300004', publishedAt: timestamp, section: '台股' },
          { title: '威力彩開獎測試', url: 'https://www.cna.com.tw/news/ahel/202611300005.aspx', publishedAt: timestamp, section: '台股' }
        ] }), { headers: { 'Content-Type': 'application/json' } });
      }
      const response = await nativeFetch(new URL(input, base), { ...init, headers: { ...init.headers, ...(cookie ? { Cookie: cookie } : {}) } });
      const next = response.headers.get('set-cookie'); if (next) cookie = next.split(';')[0]; return response;
    },
    Worker: class {
      constructor(url) {
        assert.ok(String(url).endsWith('/model/portable-worker.mjs'));
        this.thread = new NodeWorker(new URL('./fixtures/worker-bridge.mjs', import.meta.url), { workerData: { base: `${base}/`, module: new URL('../public/model/portable-worker.mjs', import.meta.url).href } });
        workers.add(this.thread); this.thread.on('message', data => this.onmessage?.({ data })); this.thread.on('error', error => this.onerror?.(error));
      }
      postMessage(data) { this.thread.postMessage(data); }
      terminate() { workers.delete(this.thread); this.thread.terminate(); }
    }
  };
  for (const [key, value] of Object.entries(globals)) { oldDescriptors.set(key, Object.getOwnPropertyDescriptor(globalThis, key)); Object.defineProperty(globalThis, key, { value, configurable: true, writable: true }); }
  dom.window.scrollTo = () => {}; dom.window.HTMLElement.prototype.scrollIntoView = () => {}; dom.window.print = () => {};
  const $ = selector => dom.window.document.querySelector(selector);
  const until = async (condition, label) => { for (let i = 0; i < 250; i++) { if (condition()) return; await new Promise(r => setTimeout(r, 10)); } throw new Error(`Timed out: ${label}`); };
  const input = (selector, value, type = 'input') => { const el = $(selector); assert.ok(el, selector); el.value = value; el.dispatchEvent(new dom.window.Event(type, { bubbles: true })); };
  const go = async path => { dom.window.location.hash = path; await new Promise(r => setTimeout(r, 20)); };
  const submit = selector => $(selector).dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  let application;
  try {
    ({ application } = await import(`../public/${client}/app.js`)); await application.ready; await until(() => $('#company-search'), 'home page');
    assert.equal(dom.window.document.querySelectorAll('.company-card').length, 6);
    assert.equal(dom.window.document.querySelectorAll('iframe').length, 0);
    assert.equal(dom.window.document.querySelectorAll('.mobile-nav a').length, client === 'mobile' ? 5 : 0);
    assert.equal(Boolean($('.sidebar')), client === 'web');
    assert.equal(Boolean($('.mobile-hero')), client === 'mobile');
    input('#company-search', '2330'); assert.equal(dom.window.document.querySelectorAll('.company-card').length, 1); assert.match($('#company-results').textContent, /台積電/);
    submit('#search-form'); await until(() => $('.company-heading h1')?.textContent.includes('2330'), 'Enter opens the exact company');
    assert.equal(dom.window.location.hash, '#/company/2330');
    $('#company-back').click(); await until(() => $('#company-search'), 'return to search');
    assert.equal($('#company-search').value, '2330');
    for (const query of ['0000', '233', '台積電']) {
      input('#company-search', query); submit('#search-form'); await new Promise(resolve => setTimeout(resolve, 20));
      assert.equal(dom.window.location.hash, '#/'); assert.ok($('#company-search'));
    }
    await go('/upload'); if ($('#change-company')) $('#change-company').click(); input('#scan-company', '2330'); $('[data-select-company="2330"]').click();
    assert.equal($('#report-year').tagName, 'SELECT');
    assert.ok($('[data-input-mode="mops"].active')); assert.equal($('#run-scan').textContent, '取得財報並分析');
    input('#report-year', '2024', 'change'); input('#report-kind', 'q4', 'change');
    assert.equal(new URL($('#mops-source-link').href).searchParams.get('year'), '113');
    hangMops = true; submit('#scan-form'); await until(() => $('#cancel-report') && !$('#cancel-report').hidden, 'cancel download button');
    $('#cancel-report').click(); await until(() => $('#scan-error')?.textContent.includes('已取消'), 'cancel MOPS download');
    assert.equal($('#scan-fields').disabled, false); assert.equal($('#scan-progress').hidden, true); assert.equal($('#mops-upload-fallback'), null);
    hangMops = false; submit('#scan-form'); await until(() => $('#scan-error')?.textContent.includes('尚未找到'), 'missing MOPS report');
    assert.equal(mopsRequest.searchParams.get('year'), '2024'); assert.equal(mopsRequest.searchParams.get('type'), 'q4');
    assert.equal($('#report-year').value, '2024'); assert.equal($('#scan-fields').disabled, false);
    assert.ok($('#scan-error a').href.startsWith('https://doc.twse.com.tw/'));
    $('#mops-upload-fallback').click();
    assert.ok($('[data-input-mode="file"].active')); assert.equal($('#report-year').value, '2024'); assert.equal($('#report-kind').value, 'q4'); assert.match($('.selected-company').textContent, /台積電/);
    input('#report-year', '2025', 'change'); input('#report-kind', 'annual', 'change');
    $('[data-input-mode="text"]').click(); input('#report-text', '本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。');
    assert.equal($('.scan-aside'), null);
    const modelInfoButton = $('#show-model-info');
    assert.equal(modelInfoButton.type, 'button');
    assert.equal(modelInfoButton.getAttribute('aria-haspopup'), 'dialog');
    modelInfoButton.focus(); modelInfoButton.click();
    assert.equal($('#modal-title').textContent, '本次分析使用的模型');
    assert.match($('#modal-root').textContent, /SGD 財報文字分類/);
    assert.match($('#modal-root').textContent, /original-sgd-70-30-v1/);
    assert.match($('#modal-root').textContent, /字元 2–5 gram · TF-IDF/);
    $('#close-modal').click();
    assert.equal($('#modal-root').children.length, 0);
    assert.equal(dom.window.document.activeElement, modelInfoButton);
    assert.equal($('#report-text').value, '本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。');
    assert.equal($('#report-year').value, '2025'); assert.match($('.selected-company').textContent, /台積電/);
    modelInfoButton.click();
    dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.equal($('#modal-root').children.length, 0);
    submit('#scan-form'); await until(() => $('#save-analysis'), 'real worker result');
    assert.match($('.score-number').textContent, /-0\.8462456444298838/); assert.match($('.score-label').textContent, /較低風險/);
    $('#result-back').click(); await until(() => $('#scan-form'), 'return to financial analysis');
    assert.equal($('#report-year').value, '2025');
    assert.equal($('#report-text').value, '本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。');
    await go('/analysis'); await until(() => $('#save-analysis'), 'retained analysis result');
    $('#save-analysis').click(); assert.ok($('#auth-form')); assert.equal($('#auth-password-confirm'), null); $('#toggle-auth').click();
    assert.equal($('#auth-email'), null); assert.equal($('#auth-name'), null);
    assert.equal($('#auth-password-confirm').type, 'password'); assert.equal($('#auth-password-confirm').required, true);
    assert.equal($('#auth-password-confirm').autocomplete, 'new-password'); assert.equal($('#auth-password-confirm').maxLength, 128);
    input('#auth-username', 'ui-researcher'); input('#auth-password', 'Secure-ui-password-123'); submit('#auth-form');
    await until(() => $('#auth-error')?.textContent.includes('請再次輸入密碼'), 'empty confirmation prevents signup');
    assert.equal(authRequests.length, 0); assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 0);
    assert.equal(dom.window.document.activeElement, $('#auth-password-confirm')); assert.equal($('#auth-password-confirm').getAttribute('aria-invalid'), 'true');
    input('#auth-password-confirm', 'Secure-ui-password-123 ');
    assert.equal($('#auth-error').textContent, ''); assert.equal($('#auth-password-confirm').hasAttribute('aria-invalid'), false);
    submit('#auth-form'); await until(() => $('#auth-error')?.textContent.includes('兩次輸入的密碼不一致'), 'confirmation compares the exact password');
    assert.equal(authRequests.length, 0); assert.equal(db.prepare('SELECT count(*) AS n FROM users').get().n, 0); assert.equal($('#auth-submit').disabled, false);
    input('#auth-password-confirm', 'Secure-ui-password-123'); submit('#auth-form');
    await until(() => $('#save-analysis')?.textContent.includes('已保存'), 'inline signup and save');
    assert.equal(authRequests.length, 1); assert.equal(authRequests[0].path, '/api/register');
    assert.deepEqual(Object.keys(authRequests[0].body).sort(), ['password', 'username']);
    assert.equal(db.prepare('SELECT count(*) AS n FROM reports').get().n, 1);
    assert.equal(db.prepare('SELECT username FROM users').get().username, 'ui-researcher');
    assert.equal(db.prepare('SELECT email FROM users').get().email, '');
    await go('/history'); assert.match($('#records-list').textContent, /台積電/); $('[data-open-report]').click();
    await until(() => $('#reload-document'), 'saved summary reopening'); assert.equal($('#original-text'), null);
    $('#result-back').click(); await until(() => $('#records-list'), 'return to analysis history');
    await go('/profile'); assert.equal($('#profile-email').required, false); input('#profile-name', '新的研究者'); input('#profile-year', '2024'); input('#profile-email', 'later@example.com'); submit('#profile-form');
    await until(() => $('.profile-summary strong')?.textContent === '新的研究者', 'saved profile');
    assert.equal(db.prepare('SELECT email FROM users').get().email, 'later@example.com');
    $('[data-action="logout"]').click(); await until(() => $('[data-action="login"]'), 'logout');
    $('[data-action="login"]').click(); assert.equal($('#auth-password-confirm'), null);
    input('#auth-username', 'ui-researcher'); input('#auth-password', 'Secure-ui-password-123'); submit('#auth-form');
    await until(() => $('[data-action="logout"]'), 'login still uses a single password');
    assert.equal(authRequests.filter(request => request.path === '/api/login').length, 1);
    $('[data-action="logout"]').click(); await until(() => $('[data-action="login"]'), 'logout after login verification');
    await go('/history'); assert.equal($('[data-open-report]'), null);
    assert.equal(dom.window.location.pathname, `/${client}/`);
    assert.equal(dom.window.document.querySelectorAll('iframe').length, 0);
    await go('/news'); await until(() => dom.window.document.querySelectorAll('.news-title').length === 4, 'financial news workspace');
    assert.equal($('.page-heading').textContent, '金融新聞');
    assert.match(dom.window.document.title, /^金融新聞｜/);
    assert.equal($('nav a[aria-current="page"]').getAttribute('href'), '#/news');
    assert.equal($('#scan-form'), null);
    await go('/company/2317'); await until(() => $('#refresh-news')?.disabled === false, 'Hon Hai company news');
    assert.equal(dom.window.document.querySelectorAll('.news-title').length, 1);
    assert.equal($('.news-title').textContent, '鴻海股利新聞測試');
    await go('/company/1101'); await until(() => $('#refresh-news')?.disabled === false, 'company without news');
    assert.equal($('.news-title'), null);
    assert.match($('#news-list').textContent, /尚無台泥的相關報導/);
    assert.equal($('#news-list a').textContent, '查看金融新聞');
    $('#news-list a').click(); await until(() => $('.page-heading')?.textContent === '金融新聞' && dom.window.document.querySelectorAll('.news-title').length === 4, 'empty company news link');
    await go('/company/2330'); await until(() => $('.news-title'), 'company news');
    assert.equal(dom.window.document.querySelectorAll('.news-title').length, 2);
    assert.equal($('.quote-panel'), null); assert.equal($('#quote-values'), null);
    assert.match($('.news-title').textContent, /台積電股價測試/);
    assert.equal($('#finance-news-title').textContent, '公司金融新聞');
    assert.equal($('.news-title').target, '_blank');
    assert.equal($('.news-title').href, 'https://news.cnyes.com/news/id/202611300001');
    assert.equal($('#news-list img'), null);
    assert.match($('.news-meta').textContent, /鉅亨網/); assert.ok($('.news-meta time').dateTime);
    $('[data-input-mode="text"]').click(); input('#report-text', '新聞更新時保留的財報文字');
    await until(() => $('#refresh-news')?.disabled === false, 'news ready');
    const beforeRefresh = newsRequests; failNews = true; $('#refresh-news').click();
    await until(() => $('#news-list').textContent.includes('新聞暫時無法載入'), 'news failure message');
    assert.equal(newsRequests, beforeRefresh + 1);
    assert.equal($('#report-text').value, '新聞更新時保留的財報文字');
    assert.ok($('#run-scan')); assert.equal($('#refresh-news').disabled, false);
  } finally {
    application?.dispose();
    for (const worker of workers) await worker.terminate();
    dom.window.close();
    for (const [key, descriptor] of oldDescriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
    await new Promise(resolve => server.close(resolve));
  }
});
