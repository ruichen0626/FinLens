// Compatibility for the old root URL: the web and mobile clients now have separate entry pages.
const hash = location.hash === '#/preview' ? '#/' : location.hash;
const web = new URL('./web/', import.meta.url);
web.hash = hash || '#/';
location.replace(web.href);
