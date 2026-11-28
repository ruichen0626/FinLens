// Resolve assets from this module, so custom domains and /repository/ Pages URLs both work.
const moduleRoot = new URL('./', import.meta.url);
export function assetURL(path) {
  let root = moduleRoot;
  // DOM tests import local ES modules while simulating an HTTP page.
  if (root.protocol === 'file:' && /^https?:$/.test(globalThis.location?.protocol || '')) {
    root = new URL('../', globalThis.location.href);
  }
  return new URL(path.replace(/^\/+/, ''), root).href;
}
