import { cp, mkdir } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const site = new URL('_site/', root);
await mkdir(site, { recursive: true });
// The deployment contains only the public website, not databases or local settings.
for (const path of ['index.html', '.nojekyll', 'public']) await cp(new URL(path, root), new URL(path, site), { recursive: true });
console.log('GitHub Pages website prepared in _site/.');
