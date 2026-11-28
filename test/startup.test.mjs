import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { startApplication } from '../server.mjs';

const close = server => new Promise(resolve => server.close(resolve));

test('repeated startup reuses the same project and database without EADDRINUSE', async () => {
  const first = await startApplication({ port: 0, databasePath: ':memory:', log() {} });
  try {
    const repeated = await startApplication({ port: first.port, databasePath: ':memory:', log() {} });
    assert.equal(repeated.reused, true); assert.equal(repeated.port, first.port); assert.equal(repeated.server, null);
    assert.equal((await fetch(`${first.url}api/health`)).status, 200);
    assert.equal(first.db.prepare('SELECT count(*) AS n FROM users').get().n, 0);
  } finally { await close(first.server); }
});

test('an unrelated service or different database keeps its port; startup finds a new one', async () => {
  const occupied = createServer((req, res) => {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ app: 'finlens-standalone', instanceId: 'another-project-and-database' }));
  });
  occupied.listen(0, '127.0.0.1'); await once(occupied, 'listening');
  let started;
  try {
    const port = occupied.address().port;
    started = await startApplication({ port, databasePath: ':memory:', log() {} });
    assert.equal(started.reused, false); assert.ok(started.port > port);
    assert.equal((await (await fetch(`http://127.0.0.1:${port}/api/health`)).json()).instanceId, 'another-project-and-database');
    assert.equal((await (await fetch(`${started.url}api/health`)).json()).database, 'sqlite');
    await assert.rejects(() => startApplication({ port, maxPortAttempts: 1, databasePath: ':memory:', log() {} }), /沒有可用的連接埠/);
  } finally { if (started?.server) await close(started.server); await close(occupied); }
});

test('Windows launch scripts contain ASCII commands and CRLF only', async () => {
  const primary = await readFile(new URL('../start.cmd', import.meta.url));
  const alias = await readFile(new URL('../啟動財報透鏡.cmd', import.meta.url));
  assert.deepEqual(primary, alias);
  for (const bytes of [primary, await readFile(new URL('../start-web.cmd', import.meta.url)), await readFile(new URL('../start-mobile.cmd', import.meta.url))]) {
    assert.ok(bytes.every(byte => byte < 128));
    for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) assert.equal(bytes[i - 1], 13);
  }
});

test('actual Windows CMD launcher works in the Chinese project path on repeated startup', { skip: process.platform !== 'win32' }, async () => {
  const running = await startApplication({ port: 0, databasePath: ':memory:', log() {} });
  try {
    const run = promisify(execFile);
    for (const [script, client] of [['start.cmd', 'web'], ['start-web.cmd', 'web'], ['start-mobile.cmd', 'mobile']]) {
      const { stdout, stderr } = await run('cmd.exe', ['/d', '/c', script], {
        cwd: fileURLToPath(new URL('../', import.meta.url)),
        env: { ...process.env, PORT: String(running.port), FINLENS_DB: ':memory:', FINLENS_NO_BROWSER: '1' },
        windowsHide: true, timeout: 20_000, encoding: 'utf8'
      });
      assert.match(stdout, /財報透鏡已在執行/);
      assert.ok(stdout.includes(`${client}/#/`), script);
      assert.doesNotMatch(stdout + stderr, /not recognized|不是內部或外部命令|EADDRINUSE|Unhandled/);
    }
    assert.equal((await fetch(`${running.url}api/health`)).status, 200);
  } finally { await close(running.server); }
});
