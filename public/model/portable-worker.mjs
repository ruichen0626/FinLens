// Resolve only the model-file URL. The original scorer, worker and explanation stay unchanged.
import { cloudConfig } from '../cloud-config.js';
import { fetchModelArtifact } from './model-artifact.mjs';
const fetchOriginal = globalThis.fetch.bind(globalThis);
const cloudModel = cloudConfig.modelUrl && cloudConfig.hosts?.includes(new URL(import.meta.url).hostname);
globalThis.fetch = async (input, options) => {
  if (input !== '/model/sgd.json') return fetchOriginal(input, options);
  return cloudModel ? fetchModelArtifact(cloudConfig.modelUrl, cloudConfig.modelSha256, fetchOriginal, options) : fetchOriginal(new URL('./sgd.json', import.meta.url), options);
};
const pending = [];
self.onmessage = event => pending.push(event);
await import('./model-worker.mjs');
const handle = self.onmessage;
for (const event of pending) handle(event);
