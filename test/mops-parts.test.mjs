import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMopsHandler, MOPS_PART_BYTES } from '../supabase/functions/_shared/mops.mjs';
import { fetchMopsReport } from '../public/mops.js';

const selected = { company: '2303', year: 2025, type: 'annual' };
const filename = '202504_2303_AI1.pdf';
const path = '/pdf/202504_2303_AI1_20261202_120000.pdf';
const uploadedAt = '2026-02-25T09:35:24.000Z';
const modified = 'Wed, 02 Dec 2026 02:11:26 GMT';
const bytes = Uint8Array.from({ length: MOPS_PART_BYTES * 3 + 29 }, (_, i) => i % 251);
bytes.set(new TextEncoder().encode('%PDF-1.7\n'));
bytes.set(new TextEncoder().encode('\n%%EOF'), bytes.length - 6);
const report = { ...selected, filename, uploadedAt, bytes: bytes.length };
const manifest = { kind: 'mops-pdf-parts', version: 3, report, path, total: bytes.length, etag: '"v1"', lastModified: modified, partBytes: MOPS_PART_BYTES };
const quiet = { warn() {} };
const policy = { totalMs: 2000, retryDelayMs: 0, timeouts: { list: 200, prepare: 200, download: 200 } };
const listing = '<h2>電子資料查詢作業</h2><table><tr><td>IFRSs合併財報</td><td>readfile2("A","2303","' + filename + '")</td><td>' + bytes.length + '</td><td>115/02/25 17:35:24</td></tr></table>';
function fixture(transform = (_start, _end, response) => response) {
  const requests = []; const api = []; let active = 0; let peak = 0;
  const handler = createMopsHandler({ useCache: false, policy, logger: quiet, fetcher: async (input, init) => {
    const url = new URL(input); assert.equal(url.origin, 'https://doc.twse.com.tw');
    if (url.searchParams.get('step') === '1') return new Response(listing);
    if (url.searchParams.get('step') === '9') return new Response('<a href="' + path + '">' + filename + '</a>');
    assert.equal(url.pathname, path); assert.equal(init.headers['Accept-Encoding'], 'identity');
    const [, a, b] = init.headers.Range.match(/^bytes=(\d+)-(\d+)$/);
    const start = Number(a), end = Number(b); requests.push({ start, end }); active++; peak = Math.max(peak, active);
    try {
      await new Promise(resolve => setTimeout(resolve, start === 0 ? 7 : 1));
      const response = new Response(bytes.slice(start, end + 1), { status: 206, headers: { 'Content-Type': 'application/pdf', 'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.length, ETag: '"v1"', 'Last-Modified': modified } });
      return transform(start, end, response);
    } finally { active--; }
  } });
  return { requests, api, peak: () => peak, fetcher: (input, init) => {
    api.push(new URL(input)); return handler(new Request(input, { ...init, headers: { ...init.headers, Origin: 'https://ruichen0626.github.io' } }));
  } };
}
const options = { useCache: false, retryDelayMs: 0 };
const partHeaders = (start, end) => ({ 'Content-Type': 'application/pdf', 'Content-Range': 'bytes ' + start + '-' + end + '/' + bytes.length, 'X-Finlens-Filename': filename, 'X-Finlens-Uploaded-At': uploadedAt, ETag: '"v1"', 'Last-Modified': modified });

test('browser and handler assemble the exact PDF out of order and retry only a failed part', async () => {
  let failed = false; const messages = [];
  const source = fixture((start, end, response) => {
    if (start === MOPS_PART_BYTES && !failed) { failed = true; return new Response('temporary', { status: 503 }); }
    return response;
  });
  const result = await fetchMopsReport(selected, { ...options, fetcher: source.fetcher, onProgress: message => messages.push(message) });
  assert.equal(result.file.name, filename); assert.equal(result.file.size, bytes.length);
  assert.deepEqual(new Uint8Array(await result.file.arrayBuffer()), bytes);
  assert.equal(result.source.uploadedAt, uploadedAt);
  assert.equal(source.api.filter(url => url.searchParams.get('action') === 'file').length, 1);
  assert.equal(source.requests.filter(range => range.start === MOPS_PART_BYTES).length, 2);
  assert.equal(source.requests.filter(range => range.start === 2 * MOPS_PART_BYTES).length, 1);
  assert.equal(source.peak(), 2); assert.ok(messages.some(message => message.includes('100%')));
  assert.ok(messages.some(message => message.includes('重試中斷的區段')));
});

test('a changed PDF version stops the transfer instead of mixing parts or restarting the whole report', async () => {
  const source = fixture((start, end, response) => {
    if (end > 4) response.headers.set('etag', '"v2"');
    return response;
  });
  await assert.rejects(() => fetchMopsReport(selected, { ...options, fetcher: source.fetcher }), error => error.code === 'MOPS_RANGE_INVALID');
  assert.equal(source.api.filter(url => url.searchParams.get('action') === 'file').length, 1);
  assert.ok(source.requests.filter(range => range.end > 4).length <= 2);
});

test('part endpoints reject oversized ranges and unrelated official paths before downloading', async () => {
  const source = fixture(); const setup = new URL('https://example.supabase.co/functions/v1/mops-report');
  setup.search = new URLSearchParams({ ...selected, year: '2025', action: 'file', transfer: 'parts' });
  const data = await (await source.fetcher(setup, {})).json();
  const params = { ...selected, year: '2025', action: 'part', filename, uploadedAt, path: data.path, total: String(data.total), etag: data.etag, lastModified: data.lastModified, start: '0', end: String(MOPS_PART_BYTES - 1) };
  const count = source.requests.length;
  for (const changes of [{ end: String(MOPS_PART_BYTES) }, { path: '/pdf/202504_2330_AI1_other.pdf' }, { path: '//evil.example/report.pdf' }, { filename: '202404_2303_AI1.pdf' }]) {
    const url = new URL(setup); url.search = new URLSearchParams({ ...params, ...changes });
    assert.equal((await source.fetcher(url, {})).ok, false);
  }
  assert.equal(source.requests.length, count);
});

test('a source rate limit is surfaced without retrying or restarting the report', async () => {
  const source = fixture((start, end, response) => end > 4 ? new Response('rate limit', { status: 429 }) : response);
  await assert.rejects(() => fetchMopsReport(selected, { ...options, fetcher: source.fetcher }), error => error.code === 'MOPS_UPSTREAM_HTTP');
  assert.ok(source.requests.length <= 3);
  assert.equal(source.api.filter(url => url.searchParams.get('action') === 'file').length, 1);
});

test('an incomplete part is retried while completed parts retain their byte positions', async () => {
  const attempts = new Map(); let setups = 0;
  const result = await fetchMopsReport(selected, { ...options, fetcher: async input => {
    const params = new URL(input).searchParams;
    if (params.get('action') === 'file') { setups++; return Response.json(manifest); }
    const start = Number(params.get('start')), end = Number(params.get('end'));
    attempts.set(start, (attempts.get(start) || 0) + 1);
    const incomplete = start === MOPS_PART_BYTES && attempts.get(start) === 1;
    return new Response(bytes.slice(start, end + (incomplete ? 0 : 1)), { status: 206, headers: partHeaders(start, end) });
  } });
  assert.deepEqual(new Uint8Array(await result.file.arrayBuffer()), bytes);
  assert.equal(setups, 1); assert.equal(attempts.get(MOPS_PART_BYTES), 2); assert.equal(attempts.get(0), 1);
});

test('cancellation and a total deadline stop hung part requests even if fetch ignores AbortSignal', { timeout: 3000 }, async () => {
  for (const cancel of [false, true]) {
    const controller = new AbortController(); let calls = 0; let setups = 0;
    const started = Date.now(); const timer = cancel ? setTimeout(() => controller.abort(), 25) : null;
    try {
      await assert.rejects(() => fetchMopsReport(selected, { ...options, signal: controller.signal, totalTimeoutMs: cancel ? 1000 : 30, fetcher: async input => {
        calls++;
        if (new URL(input).searchParams.get('action') === 'file') { setups++; return Response.json(manifest); }
        return new Promise(() => {});
      } }), error => error.code === (cancel ? 'MOPS_CANCELLED' : 'MOPS_CLIENT_TIMEOUT'));
      assert.equal(setups, 1); assert.ok(calls <= 3); assert.ok(Date.now() - started < 1000);
    } finally { clearTimeout(timer); }
  }
});
