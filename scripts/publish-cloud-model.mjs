import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { cloudConfig } from '../public/cloud-config.js';
import { validateCloudConfig } from '../public/shared/cloud-backend.js';

const config = { ...cloudConfig, url: process.env.SUPABASE_URL || cloudConfig.url, publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY || cloudConfig.publishableKey };
config.url = validateCloudConfig(config);
const secret = process.env.SUPABASE_SECRET_KEY;
if (!secret) throw new Error('Set SUPABASE_SECRET_KEY locally to publish the model. Never put it in public/cloud-config.js or GitHub.');
const client = createClient(config.url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
const bytes = await readFile(new URL('../public/model/sgd.json', import.meta.url));
const model = JSON.parse(bytes.toString('utf8'));
if (!/^[a-zA-Z0-9._-]+$/.test(model.version) || !Array.isArray(model.terms) || !model.terms.length || model.idf?.length !== model.terms.length || model.weights?.length !== model.terms.length) throw new Error('Invalid trained model artifact.');
const sha256 = createHash('sha256').update(bytes).digest('hex');
const path = `${model.version}/sgd.json`;
const bucket = client.storage.from('finlens-models');
const { data: existing, error: findError } = await client.from('finlens_models').select('version,sha256').eq('version', model.version).maybeSingle();
if (findError) throw new Error(findError.message);
if (existing && existing.sha256 !== sha256) throw new Error('This model version already has a different checksum. Use a new version instead of replacing it.');
// Verify an existing object after retries rather than overwriting model history.
const upload = await bucket.upload(path, bytes, { contentType: 'application/json', cacheControl: '3600', upsert: false });
if (upload.error) {
  const saved = await bucket.download(path);
  if (saved.error || createHash('sha256').update(Buffer.from(await saved.data.arrayBuffer())).digest('hex') !== sha256) throw new Error('The model could not be uploaded or an existing object has different contents.');
}
if (!existing) {
  const stored = await client.from('finlens_models').insert({ version: model.version, sha256, storage_path: path, bytes: bytes.length, feature_count: model.terms.length });
  if (stored.error) throw new Error(stored.error.message);
}
config.modelUrl = bucket.getPublicUrl(path).data.publicUrl;
config.modelSha256 = sha256;
await writeFile(new URL('../public/cloud-config.js', import.meta.url), `// Public connection settings only. Never store secret/service_role keys here.\nexport const cloudConfig = Object.freeze(${JSON.stringify(config, null, 2)});\n`);
console.log(JSON.stringify({ version: model.version, sha256, bytes: bytes.length, feature_count: model.terms.length, modelUrl: config.modelUrl }, null, 2));
