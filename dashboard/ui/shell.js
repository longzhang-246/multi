(() => {
  'use strict';
  const STORE_DENSITY = 'mdc-ui-density';
  const root = document.documentElement;

  function read(key, fallback) {
    try { return localStorage.getItem(key) || fallback; } catch { return fallback; }
  }
  function store(key, value) {
    try { localStorage.setItem(key, value); } catch { /* local only */ }
  }
  function applyDensity(value) {
    const density = value === 'compact' ? 'compact' : 'comfortable';
    store(STORE_DENSITY, density);
    root.dataset.density = density;
  }

  const ICONS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9 21v-6h6v6"/>',
    chat: '<path d="M21 12a8 8 0 0 1-8 8H5l-2 2V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8Z"/><path d="M8 11h8M8 15h5"/>',
    tasks: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8M8 13h8M8 17h5"/>',
    team: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14.5c3 .3 5 2.4 5 5.5"/>',
    exam: '<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v5h4M9 12h7M9 16h7"/>',
    quality: '<path d="M12 3 4 7v5c0 5 3.4 8 8 9 4.6-1 8-4 8-9V7z"/><path d="m8.5 12 2.3 2.3 4.8-4.8"/>',
    context: '<path d="M4 7h16M4 12h10M4 17h13"/><circle cx="18" cy="17" r="2"/>',
    cost: '<path d="M4 19V5M4 19h16"/><path d="m7 15 4-4 3 2 5-6"/>',
    provider: '<rect x="4" y="5" width="16" height="14" rx="3"/><path d="M8 9h8M8 13h5M8 17h3"/>',
    release: '<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M5 21h14"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    preview: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 9h18"/><path d="m9 13 2 2 4-4"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.8.4-1 1-1 1.7"/><path d="M12 17h.01"/>',
    moon: '<path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19"/>',
    density: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    more: '<circle cx="5.5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="18.5" cy="12" r="1.3"/>',
  };
  function icon(name) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true">' + (ICONS[name] || ICONS.home) + '</svg>';
  }

  const NAV = [
    { group: '主导航' },
    { href: '/workbench.html', label: '工作台', icon: 'home', match: ['/workbench.html', '/'] },
    { href: '/projects.html', label: '我的项目', icon: 'provider' },
    { href: '/chat.html', label: 'AI 群聊', icon: 'provider' },
    { href: '/team.html', label: 'AI 团队', icon: 'provider' },
    { href: '/results.html', label: '我的成果', icon: 'preview' },
    { href: '/settings3.html', label: '设置', icon: 'settings' },
    { group: '3.0 全部功能' },
    { href: '/task-center.html', label: '任务中心', icon: 'tasks' },
    { href: '/requirements.html', label: '需求管理', icon: 'tasks' },
    { href: '/exam-center.html', label: '考试中心', icon: 'exam' },
    { href: '/quality-center.html', label: '质量审查', icon: 'quality' },
    { href: '/context-center.html', label: '上下文中心', icon: 'context' },
    { href: '/experience-center.html', label: '成本与经验', icon: 'cost' },
    { href: '/release-center.html', label: '发布中心', icon: 'release' },
    { href: '/skills.html', label: '技能库', icon: 'team' },
    { href: '/vm-preview.html', label: '节点画面', icon: 'preview' },
  ];

  const PROVIDER_LINK = { href: '/provider-center.html', label: 'Provider', icon: 'provider' };

  function reviewBanner() {
    let review = false;
    try { review = new URLSearchParams(location.search).has('ui-review') || localStorage.getItem('mdc-ui-review') === '1'; } catch { /* ignore */ }
    if (!review) return;
    try { localStorage.setItem('mdc-ui-review', '1'); } catch { /* ignore */ }
    if (document.querySelector('#mdcReviewBadge')) return;
    const badge = document.createElement('div');
    badge.id = 'mdcReviewBadge';
    badge.textContent = 'UI 验收预览 · 未安装 · 使用正式数据副本';
    badge.style.cssText = 'position:fixed;right:18px;top:14px;z-index:100000;padding:7px 11px;border-radius:999px;background:rgba(47,111,237,.10);border:1px solid rgba(47,111,237,.28);color:var(--ui-accent);font:700 10px var(--ui-font);box-shadow:0 6px 20px rgba(23,32,51,.08);pointer-events:none';
    document.body.appendChild(badge);
  }

  const MORE_GROUP = '3.0 全部功能';
  const RAIL_EXTRAS = [
    PROVIDER_LINK,
    { href: '/preview.html', label: '预览', icon: 'preview' },
    { href: '/help.html', label: '帮助', icon: 'help' },
  ];

  function navLink(item, path, cls) {
    const active = (item.match || [item.href]).includes(path) ? ' active' : '';
    return `<a class="${cls}${active}" href="${item.href}" title="${item.label}">${icon(item.icon)}<span>${item.label}</span></a>`;
  }

  function createRail() {
    if (document.querySelector('#mdcRail') || document.body.classList.contains('mdc-no-rail')) return;
    const rail = document.createElement('nav');
    rail.id = 'mdcRail';
    rail.setAttribute('aria-label', '全局导航');
    const path = location.pathname === '/' ? '/group-chat.html' : location.pathname;

    // 顶栏只放高频入口；“3.0 全部功能”和辅助入口收进“更多”菜单，
    // 避免十几个标签横排挤出窗口。菜单挂在 body 上，不会被顶栏的 overflow 裁掉。
    const moreStart = NAV.findIndex((item) => item.group === MORE_GROUP);
    const moreItems = NAV.slice(moreStart + 1).filter((item) => !item.group);
    const primary = NAV.slice(0, moreStart).filter((item) => !item.group);
    const settings = primary.find((item) => item.href === '/settings3.html');
    const mainItems = primary.filter((item) => item !== settings);
    const moreActive = [...moreItems, ...RAIL_EXTRAS].some((item) => (item.match || [item.href]).includes(path));

    rail.innerHTML = `
      <a class="mdc-rail-brand" href="/group-chat.html" title="Multi-AI Studio">
        <img src="/assets/icon.png" alt="Multi">
        <div><b>Multi</b><small>AI STUDIO</small></div>
      </a>
      ${mainItems.map((item) => navLink(item, path, 'mdc-rail-link')).join('')}
      <div class="mdc-rail-spacer"></div>
      <button type="button" class="mdc-rail-link mdc-rail-more${moreActive ? ' active' : ''}" id="mdcRailMore" aria-haspopup="true" aria-expanded="false" aria-controls="mdcRailMenu">${icon('more')}<span>更多</span></button>
      ${settings ? navLink(settings, path, 'mdc-rail-link') : ''}
`;

    const menu = document.createElement('nav');
    menu.id = 'mdcRailMenu';
    menu.setAttribute('aria-label', '更多功能');
    menu.hidden = true;
    menu.innerHTML = `
      <div class="mdc-menu-title">${MORE_GROUP}</div>
      ${moreItems.map((item) => navLink(item, path, 'mdc-menu-link')).join('')}
      <div class="mdc-menu-sep"></div>
      ${RAIL_EXTRAS.map((item) => navLink(item, path, 'mdc-menu-link')).join('')}
`;

    const button = rail.querySelector('#mdcRailMore');
    const setMenu = (open) => {
      menu.hidden = !open;
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
    };
    button.addEventListener('click', (event) => { event.stopPropagation(); setMenu(menu.hidden); });
    document.addEventListener('click', (event) => { if (!menu.hidden && !menu.contains(event.target)) setMenu(false); });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !menu.hidden) { setMenu(false); button.focus(); }
    });

    document.body.classList.toggle('mdc-app-page', !!document.querySelector('.app'));
    document.body.appendChild(rail);
    document.body.appendChild(menu);
    document.body.classList.add('mdc-has-rail');
  }

  function shortenChatActions() {
    const labels = { livePreviewToggle: '预览', projectSidebarToggle: '项目栏', quotaBtn: '额度', openProjectFolder: '文件', refreshBtn: '刷新', inspToggle: '进展', flowToggle: '步骤' };
    for (const [id, label] of Object.entries(labels)) {
      const button = document.getElementById(id);
      if (!button) continue;
      if (id === 'projectSidebarToggle') {
        const span = button.querySelector('span');
        if (span) span.textContent = label;
      } else {
        for (const node of button.childNodes) {
          if (node.nodeType === Node.TEXT_NODE && node.textContent.trim()) node.textContent = ' ' + label;
        }
      }
      if (!button.title) button.title = label;
    }
  }


  function bindComposerTools() {
    const toggle = document.querySelector('#composerTools');
    const menu = document.querySelector('#composerToolsMenu');
    if (!toggle || !menu || toggle.dataset.bound === '1') return;
    toggle.dataset.bound = '1';
    toggle.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); menu.hidden = !menu.hidden; });
    menu.addEventListener('click', (event) => { if (event.target.closest('button')) menu.hidden = true; });
    document.addEventListener('click', (event) => { if (!menu.contains(event.target) && event.target !== toggle) menu.hidden = true; });
  }

  function settingsAppearance() {
    if (location.pathname !== '/settings.html' || document.querySelector('#mdc-appearance-section')) return;
    const main = document.querySelector('main');
    if (!main) return;
    const section = document.createElement('section');
    section.id = 'mdc-appearance-section';
    section.className = 'ui-card';
    section.style.marginBottom = '16px';
    section.innerHTML = '<h2>界面密度</h2><p class="ui-sub">只调整页面间距，不改变业务数据。系统只提供浅色商业主题。</p><div class="ui-row"><select id="mdcDensityMode" aria-label="界面密度"><option value="comfortable">舒适</option><option value="compact">紧凑</option></select><button class="ui-btn" type="button" id="mdcAppearanceSave">保存密度</button><span id="mdcAppearanceHint" class="ui-badge">本机设置</span></div>';
    main.insertBefore(section, main.firstChild);
    const densitySelect = section.querySelector('#mdcDensityMode');
    densitySelect.value = read(STORE_DENSITY, 'comfortable');
    section.querySelector('#mdcAppearanceSave')?.addEventListener('click', () => {
      applyDensity(densitySelect.value);
      const hint = section.querySelector('#mdcAppearanceHint');
      if (hint) hint.textContent = '已保存';
    });
  }

  async function mdcApi(path, options = {}) {
    let token = '';
    try { token = (await window.mdcAuth?.getToken?.()) || ''; } catch { /* preload absent in browser */ }
    const headers = { ...(options.headers || {}) };
    if (token) headers['x-mdc-token'] = token;
    if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
    const response = await fetch(path, { ...options, cache: 'no-store', headers });
    let data = null;
    const text = await response.text();
    try { data = text ? JSON.parse(text) : null; } catch { data = { raw: text }; }
    if (!response.ok) {
      const error = new Error(data?.error || ('HTTP ' + response.status));
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function escapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTime(value) {
    const date = new Date(value || 0);
    if (!Number.isFinite(date.getTime()) || !value) return '—';
    return date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  }
  function statusBadge(status) {
    const text = String(status || 'unknown');
    const lower = text.toLowerCase();
    const tone = /completed|approved|passed|success|enabled|online/.test(lower) ? 'good'
      : /blocked|failed|denied|error|offline/.test(lower) ? 'bad'
        : /running|review|testing|pending|warning|queued/.test(lower) ? 'warn' : 'info';
    return `<span class="ui-badge ${tone}">${escapeHtml(text)}</span>`;
  }

  const LEGACY_UNAVAILABLE = {
    '/memory.html': ['Agent 记忆', '/api/agent-memory'],
    '/liveware.html': ['小工具', '/api/liveware'],
    '/moments.html': ['Agent Moments', '/api/moments'],
    '/remote-access.html': ['局域网访问', '/api/remote-access'],
  };
  function legacyNotice() {
    const item = LEGACY_UNAVAILABLE[location.pathname];
    if (!item) return;
    const banner = document.createElement('div');
    banner.className = 'ui-error';
    banner.style.cssText = 'margin:14px 24px 0;font-size:11px;line-height:1.7';
    banner.innerHTML = '<b>兼容提示：</b>“' + item[0] + '”是旧版辅助页，当前 2.1.3 后端尚未接入该模块 API。页面与入口保留，不伪造数据；相关能力请使用团队/任务/质量/上下文/设置中心。';
    document.body.insertBefore(banner, document.body.firstChild);
  }
  const nativeFetch = window.fetch?.bind(window);
  if (nativeFetch) {
    window.fetch = async (input, init) => {
      const url = String(typeof input === 'string' ? input : input?.url || '');
      const path = (() => { try { return new URL(url, location.href).pathname; } catch { return url; } })();
      const unavailable = Object.values(LEGACY_UNAVAILABLE).find(([, api]) => path === api || path.startsWith(api + '/'));
      if (unavailable) {
        return new Response(JSON.stringify({ error: unavailable[0] + ' 旧模块未接入当前后端；请使用新版中心。', unavailable: true }), { status: 503, headers: { 'content-type': 'application/json' } });
      }
      return nativeFetch(input, init);
    };
  }
  window.mdcLegacyUnavailable = LEGACY_UNAVAILABLE;

  window.mdcApi = mdcApi;
  window.mdcEscape = escapeHtml;
  window.mdcTime = fmtTime;
  window.mdcStatusBadge = statusBadge;
  window.mdcDensity = { apply: applyDensity };

  applyDensity(read(STORE_DENSITY, 'comfortable'));
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { createRail(); settingsAppearance(); shortenChatActions(); bindComposerTools(); legacyNotice(); reviewBanner(); }, { once: true });
  } else {
    createRail();
    settingsAppearance();
    shortenChatActions();
    bindComposerTools();
    legacyNotice();
    reviewBanner();
  }
})();
