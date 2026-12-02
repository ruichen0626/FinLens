import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchRangePreservingCase } from '../supabase/functions/_shared/mops-range-transport.mjs';
const url = 'https://doc.twse.com.tw/pdf/201104_2408_A02_20261202_120000.pdf';
const init = { headers: { Range: 'bytes=0-4' } };
function socket(response, { stall = false } = {}) {
  const wire = typeof response === 'string' ? new TextEncoder().encode(response) : response;
  const sent = []; let position = 0; let closed = 0; let connected = 0;
  const connection = {
    async write(bytes) { const n = Math.min(bytes.length, 7); sent.push(bytes.slice(0, n)); return n; },
    async read(buffer) {
      if (stall) return new Promise(() => {});
      if (position >= wire.length) return null;
      const n = Math.min(buffer.length, 11, wire.length - position); buffer.set(wire.subarray(position, position + n)); position += n; return n;
    },
    close() { closed++; }
  };
  return { connection, closed: () => closed, connected: () => connected, sent: () => Buffer.concat(sent).toString(),
    connectTls: async options => { connected++; assert.equal(options.hostname, 'doc.twse.com.tw'); assert.equal(options.port, 443); assert.deepEqual(options.alpnProtocols, ['http/1.1']); return connection; }
  };
}
const ok = 'HTTP/1.1 206 Partial Content\r\nContent-Length: 5\r\nContent-Range: bytes 0-4/100\r\nContent-Type: application/pdf\r\n\r\n%PDF-';
test('Deno TLS transport retains the case-sensitive Range header and joins fragmented HTTP headers', async () => {
  const source = socket(ok);
  const response = await fetchRangePreservingCase(url, init, source);
  assert.equal(response.status, 206); assert.equal(response.headers.get('content-range'), 'bytes 0-4/100');
  assert.equal(await response.text(), '%PDF-');
  assert.match(source.sent(), /\r\nRange: bytes=0-4\r\n/); assert.doesNotMatch(source.sent(), /\r\nrange:/);
  assert.ok(source.closed() > 0);
});
test('a full response or source refusal closes the socket without downloading that body', async () => {
  for (const status of [200, 429, 503]) {
    const source = socket('HTTP/1.1 ' + status + ' Response\r\nContent-Length: 20000000\r\n\r\n');
    const response = await fetchRangePreservingCase(url, init, source);
    assert.equal(response.status, status); assert.equal(response.body, null); assert.ok(source.closed() > 0);
  }
});
test('TLS transfer rejects forged destinations, header injection, oversized parts and inconsistent lengths', async () => {
  for (const [target, options] of [
    ['https://evil.example/pdf/a.pdf', init],
    [url, { headers: { Range: 'bytes=0-65536' } }],
    [url, { headers: { Range: 'bytes=0-4\r\nX-Test: bad' } }]
  ]) {
    const source = socket(ok);
    await assert.rejects(() => fetchRangePreservingCase(target, options, source)); assert.equal(source.connected(), 0);
  }
  const source = socket(ok.replace('Content-Length: 5', 'Content-Length: 4'));
  await assert.rejects(() => fetchRangePreservingCase(url, init, source), error => error.code === 'MOPS_RANGE_PROTOCOL');
  assert.ok(source.closed() > 0);
});
test('cancelling a TLS read or handshake is bounded and closes late connections', { timeout: 3000 }, async () => {
  for (const late of [false, true]) {
    const source = socket(ok, { stall: true }); const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new DOMException('Cancelled', 'AbortError')), 10);
    const connectTls = late ? () => new Promise(resolve => setTimeout(() => resolve(source.connection), 35)) : source.connectTls;
    try {
      await assert.rejects(() => fetchRangePreservingCase(url, { ...init, signal: controller.signal }, { connectTls }), error => error.name === 'AbortError');
      await new Promise(resolve => setTimeout(resolve, 45)); assert.ok(source.closed() > 0);
    } finally { clearTimeout(timer); }
  }
});
