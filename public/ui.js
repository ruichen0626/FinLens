const paths = {
  back: '<path d="M19 12H5m7-7-7 7 7 7"/>',
  news: '<path d="M5 3h15v18H5a3 3 0 0 1-3-3V8h3m0-5v15a3 3 0 0 1-3 3M9 7h7M9 11h7m-7 4h7m-7 4h4"/>',
  scan: '<path d="M4 8V4h4m8 0h4v4M4 16v4h4m8 0h4v-4M8 15v-4m4 4V8m4 7v-5"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  bookmark: '<path d="M6 4h12v17l-6-4-6 4V4Z"/>',
  history: '<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7m2-4v5l3 2"/>',
  upload: '<path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/>',
  file: '<path d="M14 3H5v18h14V8l-5-5Zm0 0v5h5M8 12h8m-8 4h6"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z"/><path d="m8 12 3 3 5-6"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m5 9 7 7 7-7"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10v1"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M10 18h4"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  logout: '<path d="M10 4H4v16h6m4-12 4 4-4 4m-5-4h13"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  refresh: '<path d="M20 7a9 9 0 1 0 1 8M20 3v5h-5"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3m-4 5v2"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 6 9 7 9-7"/>',
  alert: '<path d="m12 3 10 18H2L12 3Zm0 6v5m0 3v1"/>',
  chart: '<path d="M4 3v17h17M8 15l4-5 4 2 5-7"/>',
  grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  copy: '<path d="M8 8h13v13H8zM16 8V3H3v13h5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
};
export function icon(name, size = 20) { return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.file}</svg>`; }
export function esc(value = '') { return String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
export const date = value => new Date(value).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei', hour12: false });
export const score = value => `${value > 0 ? '+' : ''}${value.toFixed(6)}`;
export const disclaimer = '模型結果提供財報研究線索，不代表已證實的舞弊事實，亦非投資建議。';
export function button(label, name = '', cls = '', attrs = '') { return `<button class="btn ${cls}" ${attrs}>${name ? icon(name, 18) : ''}${label}</button>`; }
export function link(label, href, name = '', cls = 'btn') { return `<a class="${cls}" href="${href}">${name ? icon(name, 18) : ''}${label}</a>`; }
export function empty(title, description, name = 'file', action = '') { return `<div class="empty-state"><span class="empty-icon">${icon(name, 30)}</span><h2>${title}</h2><p>${description}</p>${action}</div>`; }
export function companyCard(company, watched = false) {
  return `<a class="company-card" href="#/company/${esc(company.code)}"><div class="card-top"><span class="company-symbol symbol-${Number(company.code) % 4}">${esc(company.name.slice(0, 1))}</span><span class="market-pill">${esc(company.market)}</span></div><div class="company-name"><h3>${esc(company.name)}</h3><span class="mono">${esc(company.code)}</span></div><p class="company-full">${esc(company.fullName || company.name)}</p><div class="company-card-bottom"><span>${watched ? icon('bookmark', 14) + ' 已加入追蹤' : '查看公司與分析財報'}</span>${icon('chevron', 16)}</div></a>`;
}
export function reportArt() {
  return `<svg class="report-art" viewBox="0 0 340 245" fill="none" aria-hidden="true"><g stroke="currentColor" opacity=".12"><circle cx="177" cy="130" r="100"/><circle cx="177" cy="130" r="80"/><path d="M20 130h310M177 10v230"/></g><g transform="rotate(-8 168 124)"><rect x="90" y="29" width="149" height="192" rx="10" fill="#edf4f6"/><rect x="101" y="18" width="149" height="192" rx="9" fill="white" stroke="#d9e7e9"/><rect x="119" y="37" width="27" height="27" rx="6" fill="#e0f6ef"/><path d="M127 54V47m6 7V42m6 12V46" stroke="#299983" stroke-width="2.5" stroke-linecap="round"/><path d="M160 44h58m-58 10h38" stroke="#b9cccf" stroke-width="5" stroke-linecap="round"/><path d="M120 83h110m-110 11h84m-84 11h106m-106 57h108m-108 12h88m-88 12h102" stroke="#e2e9ed" stroke-width="5" stroke-linecap="round"/><rect x="118" y="116" width="111" height="29" rx="4" fill="#e0f6ef"/><path d="M126 126h89m-89 9h64" stroke="#6dbfae" stroke-width="4" stroke-linecap="round"/></g><circle cx="247" cy="158" r="38" fill="#e0f6ef" stroke="#299983" stroke-width="4"/><path d="m275 185 27 26" stroke="#299983" stroke-width="12" stroke-linecap="round"/><path d="m231 158 11 11 21-23" stroke="#299983" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/><rect x="28" y="151" width="100" height="39" rx="9" fill="#fff" stroke="#d9e7e9"/><circle cx="46" cy="170" r="6" fill="#299983"/><path d="M61 166h49m-49 9h32" stroke="#b9cccf" stroke-width="4" stroke-linecap="round"/></svg>`;
}
