// Resolve only the model-file URL. The original scorer, worker and explanation stay unchanged.
const fetchOriginal = globalThis.fetch.bind(globalThis);
globalThis.fetch = (input, options) => fetchOriginal(
  input === '/model/sgd.json' ? new URL('./sgd.json', import.meta.url) : input,
  options
);
const pending = [];
self.onmessage = event => pending.push(event);
await import('./model-worker.mjs');
const handle = self.onmessage;
for (const event of pending) handle(event);
