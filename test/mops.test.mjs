import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateMopsQuery, parseMopsReports, getMopsPDF, createMopsHandler } from '../supabase/functions/_shared/mops.mjs';
import { fetchMopsReport, mopsSearchURL } from '../public/mops.js';
import { readFile } from 'node:fs/promises';

const query = validateMopsQuery(new URLSearchParams({ company: '2330', year: '2025', type: 'annual' }));
const filename = '202504_2330_AI1.pdf';
const row = (name, label = 'IFRSs合併財報', company = '2330') => `<tr><td>${company}</td><td>114 年 第四季</td><td>財務報告書</td><td>${label}</td><td><a href='javascript:readfile2("A","${company}","${name}");'>${name}</a></td><td>1,024</td><td>115/02/26 17:23:30</td></tr>`;
const listing = `<html><h2>電子資料查詢作業</h2><table>${row(filename)}${row('202504_2330_AIA.pdf', 'IFRSs英文版-合併財報')}${row('202504_2330_AI3.pdf', 'IFRSs個體財報')}${row('202503_2330_AI1.pdf')}${row('202404_2330_AI1.pdf')}${row('202504_2317_AI1.pdf', 'IFRSs合併財報', '2317')}</table></html>`;
const pdf = new TextEncoder().encode('%PDF-1.7\nfixture');
function upstream({ link = '/pdf/202504_2330_AI1_20261130_232357.pdf', body = pdf, html = listing } = {}) {
  const calls = [];
  const fetcher = async (input, options) => {
    const url = new URL(input); calls.push(url);
    assert.equal(url.origin, 'https://doc.twse.com.tw'); assert.equal(options.redirect, 'error');
    if (url.pathname.startsWith('/pdf/')) return new Response(body, { headers: { 'Content-Type': 'application/pdf' } });
    if (url.searchParams.get('step') === '1') return new Response(html, { headers: { 'Content-Type': 'text/html;charset=utf-8' } });
    assert.equal(url.searchParams.get('filename'), filename);
    return new Response(`<a href="${link}">${filename}</a>`, { headers: { 'Content-Type': 'text/html;charset=utf-8' } });
  };
  return { calls, fetcher };
}

test('MOPS selects the exact year, company and Chinese consolidated annual report', () => {
  assert.equal(query.rocYear, 114);
  const reports = parseMopsReports(listing, query);
  assert.deepEqual(reports.map(report => report.filename), [filename]);
  assert.equal(reports[0].uploadedAt, '2026-02-26T09:23:30.000Z');
  assert.equal(reports[0].bytes, 1024);
  assert.equal(new URL(mopsSearchURL('2330', 2025)).searchParams.get('year'), '114');
  assert.throws(() => validateMopsQuery(new URLSearchParams({ company: 'https://example.com', year: '2025', type: 'annual' })), /有效/);
  assert.throws(() => validateMopsQuery(new URLSearchParams({ company: '2330', year: '114', type: 'annual' })), /有效/);
});

test('MOPS follows the official intermediate page, checks the PDF and never substitutes a different year', async () => {
  const { fetcher, calls } = upstream();
  const result = await getMopsPDF(query, { fetcher, useCache: false });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].searchParams.get('year'), '114'); assert.equal(calls[0].searchParams.get('mtype'), 'A');
  assert.equal(result.report.filename, filename); assert.deepEqual(result.bytes, pdf);
  const wrong = upstream({ html: listing.replaceAll('202504_2330_AI1.pdf', '202404_2330_AI1.pdf') });
  await assert.rejects(() => getMopsPDF(query, { fetcher: wrong.fetcher, useCache: false }), error => error.code === 'REPORT_NOT_FOUND');
  assert.equal(wrong.calls.length, 1);
  const foreign = upstream({ link: 'https://evil.example/pdf/202504_2330_AI1_forged.pdf' });
  await assert.rejects(() => getMopsPDF(query, { fetcher: foreign.fetcher, useCache: false }), /有效的 PDF/);
  assert.equal(foreign.calls.length, 2);
  await assert.rejects(() => getMopsPDF(query, { fetcher: upstream({ body: '<html>blocked</html>' }).fetcher, useCache: false }), /不是 PDF/);
  const oversized = upstream({ html: listing.replace('1,024', '30,000,000') });
  await assert.rejects(() => getMopsPDF(query, { fetcher: oversized.fetcher, useCache: false }), error => error.status === 413);
  assert.equal(oversized.calls.length, 1);
});

test('the single-file Dashboard deployment starts and responds without a database or secrets', async () => {
  const code = await readFile(new URL('../supabase/mops-report-dashboard.ts', import.meta.url), 'utf8');
  const oldDeno = Object.getOwnPropertyDescriptor(globalThis, 'Deno'); let handler;
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: { serve: fn => { handler = fn; } } });
  try {
    await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
    const response = await handler(new Request('https://example.supabase.co/functions/v1/mops-report?action=health'));
    assert.equal(response.status, 200); assert.equal((await response.json()).service, 'finlens-mops-report');
  } finally { if (oldDeno) Object.defineProperty(globalThis, 'Deno', oldDeno); else delete globalThis.Deno; }
});

test('the public report handler supports browser CORS, PDF metadata and a real not-found response', async () => {
  const { fetcher } = upstream(); const handler = createMopsHandler({ fetcher, useCache: false });
  const url = 'https://example.supabase.co/functions/v1/mops-report?company=2330&year=2025&type=annual';
  const headers = { Origin: 'https://ruichen0626.github.io' };
  const options = await handler(new Request(url, { method: 'OPTIONS', headers }));
  assert.equal(options.status, 204); assert.equal(options.headers.get('access-control-allow-origin'), headers.Origin);
  const response = await handler(new Request(url, { headers }));
  assert.equal(response.status, 200); assert.equal(response.headers.get('x-finlens-filename'), filename);
  assert.ok(response.headers.get('access-control-expose-headers').includes('X-Finlens-Filename'));
  assert.equal((await response.arrayBuffer()).byteLength, pdf.byteLength);
  assert.equal((await handler(new Request(url, { headers: { Origin: 'https://evil.example' } }))).status, 403);
  const missing = createMopsHandler({ fetcher: upstream({ html: '<h2>電子資料查詢作業</h2>查無資料' }).fetcher, useCache: false });
  const error = await missing(new Request(url, { headers }));
  assert.equal(error.status, 404); assert.equal((await error.json()).code, 'REPORT_NOT_FOUND');
});

test('the browser uses Supabase public configuration, verifies report identity and preserves missing-report errors', async () => {
  const oldLocation = Object.getOwnPropertyDescriptor(globalThis, 'location');
  Object.defineProperty(globalThis, 'location', { value: new URL('https://ruichen0626.github.io/FinLens/public/web/'), configurable: true });
  try {
    let captured;
    const result = await fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { fetcher: async (input, init) => {
      captured = { url: new URL(input), init };
      return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': filename } });
    } });
    assert.equal(captured.url.pathname, '/functions/v1/mops-report'); assert.ok(captured.init.headers.apikey.startsWith('sb_publishable_'));
    assert.equal(captured.init.headers.Authorization, undefined); assert.equal(result.file.name, filename);
    assert.deepEqual(new Uint8Array(await result.file.arrayBuffer()), pdf);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { fetcher: async () => new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': '202404_2330_AI1.pdf' } }) }), /與所選公司或年度不符/);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { fetcher: async () => Response.json({ error: '尚未找到所選年度財報', code: 'REPORT_NOT_FOUND' }, { status: 404 }) }), /尚未找到所選年度財報/);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { fetcher: async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }) }), /服務尚未啟用/);
  } finally {
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation); else delete globalThis.location;
  }
});
