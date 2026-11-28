import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createSupabaseBackend, validateCloudConfig, usernameIdentifier } from '../public/shared/cloud-backend.js';
import { fetchModelArtifact } from '../public/model/model-artifact.mjs';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const report = { company_code: '2330', report_year: 2025, filename: 'report.txt', document_hash: 'a'.repeat(64), document_type: 'annual', model_version: 'original-sgd-70-30-v1', decision_score: -0.8462456444298838, classification: 'lower', characters: 200, analyzed_at: '2026-11-29T03:00:00Z', duration_ms: 32, features: [{ term: '公司', contribution: -.2, weight: -.4, tfidf: .5 }], matched_features: 80 };
let db;
before(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key,email text not null,raw_user_meta_data jsonb not null default '{}');
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema);
  await db.exec(schema); // A retry must preserve schema and records rather than duplicate policies.
  await db.query('insert into auth.users(id,email) values($1,$2),($3,$4)', [first, 'first@example.test', second, 'second@example.test']);
  const usernameMigration = await readFile(new URL('../supabase/username-login.sql', import.meta.url), 'utf8');
  await db.exec(usernameMigration); await db.exec(usernameMigration);
});
after(async () => { await db?.close(); });

async function asUser(id, run) {
  await db.exec(`set role ${id ? 'authenticated' : 'anon'}`);
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id || '']);
  try { return await run(); } finally { await db.exec('reset role'); await db.query("select set_config('request.jwt.claim.sub','',false)"); }
}
const save = payload => db.query('select public.finlens_save_analysis($1::jsonb) as id', [JSON.stringify(payload)]);

test('cloud database enforces profile privacy and cannot change account ownership', async () => {
  await asUser(first, async () => {
    const { rows } = await db.query('select * from public.finlens_profiles');
    assert.equal(rows.length, 1); assert.equal(rows[0].id, first);
    assert.equal((await db.query('update public.finlens_profiles set name=$1 where id=$2 returning id', ['Other', second])).rows.length, 0);
    await assert.rejects(() => db.query('update public.finlens_profiles set id=$1 where id=$2', [second, first]), error => error.code === '42501');
  });
  await asUser(null, () => assert.rejects(() => db.query('select * from public.finlens_profiles'), error => error.code === '42501'));
});

test('cloud reports are atomic, idempotent, owner-scoped and reject forged owners', async () => {
  let id;
  await asUser(first, async () => {
    id = (await save({ ...report, user_id: second, text: 'NEVER STORE THIS DOCUMENT' })).rows[0].id;
    assert.equal((await save(report)).rows[0].id, id);
    const rows = (await db.query('select * from public.finlens_reports')).rows;
    assert.equal(rows.length, 1); assert.equal(rows[0].user_id, first);
    const runs = (await db.query('select * from public.finlens_analysis_runs')).rows;
    assert.equal(runs.length, 1); assert.equal(runs[0].decision_score_exact, String(report.decision_score));
    assert.ok(!JSON.stringify([...rows, ...runs]).includes('NEVER STORE THIS DOCUMENT'));
    await assert.rejects(() => save({ ...report, document_hash: 'b'.repeat(64), classification: 'higher' }), error => error.code === '23514');
    assert.equal((await db.query("select count(*)::int as n from public.finlens_reports where document_hash=$1", ['b'.repeat(64)])).rows[0].n, 0);
    await assert.rejects(() => db.query('insert into public.finlens_reports(user_id) values($1)', [first]), error => error.code === '42501');
  });
  await asUser(second, async () => {
    assert.equal((await db.query('select * from public.finlens_reports')).rows.length, 0);
    assert.equal((await db.query('select * from public.finlens_analysis_runs')).rows.length, 0);
    assert.equal((await db.query('delete from public.finlens_reports where id=$1 returning id', [id])).rows.length, 0);
  });
  await asUser(null, () => assert.rejects(() => save(report), error => error.code === '42501'));
});

test('cloud watchlists and trained model records have separate write permissions', async () => {
  await asUser(first, async () => {
    await db.query('insert into public.finlens_watchlist(user_id,company_code) values($1,$2)', [first, '2330']);
    await assert.rejects(() => db.query('insert into public.finlens_watchlist(user_id,company_code) values($1,$2)', [second, '2330']), error => error.code === '42501');
    await assert.rejects(() => db.query('insert into public.finlens_models(version) values($1)', ['fake']), error => error.code === '42501');
  });
  await asUser(second, async () => assert.equal((await db.query('select * from public.finlens_watchlist')).rows.length, 0));
  await asUser(null, async () => assert.equal((await db.query('select * from public.finlens_models')).rows.length, 0));
});

test('cloud signup and login use account names, leave contact email blank and preserve summary privacy', async () => {
  let received; let signedUp; let loggedIn;
  const user = { id: first, username: 'my-account', email: '', name: 'my-account', default_year: 2025 };
  const query = { select() { return this; }, eq() { return this; }, async single() { return { data: user }; } };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: first } } } }),
      signUp: async credentials => { signedUp = credentials; return { data: { session: { user: { id: first } }, user: { id: first } } }; },
      signInWithPassword: async credentials => { loggedIn = credentials; return { data: { session: { user: { id: first } }, user: { id: first } } }; }
    },
    from: () => query,
    rpc: async (name, payload) => { if (name === 'finlens_username_auth_ready') return { data: true }; received = { name, payload }; return { data: first }; }
  };
  const backend = createSupabaseBackend({ client, authSettings: async () => ({ mailer_autoconfirm: true }) });
  const signup = await backend.request('/register', 'POST', { username: ' My-Account ', password: 'Test-password-123' });
  assert.equal(signup.user.username, 'my-account'); assert.equal(signup.user.email, '');
  assert.equal(signedUp.email, (await usernameIdentifier('my-account')).identifier);
  assert.deepEqual(signedUp.options, { data: { finlens_username: 'my-account' } });
  assert.equal(signedUp.options.emailRedirectTo, undefined);
  await backend.request('/login', 'POST', { username: 'MY-ACCOUNT', password: 'Test-password-123' });
  assert.equal(loggedIn.email, signedUp.email);
  await backend.request('/login', 'POST', { username: 'Existing@example.test', password: 'Test-password-123' });
  assert.equal(loggedIn.email, 'existing@example.test');
  await backend.request('/reports', 'POST', { ...report, user_id: second, text: 'PRIVATE DOCUMENT', password: 'DO NOT SEND' });
  assert.equal(received.name, 'finlens_save_analysis');
  assert.ok(!JSON.stringify(received.payload).includes('PRIVATE DOCUMENT'));
  assert.ok(!JSON.stringify(received.payload).includes('DO NOT SEND'));
  assert.equal(received.payload.p_report.user_id, undefined);
});

test('username registration waits for backend setup before creating any authentication record', async () => {
  let registrations = 0;
  const client = { rpc: async () => ({ error: { code: 'PGRST202' } }), auth: { signUp: async () => { registrations++; } } };
  let backend = createSupabaseBackend({ client, authSettings: async () => ({ mailer_autoconfirm: true }) });
  await assert.rejects(() => backend.request('/register', 'POST', { username: 'sample-user', password: 'Password-123' }), /設定尚未完成/);
  client.rpc = async () => ({ data: true });
  backend = createSupabaseBackend({ client, authSettings: async () => ({ mailer_autoconfirm: false }) });
  await assert.rejects(() => backend.request('/register', 'POST', { username: 'sample-user', password: 'Password-123' }), /設定尚未完成/);
  assert.equal(registrations, 0);
});

test('database binds account names to Auth identifiers and treats later email as optional contact data', async () => {
  const id = '33333333-3333-4333-8333-333333333333';
  const forged = '44444444-4444-4444-8444-444444444444';
  const account = await usernameIdentifier('..ACCOUNT_name-01.');
  assert.match(account.identifier, /^[a-f0-9]{64}@accounts\.finlens\.invalid$/);
  assert.deepEqual(await usernameIdentifier(' ..ACCOUNT_name-01. '), account);
  assert.equal((await usernameIdentifier('a'.repeat(40))).identifier.split('@')[0].length, 64);
  await assert.rejects(() => usernameIdentifier('bad account'));
  await assert.rejects(() => usernameIdentifier('email@example.test'));
  await db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3::jsonb)', [id, account.identifier, JSON.stringify({ finlens_username: account.username })]);
  await assert.rejects(() => db.query('insert into auth.users(id,email,raw_user_meta_data) values($1,$2,$3::jsonb)', [forged, account.identifier, JSON.stringify({ finlens_username: 'somebody-else' })]), error => error.code === '22023');
  await asUser(id, async () => {
    const profile = (await db.query('select * from public.finlens_profiles')).rows[0];
    assert.equal(profile.username, account.username); assert.equal(profile.email, '');
    await db.query('update public.finlens_profiles set email=$1 where id=$2', ['contact@example.test', id]);
    assert.equal((await db.query('select email from public.finlens_profiles')).rows[0].email, 'contact@example.test');
    await db.query("update public.finlens_profiles set email='' where id=$1", [id]);
    assert.equal((await db.query('select email from public.finlens_profiles')).rows[0].email, '');
  });
  assert.equal((await db.query('select email from auth.users where id=$1', [id])).rows[0].email, account.identifier);
  await asUser(null, async () => assert.equal((await db.query('select public.finlens_username_auth_ready() as ready')).rows[0].ready, true));
});

test('public configuration rejects management credentials and invalid project URLs', () => {
  assert.equal(validateCloudConfig({ url: 'https://exampleproject.supabase.co', publishableKey: 'sb_publishable_example' }), 'https://exampleproject.supabase.co');
  assert.throws(() => validateCloudConfig({ url: 'https://exampleproject.supabase.co', publishableKey: 'sb_secret_example' }), /管理金鑰/);
  const roleKey = `e30.${Buffer.from(JSON.stringify({ role: 'service_role' })).toString('base64url')}.example`;
  assert.throws(() => validateCloudConfig({ url: 'https://exampleproject.supabase.co', publishableKey: roleKey }), /管理金鑰/);
  assert.throws(() => validateCloudConfig({ url: 'http://untrusted.example', publishableKey: 'example' }));
});

test('cloud inference accepts the original model and rejects a changed artifact', async () => {
  const bytes = await readFile(new URL('../public/model/sgd.json', import.meta.url));
  const hash = 'fc890a46c0dc39e908f876c0e2a4571ad6617561d2b5fcacbed617b8282a5ff5';
  const valid = await fetchModelArtifact('https://exampleproject.supabase.co/model.json', hash, async () => new Response(bytes));
  assert.equal((await valid.json()).version, report.model_version);
  const changed = Buffer.from(bytes); changed[changed.length - 1] ^= 1;
  await assert.rejects(() => fetchModelArtifact('https://exampleproject.supabase.co/model.json', hash, async () => new Response(changed)), /校驗失敗/);
});

test('trained model metadata is repeatable and agrees with the original artifact', async () => {
  const seed = await readFile(new URL('../supabase/register-model.sql', import.meta.url), 'utf8');
  await db.exec(seed); await db.exec(seed);
  await asUser(null, async () => {
    const { rows } = await db.query('select * from public.finlens_models');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].version, report.model_version);
    assert.equal(rows[0].sha256, 'fc890a46c0dc39e908f876c0e2a4571ad6617561d2b5fcacbed617b8282a5ff5');
    assert.equal(Number(rows[0].bytes), 3959125); assert.equal(rows[0].feature_count, 80000);
  });
});
