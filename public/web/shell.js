import { icon, esc, button } from '../ui.js';
import { assetURL } from '../paths.js';

export function renderShell({ content, active, state, nav }) {
  const titles = { '/': '公司搜尋', '/upload': '上傳財報', '/news': '金融新聞', '/watchlist': '我的追蹤', '/history': '分析紀錄', '/profile': '個人資料', '/analysis': '分析結果' };
  const title = titles[active] || '公司研究';
  const selected = active.startsWith('/company/') ? '/' : active;
  return `<aside class="sidebar" aria-label="網頁版導覽">
    <a class="brand" href="#/"><span class="brand-mark">${icon('scan', 27)}</span><div><div class="brand-name">財報透鏡<b>.</b></div><div class="brand-sub">FinLens / Financial research</div></div></a>
    <div class="sidebar-label">研究工作台</div>
    <nav class="side-nav" aria-label="主要導覽">${nav.map(([path, label, name]) => `<a href="#${path}" class="nav-link ${selected === path ? 'active' : ''}" ${selected === path ? 'aria-current="page"' : ''}>${icon(name, 19)}${label}${selected === path ? `<span class="nav-trailing">${icon('chevron', 14)}</span>` : ''}</a>`).join('')}</nav>
    <div class="sidebar-bottom"><a class="device-link" href="${esc(assetURL('mobile/'))}" target="_blank" rel="noopener">${icon('phone', 17)}另開手機版</a><div class="sidebar-note">${icon('shield', 21)}<strong>研究，從保護資料開始。</strong>原始財報只在你的瀏覽器處理。<br>登入後，僅保存必要的分析摘要。</div><div class="version"><span>FinLens · SGD 模型</span><span>網頁版</span></div></div>
  </aside>
  <div class="app-body"><header class="topbar"><div class="breadcrumb"><span>研究工作台</span>${icon('chevron', 13)}<strong>${title}</strong><span class="pill">台股</span></div><div class="top-actions">${state.user ? `<a class="btn btn-ghost btn-small" href="#/profile"><span class="avatar">${esc(state.user.name.slice(0, 1))}</span>${esc(state.user.name)}</a>${button('', 'logout', 'btn-ghost btn-icon', 'data-action="logout" aria-label="登出"')}` : button('登入 / 註冊', 'user', '', 'data-action="login"')}</div></header>
  <main class="main-content">${content}<footer class="footer"><span>© 2026 財報透鏡 FinLens · 台股財報風險研究</span><span>研究用途 · 請搭配原始財報與專業判讀</span></footer></main></div>`;
}
