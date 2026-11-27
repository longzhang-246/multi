'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('visualConsole', {
  open: (sessionId) => ipcRenderer.invoke('visual:open', sessionId),
  list: () => ipcRenderer.invoke('visual:list'),
});

// 凭据只通过 IPC 交给当前窗口，不进入 URL、Referer 或 EventSource query。
contextBridge.exposeInMainWorld('mdcAuth', {
  getToken: () => ipcRenderer.invoke('auth:get-token'),
  refreshToken: () => ipcRenderer.invoke('auth:refresh-token'),
});

contextBridge.exposeInMainWorld('mdcClipboard', {
  readText: () => ipcRenderer.invoke('mdc:clipboard-read'),
  writeText: (text) => ipcRenderer.invoke('mdc:clipboard-write', text),
});

contextBridge.exposeInMainWorld('mdcShell', {
  openFolder: (folder) => ipcRenderer.invoke('mdc:open-folder', folder),
});

contextBridge.exposeInMainWorld('mdcDesktop', {
  chooseFolder: () => ipcRenderer.invoke('mdc:choose-folder'),
  openSettings: () => ipcRenderer.invoke('mdc:open-settings'),
  openQuota: () => ipcRenderer.invoke('mdc:open-quota'),
  toggleQuota: () => ipcRenderer.invoke('mdc:quota-toggle'),
  collapseQuota: () => ipcRenderer.invoke('mdc:quota-collapse'),
  expandQuota: () => ipcRenderer.invoke('mdc:quota-expand'),
  openExternal: (url) => ipcRenderer.invoke('mdc:open-external', url),
});

contextBridge.exposeInMainWorld('mdcQuota', {
  fitHeight: (height) => ipcRenderer.invoke('mdc:quota-fit-height', height),
});

contextBridge.exposeInMainWorld('mdcWindow', {
  minimize: () => ipcRenderer.invoke('mdc:window-minimize'),
  toggleMaximize: () => ipcRenderer.invoke('mdc:window-toggle-maximize'),
  close: () => ipcRenderer.invoke('mdc:window-close'),
  isMaximized: () => ipcRenderer.invoke('mdc:window-is-maximized'),
});

function installAppleChrome() {
  if (document.getElementById('mdc-titlebar')) return;
  document.documentElement.classList.add('mdc-shell');
  const style = document.createElement('style');
  style.id = 'mdc-titlebar-style';
  style.textContent = `
    html.mdc-shell body{padding-top:42px!important}
    html.mdc-shell .app{height:calc(100vh - 64px - 42px)!important;min-height:540px}
    #mdc-titlebar{position:fixed;inset:0 0 auto 0;height:42px;z-index:2147483000;display:flex;align-items:center;
      padding:0 14px;background:rgba(244,248,245,.94);border-bottom:1px solid rgba(184,205,190,.45);
      box-shadow:0 1px 0 rgba(255,255,255,.7) inset,0 2px 10px rgba(20,45,31,.06);
      backdrop-filter:blur(24px) saturate(1.2);-webkit-backdrop-filter:blur(24px) saturate(1.2);
      font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI","Microsoft YaHei",sans-serif;
      color:#4d6557;user-select:none;-webkit-app-region:drag}
    #mdc-titlebar .mdc-lights{display:flex;gap:9px;align-items:center;flex:none;-webkit-app-region:no-drag}
    #mdc-titlebar button{-webkit-app-region:no-drag;pointer-events:auto}
    #mdc-titlebar .mdc-light{width:16px;height:16px;border-radius:50%;border:0;padding:0;position:relative;cursor:default;
      box-shadow:inset 0 0 0 1px rgba(0,0,0,.12);transition:filter .15s}
    #mdc-titlebar .mdc-light:hover{filter:brightness(.92)}
    #mdc-titlebar .mdc-light:after{position:absolute;inset:0;display:grid;place-items:center;font-size:10px;font-weight:800;
      color:rgba(40,40,40,.7);opacity:0;transition:opacity .15s;line-height:1}
    #mdc-titlebar .mdc-lights:hover .mdc-light:after{opacity:1}
    #mdc-titlebar .mdc-close{background:#ff5f57}
    #mdc-titlebar .mdc-close:after{content:"×"}
    #mdc-titlebar .mdc-min{background:#febc2e}
    #mdc-titlebar .mdc-min:after{content:"−"}
    #mdc-titlebar .mdc-max{background:#28c840}
    #mdc-titlebar .mdc-max:after{content:"+"}
    #mdc-titlebar .mdc-title{position:absolute;left:50%;transform:translateX(-50%);font-size:13px;font-weight:700;
      letter-spacing:.05em;color:rgba(43,75,56,.82);pointer-events:none;white-space:nowrap}
    #mdc-titlebar .mdc-title b{color:#24543c;font-weight:800}
    #mdc-titlebar .mdc-right{display:none}
    #mdc-titlebar .mdc-global-refresh{position:absolute;right:14px;top:9px;height:24px;padding:0 9px;border:1px solid #cfe3d7;
      border-radius:7px;background:rgba(255,255,255,.9);color:#2c6b4f;font:700 10px "Segoe UI","Microsoft YaHei",sans-serif;
      cursor:pointer;display:none;align-items:center;gap:3px;box-shadow:0 1px 4px rgba(20,45,31,.08)}
    #mdc-titlebar .mdc-global-refresh.show{display:flex}
    #mdc-titlebar .mdc-global-refresh:hover{background:#eef8f2}
    html.mdc-shell .bubble{font-size:14px!important}
    html.mdc-shell small{font-size:11px!important}
    html.mdc-shell .app button{font-size:11px!important}
    html.mdc-shell .meta{font-size:11px!important}
    html.mdc-shell .meta b{font-size:12px!important}
    html.mdc-shell .role-tag,html.mdc-shell .model-tag{font-size:9px!important}
    html.mdc-shell .hint,html.mdc-shell .subline,html.mdc-shell .context,html.mdc-shell .task-meta,
    html.mdc-shell .step-copy small,html.mdc-shell .side-foot .rules-entry,html.mdc-shell .api-copy small{font-size:11px!important}
    html.mdc-shell .brand-sub,html.mdc-shell .caption,html.mdc-shell .group-last,html.mdc-shell .group-models,
    html.mdc-shell .group-time,html.mdc-shell .mini-count,html.mdc-shell .foot-hints,html.mdc-shell .day,
    html.mdc-shell .role-tag,html.mdc-shell .model-tag,html.mdc-shell .quote,html.mdc-shell .mini,
    html.mdc-shell .badge,html.mdc-shell .task-btn,html.mdc-shell .task-mode,html.mdc-shell .draft,
    html.mdc-shell .kicker,html.mdc-shell .delivery-summary,html.mdc-shell .step-top,html.mdc-shell .step-card p,
    html.mdc-shell .step-item,html.mdc-shell .usage-row,html.mdc-shell .usage-model,html.mdc-shell .usage-global,
    html.mdc-shell .section-head span,html.mdc-shell .blocked,html.mdc-shell .handoff-meta,html.mdc-shell .event{font-size:10px!important}
    html.mdc-shell .side-foot .rules-entry{padding-top:6px;padding-bottom:6px}
    html.mdc-shell body:has(> .app){height:100vh;padding:42px 12px 0!important;overflow:hidden;display:flex;flex-direction:column}
    html.mdc-shell body:has(> .app) .strip{height:28px;padding-bottom:4px;flex:none}
    html.mdc-shell body:has(> .app) .app{flex:1 1 auto!important;height:auto!important;min-height:0!important;border-radius:16px}
    html.mdc-shell .app{border-radius:14px}
    @media(max-width:720px){html.mdc-shell body{padding-top:38px!important}#mdc-titlebar{height:38px;padding:0 10px}
      html.mdc-shell body:has(> .app){padding:38px 6px 0!important}
      html.mdc-shell body:has(> .app) .app{height:auto!important}}
  `;
  document.head.appendChild(style);
  const bar = document.createElement('div');
  bar.id = 'mdc-titlebar';
  bar.innerHTML = `<div class="mdc-lights"><button class="mdc-light mdc-close" id="mdcClose" type="button" aria-label="关闭"></button><button class="mdc-light mdc-min" id="mdcMin" type="button" aria-label="最小化"></button><button class="mdc-light mdc-max" id="mdcMax" type="button" aria-label="最大化"></button></div><div class="mdc-title"><b>Multi</b></div><button class="mdc-global-refresh" id="mdcGlobalRefresh" type="button" aria-label="刷新当前页面">↻ 刷新</button>`;
  document.body.appendChild(bar);
  document.getElementById('mdcClose').addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); ipcRenderer.invoke('mdc:window-close'); });
  const globalRefresh = document.getElementById('mdcGlobalRefresh');
  globalRefresh.addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); window.location.reload(); });
  const showGlobalRefresh = () => {
    const hasOwnRefresh = ['refreshBtn', 'refreshSettings', 'refreshUsage', 'refresh', 'refreshPage']
      .some((id) => document.getElementById(id));
    globalRefresh.classList.toggle('show', !hasOwnRefresh);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showGlobalRefresh, { once: true });
  else setTimeout(showGlobalRefresh, 50);
  document.getElementById('mdcMin').addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); ipcRenderer.invoke('mdc:window-minimize'); });
  document.getElementById('mdcMax').addEventListener('click', (event) => { event.preventDefault(); event.stopPropagation(); ipcRenderer.invoke('mdc:window-toggle-maximize'); });
  bar.addEventListener('dblclick', (event) => {
    if (event.target.closest('button')) return;
    window.mdcWindow.toggleMaximize();
  });
}

function installScrollNav() {
  if (document.getElementById('mdc-scroll-nav') || document.getElementById('stream')) return;
  const style = document.createElement('style');
  style.textContent = `
    #mdc-scroll-nav{position:fixed;right:15px;bottom:64px;z-index:2147482000;display:none;flex-direction:column;gap:7px}
    #mdc-scroll-nav.show{display:flex}
    #mdc-scroll-nav button{width:34px;height:34px;border-radius:50%;border:1px solid #cfe3d7;background:rgba(255,255,255,.97);color:#2c6b4f;
      box-shadow:0 6px 18px rgba(20,45,31,.16);font-size:17px;font-weight:800;cursor:pointer;display:grid;place-items:center;padding:0}
    #mdc-scroll-nav button:hover{background:#eef8f2}
  `;
  document.head.appendChild(style);
  const nav = document.createElement('div');
  nav.id = 'mdc-scroll-nav';
  nav.innerHTML = '<button type="button" data-scroll="top" aria-label="回到顶部">↑</button><button type="button" data-scroll="bottom" aria-label="滚到底部">↓</button>';
  document.body.appendChild(nav);
  const update = () => {
    const doc = document.scrollingElement || document.documentElement;
    nav.classList.toggle('show', doc.scrollHeight > window.innerHeight + 40);
  };
  nav.addEventListener('click', (event) => {
    const button = event.target.closest('[data-scroll]');
    if (!button) return;
    window.scrollTo({ top: button.dataset.scroll === 'top' ? 0 : document.scrollingElement.scrollHeight, behavior: 'smooth' });
  });
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  setTimeout(update, 400);
  setTimeout(update, 1200);
}

if (ipcRenderer.sendSync('mdc:is-main-window')) {
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { installAppleChrome(); installScrollNav(); }, { once: true });
  else { installAppleChrome(); installScrollNav(); }
}
