// supabase/functions/_shared/mops-range-transport.mjs
var MAX_HEADER_BYTES = 32768;
var MAX_PART_BYTES = 65536;
var protocolError = () => Object.assign(new Error("Unexpected MOPS range transport response"), { code: "MOPS_RANGE_PROTOCOL" });
function abortable(promise, signal) {
  const work = Promise.resolve(promise);
  if (signal.aborted) {
    work.catch(() => {
    });
    return Promise.reject(signal.reason);
  }
  return new Promise((resolve, reject) => {
    const stop = () => {
      signal.removeEventListener("abort", stop);
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
    work.then((value) => {
      signal.removeEventListener("abort", stop);
      resolve(value);
    }, (error) => {
      signal.removeEventListener("abort", stop);
      reject(error);
    });
  });
}
function headerBoundary(bytes) {
  for (let i = 0; i + 3 < bytes.length; i++) if (bytes[i] === 13 && bytes[i + 1] === 10 && bytes[i + 2] === 13 && bytes[i + 3] === 10) return i;
  return -1;
}
async function fetchRangePreservingCase(input, init, { connectTls = globalThis.Deno?.connectTls } = {}) {
  const url = new URL(input);
  const requestHeaders = new Headers(init.headers);
  const range = requestHeaders.get("range") || "";
  const parts = range.match(/^bytes=(\d{1,8})-(\d{1,8})$/);
  const expected = parts ? Number(parts[2]) - Number(parts[1]) + 1 : 0;
  if (url.origin !== "https://doc.twse.com.tw" || url.username || url.password || url.search || url.hash || !/^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(url.pathname) || expected < 1 || expected > MAX_PART_BYTES || typeof connectTls !== "function") throw protocolError();
  const signal = init.signal || new AbortController().signal;
  const close = (connection2) => {
    try {
      connection2?.close();
    } catch {
    }
  };
  const connection = await abortable(Promise.resolve().then(() => connectTls({ hostname: "doc.twse.com.tw", port: 443, alpnProtocols: ["http/1.1"] })).then((value) => {
    if (signal.aborted) {
      close(value);
      throw signal.reason;
    }
    return value;
  }), signal);
  const stop = () => close(connection);
  signal.addEventListener("abort", stop, { once: true });
  try {
    const fields = [
      "GET " + url.pathname + " HTTP/1.1",
      "Host: doc.twse.com.tw",
      "Range: " + range,
      "Accept: application/pdf",
      "Accept-Encoding: identity",
      "User-Agent: FinLens/1.0 (+https://github.com/ruichen0626/FinLens)",
      "Connection: close"
    ];
    for (const name of ["Referer", "If-Range"]) {
      const value = requestHeaders.get(name);
      if (value) {
        if (/[^\x20-\x7e]/.test(value)) throw protocolError();
        fields.push(name + ": " + value);
      }
    }
    const outgoing = new TextEncoder().encode(fields.join("\r\n") + "\r\n\r\n");
    let written = 0;
    while (written < outgoing.length) {
      const n = await abortable(connection.write(outgoing.subarray(written)), signal);
      if (!Number.isInteger(n) || n < 1) throw new TypeError("MOPS socket closed while sending request");
      written += n;
    }
    let accumulated = new Uint8Array();
    let boundary = -1;
    while (boundary < 0) {
      const buffer = new Uint8Array(16384);
      const n = await abortable(connection.read(buffer), signal);
      if (n === null || n < 1) throw new TypeError("MOPS socket closed before response headers");
      const combined = new Uint8Array(accumulated.length + n);
      combined.set(accumulated);
      combined.set(buffer.subarray(0, n), accumulated.length);
      accumulated = combined;
      boundary = headerBoundary(accumulated);
      if (boundary < 0 && accumulated.length > MAX_HEADER_BYTES || boundary > MAX_HEADER_BYTES) throw protocolError();
    }
    const lines = new TextDecoder().decode(accumulated.subarray(0, boundary)).split("\r\n");
    const statusLine = lines.shift().match(/^HTTP\/1\.[01] ([2-5]\d\d)(?: |$)/);
    if (!statusLine) throw protocolError();
    const status = Number(statusLine[1]);
    const headers = new Headers();
    for (const line of lines) {
      const at = line.indexOf(":");
      if (at < 1 || !/^[\w!#$%&'*+.^|~-]+$/.test(line.slice(0, at))) throw protocolError();
      headers.append(line.slice(0, at), line.slice(at + 1).trim());
    }
    if (status !== 206) return new Response(null, { status, headers });
    const rawLength = headers.get("content-length") || "";
    if (!/^\d+$/.test(rawLength) || Number(rawLength) !== expected || headers.has("transfer-encoding")) throw protocolError();
    const body = new Uint8Array(expected);
    const initial = accumulated.subarray(boundary + 4);
    if (initial.length > expected) throw protocolError();
    body.set(initial);
    let received = initial.length;
    while (received < expected) {
      const buffer = new Uint8Array(Math.min(16384, expected - received));
      const n = await abortable(connection.read(buffer), signal);
      if (n === null || n < 1) throw new TypeError("MOPS socket closed before the complete range");
      body.set(buffer.subarray(0, n), received);
      received += n;
    }
    return new Response(body, { status, headers });
  } finally {
    signal.removeEventListener("abort", stop);
    close(connection);
  }
}

// supabase/functions/_shared/mops.mjs
var MOPS_SOURCE = "https://mopsov.twse.com.tw/mops/web/t57sb01_q1";
var MOPS_DOCUMENTS = "https://doc.twse.com.tw/server-java/t57sb01";
var MAX_REPORT_BYTES = 25 * 1024 * 1024;
var MOPS_PART_BYTES = 64 * 1024;
var MOPS_VERSION = 3;
var MOPS_REVISION = 2;
var cache = /* @__PURE__ */ new Map();
var pdfCache = /* @__PURE__ */ new Map();
var pdfCacheBytes = 0;
var MOPS_FETCH_POLICY = Object.freeze({ totalMs: 11e4, timeouts: { list: 12e3, prepare: 2e4, download: 6e4 }, maxAttempts: 2, retryDelayMs: 800 });
var stageLabels = { list: "查詢財報清單", prepare: "取得 PDF 下載連結", download: "下載 PDF" };
var MopsError = class extends Error {
  constructor(message, status = 502, code = "MOPS_UNAVAILABLE", details = {}) {
    super(message);
    this.status = status;
    this.code = code;
    Object.assign(this, details);
  }
};
async function fetchMopsSource(url, init) {
  if (typeof globalThis.Deno?.connectTls !== "function" || !init.headers?.Range) return fetch(url, init);
  try {
    return await fetchRangePreservingCase(url, init);
  } catch (error) {
    if (error.code === "MOPS_RANGE_PROTOCOL") throw new MopsError("觀測站分段傳輸格式異常，請重新取得財報。", 502, error.code, { retryable: false });
    throw error;
  }
}
var text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/gi, " ").replace(/&amp;/gi, "&").replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/\s+/g, " ").trim();
function validateMopsQuery(params) {
  const company = params.get("company") || "";
  const rawYear = params.get("year") || "";
  const type = params.get("type") || "annual";
  const year = Number(rawYear);
  const currentYear = Number((/* @__PURE__ */ new Date()).toLocaleDateString("en-CA", { timeZone: "Asia/Taipei", year: "numeric" }));
  if (!/^\d{4,6}$/.test(company) || !/^\d{4}$/.test(rawYear) || year < 2e3 || year > currentYear || !["annual", "q4"].includes(type)) throw new MopsError("請選擇有效的公司、西元財報年度與文件類型。", 400, "INVALID_QUERY");
  return { company, year, rocYear: year - 1911, type, quarter: 4 };
}
function mopsQueryURL(query) {
  const url = new URL(MOPS_DOCUMENTS);
  url.search = new URLSearchParams({ step: "1", colorchg: "1", co_id: query.company, year: String(query.rocYear), seamon: "", mtype: "A", check2858: "Y" });
  return url.href;
}
function mopsDocumentURL(company, filename) {
  const url = new URL(MOPS_DOCUMENTS);
  url.search = new URLSearchParams({ step: "9", kind: "A", co_id: company, filename });
  return url.href;
}
function parseMopsReports(html, query) {
  const reports = [];
  const seen = /* @__PURE__ */ new Set();
  for (const row of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const call = row[1].match(/readfile2?\(\s*["']A["']\s*,\s*["'](\d{4,6})["']\s*,\s*["']([a-zA-Z0-9_.-]+\.pdf)["']\s*\)/i);
    if (!call || call[1] !== query.company) continue;
    const filename = call[2];
    const parts = filename.match(/^(\d{4})(0[1-4])_(\d{4,6})_([A-Z0-9]+)\.pdf$/i);
    const description = text(row[1]);
    if (!parts || Number(parts[1]) !== query.year || Number(parts[2]) !== query.quarter || parts[3] !== query.company || !/合併(?:財報|財務(?:報告|報表)|報表)/.test(description) || /英文|英語|English/i.test(description) || seen.has(filename)) continue;
    const cells = [...row[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) => text(cell[1]));
    const fileCell = cells.findIndex((cell) => cell.includes(filename));
    const size = fileCell >= 0 ? Number(cells[fileCell + 1]?.replaceAll(",", "")) : 0;
    const date = description.match(/(\d{2,3})\/(\d{2})\/(\d{2})\s+(\d{2}:\d{2}:\d{2})/);
    const time = date ? /* @__PURE__ */ new Date(`${Number(date[1]) + 1911}-${date[2]}-${date[3]}T${date[4]}+08:00`) : null;
    const uploadedAt = time && Number.isFinite(+time) ? time.toISOString() : "";
    seen.add(filename);
    reports.push({ filename, company: query.company, year: query.year, type: query.type, quarter: query.quarter, bytes: Number.isSafeInteger(size) && size > 0 ? size : null, uploadedAt, sourceUrl: mopsDocumentURL(query.company, filename) });
  }
  return reports.sort((a, b) => b.uploadedAt.localeCompare(a.uploadedAt) || a.filename.localeCompare(b.filename));
}
function aborted(signal) {
  return signal.reason instanceof Error ? signal.reason : new DOMException("Operation cancelled", "AbortError");
}
function withAbort(promise, signal) {
  const work = Promise.resolve(promise);
  if (signal.aborted) {
    work.catch(() => {
    });
    return Promise.reject(aborted(signal));
  }
  return new Promise((resolve, reject) => {
    const stop = () => {
      signal.removeEventListener("abort", stop);
      reject(aborted(signal));
    };
    signal.addEventListener("abort", stop, { once: true });
    work.then((value) => {
      signal.removeEventListener("abort", stop);
      resolve(value);
    }, (error) => {
      signal.removeEventListener("abort", stop);
      reject(error);
    });
  });
}
async function delay(ms, signal) {
  let timer;
  try {
    await withAbort(new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }), signal);
  } finally {
    clearTimeout(timer);
  }
}
async function withOperation(options, operation) {
  if (options.context) return operation(options.context);
  const policy = { ...MOPS_FETCH_POLICY, ...options.policy, timeouts: { ...MOPS_FETCH_POLICY.timeouts, ...options.policy?.timeouts } };
  policy.maxAttempts = Math.min(2, Math.max(1, policy.maxAttempts));
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(new DOMException("Total timeout", "TimeoutError")), policy.totalMs);
  const context = { policy, signal: options.signal ? AbortSignal.any([options.signal, deadline.signal]) : deadline.signal, externalSignal: options.signal, deadlineSignal: deadline.signal, logger: options.logger || console };
  try {
    return await operation(context);
  } finally {
    clearTimeout(timer);
  }
}
function stageError(error, stage, context, attemptSignal, attempts) {
  const label = stageLabels[stage];
  if (context.externalSignal?.aborted) return new MopsError("已取消取得財報。", 499, "MOPS_CANCELLED", { stage, attempts, retryable: false });
  if (context.deadlineSignal.aborted) return new MopsError("取得財報已達等待上限，請稍後重試，或從觀測站下載後上傳分析。", 504, "MOPS_TOTAL_TIMEOUT", { stage, attempts, retryable: true });
  if (attemptSignal.aborted) return new MopsError(label + "逾時，請稍後重試，或從觀測站下載後上傳分析。", 504, "MOPS_" + stage.toUpperCase() + "_TIMEOUT", { stage, attempts, retryable: true });
  if (error instanceof MopsError) {
    error.stage ||= stage;
    error.attempts = attempts;
    error.retryable ??= false;
    return error;
  }
  return new MopsError(label + "時連線中斷，請稍後重試，或從觀測站下載後上傳分析。", 502, "MOPS_" + stage.toUpperCase() + "_CONNECTION", { stage, attempts, retryable: true, causeCode: error.cause?.code || error.code });
}
async function atStage(stage, context, operation) {
  for (let attempt = 1; attempt <= context.policy.maxAttempts; attempt++) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException("Stage timeout", "TimeoutError")), context.policy.timeouts[stage]);
    const signal = AbortSignal.any([context.signal, timeout.signal]);
    try {
      return await withAbort(Promise.resolve().then(() => operation(signal)), signal);
    } catch (error) {
      const failure = stageError(error, stage, context, signal, attempt);
      if (!failure.retryable || context.signal.aborted || attempt >= context.policy.maxAttempts) throw failure;
      context.logger.warn?.(JSON.stringify({ event: "mops_retry", stage, attempt, code: failure.code, upstreamStatus: failure.upstreamStatus }));
    } finally {
      clearTimeout(timer);
      timeout.abort();
    }
    try {
      await delay(context.policy.retryDelayMs * attempt, context.signal);
    } catch (error) {
      throw stageError(error, stage, context, context.signal, attempt);
    }
  }
}
function cancelBody(response) {
  response.body?.cancel().catch(() => {
  });
}
async function readLimited(response, limit, signal) {
  if (Number(response.headers.get("content-length")) > limit) {
    cancelBody(response);
    throw new MopsError("檔案超過允許大小，請改用較小的財報文件。", 413, "REPORT_TOO_LARGE");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new MopsError("觀測站回傳空白內容。", 502, "MOPS_EMPTY_RESPONSE", { retryable: true });
  const chunks = [];
  let total = 0;
  let complete = false;
  try {
    for (; ; ) {
      const { done, value } = await withAbort(reader.read(), signal);
      if (done) {
        complete = true;
        break;
      }
      total += value.byteLength;
      if (total > limit) throw new MopsError("回傳內容超過允許大小，請改用上傳檔案。", 413, "REPORT_TOO_LARGE");
      chunks.push(value);
    }
  } finally {
    if (complete) reader.releaseLock();
    else reader.cancel().catch(() => {
    }).finally(() => {
      try {
        reader.releaseLock();
      } catch {
      }
    });
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
function officialURL(value, filename) {
  let target;
  try {
    target = new URL(value);
  } catch {
    throw new MopsError("觀測站回傳不支援的下載網址。", 502, "MOPS_INVALID_LINK");
  }
  const isPage = target.pathname === "/server-java/t57sb01";
  const isPDF2 = /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(target.pathname) && (!filename || target.pathname.startsWith("/pdf/" + filename.slice(0, -4) + "_"));
  if (target.origin !== "https://doc.twse.com.tw" || target.username || target.password || !isPage && !isPDF2) throw new MopsError("觀測站回傳不支援的下載網址。", 502, "MOPS_INVALID_LINK");
  return target;
}
async function officialResponse(url, { fetcher, signal, filename, stage, headers = {} }) {
  let target = officialURL(url, filename);
  for (let redirects = 0; redirects <= 2; redirects++) {
    const response = await withAbort(Promise.resolve().then(() => fetcher(target.href, { redirect: "manual", signal, headers: { "User-Agent": "FinLens/1.0 (+https://github.com/ruichen0626/FinLens)", Accept: "text/html,application/pdf", ...headers } })).then((response2) => {
      if (signal.aborted) {
        cancelBody(response2);
        throw aborted(signal);
      }
      return response2;
    }), signal);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      cancelBody(response);
      if (!location || redirects === 2) throw new MopsError("觀測站下載連結轉址異常，請稍後重試。", 502, "MOPS_INVALID_LINK");
      target = officialURL(new URL(location, target).href, filename);
      continue;
    }
    if (!response.ok) {
      cancelBody(response);
      const retryable = [408, 500, 502, 503, 504].includes(response.status);
      throw new MopsError(stageLabels[stage] + "時觀測站回應異常（" + response.status + "），請稍後再試。", response.status === 429 ? 429 : 502, "MOPS_UPSTREAM_HTTP", { upstreamStatus: response.status, retryable });
    }
    return response;
  }
}
async function officialBytes(url, options) {
  const response = await officialResponse(url, options);
  return { bytes: await readLimited(response, options.limit, options.signal), contentType: response.headers.get("content-type") || "" };
}
var decodeHTML = (result) => new TextDecoder(/big5/i.test(result.contentType) ? "big5" : "utf-8").decode(result.bytes);
var isPDF = (bytes) => new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-";
function cachedPDF(key) {
  const cached = pdfCache.get(key);
  if (!cached) return null;
  pdfCache.delete(key);
  if (cached.expires <= Date.now()) {
    pdfCacheBytes -= cached.bytes.byteLength;
    return null;
  }
  pdfCache.set(key, cached);
  return cached.bytes;
}
function rememberPDF(key, bytes) {
  const previous = pdfCache.get(key);
  if (previous) {
    pdfCacheBytes -= previous.bytes.byteLength;
    pdfCache.delete(key);
  }
  while (pdfCache.size && (pdfCache.size >= 2 || pdfCacheBytes + bytes.byteLength > 32 * 1024 * 1024)) {
    const oldest = pdfCache.keys().next().value;
    pdfCacheBytes -= pdfCache.get(oldest).bytes.byteLength;
    pdfCache.delete(oldest);
  }
  pdfCache.set(key, { bytes, expires: Date.now() + 5 * 6e4 });
  pdfCacheBytes += bytes.byteLength;
}
async function getMopsReports(query, options = {}) {
  return withOperation(options, async (context) => {
    const { fetcher = fetchMopsSource, useCache = true } = options;
    const key = [query.company, query.year, query.type].join(":");
    const cached = useCache && cache.get(key);
    if (cached && cached.expires > Date.now()) return cached.reports;
    const reports = await atStage("list", context, async (signal) => {
      const html = decodeHTML(await officialBytes(mopsQueryURL(query), { fetcher, signal, limit: 2 * 1024 * 1024, stage: "list" }));
      const reports2 = parseMopsReports(html, query);
      if (!reports2.length && !/查無|尚無|無此|查詢無資料|電子資料查詢作業/.test(text(html))) throw new MopsError("觀測站目前無法查詢財報清單，請稍後重試。", 502, "MOPS_LIST_INVALID", { retryable: true });
      return reports2;
    });
    if (useCache && reports.length) {
      if (cache.size >= 100) cache.delete(cache.keys().next().value);
      cache.set(key, { reports, expires: Date.now() + 10 * 6e4 });
    }
    return reports;
  });
}
async function getMopsPDF(query, options = {}) {
  return withOperation(options, async (context) => {
    const { fetcher = fetchMopsSource, filename, useCache = true } = options;
    const reports = await getMopsReports(query, { ...options, context });
    const report = filename ? reports.find((item) => item.filename === filename) : reports[0];
    if (!report) throw new MopsError("尚未找到 " + query.company + " 的 " + query.year + " 年中文年度合併財報，該年度可能尚未申報。", 404, "REPORT_NOT_FOUND");
    if (report.bytes > MAX_REPORT_BYTES) throw new MopsError("財報檔案超過 25 MB，請改用較小的文件。", 413, "REPORT_TOO_LARGE");
    const key = [query.company, query.year, report.filename, report.uploadedAt, report.bytes].join(":");
    const cached = useCache && cachedPDF(key);
    if (cached) return { report, bytes: cached, cacheHit: true };
    const prepared = await atStage("prepare", context, async (signal) => {
      const result = await officialBytes(report.sourceUrl, { fetcher, signal, limit: MAX_REPORT_BYTES, filename: report.filename, stage: "prepare" });
      if (isPDF(result.bytes)) return { bytes: result.bytes };
      const html = decodeHTML(result);
      for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
        let url;
        try {
          url = new URL(match[1].replaceAll("&amp;", "&"), MOPS_DOCUMENTS);
        } catch {
          continue;
        }
        if (url.origin === "https://doc.twse.com.tw" && url.pathname.startsWith("/pdf/" + report.filename.slice(0, -4) + "_") && /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(url.pathname)) return { url: url.href };
      }
      throw new MopsError("觀測站尚未提供有效的 PDF 下載連結，請稍後重試。", 502, "MOPS_PREPARE_INVALID", { retryable: true });
    });
    const bytes = prepared.bytes || await atStage("download", context, async (signal) => {
      const result = await officialBytes(prepared.url, { fetcher, signal, limit: MAX_REPORT_BYTES, filename: report.filename, stage: "download" });
      if (!isPDF(result.bytes)) throw new MopsError("觀測站回傳的內容不是 PDF，請稍後重試。", 502, "MOPS_DOWNLOAD_INVALID", { retryable: true });
      return result.bytes;
    });
    if (useCache) rememberPDF(key, bytes);
    return { report, bytes, cacheHit: false };
  });
}
async function selectedReport(query, options, context, filename) {
  const reports = await getMopsReports(query, { ...options, context });
  const report = filename ? reports.find((item) => item.filename === filename) : reports[0];
  if (!report) throw new MopsError("尚未找到 " + query.company + " 的 " + query.year + " 年中文年度合併財報，該年度可能尚未申報。", 404, "REPORT_NOT_FOUND");
  if (report.bytes > MAX_REPORT_BYTES) throw new MopsError("財報檔案超過 25 MB，請改用較小的文件。", 413, "REPORT_TOO_LARGE");
  return report;
}
function invalidRange() {
  return new MopsError("財報分段資料不完整或版本已變更，請重新取得財報。", 502, "MOPS_RANGE_INVALID");
}
async function readRange(url, report, start, end, expected, options, signal) {
  const validator = expected?.etag && !expected.etag.startsWith("W/") ? expected.etag : expected?.lastModified;
  const response = await officialResponse(url, { fetcher: options.fetcher || fetchMopsSource, signal, filename: report.filename, stage: "download", headers: {
    Range: `bytes=${start}-${end}`,
    "Accept-Encoding": "identity",
    Connection: "close",
    Referer: report.sourceUrl,
    ...validator ? { "If-Range": validator } : {}
  } });
  const range = response.headers.get("content-range")?.match(/^bytes (\d+)-(\d+)\/(\d+)$/);
  const total = Number(range?.[3]);
  const encoding = response.headers.get("content-encoding");
  const etag = response.headers.get("etag") || "";
  const lastModified = response.headers.get("last-modified") || "";
  if (response.status !== 206 || !range || Number(range[1]) !== start || Number(range[2]) !== end || !Number.isSafeInteger(total) || total <= end || total > MAX_REPORT_BYTES || report.bytes && report.bytes !== total || encoding && encoding !== "identity" || !response.headers.get("content-type")?.includes("application/pdf") || expected && (total !== expected.total || etag !== expected.etag || lastModified !== expected.lastModified)) {
    cancelBody(response);
    throw invalidRange();
  }
  const bytes = await readLimited(response, end - start + 1, signal);
  if (bytes.byteLength !== end - start + 1) throw new MopsError("財報分段未下載完整，請重試。", 502, "MOPS_PART_INCOMPLETE", { retryable: true });
  if (start === 0 && !isPDF(bytes)) throw invalidRange();
  return { bytes, total, etag, lastModified };
}
async function getMopsManifest(query, options = {}) {
  return withOperation(options, async (context) => {
    const report = await selectedReport(query, options, context);
    const path = await atStage("prepare", context, async (signal) => {
      const result = await officialBytes(report.sourceUrl, { fetcher: options.fetcher || fetchMopsSource, signal, limit: 2 * 1024 * 1024, filename: report.filename, stage: "prepare" });
      for (const match of decodeHTML(result).matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
        let target;
        try {
          target = officialURL(new URL(match[1].replaceAll("&amp;", "&"), MOPS_DOCUMENTS).href, report.filename);
        } catch {
          continue;
        }
        if (target.pathname.startsWith("/pdf/")) return target.pathname;
      }
      throw new MopsError("觀測站尚未提供有效的 PDF 下載連結，請稍後重試。", 502, "MOPS_PREPARE_INVALID", { retryable: true });
    });
    const probe = await atStage("download", context, (signal) => readRange(new URL(path, MOPS_DOCUMENTS), report, 0, 4, null, options, signal));
    return { kind: "mops-pdf-parts", version: MOPS_VERSION, report, path, total: probe.total, etag: probe.etag, lastModified: probe.lastModified, partBytes: MOPS_PART_BYTES };
  });
}
async function getMopsPart(query, params, options = {}) {
  const policy = { ...options.policy, totalMs: Math.min(options.policy?.totalMs || 5e4, 5e4), maxAttempts: 1, timeouts: { ...options.policy?.timeouts, download: Math.min(options.policy?.timeouts?.download || 2e4, 2e4) } };
  return withOperation({ ...options, policy }, async (context) => {
    const filename = params.get("filename") || "";
    const path = params.get("path") || "";
    const raw = ["start", "end", "total"].map((key) => params.get(key) || "");
    const [start, end, total] = raw.map(Number);
    const etag = params.get("etag") || "";
    const lastModified = params.get("lastModified") || "";
    const uploadedAt = params.get("uploadedAt") || "";
    if (!raw.every((value) => /^\d{1,8}$/.test(value)) || start < 0 || end < start || end >= total || total > MAX_REPORT_BYTES || end - start + 1 > MOPS_PART_BYTES || start % MOPS_PART_BYTES !== 0 || end !== Math.min(start + MOPS_PART_BYTES, total) - 1 || etag.length > 256 || lastModified.length > 128 || /[\r\n]/.test(etag + lastModified) || !new RegExp("^" + query.year + "04_" + query.company + "_[A-Z0-9]+\\.pdf$", "i").test(filename) || !/^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(path)) throw new MopsError("財報分段參數不正確。", 400, "INVALID_QUERY");
    const target = officialURL(new URL(path, MOPS_DOCUMENTS).href, filename);
    const report = await selectedReport(query, options, context, filename);
    if (report.uploadedAt !== uploadedAt || report.bytes && report.bytes !== total) throw invalidRange();
    const part = await atStage("download", context, (signal) => readRange(target, report, start, end, { total, etag, lastModified }, options, signal));
    return { ...part, report, start, end };
  });
}
function createMopsHandler({ fetcher = fetchMopsSource, allowedOrigins = ["https://ruichen0626.github.io"], useCache = true, policy, logger = console } = {}) {
  const visitors = /* @__PURE__ */ new Map();
  return async (request) => {
    const origin = request.headers.get("origin");
    const allowed = !origin || allowedOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const requestId = crypto.randomUUID();
    const headers = { "Cache-Control": "no-store", Vary: "Origin", "X-Finlens-Request-Id": requestId, "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info", "Access-Control-Expose-Headers": "X-Finlens-Filename, X-Finlens-Source, X-Finlens-Uploaded-At, X-Finlens-Cache, X-Finlens-Request-Id, Content-Range, ETag, Last-Modified", ...allowed && origin ? { "Access-Control-Allow-Origin": origin } : {} };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });
    if (!allowed) return json({ error: "此來源無法讀取財報。", code: "ORIGIN_NOT_ALLOWED", version: MOPS_VERSION }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET") return json({ error: "請使用 GET 查詢財報。", code: "METHOD_NOT_ALLOWED", version: MOPS_VERSION }, 405);
    const url = new URL(request.url);
    if (url.searchParams.get("action") === "health") return json({ ok: true, service: "finlens-mops-report", version: MOPS_VERSION, revision: MOPS_REVISION, partBytes: MOPS_PART_BYTES, rangeTransport: typeof globalThis.Deno?.connectTls === "function" ? "http1-preserve-case" : "fetch" });
    let query;
    try {
      query = validateMopsQuery(url.searchParams);
      const action = url.searchParams.get("action") || "file";
      const ip = (request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local") + (action === "part" ? ":parts" : ":reports");
      const visit = visitors.get(ip);
      const now = Date.now();
      if (visit && visit.reset > now && visit.count >= (action === "part" ? 240 : 12)) throw new MopsError("查詢次數較多，請稍候一分鐘再試。", 429, "RATE_LIMITED");
      if (visitors.size >= 1e3) visitors.delete(visitors.keys().next().value);
      visitors.set(ip, !visit || visit.reset <= now ? { reset: now + 6e4, count: 1 } : { ...visit, count: visit.count + 1 });
      const options = { fetcher, signal: request.signal, useCache, policy, logger };
      if (action === "list") return json({ company: query.company, year: query.year, type: query.type, source: MOPS_SOURCE, reports: await getMopsReports(query, options), version: MOPS_VERSION });
      if (action === "part") {
        const { bytes: bytes2, report: report2, start, end, total, etag, lastModified } = await getMopsPart(query, url.searchParams, options);
        return new Response(bytes2, { status: 206, headers: { ...headers, "Content-Type": "application/pdf", "Content-Length": String(bytes2.byteLength), "Content-Range": `bytes ${start}-${end}/${total}`, "X-Finlens-Filename": report2.filename, "X-Finlens-Uploaded-At": report2.uploadedAt, ...etag ? { ETag: etag } : {}, ...lastModified ? { "Last-Modified": lastModified } : {} } });
      }
      if (action !== "file") throw new MopsError("不支援的財報查詢方式。", 400, "INVALID_QUERY");
      if (url.searchParams.get("transfer") === "parts") return json(await getMopsManifest(query, options));
      const { report, bytes, cacheHit } = await getMopsPDF(query, { ...options, filename: url.searchParams.get("filename") || void 0 });
      return new Response(bytes, { headers: { ...headers, "Content-Type": "application/pdf", "Content-Length": String(bytes.byteLength), "Content-Disposition": 'inline; filename="' + report.filename + '"', "X-Finlens-Filename": report.filename, "X-Finlens-Source": report.sourceUrl, "X-Finlens-Uploaded-At": report.uploadedAt, "X-Finlens-Cache": cacheHit ? "hit" : "miss" } });
    } catch (error) {
      const failure = error instanceof MopsError ? error : new MopsError("取檔服務發生非預期錯誤，請稍後再試。", 500, "MOPS_INTERNAL_ERROR");
      if (failure.status >= 500) logger.warn?.(JSON.stringify({ event: "mops_failure", requestId, company: query?.company, year: query?.year, stage: failure.stage, code: failure.code, attempts: failure.attempts, upstreamStatus: failure.upstreamStatus, causeCode: failure.causeCode, error: error.name }));
      return json({ error: failure.message, code: failure.code, stage: failure.stage, attempts: failure.attempts || 0, retryable: failure.retryable || false, requestId, version: MOPS_VERSION }, failure.status);
    }
  };
}

// supabase/functions/mops-report/index.ts
Deno.serve(createMopsHandler());
