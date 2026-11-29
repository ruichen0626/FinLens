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
  const workers = new Set();
  const globals = { window: dom.window, document: dom.window.document, navigator: dom.window.navigator, location: dom.window.location,
    ResizeObserver: class { observe() {} disconnect() {} },
    fetch: async (input, init = {}) => {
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
    assert.equal(dom.window.document.querySelectorAll('.mobile-nav a').length, client === 'mobile' ? 4 : 0);
    assert.equal(Boolean($('.sidebar')), client === 'web');
    assert.equal(Boolean($('.mobile-hero')), client === 'mobile');
    input('#company-search', '2330'); assert.equal(dom.window.document.querySelectorAll('.company-card').length, 1); assert.match($('#company-results').textContent, /台積電/);
    await go('/upload'); input('#scan-company', '2330'); $('[data-select-company="2330"]').click();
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
    $('#save-analysis').click(); assert.ok($('#auth-form')); $('#toggle-auth').click();
    assert.equal($('#auth-email'), null); assert.equal($('#auth-name'), null);
    input('#auth-username', 'ui-researcher'); input('#auth-password', 'Secure-ui-password-123'); submit('#auth-form');
    await until(() => $('#save-analysis')?.textContent.includes('已保存'), 'inline signup and save');
    assert.equal(db.prepare('SELECT count(*) AS n FROM reports').get().n, 1);
    assert.equal(db.prepare('SELECT username FROM users').get().username, 'ui-researcher');
    assert.equal(db.prepare('SELECT email FROM users').get().email, '');
    await go('/history'); assert.match($('#records-list').textContent, /台積電/); $('[data-open-report]').click();
    await until(() => $('#reload-document'), 'saved summary reopening'); assert.equal($('#original-text'), null);
    await go('/profile'); assert.equal($('#profile-email').required, false); input('#profile-name', '新的研究者'); input('#profile-year', '2024'); input('#profile-email', 'later@example.com'); submit('#profile-form');
    await until(() => $('.profile-summary strong')?.textContent === '新的研究者', 'saved profile');
    assert.equal(db.prepare('SELECT email FROM users').get().email, 'later@example.com');
    $('[data-action="logout"]').click(); await until(() => $('[data-action="login"]'), 'logout');
    await go('/history'); assert.equal($('[data-open-report]'), null);
    assert.equal(dom.window.location.pathname, `/${client}/`);
    assert.equal(dom.window.document.querySelectorAll('iframe').length, 0);
  } finally {
    application?.dispose();
    for (const worker of workers) await worker.terminate();
    dom.window.close();
    for (const [key, descriptor] of oldDescriptors) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; }
    await new Promise(resolve => server.close(resolve));
  }
});
