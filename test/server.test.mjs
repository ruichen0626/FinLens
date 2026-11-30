import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createApplication } from '../server.mjs';

let server, db, base;
before(async () => {
  ({ server, db } = await createApplication({ databasePath: ':memory:' }));
  server.listen(0, '127.0.0.1'); await once(server, 'listening'); base = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise(resolve => server.close(resolve)));
async function request(path, { method = 'GET', body, cookie, origin } = {}) {
  const response = await fetch(base + path, { method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}), ...(origin ? { Origin: origin } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const data = response.headers.get('content-type')?.includes('json') ? await response.json() : await response.text();
  return { status: response.status, data, headers: response.headers, cookie: response.headers.get('set-cookie')?.split(';')[0] };
}
const report = { company_code: '2330', report_year: 2025, filename: '真實流程測試.txt', document_hash: 'a'.repeat(64), document_type: 'annual', model_version: 'original-sgd-70-30-v1', decision_score: -0.8462456444298838, classification: 'lower', characters: 200, analyzed_at: '2026-11-26T03:00:00.000Z', duration_ms: 32, features: [{ term: '公司', contribution: -.2, weight: -.4, tfidf: .5 }], matched_features: 80 };

test('local MOPS report routing works independently of member login and validates requests', async () => {
  const health = await request('/api/mops-report?action=health');
  assert.equal(health.status, 200); assert.equal(health.data.service, 'finlens-mops-report');
  const invalid = await request('/api/mops-report?company=2330&year=114&type=annual');
  assert.equal(invalid.status, 400); assert.equal(invalid.data.code, 'INVALID_QUERY');
});

test('separate web and mobile entry pages, code, styles, model and PDF assets work without Lovable', async () => {
  for (const path of ['/', '/web/', '/web/app.js', '/web/styles.css', '/mobile/', '/mobile/app.js', '/mobile/styles.css', '/shared/application.js', '/shared/styles.css', '/companies.json', '/model/model-worker.mjs', '/model/sgd.json', '/vendor/pdfjs/build/pdf.mjs', '/vendor/pdfjs/build/pdf.worker.mjs', '/mobile/manifest.webmanifest']) {
    const result = await request(path); assert.equal(result.status, 200, path);
  }
  const web = await request('/web/'); const mobile = await request('/mobile/');
  assert.match(web.data, /data-client="web"/); assert.match(web.data, /src="\.\/app.js"/); assert.doesNotMatch(web.data, /\/mobile\/app.js|iframe/);
  assert.match(mobile.data, /data-client="mobile"/); assert.match(mobile.data, /src="\.\/app.js"/); assert.doesNotMatch(mobile.data, /\/web\/app.js|iframe/);
  const shared = await request('/shared/application.js'); assert.doesNotMatch(shared.data, /desktop-frame|phone-frame|previewView/);
  const manifest = await request('/mobile/manifest.webmanifest'); assert.equal(manifest.data.scope, './');
  const database = await request('/data/finlens.sqlite'); assert.equal(database.status, 404);
  const health = await request('/api/health'); assert.equal(health.data.database, 'sqlite'); assert.ok(health.data.companyCount > 1000);
});

test('registration, password hashing, persistent cookie sessions, login and logout', async () => {
  const body = { username: 'auth-test', password: 'Test-password-2457' };
  const registered = await request('/api/register', { method: 'POST', body });
  assert.equal(registered.status, 201); assert.ok(registered.cookie);
  const cookie = registered.headers.get('set-cookie'); assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Strict/);
  const row = db.prepare('SELECT * FROM users WHERE username=?').get(body.username); assert.notEqual(row.password_hash, body.password); assert.equal(row.password_hash.length, 128); assert.equal(row.email, '');
  const stored = db.prepare('SELECT * FROM sessions WHERE user_id=?').get(row.id); assert.notEqual(stored.token_hash, registered.cookie.split('=')[1]);
  assert.equal((await request('/api/session', { cookie: registered.cookie })).data.user.username, body.username);
  assert.equal((await request('/api/register', { method: 'POST', body })).status, 409);
  assert.equal((await request('/api/login', { method: 'POST', body: { ...body, password: 'wrong-password' } })).status, 401);
  const logged = await request('/api/login', { method: 'POST', body }); assert.equal(logged.status, 200);
  await request('/api/logout', { method: 'POST', body: {}, cookie: logged.cookie });
  assert.equal((await request('/api/session', { cookie: logged.cookie })).data.user, null);
});

test('private endpoints reject unauthenticated access and cross-origin mutations', async () => {
  assert.equal((await request('/api/library')).status, 401);
  assert.equal((await request('/api/reports', { method: 'POST', body: report })).status, 401);
  assert.equal((await request('/api/register', { method: 'POST', origin: 'https://unrelated.example', body: {} })).status, 403);
});

test('records and watchlists stay owner-scoped; summary saves are atomic and idempotent', async () => {
  const first = await request('/api/register', { method: 'POST', body: { username: 'first-user', password: 'Password-test-123' } });
  const second = await request('/api/register', { method: 'POST', body: { username: 'second-user', password: 'Password-test-123' } });
  const saved = await request('/api/reports', { method: 'POST', body: { ...report, text: 'THIS MUST NEVER BE STORED' }, cookie: first.cookie }); assert.equal(saved.status, 201);
  const again = await request('/api/reports', { method: 'POST', body: report, cookie: first.cookie }); assert.equal(again.data.id, saved.data.id);
  const library = await request('/api/library', { cookie: first.cookie }); assert.equal(library.data.reports.length, 1); assert.equal(library.data.reports[0].analysis_runs.length, 1);
  assert.equal(library.data.reports[0].analysis_runs[0].decision_score_exact, String(report.decision_score));
  assert.ok(!JSON.stringify(library.data).includes('THIS MUST NEVER BE STORED'));
  assert.equal((await request('/api/library', { cookie: second.cookie })).data.reports.length, 0);
  assert.equal((await request(`/api/reports/${saved.data.id}`, { method: 'DELETE', body: {}, cookie: second.cookie })).status, 404);
  await request('/api/watchlist', { method: 'POST', body: { code: '2330', watch: true }, cookie: first.cookie });
  assert.equal((await request('/api/library', { cookie: first.cookie })).data.watchlist.length, 1);
  assert.equal((await request('/api/library', { cookie: second.cookie })).data.watchlist.length, 0);
  assert.equal((await request('/api/reports', { method: 'POST', body: { ...report, classification: 'higher' }, cookie: first.cookie })).status, 400);
  // A database-level failure in the second insert must roll back the first insert.
  db.exec("CREATE TRIGGER reject_test_run BEFORE INSERT ON analysis_runs WHEN NEW.characters=999 BEGIN SELECT RAISE(ABORT, 'test atomic rollback'); END;");
  assert.equal((await request('/api/reports', { method: 'POST', body: { ...report, document_hash: 'b'.repeat(64), characters: 999 }, cookie: first.cookie })).status, 500);
  assert.equal(db.prepare('SELECT count(*) AS n FROM reports WHERE document_hash=?').get('b'.repeat(64)).n, 0);
  db.exec('DROP TRIGGER reject_test_run');
  const updated = await request('/api/profile', { method: 'PUT', body: { name: '已更新', default_year: 2024 }, cookie: first.cookie }); assert.equal(updated.data.user.name, '已更新');
  assert.equal(updated.data.user.email, '');
  const contact = await request('/api/profile', { method: 'PUT', body: { name: '已更新', default_year: 2024, email: 'contact@example.com' }, cookie: first.cookie });
  assert.equal(contact.data.user.email, 'contact@example.com');
  assert.equal((await request('/api/login', { method: 'POST', body: { username: 'FIRST-USER', password: 'Password-test-123' } })).status, 200);
  assert.equal((await request('/api/profile', { method: 'PUT', body: { name: '已更新', default_year: 2024, email: 'invalid' }, cookie: first.cookie })).status, 400);
  await request(`/api/reports/${saved.data.id}`, { method: 'DELETE', body: {}, cookie: first.cookie });
  assert.equal((await request('/api/library', { cookie: first.cookie })).data.reports.length, 0);
  assert.equal(db.prepare('SELECT count(*) AS n FROM analysis_runs WHERE report_id=?').get(saved.data.id).n, 0);
});
