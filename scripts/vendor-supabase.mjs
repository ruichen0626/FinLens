import { build } from 'esbuild';
import { cp, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const root = new URL('../', import.meta.url);
const target = new URL('public/vendor/supabase/', root);
await mkdir(target, { recursive: true });
await build({ stdin: { contents: "export { createClient } from '@supabase/supabase-js';", resolveDir: fileURLToPath(root), sourcefile: 'supabase-entry.js' }, outfile: fileURLToPath(new URL('client.mjs', target)), bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true, legalComments: 'eof' });
await cp(new URL('node_modules/@supabase/supabase-js/LICENSE', root), new URL('LICENSE', target));
console.log('Supabase browser client is bundled locally.');
