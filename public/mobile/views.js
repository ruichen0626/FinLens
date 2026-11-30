import { icon, esc, button, link, disclaimer } from '../ui.js';

export function renderShell({ content, active, state, nav }) {
  const titles = { '/': '研究首頁', '/upload': '掃描財報', '/news': '金融新聞', '/watchlist': '我的追蹤', '/history': '分析紀錄', '/profile': '個人資料', '/analysis': '分析結果' };
  const selected = active.startsWith('/company/') ? '/' : active;
  return `<div class="app-body mobile-app"><header class="topbar mobile-topbar"><a class="mobile-brand" href="#/"><span class="brand-mark">${icon('scan', 23)}</span><span>財報透鏡<small>FinLens</small></span></a><div class="top-actions">${state.user ? `<a class="avatar" href="#/profile" aria-label="個人資料">${esc(state.user.name.slice(0, 1))}</a>${button('', 'logout', 'btn-ghost btn-icon', 'data-action="logout" aria-label="登出"')}` : button('登入', 'user', 'btn-small', 'data-action="login"')}</div></header><main class="main-content mobile-content" aria-label="${titles[active] || '公司研究'}">${active !== '/' ? `<div class="mobile-page-label">${titles[active] || '公司研究'}</div>` : ''}${content}<footer class="footer">財報透鏡 FinLens · 手機版<br>原始財報僅在本次瀏覽器記憶體處理。</footer></main></div>
  <nav class="mobile-nav" aria-label="手機導覽">${nav.map(([path, label, name]) => `<a href="#${path}" class="${selected === path ? 'active' : ''}" ${selected === path ? 'aria-current="page"' : ''}>${icon(name)}${path === '/' ? '研究首頁' : path === '/upload' ? '掃描財報' : label}</a>`).join('')}</nav>`;
}

export function renderHome({ state }) {
  return `<section class="mobile-hero"><div class="mobile-hero-eyebrow">${icon('shield', 15)} SGD 財報研究</div><h1>你的下一個洞察，<br>藏在財報裡。</h1><p>上傳一份財報，讓值得深究的線索更清楚。</p>${link('開始掃描財報', '#/upload', 'scan', 'btn mobile-scan-cta')}<div class="mobile-hero-decoration" aria-hidden="true">${icon('file', 90)}</div></section>
  <section class="mobile-shortcuts" aria-label="研究捷徑">${link('我的追蹤', '#/watchlist', 'bookmark', 'mobile-shortcut')}${link('分析紀錄', '#/history', 'history', 'mobile-shortcut')}${link('個人資料', '#/profile', 'user', 'mobile-shortcut')}</section>
  <section class="mobile-company-search"><div class="section-top"><h2 class="section-title">找到你的研究公司</h2><span class="small muted">${state.catalogue.companies.length.toLocaleString()} 間公司</span></div><form id="search-form" class="search-box">${icon('search', 20)}<input id="company-search" class="search-input" type="search" value="${esc(state.query)}" placeholder="公司名稱或股票代碼" aria-label="公司名稱或股票代碼" autocomplete="off">${button('搜尋', '', 'btn-primary btn-small', 'type="submit"')}</form><div class="market-tabs mobile-market-tabs" role="group" aria-label="市場篩選">${['全部市場', '上市', '上櫃'].map(m => `<button class="market-tab ${m === state.market ? 'active' : ''}" data-market="${m}" aria-pressed="${m === state.market}">${m}</button>`).join('')}</div><div class="section-top mobile-results-heading"><h2 class="section-title" id="results-title">常見研究標的</h2><span id="results-note" class="small muted"></span></div><div id="company-results"></div><p class="source-note">公司名單：公開資訊觀測站 · ${esc(state.catalogue.asOf || '')}。</p></section>
  <div class="notice mobile-disclaimer">${icon('info', 17)}<p>${disclaimer}</p></div>`;
}

export function renderCompanyCard(company, watched = false) {
  return `<a class="company-card mobile-company-row" href="#/company/${esc(company.code)}"><span class="company-symbol symbol-${Number(company.code) % 4}">${esc(company.name.slice(0, 1))}</span><div class="mobile-company-info"><h3>${esc(company.name)} <span class="mono">${company.code}</span></h3><p>${esc(company.fullName || company.name)}</p></div><div class="mobile-company-end"><span class="market-pill">${esc(company.market)}</span>${watched ? icon('bookmark', 14) : icon('chevron', 16)}</div></a>`;
}
