import { writeFile } from 'node:fs/promises';
import { cloudConfig } from '../public/cloud-config.js';
import { validateCloudConfig } from '../public/shared/cloud-backend.js';

const config = { ...cloudConfig, url: process.env.SUPABASE_URL || cloudConfig.url, publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || cloudConfig.publishableKey };
config.url = validateCloudConfig(config);
await writeFile(new URL('../public/cloud-config.js', import.meta.url), `// Public connection settings only. Never store secret/service_role keys here.\nexport const cloudConfig = Object.freeze(${JSON.stringify(config, null, 2)});\n`);
console.log('Public Supabase connection settings saved. No management credentials were written.');
