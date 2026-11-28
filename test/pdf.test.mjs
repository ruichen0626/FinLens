import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDocument, GlobalWorkerOptions } from '../public/vendor/pdfjs/build/pdf.mjs';

test('bundled PDF.js extracts document text with its local worker', async () => {
  GlobalWorkerOptions.workerSrc = new URL('../public/vendor/pdfjs/build/pdf.worker.mjs', import.meta.url).href;
  const stream = 'BT /F1 12 Tf 40 150 Td (Annual consolidated financial report revenue cash flows) Tj ET';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  ];
  let pdf = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((object, i) => { offsets.push(Buffer.byteLength(pdf)); pdf += `${i + 1} 0 obj\n${object}\nendobj\n`; });
  const start = Buffer.byteLength(pdf); pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.slice(1).map(offset => `${String(offset).padStart(10, '0')} 00000 n `).join('\n')}\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  const doc = await getDocument({ data: new Uint8Array(Buffer.from(pdf)), useSystemFonts: true, isEvalSupported: false }).promise;
  try { const content = await (await doc.getPage(1)).getTextContent(); assert.match(content.items.map(item => item.str).join(' '), /Annual consolidated financial report/); }
  finally { await doc.destroy(); }
});
