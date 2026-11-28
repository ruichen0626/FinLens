// Test harness only: runs the unchanged browser worker in a real Node worker thread.
import { parentPort, workerData } from 'node:worker_threads';
const nativeFetch = globalThis.fetch;
const publicRoot = new URL('../../public/', import.meta.url).href;
globalThis.fetch = (input, init) => {
  const value = String(input);
  const target = value.startsWith(publicRoot) ? value.slice(publicRoot.length) : value;
  return nativeFetch(new URL(target, workerData.base), init);
};
globalThis.self = { postMessage: message => parentPort.postMessage(message) };
await import(workerData.module);
parentPort.on('message', data => self.onmessage({ data }));
