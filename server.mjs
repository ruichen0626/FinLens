import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, randomUUID, scrypt as deriveKey, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';
import { readFile, mkdir, stat } from 'node:fs/promises';
import { dirname, extname, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = dirname(fileURLToPath(import.meta.url));
const PUBLIC = resolve(ROOT, 'public');
const catalogue = JSON.parse(await readFile(resolve(PUBLIC, 'companies.json'), 'utf8'));
const companies = new Map(catalogue.companies.map(company => [company.code, company]));
const MODEL_VERSION = 'original-sgd-70-30-v1';
const scrypt = promisify(deriveKey);
const digest = value => createHash('sha256').update(value).digest('hex');
const DAYS = 7 * 24 * 60 * 60;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream', '.ttf': 'font/ttf', '.png': 'image/png', '.ico': 'image/x-icon' };
const defaultDatabasePath = () => process.env.FINLENS_DB || resolve(ROOT, 'data', 'finlens.sqlite');
const applicationIdentity = path => digest(`${ROOT}\0${path === ':memory:' ? path : resolve(path)}`);

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
function check(condition, message, status = 400) { if (!condition) throw new HttpError(status, message); }
async function readJSON(req) {
  check(req.headers['content-type']?.split(';')[0] === 'application/json', '請使用 JSON 格式。', 415);
  let bytes = 0; const chunks = [];
  for await (const chunk of req) {
    bytes += chunk.length;
    check(bytes <= 96 * 1024, '請求內容過大；原始文件不得傳到伺服器。', 413);
    chunks.push(chunk);
  }
  try {
    const result = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    check(result && typeof result === 'object' && !Array.isArray(result), 'JSON 格式不正確。');
    return result;
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'JSON 格式不正確。'); }
}
function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}
function cleanString(value, length = 100) { return typeof value === 'string' ? value.trim().slice(0, length) : ''; }

export async function createApplication({ databasePath = resolve(ROOT, 'data', 'finlens.sqlite') } = {}) {
  if (databasePath !== ':memory:') await mkdir(dirname(databasePath), { recursive: true });
  const db = new DatabaseSync(databasePath);
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
      password_hash TEXT NOT NULL, salt TEXT NOT NULL, default_year INTEGER NOT NULL DEFAULT 2025,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reports (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_code TEXT NOT NULL, report_year INTEGER NOT NULL, filename TEXT NOT NULL,
      document_hash TEXT NOT NULL, document_type TEXT NOT NULL,
      UNIQUE(user_id,company_code,report_year,document_hash,document_type)
    );
    CREATE TABLE IF NOT EXISTS analysis_runs (
      id TEXT PRIMARY KEY, report_id TEXT NOT NULL REFERENCES reports(id) ON DELETE CASCADE,
      model_version TEXT NOT NULL, decision_score REAL NOT NULL, decision_score_exact TEXT NOT NULL,
      classification TEXT NOT NULL CHECK(classification IN ('higher','lower')),
      characters INTEGER NOT NULL, analyzed_at TEXT NOT NULL, duration_ms INTEGER NOT NULL,
      features TEXT NOT NULL, matched_features INTEGER NOT NULL,
      CHECK((decision_score > 0 AND classification = 'higher') OR (decision_score <= 0 AND classification = 'lower')),
      UNIQUE(report_id,model_version)
    );
    CREATE TABLE IF NOT EXISTS watchlist (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      company_code TEXT NOT NULL, created_at TEXT NOT NULL, PRIMARY KEY(user_id,company_code)
    );
    CREATE INDEX IF NOT EXISTS reports_owner ON reports(user_id,company_code);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  `);
  // Preserve any accounts created in the early email-based preview while changing the login identifier.
  if (!db.prepare('PRAGMA table_info(users)').all().some(column => column.name === 'username')) {
    db.exec(`PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;
      CREATE TABLE users_next (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, email TEXT NOT NULL DEFAULT '', name TEXT NOT NULL,
        password_hash TEXT NOT NULL, salt TEXT NOT NULL, default_year INTEGER NOT NULL DEFAULT 2025, created_at TEXT NOT NULL
      );
      INSERT INTO users_next(id,username,email,name,password_hash,salt,default_year,created_at)
        SELECT id,'user_'||replace(id,'-',''),email,name,password_hash,salt,default_year,created_at FROM users;
      DROP TABLE users; ALTER TABLE users_next RENAME TO users;
      COMMIT; PRAGMA foreign_keys = ON;`);
  }
  const attempts = new Map();
  function rateLimit(req) {
    const key = req.socket.remoteAddress || 'local'; const now = Date.now();
    for (const [address, value] of attempts) if (value.until < now) attempts.delete(address);
    const entry = attempts.get(key) || { count: 0, until: now + 15 * 60_000 };
    entry.count++; attempts.set(key, entry);
    check(entry.count <= 30, '登入嘗試過多，請於 15 分鐘後再試。', 429);
  }
  function sessionToken(req) { return (req.headers.cookie || '').split(';').map(v => v.trim()).find(v => v.startsWith('finlens_session='))?.slice(16) || ''; }
  function currentUser(req, required = true) {
    const user = db.prepare('SELECT u.id,u.username,u.email,u.name,u.default_year FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token_hash=? AND s.expires_at>?').get(digest(sessionToken(req)), Date.now());
    if (!user && required) throw new HttpError(401, '請先登入，再保存或查看個人資料。');
    return user || null;
  }
  function issueSession(req, res, userId) {
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
    const old = sessionToken(req); if (old) db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(old));
    const token = randomBytes(32).toString('hex');
    db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(digest(token), userId, Date.now() + DAYS * 1000);
    res.setHeader('Set-Cookie', `finlens_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${DAYS}${process.env.COOKIE_SECURE === '1' || req.socket.encrypted ? '; Secure' : ''}`);
  }
  async function api(req, res, url) {
    const path = url.pathname;
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      check(!origin || new URL(origin).host === req.headers.host, '此來源不允許修改資料。', 403);
    }
    if (path === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true, app: 'finlens-standalone', instanceId: applicationIdentity(databasePath), database: 'sqlite', modelVersion: MODEL_VERSION, companyCount: companies.size });
    if (path === '/api/session' && req.method === 'GET') return send(res, 200, { user: currentUser(req, false) });
    if (path === '/api/register' && req.method === 'POST') {
      rateLimit(req);
      const body = await readJSON(req); const username = cleanString(body.username, 100).toLowerCase(); const name = username;
      check(/^[a-z0-9_.-]{3,40}$/.test(username), '帳號需為 3–40 個字元，可使用英文、數字、底線、句點與連字號。');
      check(typeof body.password === 'string' && body.password.length >= 8 && body.password.length <= 128, '密碼需為 8–128 個字元。');
      const salt = randomBytes(16).toString('hex'); const hash = await scrypt(body.password, salt, 64); const id = randomUUID();
      try { db.prepare('INSERT INTO users(id,username,email,name,password_hash,salt,created_at) VALUES(?,?,?,?,?,?,?)').run(id, username, '', name, hash.toString('hex'), salt, new Date().toISOString()); }
      catch (error) { if (error.errcode === 2067 || error.code?.includes('CONSTRAINT')) throw new HttpError(409, '這個帳號已被使用，請換一個帳號或直接登入。'); throw error; }
      issueSession(req, res, id);
      return send(res, 201, { user: { id, username, email: '', name, default_year: 2025 } });
    }
    if (path === '/api/login' && req.method === 'POST') {
      rateLimit(req); const body = await readJSON(req);
      check(typeof body.password === 'string' && body.password.length <= 128, '帳號或密碼不正確。', 401);
      const user = db.prepare('SELECT * FROM users WHERE username=?').get(cleanString(body.username, 100).toLowerCase());
      const test = await scrypt(body.password, user?.salt || 'finlens-dummy-salt', 64);
      check(user && timingSafeEqual(test, Buffer.from(user.password_hash, 'hex')), '帳號或密碼不正確。', 401);
      issueSession(req, res, user.id);
      return send(res, 200, { user: { id: user.id, username: user.username, email: user.email, name: user.name, default_year: user.default_year } });
    }
    if (path === '/api/logout' && req.method === 'POST') {
      await readJSON(req); db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(sessionToken(req)));
      res.setHeader('Set-Cookie', `finlens_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0${process.env.COOKIE_SECURE === '1' || req.socket.encrypted ? '; Secure' : ''}`);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/quote' && req.method === 'GET') {
      const company = companies.get(url.searchParams.get('code')); check(company, '找不到這間公司。', 404);
      const listed = company.market === '上市';
      const source = listed ? '臺灣證券交易所' : '證券櫃檯買賣中心';
      const sourceUrl = listed ? `https://www.twse.com.tw/exchangeReport/STOCK_DAY?response=json&stockNo=${company.code}` : 'https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes';
      const base = { source, url: sourceUrl, updatedAt: new Date().toISOString() };
      try {
        const response = await fetch(sourceUrl, { headers: { 'Accept': 'application/json', 'User-Agent': 'FinLens standalone financial research' }, signal: AbortSignal.timeout(8000) });
        check(response.ok, '行情來源暫時無法連線。'); const data = await response.json();
        let tradingDate, open, high, low, close;
        if (listed) {
          const row = data.data?.at(-1); check(data.stat === 'OK' && row, '交易所尚未提供最近行情。');
          const [y, m, d] = String(row[0]).split('/'); tradingDate = `${Number(y) + 1911}-${m}-${d}`;
          [open, high, low, close] = row.slice(3, 7);
        } else {
          const row = Array.isArray(data) && data.find(r => r.SecuritiesCompanyCode === company.code); check(row, '櫃買中心尚未提供這間公司的行情。');
          const d = String(row.Date); tradingDate = d.includes('/') ? d.split('/').map((p, i) => i === 0 ? String(Number(p) + 1911) : p).join('-') : `${Number(d.slice(0, 3)) + 1911}-${d.slice(3, 5)}-${d.slice(5, 7)}`;
          ({ Open: open, High: high, Low: low, Close: close } = row);
        }
        check([open, high, low, close].every(v => v && Number.isFinite(Number(String(v).replaceAll(',', '')))), '行情來源沒有完整價格。');
        return send(res, 200, { ...base, available: true, tradingDate, open, high, low, close });
      } catch { return send(res, 200, { ...base, available: false, reason: '目前無法取得交易所行情，可繼續進行財報分析。' }); }
    }
    const user = currentUser(req);
    if (path === '/api/library' && req.method === 'GET') {
      const reports = db.prepare('SELECT * FROM reports WHERE user_id=? ORDER BY rowid DESC').all(user.id).map(report => ({
        ...report, companies: companies.get(report.company_code),
        analysis_runs: db.prepare('SELECT * FROM analysis_runs WHERE report_id=? ORDER BY analyzed_at DESC').all(report.id).map(run => ({ ...run, features: JSON.parse(run.features) }))
      }));
      const watchlist = db.prepare('SELECT company_code,created_at FROM watchlist WHERE user_id=? ORDER BY created_at DESC').all(user.id).map(row => ({ ...row, companies: companies.get(row.company_code) }));
      return send(res, 200, { reports, watchlist });
    }
    if (path === '/api/reports' && req.method === 'POST') {
      const d = await readJSON(req);
      check(companies.has(d.company_code), '公司代碼不正確。');
      check(Number.isInteger(d.report_year) && d.report_year >= 1900 && d.report_year <= 2100, '財報年度不正確。');
      check(typeof d.filename === 'string' && d.filename.length > 0 && d.filename.length <= 500, '檔名不正確。');
      check(typeof d.document_hash === 'string' && /^[a-f0-9]{64}$/.test(d.document_hash), '文件指紋不正確。');
      check(['annual', 'q4'].includes(d.document_type) && d.model_version === MODEL_VERSION, '文件類型或模型版本不正確。');
      check(Number.isFinite(d.decision_score) && ((d.decision_score > 0) === (d.classification === 'higher')) && ['higher', 'lower'].includes(d.classification), '模型分數與分類不一致。');
      check(Number.isInteger(d.characters) && d.characters > 0 && d.characters <= 100_000_000, '分析字數不正確。');
      check(Number.isInteger(d.duration_ms) && d.duration_ms >= 0 && Number.isInteger(d.matched_features) && d.matched_features >= 0, '分析摘要不完整。');
      check(typeof d.analyzed_at === 'string' && Number.isFinite(Date.parse(d.analyzed_at)), '分析時間不正確。');
      check(Array.isArray(d.features) && d.features.length <= 24, '最多可保存 24 個文字特徵。');
      const features = d.features.map(f => {
        check(typeof f.term === 'string' && f.term.length <= 100 && ['contribution', 'tfidf', 'weight'].every(k => Number.isFinite(f[k])), '文字特徵格式不正確。');
        return { term: f.term, contribution: f.contribution, tfidf: f.tfidf, weight: f.weight };
      });
      let id;
      db.exec('BEGIN IMMEDIATE');
      try {
        const existing = db.prepare('SELECT id FROM reports WHERE user_id=? AND company_code=? AND report_year=? AND document_hash=? AND document_type=?').get(user.id, d.company_code, d.report_year, d.document_hash, d.document_type);
        id = existing?.id || randomUUID();
        if (!existing) db.prepare('INSERT INTO reports(id,user_id,company_code,report_year,filename,document_hash,document_type) VALUES(?,?,?,?,?,?,?)').run(id, user.id, d.company_code, d.report_year, d.filename, d.document_hash, d.document_type);
        db.prepare('INSERT INTO analysis_runs(id,report_id,model_version,decision_score,decision_score_exact,classification,characters,analyzed_at,duration_ms,features,matched_features) VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(report_id,model_version) DO NOTHING').run(randomUUID(), id, d.model_version, d.decision_score, String(d.decision_score), d.classification, d.characters, d.analyzed_at, d.duration_ms, JSON.stringify(features), d.matched_features);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return send(res, 201, { id });
    }
    if (/^\/api\/reports\/[a-f0-9-]{36}$/.test(path) && req.method === 'DELETE') {
      await readJSON(req);
      const deleted = db.prepare('DELETE FROM reports WHERE id=? AND user_id=?').run(path.split('/').at(-1), user.id);
      check(deleted.changes > 0, '找不到這筆分析紀錄。', 404);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/watchlist' && req.method === 'POST') {
      const d = await readJSON(req); check(companies.has(d.code) && typeof d.watch === 'boolean', '追蹤資料不正確。');
      if (d.watch) db.prepare('INSERT OR IGNORE INTO watchlist(user_id,company_code,created_at) VALUES(?,?,?)').run(user.id, d.code, new Date().toISOString());
      else db.prepare('DELETE FROM watchlist WHERE user_id=? AND company_code=?').run(user.id, d.code);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/profile' && req.method === 'PUT') {
      const d = await readJSON(req); const name = cleanString(d.name, 40); const email = d.email === undefined ? user.email : cleanString(d.email, 254);
      check(name && Number.isInteger(d.default_year) && d.default_year >= 1900 && d.default_year <= 2100, '請填寫顯示名稱與有效年度。');
      check(!email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), '電子郵件格式不正確；此欄位可以留空。');
      db.prepare('UPDATE users SET name=?,email=?,default_year=? WHERE id=?').run(name, email, d.default_year, user.id);
      return send(res, 200, { user: { ...user, name, email, default_year: d.default_year } });
    }
    throw new HttpError(404, '找不到這項功能。');
  }
  const server = createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; frame-src 'self'; frame-ancestors 'self'; object-src 'none'; base-uri 'self'; form-action 'self'");
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      check(['GET', 'HEAD'].includes(req.method), '不支援的請求方式。', 405);
      if (url.pathname === '/web' || url.pathname === '/mobile') { res.writeHead(302, { Location: `${url.pathname}/${url.search}` }); res.end(); return; }
      const staticPath = url.pathname.endsWith('/') ? `${url.pathname}index.html` : url.pathname;
      const target = resolve(PUBLIC, `.${decodeURIComponent(staticPath)}`);
      check(target.startsWith(PUBLIC + sep), '找不到檔案。', 404);
      let info; try { info = await stat(target); } catch { throw new HttpError(404, '找不到檔案。'); }
      check(info.isFile(), '找不到檔案。', 404);
      const content = await readFile(target);
      const freshClientAsset = target.endsWith('sw.js') || /\.(html|css|js|mjs)$/.test(target) && !target.includes(`${sep}vendor${sep}`) && !target.includes(`${sep}model${sep}`);
      res.writeHead(200, { 'Content-Type': MIME[extname(target)] || 'application/octet-stream', 'Cache-Control': freshClientAsset ? 'no-cache' : 'public, max-age=300', 'Content-Length': content.length });
      res.end(req.method === 'HEAD' ? undefined : content);
    } catch (error) {
      if (res.headersSent) { res.end(); return; }
      if (!(error instanceof HttpError)) console.error('FinLens request failed:', error.message);
      send(res, error.status || 500, { error: error instanceof HttpError ? error.message : '伺服器處理失敗，請稍後重試。' });
    }
  });
  server.on('close', () => db.close());
  return { server, db };
}

export async function startApplication({ port = Number(process.env.PORT || 3000), host = process.env.HOST || '127.0.0.1', databasePath = defaultDatabasePath(), maxPortAttempts = 20, log = console.log } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('PORT 必須是 0–65535 的整數。');
  const { server, db } = await createApplication({ databasePath });
  const disposeUnbound = () => { server.removeAllListeners('close'); db.close(); };
  const listen = candidate => new Promise((accept, reject) => {
    const cleanup = () => { server.off('error', failed); server.off('listening', ready); };
    const failed = error => { cleanup(); reject(error); };
    const ready = () => { cleanup(); accept(); };
    server.once('error', failed); server.once('listening', ready);
    try { server.listen(candidate, host); } catch (error) { failed(error); }
  });
  const urlHost = host === '0.0.0.0' || host === '::' || host === '127.0.0.1' ? 'localhost' : host.includes(':') ? `[${host}]` : host;
  const probeHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  for (let attempt = 0; attempt < maxPortAttempts; attempt++) {
    const candidate = port === 0 ? 0 : port + attempt;
    if (candidate > 65535) break;
    try {
      await listen(candidate);
      const actualPort = server.address().port; const url = `http://${urlHost}:${actualPort}/`;
      log(`\n財報透鏡 FinLens 獨立版\n網頁版：${url}web/\n手機版：${url}mobile/\n帳號資料庫：本機 SQLite；原始財報僅在瀏覽器記憶體處理。\n請保持本視窗開啟，按 Ctrl+C 停止。\n`);
      return { server, db, port: actualPort, url, reused: false };
    } catch (error) {
      if (error.code !== 'EADDRINUSE') { disposeUnbound(); throw error; }
      try {
        const probeUrl = `http://${probeHost.includes(':') ? `[${probeHost}]` : probeHost}:${candidate}`;
        const response = await fetch(`${probeUrl}/api/health`, { signal: AbortSignal.timeout(1500), redirect: 'error' });
        const existing = response.ok ? await response.json() : null;
        if (existing?.app === 'finlens-standalone' && existing.instanceId === applicationIdentity(databasePath)) {
          disposeUnbound(); const url = `http://${urlHost}:${candidate}/`;
          log(`\n財報透鏡已在執行，直接開啟現有網站。\n網頁版：${url}web/\n手機版：${url}mobile/\n`);
          return { server: null, db: null, port: candidate, url, reused: true };
        }
      } catch { /* An unrelated service occupies this port; leave it running. */ }
      log(`連接埠 ${candidate} 已被使用，正在選擇下一個可用連接埠…`);
    }
  }
  disposeUnbound(); throw new Error('沒有可用的連接埠，請設定另一個 PORT 再啟動。');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const { server } = await startApplication();
    if (server) for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => process.exit(0)));
  } catch (error) { console.error(`無法啟動財報透鏡：${error.message}`); process.exitCode = 1; }
}
