import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createScorer } from '../public/model/model-core.mjs';
import { explain } from '../public/model/explain.mjs';
import { validateFile, readDocument, MAX_BYTES, trendGroups } from '../public/documents.js';
const model = JSON.parse(readFileSync(new URL('../public/model/sgd.json', import.meta.url), 'utf8'));
const scorer = createScorer(model);

test('original uploaded scorer retains the exact reference score and classification', () => {
  const result = scorer('本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。');
  assert.equal(result.score, -0.8462456444298838); assert.equal(result.fraud, false); assert.equal(result.matchedFeatures, 80);
  assert.equal(scorer('\u000f'.repeat(160)).score, 1.9478384348838873);
});
test('explanation uses original weights and never changes model classification', () => {
  const text = '本公司及子公司合併財務報告，營業收入、應收帳款及現金流量。';
  const before = scorer(text); const clues = explain(model, text);
  assert.ok(clues.features.length > 0);
  for (const f of clues.features) assert.equal(f.contribution, f.tfidf * f.weight);
  for (const s of clues.spans) assert.equal(s.text, text.slice(s.start, s.end));
  assert.deepEqual(scorer(text), before);
});
test('all scorer assets are identical to the original project, when source is available', () => {
  for (const name of ['model-core.mjs', 'model-worker.mjs', 'explain.mjs', 'sgd.json']) {
    let original; try { original = readFileSync(new URL(`../../public/model/${name}`, import.meta.url)); } catch { continue; }
    const copy = readFileSync(new URL(`../public/model/${name}`, import.meta.url));
    assert.equal(createHash('sha256').update(copy).digest('hex'), createHash('sha256').update(original).digest('hex'));
  }
});
test('file limits reject empty, oversized and unsupported documents', () => {
  assert.throws(() => validateFile({ name: 'file.docx', size: 100 }));
  assert.throws(() => validateFile({ name: 'file.txt', size: 0 }));
  assert.throws(() => validateFile({ name: 'file.pdf', size: MAX_BYTES + 1 }));
  assert.doesNotThrow(() => validateFile({ name: 'file.pdf', size: MAX_BYTES }));
});
test('TXT reads preserve original Unicode and line endings, fingerprint bytes and reject invalid UTF-8', async () => {
  const text = '本公司合併財務報告\r\n財務報表\u3000營業收入。';
  const doc = await readDocument(new File([text], 'report.TXT'));
  assert.equal(doc.text, text); assert.deepEqual(doc.pages, []);
  assert.equal(doc.hash, createHash('sha256').update(Buffer.from(text)).digest('hex'));
  await assert.rejects(() => readDocument(new File([new Uint8Array([0xff, 0xfe, 0x81])], 'invalid.txt')), /UTF-8/);
});
test('trends separate model versions and document types, retaining null years', () => {
  const groups = trendGroups([{ year: 2022, score: 1, version: 'v1', type: 'annual', time: '1' }, { year: 2024, score: 2, version: 'v1', type: 'annual', time: '2' }, { year: 2023, score: -1, version: 'v2', type: 'annual', time: '3' }, { year: 2023, score: 2, version: 'v1', type: 'q4', time: '4' }]);
  assert.equal(groups.length, 3); assert.deepEqual(groups.find(g => g.key === 'v1｜annual').points, [{ year: 2022, score: 1 }, { year: 2023, score: null }, { year: 2024, score: 2 }]);
});
