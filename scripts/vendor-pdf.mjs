import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const target = new URL('public/vendor/pdfjs/', root);
await mkdir(target, { recursive: true });
for (const name of ['build/pdf.mjs', 'build/pdf.worker.mjs', 'cmaps', 'standard_fonts', 'LICENSE']) {
  await cp(new URL(`node_modules/pdfjs-dist/${name}`, root), new URL(name, target), { recursive: true });
}
console.log(`PDF 模組已備妥：${fileURLToPath(target)}`);
