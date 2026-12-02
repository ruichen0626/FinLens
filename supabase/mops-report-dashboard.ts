// supabase/functions/_shared/mops.mjs
var MOPS_SOURCE = "https://mopsov.twse.com.tw/mops/web/t57sb01_q1";
var MOPS_DOCUMENTS = "https://doc.twse.com.tw/server-java/t57sb01";
var MAX_REPORT_BYTES = 25 * 1024 * 1024;
var cache = /* @__PURE__ */ new Map();
var MopsError = class extends Error {
  constructor(message, status = 502, code = "MOPS_UNAVAILABLE") {
    super(message);
    this.status = status;
    this.code = code;
  }
};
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
  url.search = new URLSearchParams({ step: "1", colorchg: "1", co_id: query.company, year: String(query.rocYear), seamon: "", mtype: "A" });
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
    if (!parts || Number(parts[1]) !== query.year || Number(parts[2]) !== query.quarter || parts[3] !== query.company || !/合併財報|合併財務報告/.test(description) || /英文|英語|English/i.test(description) || seen.has(filename)) continue;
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
async function readLimited(response, limit) {
  if (Number(response.headers.get("content-length")) > limit) {
    await response.body?.cancel();
    throw new MopsError("檔案超過允許大小，請改用較小的財報文件。", 413, "REPORT_TOO_LARGE");
  }
  const reader = response.body?.getReader();
  if (!reader) throw new MopsError("觀測站回傳空白內容。");
  const chunks = [];
  let total = 0;
  try {
    for (; ; ) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) {
        await reader.cancel();
        throw new MopsError("回傳內容超過允許大小，請改用上傳檔案。", 413, "REPORT_TOO_LARGE");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}
async function officialFetch(url, fetcher, signal) {
  const target = new URL(url);
  if (target.origin !== "https://doc.twse.com.tw" || !(target.pathname === "/server-java/t57sb01" || /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(target.pathname))) throw new MopsError("觀測站回傳不支援的下載網址。");
  const response = await fetcher(target.href, { redirect: "error", signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(45e3)]) : AbortSignal.timeout(45e3), headers: { "User-Agent": "FinLens/1.0 (+https://github.com/ruichen0626/FinLens)", Accept: "text/html,application/pdf" } });
  if (!response.ok) {
    await response.body?.cancel();
    throw new MopsError(`觀測站暫時無法提供檔案（${response.status}），請稍後重試。`);
  }
  return response;
}
async function officialHTML(url, fetcher, signal) {
  const response = await officialFetch(url, fetcher, signal);
  return new TextDecoder(/big5/i.test(response.headers.get("content-type") || "") ? "big5" : "utf-8").decode(await readLimited(response, 2 * 1024 * 1024));
}
async function getMopsReports(query, { fetcher = fetch, signal, useCache = true } = {}) {
  const key = `${query.company}:${query.year}:${query.type}`;
  const cached = useCache && cache.get(key);
  if (cached && cached.expires > Date.now()) return cached.reports;
  const html = await officialHTML(mopsQueryURL(query), fetcher, signal);
  const reports = parseMopsReports(html, query);
  if (!reports.length && !/查無|尚無|無此|查詢無資料|電子資料查詢作業/.test(text(html))) throw new MopsError("觀測站目前無法查詢，請稍後重試。");
  if (useCache && reports.length) {
    if (cache.size >= 100) cache.delete(cache.keys().next().value);
    cache.set(key, { reports, expires: Date.now() + 10 * 6e4 });
  }
  return reports;
}
async function getMopsPDF(query, { fetcher = fetch, signal, filename, useCache = true } = {}) {
  const reports = await getMopsReports(query, { fetcher, signal, useCache });
  const report = filename ? reports.find((item) => item.filename === filename) : reports[0];
  if (!report) throw new MopsError(`尚未找到 ${query.company} 的 ${query.year} 年中文年度合併財報，該年度可能尚未申報。`, 404, "REPORT_NOT_FOUND");
  if (report.bytes > MAX_REPORT_BYTES) throw new MopsError("財報檔案超過 25 MB，請改用較小的文件。", 413, "REPORT_TOO_LARGE");
  const html = await officialHTML(report.sourceUrl, fetcher, signal);
  let downloadURL;
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const url = new URL(match[1].replaceAll("&amp;", "&"), MOPS_DOCUMENTS);
    const stem = report.filename.slice(0, -4);
    if (url.origin === "https://doc.twse.com.tw" && url.pathname.startsWith(`/pdf/${stem}_`) && /^\/pdf\/[a-zA-Z0-9_.-]+\.pdf$/.test(url.pathname)) {
      downloadURL = url.href;
      break;
    }
  }
  if (!downloadURL) throw new MopsError("觀測站尚未提供有效的 PDF 下載連結，請稍後重試。");
  const response = await officialFetch(downloadURL, fetcher, signal);
  const bytes = await readLimited(response, MAX_REPORT_BYTES);
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== "%PDF-") throw new MopsError("觀測站回傳的內容不是 PDF，請稍後重試。");
  return { report, bytes };
}
function createMopsHandler({ fetcher = fetch, allowedOrigins = ["https://ruichen0626.github.io"], useCache = true } = {}) {
  const visitors = /* @__PURE__ */ new Map();
  return async (request) => {
    const origin = request.headers.get("origin");
    const allowed = !origin || allowedOrigins.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const headers = { "Cache-Control": "no-store", Vary: "Origin", "Access-Control-Allow-Methods": "GET, OPTIONS", "Access-Control-Allow-Headers": "apikey, authorization, content-type, x-client-info", "Access-Control-Expose-Headers": "X-Finlens-Filename, X-Finlens-Source, X-Finlens-Uploaded-At", ...allowed && origin ? { "Access-Control-Allow-Origin": origin } : {} };
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...headers, "Content-Type": "application/json; charset=utf-8" } });
    if (!allowed) return json({ error: "此來源無法讀取財報。", code: "ORIGIN_NOT_ALLOWED" }, 403);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
    if (request.method !== "GET") return json({ error: "請使用 GET 查詢財報。", code: "METHOD_NOT_ALLOWED" }, 405);
    const url = new URL(request.url);
    if (url.searchParams.get("action") === "health") return json({ ok: true, service: "finlens-mops-report", version: 1 });
    try {
      const query = validateMopsQuery(url.searchParams);
      const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
      const visit = visitors.get(ip);
      const now = Date.now();
      if (visit && visit.reset > now && visit.count >= 12) throw new MopsError("查詢次數較多，請稍候一分鐘再試。", 429, "RATE_LIMITED");
      if (visitors.size >= 1e3) visitors.delete(visitors.keys().next().value);
      visitors.set(ip, !visit || visit.reset <= now ? { reset: now + 6e4, count: 1 } : { ...visit, count: visit.count + 1 });
      const action = url.searchParams.get("action") || "file";
      if (action === "list") return json({ company: query.company, year: query.year, type: query.type, source: MOPS_SOURCE, reports: await getMopsReports(query, { fetcher, signal: request.signal, useCache }) });
      if (action !== "file") throw new MopsError("不支援的財報查詢方式。", 400, "INVALID_QUERY");
      const { report, bytes } = await getMopsPDF(query, { fetcher, signal: request.signal, filename: url.searchParams.get("filename") || void 0, useCache });
      return new Response(bytes, { headers: { ...headers, "Content-Type": "application/pdf", "Content-Length": String(bytes.byteLength), "Content-Disposition": `inline; filename="${report.filename}"`, "X-Finlens-Filename": report.filename, "X-Finlens-Source": report.sourceUrl, "X-Finlens-Uploaded-At": report.uploadedAt } });
    } catch (error) {
      if (error instanceof MopsError) return json({ error: error.message, code: error.code }, error.status);
      return json({ error: "觀測站連線暫時失敗或逾時，請稍後重試。", code: "MOPS_UNAVAILABLE" }, 502);
    }
  };
}

// supabase/functions/mops-report/index.ts
Deno.serve(createMopsHandler());
