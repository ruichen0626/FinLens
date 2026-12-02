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
    assert.equal(url.origin, 'https://doc.twse.com.tw'); assert.equal(options.redirect, 'manual');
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
  assert.equal(new URL(mopsSearchURL('2886', 2025)).searchParams.get('check2858'), 'Y');
  assert.throws(() => validateMopsQuery(new URLSearchParams({ company: 'https://example.com', year: '2025', type: 'annual' })), /有效/);
  assert.throws(() => validateMopsQuery(new URLSearchParams({ company: '2330', year: '114', type: 'annual' })), /有效/);
});

test('MOPS follows the official intermediate page, checks the PDF and never substitutes a different year', async () => {
  const { fetcher, calls } = upstream();
  const result = await getMopsPDF(query, { fetcher, useCache: false });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].searchParams.get('year'), '114'); assert.equal(calls[0].searchParams.get('mtype'), 'A');
  assert.equal(calls[0].searchParams.get('check2858'), 'Y');
  assert.equal(result.report.filename, filename); assert.deepEqual(result.bytes, pdf);
  const wrong = upstream({ html: listing.replaceAll('202504_2330_AI1.pdf', '202404_2330_AI1.pdf') });
  await assert.rejects(() => getMopsPDF(query, { fetcher: wrong.fetcher, useCache: false }), error => error.code === 'REPORT_NOT_FOUND');
  assert.equal(wrong.calls.length, 1);
  const foreign = upstream({ link: 'https://evil.example/pdf/202504_2330_AI1_forged.pdf' });
  await assert.rejects(() => getMopsPDF(query, { fetcher: foreign.fetcher, useCache: false }), /有效的 PDF/);
  assert.equal(foreign.calls.filter(url => url.pathname.startsWith('/pdf/')).length, 0);
  await assert.rejects(() => getMopsPDF(query, { fetcher: upstream({ body: '<html>blocked</html>' }).fetcher, useCache: false }), /不是 PDF/);
  const oversized = upstream({ html: listing.replace('1,024', '30,000,000') });
  await assert.rejects(() => getMopsPDF(query, { fetcher: oversized.fetcher, useCache: false }), error => error.status === 413);
  assert.equal(oversized.calls.length, 1);
});

test('pre-IFRS parent-subsidiary consolidated reports use the requested company, year and quarter', () => {
  const older = validateMopsQuery(new URLSearchParams({ company: '2408', year: '2011', type: 'annual' }));
  const olderRow = (name, label) => '<tr><td>' + label + '</td><td>readfile2("A","2408","' + name + '")</td><td>336,865</td><td>101/03/27 13:58:37</td></tr>';
  const html = olderRow('201104_2408_A01.pdf', '母公司財報') + olderRow('201104_2408_A02.pdf', '母子公司合併報表') + olderRow('201104_2408_A03.pdf', '英文版母子公司合併報表') + olderRow('201103_2408_A02.pdf', '母子公司合併報表') + olderRow('201004_2408_A02.pdf', '母子公司合併報表');
  const reports = parseMopsReports(html, older);
  assert.equal(older.rocYear, 100);
  assert.deepEqual(reports.map(report => report.filename), ['201104_2408_A02.pdf']);
  assert.equal(reports[0].bytes, 336865);
  for (const label of ['合併財務報表', '母子合併報表', 'IFRSs合併財報']) assert.equal(parseMopsReports(olderRow('201104_2408_A02.pdf', label), older).length, 1);
});

test('the single-file Dashboard deployment starts and responds without a database or secrets', async () => {
  const code = await readFile(new URL('../supabase/mops-report-dashboard.ts', import.meta.url), 'utf8');
  const oldDeno = Object.getOwnPropertyDescriptor(globalThis, 'Deno'); let handler;
  Object.defineProperty(globalThis, 'Deno', { configurable: true, value: { serve: fn => { handler = fn; } } });
  try {
    await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
    const response = await handler(new Request('https://example.supabase.co/functions/v1/mops-report?action=health'));
    assert.equal(response.status, 200); const health = await response.json(); assert.equal(health.service, 'finlens-mops-report'); assert.equal(health.version, 3); assert.equal(health.revision, 2); assert.equal(health.partBytes, 65536);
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
    const result = await fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { useCache: false, retryDelayMs: 0, fetcher: async (input, init) => {
      captured = { url: new URL(input), init };
      return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': filename } });
    } });
    assert.equal(captured.url.pathname, '/functions/v1/mops-report'); assert.ok(captured.init.headers.apikey.startsWith('sb_publishable_'));
    assert.equal(captured.init.headers.Authorization, undefined); assert.equal(result.file.name, filename);
    assert.deepEqual(new Uint8Array(await result.file.arrayBuffer()), pdf);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { useCache: false, retryDelayMs: 0, fetcher: async () => new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': '202404_2330_AI1.pdf' } }) }), /與所選公司或年度不符/);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { useCache: false, retryDelayMs: 0, fetcher: async () => Response.json({ error: '尚未找到所選年度財報', code: 'REPORT_NOT_FOUND' }, { status: 404 }) }), /尚未找到所選年度財報/);
    await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, { useCache: false, retryDelayMs: 0, fetcher: async () => Response.json({ code: 'NOT_FOUND' }, { status: 404 }) }), /服務尚未啟用/);
  } finally {
    if (oldLocation) Object.defineProperty(globalThis, 'location', oldLocation); else delete globalThis.location;
  }
});

const quiet = { warn() {} };
const fastPolicy = { totalMs: 2000, retryDelayMs: 0, timeouts: { list: 300, prepare: 300, download: 300 } };

test('transient PDF failure retries only the download and keeps the exact selected report', async () => {
  const api = upstream(); let downloads = 0;
  const fetcher = async (url, options) => {
    if (new URL(url).pathname.startsWith('/pdf/') && ++downloads === 1) throw new TypeError('temporary connection reset');
    return api.fetcher(url, options);
  };
  const result = await getMopsPDF(query, { fetcher, useCache: false, policy: fastPolicy, logger: quiet });
  assert.deepEqual(result.bytes, pdf); assert.equal(downloads, 2);
  assert.equal(api.calls.filter(url => url.searchParams.get('step') === '1').length, 1);
  assert.equal(api.calls.filter(url => url.searchParams.get('step') === '9').length, 1);
});

test('upstream refusal is not retried and exposes the failing stage', async () => {
  const api = upstream(); let downloads = 0;
  const handler = createMopsHandler({ useCache: false, policy: fastPolicy, logger: quiet, fetcher: async (url, options) => {
    if (new URL(url).pathname.startsWith('/pdf/')) { downloads++; return new Response('forbidden', { status: 403 }); }
    return api.fetcher(url, options);
  } });
  const response = await handler(new Request('https://example.supabase.co/functions/v1/mops-report?company=2330&year=2025&type=annual'));
  const body = await response.json();
  assert.equal(response.status, 502); assert.equal(downloads, 1);
  assert.equal(body.version, 3); assert.equal(body.stage, 'download'); assert.equal(body.code, 'MOPS_UPSTREAM_HTTP'); assert.equal(body.attempts, 1); assert.equal(body.retryable, false);
});

test('a fetch that ignores AbortSignal is still bounded and retried at most once', { timeout: 3000 }, async () => {
  const started = Date.now(); let calls = 0;
  await assert.rejects(() => getMopsPDF(query, {
    useCache: false, logger: quiet, policy: { ...fastPolicy, timeouts: { list: 20 } },
    fetcher: () => { calls++; return new Promise(() => {}); }
  }), error => error.code === 'MOPS_LIST_TIMEOUT' && error.stage === 'list' && error.attempts === 2);
  assert.equal(calls, 2); assert.ok(Date.now() - started < 1500);
});

test('the total deadline covers a PDF stream that never finishes', { timeout: 3000 }, async () => {
  const body = new ReadableStream({ start(controller) { controller.enqueue(pdf); } });
  const api = upstream({ body }); const started = Date.now();
  await assert.rejects(() => getMopsPDF(query, {
    fetcher: api.fetcher, useCache: false, logger: quiet,
    policy: { ...fastPolicy, totalMs: 60, timeouts: { download: 500 } }
  }), error => error.code === 'MOPS_TOTAL_TIMEOUT' && error.stage === 'download');
  assert.ok(Date.now() - started < 1500);
});

test('only verified redirects to the selected official PDF are followed', async () => {
  const api = upstream(); let downloads = 0;
  const result = await getMopsPDF(query, {
    useCache: false, policy: fastPolicy, logger: quiet, fetcher: async (url, options) => {
      if (new URL(url).pathname.startsWith('/pdf/') && ++downloads === 1) return new Response(null, { status: 302, headers: { Location: '/pdf/202504_2330_AI1_20261201_000001.pdf' } });
      return api.fetcher(url, options);
    }
  });
  assert.equal(downloads, 2); assert.deepEqual(result.bytes, pdf);
  let requests = 0;
  await assert.rejects(() => getMopsPDF(query, {
    useCache: false, policy: fastPolicy, logger: quiet, fetcher: async (url, options) => {
      assert.equal(new URL(url).origin, 'https://doc.twse.com.tw'); requests++;
      if (new URL(url).pathname.startsWith('/pdf/')) return new Response(null, { status: 302, headers: { Location: 'https://evil.example/file.pdf' } });
      return api.fetcher(url, options);
    }
  }), error => error.code === 'MOPS_INVALID_LINK');
  assert.equal(requests, 3);
});

test('successful PDF reuse avoids another download and a changed upload version bypasses it', async () => {
  const api = upstream();
  const first = await getMopsPDF(query, { fetcher: api.fetcher, policy: fastPolicy, logger: quiet });
  const second = await getMopsPDF(query, { fetcher: api.fetcher, policy: fastPolicy, logger: quiet });
  assert.equal(first.cacheHit, false); assert.equal(second.cacheHit, true); assert.equal(api.calls.length, 3);
  const revised = upstream({ html: listing.replace('115/02/26', '115/02/27') });
  const changed = await getMopsPDF({ ...query, type: 'q4' }, { fetcher: revised.fetcher, policy: fastPolicy, logger: quiet });
  assert.equal(changed.cacheHit, false); assert.equal(revised.calls.length, 3); assert.notEqual(changed.report.uploadedAt, first.report.uploadedAt);
});

test('the browser retries an older service once and avoids multiplying version 2 retries', async () => {
  let calls = 0; const messages = [];
  const result = await fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, {
    useCache: false, retryDelayMs: 0, onProgress: message => messages.push(message), fetcher: async () => {
      calls++;
      if (calls === 1) return Response.json({ error: 'temporary', code: 'MOPS_UNAVAILABLE' }, { status: 502 });
      return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': filename } });
    }
  });
  assert.equal(result.file.name, filename); assert.equal(calls, 2); assert.ok(messages.some(message => message.includes('重試')));
  calls = 0;
  await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, {
    useCache: false, retryDelayMs: 0, fetcher: async () => {
      calls++;
      return Response.json({ error: '下載 PDF 逾時', code: 'MOPS_DOWNLOAD_TIMEOUT', stage: 'download', attempts: 2, retryable: true, version: 2 }, { status: 504 });
    }
  }), error => error.code === 'MOPS_DOWNLOAD_TIMEOUT' && error.stage === 'download');
  assert.equal(calls, 1);
});

test('browser PDF body waits respect the total deadline', { timeout: 3000 }, async () => {
  const started = Date.now();
  await assert.rejects(() => fetchMopsReport({ company: '2330', year: 2025, type: 'annual' }, {
    useCache: false, totalTimeoutMs: 40, retryDelayMs: 0, fetcher: async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(pdf); }
    }), { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': filename } })
  }), error => error.code === 'MOPS_CLIENT_TIMEOUT');
  assert.ok(Date.now() - started < 1500);
});

test('browser memory reuse preserves company and year and supports a fresh download', async () => {
  let calls = 0;
  const fetcher = async input => {
    calls++; const params = new URL(input).searchParams;
    return new Response(pdf, { headers: { 'Content-Type': 'application/pdf', 'X-Finlens-Filename': params.get('year') + '04_' + params.get('company') + '_AI1.pdf' } });
  };
  const selected = { company: '2881', year: 2024, type: 'annual' };
  const first = await fetchMopsReport(selected, { fetcher });
  const again = await fetchMopsReport(selected, { fetcher });
  assert.equal(calls, 1); assert.equal(again.file, first.file);
  const nextYear = await fetchMopsReport({ ...selected, year: 2025 }, { fetcher });
  assert.equal(calls, 2); assert.equal(nextYear.file.name, '202504_2881_AI1.pdf');
  await fetchMopsReport(selected, { fetcher, useCache: false });
  assert.equal(calls, 3);
});
