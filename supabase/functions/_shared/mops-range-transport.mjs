// TWSE currently recognises "Range" but ignores "range". Deno's fetch lowers
// header names. Use a bounded HTTP/1.1 TLS request only for this fixed source.
const MAX_HEADER_BYTES = 32768;
const MAX_PART_BYTES = 65536;
const protocolError = () => Object.assign(new Error('Unexpected MOPS range transport response'), { code: 'MOPS_RANGE_PROTOCOL' });
function abortable(promise, signal) {
  const work = Promise.resolve(promise);
  if (signal.aborted) { work.catch(() => {}); return Promise.reject(signal.reason); }
  return new Promise((resolve, reject) => {
    const stop = () => { signal.removeEventListener('abort', stop); reject(signal.reason); };
    signal.addEventListener('abort', stop, { once: true });
    work.then(value => { signal.removeEventListener('abort', stop); resolve(value); }, error => { signal.removeEventListener('abort', stop); reject(error); });
  });
}
function headerBoundary(bytes) {
  for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  return -1;
}
export async function fetchRangePreservingCase(input, init, { connectTls = globalThis.Deno?.connectTls } = {}) {
  const url = new URL(input); const requestHeaders = new Headers(init.headers);
  const range = requestHeaders.get('range') || ''; const parts = range.match(/^bytes=(\d{1,8})-(\d{1,8})$/);
  const expected = parts ? Number(parts[2]) - Number(parts[1]) + 1 : 0;
  if (url.origin !== 'https://doc.twse.com.tw' || url.username || url.password || url.search || url.hash || !/^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(url.pathname) || expected < 1 || expected > MAX_PART_BYTES || typeof connectTls !== 'function') throw protocolError();
  const signal = init.signal || new AbortController().signal;
  const close = connection => { try { connection?.close(); } catch {} };
  const connection = await abortable(Promise.resolve().then(() => connectTls({ hostname: 'doc.twse.com.tw', port: 443, alpnProtocols: ['http/1.1'] })).then(value => {
    if (signal.aborted) { close(value); throw signal.reason; } return value;
  }), signal);
  const stop = () => close(connection);
  signal.addEventListener('abort', stop, { once: true });
  try {
    const fields = [
      'GET ' + url.pathname + ' HTTP/1.1',
      'Host: doc.twse.com.tw', 'Range: ' + range,
      'Accept: application/pdf', 'Accept-Encoding: identity',
      'User-Agent: FinLens/1.0 (+https://github.com/ruichen0626/FinLens)',
      'Connection: close'
    ];
    for (const name of ['Referer', 'If-Range']) {
      const value = requestHeaders.get(name);
      if (value) { if (/[^\x20-\x7e]/.test(value)) throw protocolError(); fields.push(name + ': ' + value); }
    }
    const outgoing = new TextEncoder().encode(fields.join('\r\n') + '\r\n\r\n');
    let written = 0;
    while (written < outgoing.length) {
      const n = await abortable(connection.write(outgoing.subarray(written)), signal);
      if (!Number.isInteger(n) || n < 1) throw new TypeError('MOPS socket closed while sending request');
      written += n;
    }
    let accumulated = new Uint8Array(); let boundary = -1;
    while (boundary < 0) {
      const buffer = new Uint8Array(16384); const n = await abortable(connection.read(buffer), signal);
      if (n === null || n < 1) throw new TypeError('MOPS socket closed before response headers');
      const combined = new Uint8Array(accumulated.length + n); combined.set(accumulated); combined.set(buffer.subarray(0, n), accumulated.length); accumulated = combined;
      boundary = headerBoundary(accumulated);
      if ((boundary < 0 && accumulated.length > MAX_HEADER_BYTES) || boundary > MAX_HEADER_BYTES) throw protocolError();
    }
    const lines = new TextDecoder().decode(accumulated.subarray(0, boundary)).split('\r\n');
    const statusLine = lines.shift().match(/^HTTP\/1\.[01] ([2-5]\d\d)(?: |$)/);
    if (!statusLine) throw protocolError();
    const status = Number(statusLine[1]); const headers = new Headers();
    for (const line of lines) {
      const at = line.indexOf(':');
      if (at < 1 || !/^[\w!#$%&'*+.^|~-]+$/.test(line.slice(0, at))) throw protocolError();
      headers.append(line.slice(0, at), line.slice(at + 1).trim());
    }
    // Refusals and redirects are handled by the same upstream policy as fetch.
    // A 200 is rejected by readRange without downloading its complete body.
    if (status !== 206) return new Response(null, { status, headers });
    const rawLength = headers.get('content-length') || '';
    if (!/^\d+$/.test(rawLength) || Number(rawLength) !== expected || headers.has('transfer-encoding')) throw protocolError();
    const body = new Uint8Array(expected); const initial = accumulated.subarray(boundary + 4);
    if (initial.length > expected) throw protocolError();
    body.set(initial); let received = initial.length;
    while (received < expected) {
      const buffer = new Uint8Array(Math.min(16384, expected - received)); const n = await abortable(connection.read(buffer), signal);
      if (n === null || n < 1) throw new TypeError('MOPS socket closed before the complete range');
      body.set(buffer.subarray(0, n), received); received += n;
    }
    return new Response(body, { status, headers });
  } finally { signal.removeEventListener('abort', stop); close(connection); }
}
