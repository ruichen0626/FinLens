import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { createSupabaseBackend, validateCloudConfig } from '../public/shared/cloud-backend.js';
import { fetchModelArtifact } from '../public/model/model-artifact.mjs';

const first = '11111111-1111-4111-8111-111111111111';
const second = '22222222-2222-4222-8222-222222222222';
const report = { company_code: '2330', report_year: 2025, filename: 'report.txt', document_hash: 'a'.repeat(64), document_type: 'annual', model_version: 'original-sgd-70-30-v1', decision_score: -0.8462456444298838, classification: 'lower', characters: 200, analyzed_at: '2026-11-29T03:00:00Z', duration_ms: 32, features: [{ term: '公司', contribution: -.2, weight: -.4, tfidf: .5 }], matched_features: 80 };
let db;
before(async () => {
  db = new PGlite();
  await db.exec(`create role anon; create role authenticated;
    create schema auth; create table auth.users(id uuid primary key,email text not null);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    grant usage on schema auth to anon,authenticated;
    create schema storage; create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);`);
  const schema = await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8');
  await db.exec(schema);
  await db.exec(schema); // A retry must preserve schema and records rather than duplicate policies.
  await db.query('insert into auth.users(id,email) values($1,$2),($3,$4)', [first, 'first@example.test', second, 'second@example.test']);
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

test('cloud signup waits for email confirmation and summary requests exclude raw documents', async () => {
  let received;
  const client = {
    auth: {
      getSession: async () => ({ data: { session: { user: { id: first } } } }),
      signUp: async () => ({ data: { session: null, user: { id: first } } })
    },
    rpc: async (name, payload) => { received = { name, payload }; return { data: first }; }
  };
  const backend = createSupabaseBackend({ client, returnURL: () => 'https://ruichen0626.github.io/FinLens/public/web/' });
  const signup = await backend.request('/register', 'POST', { username: 'first@example.test', password: 'Test-password-123' });
  assert.equal(signup.user, null); assert.equal(signup.confirmationRequired, true);
  await backend.request('/reports', 'POST', { ...report, user_id: second, text: 'PRIVATE DOCUMENT', password: 'DO NOT SEND' });
  assert.equal(received.name, 'finlens_save_analysis');
  assert.ok(!JSON.stringify(received.payload).includes('PRIVATE DOCUMENT'));
  assert.ok(!JSON.stringify(received.payload).includes('DO NOT SEND'));
  assert.equal(received.payload.p_report.user_id, undefined);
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
