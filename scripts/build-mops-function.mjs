import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

await build({ entryPoints: [fileURLToPath(new URL('../supabase/functions/mops-report/index.ts', import.meta.url))], outfile: fileURLToPath(new URL('../supabase/mops-report-dashboard.ts', import.meta.url)), bundle: true, format: 'esm', platform: 'neutral', target: 'es2022', charset: 'utf8', legalComments: 'none' });
console.log('Prepared supabase/mops-report-dashboard.ts for the Supabase Dashboard editor.');
