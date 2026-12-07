'use strict';

const { app, BrowserWindow, Menu, ipcMain, dialog, shell, screen, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

if (process.platform === 'win32') app.setAppUserModelId('com.multi.aistudio');

const root = path.join(__dirname, '..');
const appVersion = require('../package.json').version;
ipcMain.handle('mdc:open-external', async (_event, url) => {
  const target = String(url || '');
  if (!/^https?:\/\//i.test(target)) throw new Error('只允许打开 HTTP(S) 链接');
  await shell.openExternal(target);
  return true;
});
ipcMain.handle('mdc:clipboard-read', () => clipboard.readText());
ipcMain.handle('mdc:clipboard-write', (_event, text) => { clipboard.writeText(String(text || '')); return true; });

ipcMain.handle('mdc:open-folder', async (_event, target) => {
  const folder = path.resolve(String(target || ''));
  if (!folder || !fs.existsSync(folder)) throw new Error('文件夹不存在：' + folder);
  if (!fs.statSync(folder).isDirectory()) throw new Error('目标不是文件夹：' + folder);
  const error = await shell.openPath(folder);
  if (error) throw new Error(error);
  return true;
});

ipcMain.handle('mdc:choose-folder', async () => {
  const result = await dialog.showOpenDialog(BrowserWindow.getFocusedWindow() || undefined, {
    title: '选择项目文件夹',
    properties: ['openDirectory', 'createDirectory'],
  });
  return result.canceled || !result.filePaths.length ? null : result.filePaths[0];
});

ipcMain.handle('mdc:open-quota', async () => {
  if (!serverUrl) throw new Error('Supervisor 尚未启动');
  await createQuotaWindow();
  return true;
});

ipcMain.handle('mdc:quota-collapse', async () => setQuotaCollapsed(true));
ipcMain.handle('mdc:quota-expand', async () => setQuotaCollapsed(false));
ipcMain.handle('mdc:quota-fit-height', (event, requestedHeight) => {
  if (!quotaWindow || quotaWindow.isDestroyed() || event.sender !== quotaWindow.webContents) return false;
  const area = screen.getDisplayMatching(quotaWindow.getBounds()).workArea;
  const bounds = quotaWindow.getBounds();
  const height = Math.max(180, Math.min(Number(requestedHeight) || bounds.height, area.height - 48));
  const y = Math.max(area.y + 8, Math.min(bounds.y, area.y + area.height - height - 8));
  quotaWindow.setBounds({ x: bounds.x, y: Math.round(y), width: bounds.width, height: Math.round(height) });
  return true;
});
ipcMain.handle('mdc:quota-toggle', async () => {
  if (quotaWindow && !quotaWindow.isDestroyed()) {
    if (quotaWindow.isVisible()) {
      quotaWindow.hide();
      return { visible: false };
    }
    if (quotaCollapsed) await setQuotaCollapsed(false);
    else {
      quotaWindow.show();
      quotaWindow.setAlwaysOnTop(true, 'floating');
      quotaWindow.moveTop();
    }
    return { visible: true };
  }
  await createQuotaWindow();
  return { visible: Boolean(quotaWindow && !quotaWindow.isDestroyed()) };
});

ipcMain.on('mdc:is-main-window', (event) => {
  event.returnValue = Boolean(mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents);
});
ipcMain.handle('mdc:window-minimize', (event) => BrowserWindow.fromWebContents(event.sender)?.minimize());
ipcMain.handle('mdc:window-toggle-maximize', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  if (!win) return false;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
  return win.isMaximized();
});
ipcMain.handle('mdc:window-close', (event) => BrowserWindow.fromWebContents(event.sender)?.close());
ipcMain.handle('mdc:window-is-maximized', (event) => BrowserWindow.fromWebContents(event.sender)?.isMaximized() || false);

ipcMain.handle('mdc:open-settings', async () => {
  if (!serverUrl) throw new Error('Supervisor 尚未启动');
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 1080,
    height: 820,
    minWidth: 860,
    minHeight: 640,
    title: 'Multi',
    backgroundColor: '#f3f7f4',
    icon: path.join(root, 'assets', 'icon.png'),
    parent: mainWindow || undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  windowTokens.set(String(settingsWindow.id), dashboardToken);
  settingsWindow.setMenuBarVisibility(false);
  settingsWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  settingsWindow.webContents.on('did-fail-load', (_event, code, description, failedUrl) => {
    if (settingsWindow && !settingsWindow.isDestroyed()) {
      settingsWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`<h2>设置窗口加载失败</h2><p>${code} ${description}</p><p>${failedUrl}</p><p>请关闭窗口后重试。</p>`)}`);
    }
  });
  await settingsWindow.loadURL(`${serverUrl}/settings.html`);
  settingsWindow.show();
  settingsWindow.on('closed', () => {
    windowTokens.delete(String(settingsWindow.id));
    settingsWindow = null;
  });
});
if (app.isPackaged && process.env.MDC_DESKTOP_PROFILE) app.setPath('userData', path.resolve(process.env.MDC_DESKTOP_PROFILE));
const releaseHome = app.isPackaged ? path.join(app.getPath('userData'), 'studio') : null;
const releaseData = releaseHome ? path.join(releaseHome, 'data') : null;
const visualTest = process.argv.includes('--visual-test');
const capture = process.argv.includes('--capture');
const dashboardTest = process.argv.includes('--dashboard-test');
const attachTestArg = process.argv.find((arg) => arg.startsWith('--attach-test='));
const attachTestSessionId = attachTestArg ? attachTestArg.slice('--attach-test='.length) : '';
const windows = new Map();
const remoteSessions = new Map(); // windowId -> { win, sessionId }
const windowTokens = new Map(); // windowId -> short-lived credential

let serverHandle = null;
let serverUrl = null;
let supervisorToken = '';
let dashboardToken = '';
let dashboardTokenExpiresAt = 0;
let mainWindow = null;
let splashWindow = null;
let splashShownAt = 0;
let splashSettleTimer = null;
let settingsWindow = null;
let quotaWindow = null;
let quotaCollapsed = false;
let visualWindows = null;
let supervisorChild = null;
let supervisorOwned = false;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function supervisorStatePath() {
  return path.resolve(process.env.MDC_SUPERVISOR_STATE_PATH || path.join(releaseData || path.join(root, 'data'), 'supervisor.json'));
}

async function healthy(url) {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function supervisorInfo(url) {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

async function stopStaleSupervisor(pid) {
  if (!pid) return;
  try {
    spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    await new Promise((resolve) => setTimeout(resolve, 500));
  } catch {
    /* best effort */
  }
}

async function ensureSupervisor() {
  const statePath = supervisorStatePath();
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (state.url && state.token && (await healthy(state.url))) {
      const info = await supervisorInfo(state.url);
      if (info && info.supervisorProtocol === 2) {
        console.log(`using supervisor pid=${state.pid} ${state.url}`);
        return state;
      }
      // 1.0.8 left a detached supervisor behind. It still writes v1 state and can
      // overwrite a migrated v2 state, so never attach to an incompatible supervisor.
      await stopStaleSupervisor(state.pid);
      try { fs.rmSync(statePath, { force: true }); } catch { /* ignore */ }
    }
  } catch {
    /* no existing supervisor */
  }

  const script = path.join(root, 'dist', 'src', 'supervisor-main.js');
  if (!fs.existsSync(script)) throw new Error(`Supervisor 脚本不存在: ${script}`);
  const env = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: '1',
    MDC_LEADERSHIP_GROUP: '1',
    MDC_WORKBUDDY_GATEWAY: '1',
    ...(process.env.MDC_LEADERSHIP_ROOT ? { MDC_LEADERSHIP_ROOT: process.env.MDC_LEADERSHIP_ROOT } : {}),
    MDC_NO_BUDGET_LIMITS: '1',
    MDC_DASHBOARD_DIR: path.join(root, 'dashboard'),
    ...(process.env.MDC_DATA_DIR ? { MDC_SUPERVISOR_DATA_DIR: process.env.MDC_DATA_DIR } : {}),
  };
  if (releaseHome) {
    const config = path.join(releaseHome, 'config');
    fs.mkdirSync(config, { recursive: true });
    for (const name of ['budget.json', 'cost-policy.json']) {
      try { fs.copyFileSync(path.join(root, 'config', name), path.join(config, name), fs.constants.COPYFILE_EXCL); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const node = path.join(root, 'runtime', 'node');
    const git = path.join(root, 'runtime', 'git', 'cmd');
    env.PATH = [node, git, process.env.PATH || ''].join(path.delimiter);
    delete env.ELECTRON_RUN_AS_NODE;
    env.MDC_NODE_EXEC_PATH = path.join(node, 'node.exe');
    env.MDC_SUPERVISOR_BASE_DIR = releaseHome;
    env.MDC_SUPERVISOR_DATA_DIR = releaseData;
    env.MDC_SUPERVISOR_STATE_PATH = statePath;
  }
  supervisorChild = spawn(env.MDC_NODE_EXEC_PATH || process.execPath, [script], {
    cwd: root,
    env,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  supervisorChild.unref();
  supervisorOwned = true;

  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    await delay(250);
    try {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (state.url && state.token && (await healthy(state.url))) {
        console.log(`supervisor started pid=${state.pid} ${state.url}`);
        return state;
      }
    } catch {
      /* not ready */
    }
  }
  throw new Error('Supervisor 启动超时，请查看 logs/supervisor.log');
}

function adminHeaders(extra = {}) {
  return {
    ...extra,
    ...(supervisorToken ? { authorization: `Bearer ${supervisorToken}` } : {}),
  };
}

function adminFetch(pathname, options = {}) {
  return fetch(`${serverUrl}${pathname}`, {
    ...options,
    headers: adminHeaders(options.headers || {}),
  });
}

ipcMain.handle('auth:get-token', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const windowId = win ? String(win.id) : '';
  let token = windowId ? (windowTokens.get(windowId) || '') : '';
  if (!token || (dashboardTokenExpiresAt > 0 && Date.now() > dashboardTokenExpiresAt - 60_000)) {
    try {
      const credential = await issueCredential('dashboard');
      dashboardToken = credential?.token || '';
      dashboardTokenExpiresAt = Date.parse(credential?.expiresAt || '') || 0;
      for (const id of windowTokens.keys()) windowTokens.set(id, dashboardToken);
      token = dashboardToken;
    } catch {
      token = dashboardToken || token;
    }
  }
  return token;
});

ipcMain.handle('auth:refresh-token', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);
  const credential = await issueCredential('dashboard');
  dashboardToken = credential?.token || '';
  dashboardTokenExpiresAt = Date.parse(credential?.expiresAt || '') || 0;
  for (const id of windowTokens.keys()) windowTokens.set(id, dashboardToken);
  if (win) windowTokens.set(String(win.id), dashboardToken);
  return dashboardToken;
});

async function issueCredential(scope, sessionId) {
  const response = await adminFetch('/api/auth/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(scope === 'session' ? { scope, sessionId } : { scope: 'dashboard' }),
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `auth HTTP ${response.status}`);
  return body.credential;
}

function createVisualWindowManager(server) {
  const { VisualWindowManager } = require(path.join(root, 'dist', 'src', 'core', 'visual', 'window-manager.js'));
  const host = {
    async open(session, title, url) {
      const win = new BrowserWindow({
        width: 980,
        height: 660,
        minWidth: 720,
        minHeight: 480,
        title,
        backgroundColor: '#070b10',
        show: false,
        webPreferences: {
          preload: path.join(__dirname, 'preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const windowId = String(win.id);
      windows.set(windowId, win);
      win.on('closed', () => {
        windows.delete(windowId);
        visualWindows?.handleWindowClosed(windowId).catch(() => {});
      });
      await win.loadURL(`${server.url}${url}`);
      win.show();
      return windowId;
    },
    async close(windowId) {
      const win = windows.get(windowId);
      if (!win || win.isDestroyed()) return;
      await new Promise((resolve) => {
        win.once('closed', resolve);
        win.close();
      });
    },
    async focus(windowId) {
      const win = windows.get(windowId);
      if (!win || win.isDestroyed()) return;
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    },
  };
  return new VisualWindowManager(host, server.visual, (sessionId) => `/visual.html?session=${encodeURIComponent(sessionId)}`);
}

async function openRemoteSession(sessionId) {
  const existing = [...remoteSessions.entries()].find(([, value]) => value.sessionId === sessionId);
  if (existing) {
    const win = existing[1].win;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
      return existing[0];
    }
  }

  const response = await adminFetch(`/api/visual/sessions/${encodeURIComponent(sessionId)}/attach`, {
    method: 'POST',
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `attach HTTP ${response.status}`);
  const session = body.session;
  const credential = await issueCredential('session', sessionId);
  const pageToken = credential?.token || '';

  const win = new BrowserWindow({
    width: 980,
    height: 660,
    minWidth: 720,
    minHeight: 480,
    title: `${session.identity.agentName} · ${session.identity.provider}`,
    backgroundColor: '#070b10',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  const windowId = String(win.id);
  remoteSessions.set(windowId, { win, sessionId });
  windowTokens.set(windowId, pageToken);
  windows.set(windowId, win);
  win.on('closed', () => {
    windows.delete(windowId);
    remoteSessions.delete(windowId);
    windowTokens.delete(windowId);
    adminFetch(`/api/visual/sessions/${encodeURIComponent(sessionId)}/detach`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ windowId }),
    }).catch(() => {});
  });
  await win.loadURL(`${serverUrl}/visual.html?session=${encodeURIComponent(sessionId)}`);
  win.show();
  return windowId;
}

async function closeRemoteWindow(windowId) {
  const entry = remoteSessions.get(windowId);
  const win = windows.get(windowId);
  if (!win || win.isDestroyed()) return;
  await new Promise((resolve) => {
    win.once('closed', resolve);
    win.close();
  });
  if (entry) {
    remoteSessions.delete(windowId);
    windows.delete(windowId);
  }
}

function registerRemoteIpc() {
  ipcMain.handle('visual:open', (_event, sessionId) => openRemoteSession(String(sessionId)));
  ipcMain.handle('visual:list', () =>
    [...remoteSessions.entries()].map(([windowId, value]) => ({
      windowId,
      sessionId: value.sessionId,
      title: value.win.getTitle(),
    })),
  );
}

async function showSplash() {
  if (splashWindow && !splashWindow.isDestroyed()) return;
  splashWindow = new BrowserWindow({
    width: 560,
    height: 340,
    frame: false,
    resizable: false,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#07130d',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  splashShownAt = Date.now();
  await splashWindow.loadFile(path.join(__dirname, 'splash.html'), { query: { version: appVersion } });
  if (splashWindow && !splashWindow.isDestroyed()) splashWindow.show();
  splashSettleTimer = setTimeout(() => {
    if (splashWindow && !splashWindow.isDestroyed()) {
      splashWindow.webContents.executeJavaScript("document.body.classList.add('settled')").catch(() => {});
    }
  }, 2600);
}

async function closeSplash() {
  if (splashSettleTimer) { clearTimeout(splashSettleTimer); splashSettleTimer = null; }
  if (!splashWindow || splashWindow.isDestroyed()) return;
  splashWindow.close();
  splashWindow = null;
}

let quotaPositionTimer = null;
function positionQuotaWindow() {
  if (!quotaWindow || quotaWindow.isDestroyed() || !mainWindow || mainWindow.isDestroyed()) return;
  const mainBounds = mainWindow.getBounds();
  const area = screen.getDisplayMatching(mainBounds).workArea;
  const width = quotaCollapsed ? 56 : Math.min(360, Math.max(300, mainBounds.width - 48));
  const height = quotaCollapsed ? 150 : Math.min(660, Math.max(500, mainBounds.height - 96));
  const gap = 10;
  let x = mainBounds.x + mainBounds.width + gap;
  if (x + width > area.x + area.width - 8) {
    const left = mainBounds.x - width - gap;
    x = left >= area.x + 8 ? left : area.x + area.width - width - 8;
  }
  x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  const y = Math.max(area.y + 8, Math.min(mainBounds.y + 52, area.y + area.height - height - 8));
  quotaWindow.setBounds({ x: Math.round(x), y: Math.round(y), width, height });
  quotaWindow.setAlwaysOnTop(true, 'floating');
}
function scheduleQuotaPosition() {
  if (quotaPositionTimer) clearTimeout(quotaPositionTimer);
  quotaPositionTimer = setTimeout(() => { quotaPositionTimer = null; positionQuotaWindow(); }, 90);
}

async function setQuotaCollapsed(collapsed) {
  quotaCollapsed = Boolean(collapsed);
  if (!quotaWindow || quotaWindow.isDestroyed()) return false;
  if (quotaCollapsed) {
    try {
      await mainWindow.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('mdc-quota-collapsed', { detail: true }));`);
    } catch { /* main window may still be loading */ }
    quotaWindow.hide();
    return true;
  }
  try {
    quotaWindow.setResizable(true);
    positionQuotaWindow();
  } catch (error) {
    console.error('额度面板展开定位失败:', error);
  }
  quotaWindow.show();
  quotaWindow.setAlwaysOnTop(true, 'floating');
  quotaWindow.moveTop();
  try {
    await quotaWindow.webContents.executeJavaScript(`document.body.classList.remove('collapsed');`);
  } catch { /* renderer may still be loading */ }
  try {
    await mainWindow.webContents.executeJavaScript(`window.dispatchEvent(new CustomEvent('mdc-quota-collapsed', { detail: false }));`);
  } catch { /* main window may still be loading */ }
  return true;
}

async function createQuotaWindow() {
  if (quotaWindow && !quotaWindow.isDestroyed()) {
    if (quotaCollapsed) return setQuotaCollapsed(false);
    quotaWindow.show();
    return;
  }
  quotaCollapsed = false;
  const area = screen.getPrimaryDisplay().workArea;
  const width = 360;
  const height = Math.max(620, Math.min(820, area.height - 80));
  const mainBounds = mainWindow && !mainWindow.isDestroyed() ? mainWindow.getBounds() : null;
  let x = (mainBounds?.x || area.x) + (mainBounds?.width || 0) + 10;
  let y = (mainBounds?.y || area.y) + 52;
  if (x + width > area.x + area.width - 8) x = (mainBounds?.x || area.x) - width - 10;
  x = Math.max(area.x + 8, Math.min(x, area.x + area.width - width - 8));
  y = Math.max(area.y + 8, Math.min(y, area.y + area.height - height - 8));
  quotaWindow = new BrowserWindow({
    width, height, x, y,
    minWidth: 56, minHeight: 44,
    frame: false, resizable: true, alwaysOnTop: true, hasShadow: true,
    skipTaskbar: true,
    backgroundColor: '#0d1712', title: 'Multi 额度面板',
    icon: path.join(root, 'assets', 'icon.png'), show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  windowTokens.set(String(quotaWindow.id), dashboardToken);
  quotaWindow.setMenuBarVisibility(false);
  quotaWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  quotaWindow.on('closed', () => {
    if (quotaWindow) windowTokens.delete(String(quotaWindow.id));
    quotaWindow = null;
  });
  try {
    await quotaWindow.loadURL(`${serverUrl}/quota.html`);
    if (quotaWindow && !quotaWindow.isDestroyed()) {
      quotaWindow.show();
      try {
        quotaWindow.setAlwaysOnTop(true, 'floating');
        positionQuotaWindow();
      } catch (error) {
        console.error('额度面板定位失败:', error);
      }
    }
  } catch (error) {
    console.error('额度面板加载失败:', error);
  }
}

async function createDashboard() {
  const credential = await issueCredential('dashboard');
  dashboardToken = credential?.token || '';
  dashboardTokenExpiresAt = Date.parse(credential?.expiresAt || '') || 0;
  mainWindow = new BrowserWindow({
    width: Number(process.env.MDC_WINDOW_WIDTH || 1440),
    height: Number(process.env.MDC_WINDOW_HEIGHT || 920),
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#080b11',
    title: 'Multi',
    icon: path.join(root, 'assets', 'icon.png'),
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    thickFrame: true,
    hasShadow: true,
    roundedCorners: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  windowTokens.set(String(mainWindow.id), dashboardToken);
  const workArea = screen.getPrimaryDisplay().workArea;
  const initialWidth = Math.min(Number(process.env.MDC_WINDOW_WIDTH || 1440), workArea.width - 40);
  const initialHeight = Math.min(Number(process.env.MDC_WINDOW_HEIGHT || 920), workArea.height - 40);
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  mainWindow.setBounds({
    x: Math.round(workArea.x + Math.max(0, (workArea.width - initialWidth) / 2)),
    y: Math.round(workArea.y + Math.max(0, (workArea.height - initialHeight) / 2)),
    width: initialWidth,
    height: initialHeight,
  });
  const classicDashboard = process.env.MDC_CLASSIC_DASHBOARD === '1' || capture || dashboardTest || visualTest;
  const dashboardPath = classicDashboard ? '/' : '/group-chat.html';
  await mainWindow.loadURL(`${serverUrl}${dashboardPath}`);
  if (!mainWindow.isDestroyed()) {
    mainWindow.setTitle('Multi');
    mainWindow.on('page-title-updated', (event) => { event.preventDefault(); mainWindow.setTitle('Multi'); });
  }
  if (process.env.MDC_UI_TEST_MODE === '1') {
    await mainWindow.webContents.executeJavaScript('window.__MDC_UI_TEST_MODE = true;');
  }
  if (!mainWindow.isDestroyed()) mainWindow.show();
  await closeSplash();
  await createQuotaWindow();
  for (const eventName of ['move', 'resize', 'maximize', 'unmaximize', 'restore']) {
    mainWindow.on(eventName, scheduleQuotaPosition);
  }
  mainWindow.on('minimize', () => { if (quotaWindow && !quotaWindow.isDestroyed()) quotaWindow.hide(); });
  mainWindow.on('restore', () => { if (quotaWindow && !quotaWindow.isDestroyed()) { scheduleQuotaPosition(); quotaWindow.showInactive(); } });
  mainWindow.on('closed', () => {
    windowTokens.delete(String(mainWindow.id));
    mainWindow = null;
    if (quotaWindow && !quotaWindow.isDestroyed()) quotaWindow.close();
  });
}

async function runVisualTest(server) {
  const visual = server.visual;
  const dir = path.join(root, 'runs', 'visual-test');
  fs.mkdirSync(dir, { recursive: true });
  const report = { startedAt: new Date().toISOString(), windows: {}, sessions: {}, assertions: {}, logs: {}, errors: [] };
  try {
    const a = await visual.create({
      identity: {
        agentId: 'agent_alpha',
        agentName: 'Agent Alpha',
        provider: 'scripted',
        model: 'mock-alpha',
        taskId: 'task-alpha',
        taskTitle: '独立终端 Alpha',
        cwd: root,
      },
    });
    const b = await visual.create({
      identity: {
        agentId: 'agent_beta',
        agentName: 'Agent Beta',
        provider: 'scripted',
        model: 'mock-beta',
        taskId: 'task-beta',
        taskTitle: '独立终端 Beta',
        cwd: root,
      },
    });
    report.sessions.a = { id: a.id, pid: a.pid, supervised: a.supervised, jobKeeperPid: a.jobKeeperPid };
    report.sessions.b = { id: b.id, pid: b.pid, supervised: b.supervised, jobKeeperPid: b.jobKeeperPid };

    const winA = await visualWindows.attach(a.id);
    const winB = await visualWindows.attach(b.id);
    report.windows.a = winA;
    report.windows.b = winB;
    await delay(900);

    visual.writeInput(a.id, 'echo ALPHA_ONLY\r', 'agent');
    visual.writeInput(b.id, 'echo BETA_ONLY\r', 'agent');
    await delay(1100);
    const alphaHistory = visual.history(a.id);
    const betaHistory = visual.history(b.id);
    report.assertions.independentOutput =
      alphaHistory.includes('ALPHA_ONLY') &&
      betaHistory.includes('BETA_ONLY') &&
      !alphaHistory.includes('BETA_ONLY') &&
      !betaHistory.includes('ALPHA_ONLY');

    await visualWindows.closeWindow(winA);
    await delay(250);
    report.sessions.a.stateAfterClose = visual.get(a.id)?.state;
    report.sessions.b.stateAfterClose = visual.get(b.id)?.state;
    report.assertions.closeDoesNotStop = visual.get(a.id)?.state === 'detached';
    report.assertions.otherWindowUnaffected = visual.get(b.id)?.state === 'running';

    visual.writeInput(a.id, 'echo AFTER_CLOSE\r', 'agent');
    await delay(800);
    report.assertions.backgroundContinues = visual.history(a.id).includes('AFTER_CLOSE');

    const winA2 = await visualWindows.attach(a.id);
    report.windows.a2 = winA2;
    await delay(700);
    report.assertions.reopenRestoresHistory =
      visual.get(a.id)?.state === 'running' && visual.history(a.id).includes('ALPHA_ONLY');

    const takeover = visual.takeover(b.id, 'task-beta');
    report.sessions.b.takeover = takeover;
    let agentRejected = false;
    try {
      visual.writeInput(b.id, 'echo AGENT_MUST_NOT_WRITE\r', 'agent');
    } catch {
      agentRejected = true;
    }
    report.assertions.agentInputRejectedDuringTakeover = agentRejected;
    visual.writeInput(b.id, 'echo HUMAN_TAKEOVER\r', 'human');
    await delay(700);
    report.assertions.humanInputAllowed = visual.history(b.id).includes('HUMAN_TAKEOVER');
    report.assertions.agentInputDidNotRun = !visual.history(b.id).includes('AGENT_MUST_NOT_WRITE');
    visual.releaseTakeover(b.id);

    visual.writeInput(b.id, 'node tests/fixtures/ansi-colors.js\r', 'human');
    await delay(800);
    report.assertions.ansiColorOutput = visual.history(b.id).includes('ANSI_RED') && visual.history(b.id).includes('ANSI_GREEN');

    visual.writeInput(b.id, 'echo password=SuperSecret123 api_key=sk-test-should-not-log\r', 'human', true);
    await delay(900);
    visual.writeInput(b.id, 'echo TOPSECRET_ARBITRARY_FORMAT_9f3c\r', 'human', true);
    await delay(900);
    const actionText = JSON.stringify(visual.actions(b.id));
    const terminalLogPath = path.join(path.dirname(visual.get(b.id)?.logPath || ''), 'terminal.log');
    const terminalLogText = fs.existsSync(terminalLogPath) ? fs.readFileSync(terminalLogPath, 'utf8') : '';
    report.assertions.actionLogHasNoSecret =
      !actionText.includes('SuperSecret123') && !actionText.includes('sk-test-should-not-log');
    report.assertions.terminalLogHasNoSecret =
      !terminalLogText.includes('SuperSecret123') && !terminalLogText.includes('sk-test-should-not-log');
    report.assertions.arbitrarySensitiveTextHidden =
      !visual.history(b.id).includes('TOPSECRET_ARBITRARY_FORMAT_9f3c') &&
      !actionText.includes('TOPSECRET_ARBITRARY_FORMAT_9f3c') &&
      !terminalLogText.includes('TOPSECRET_ARBITRARY_FORMAT_9f3c');
    report.assertions.actionLogChainValid = visual.verifyLog(a.id) && visual.verifyLog(b.id);
    report.logs.a = visual.get(a.id)?.logPath;
    report.logs.b = visual.get(b.id)?.logPath;
    report.logs.terminalB = terminalLogPath;

    const shotDir = path.join(root, 'shots');
    fs.mkdirSync(shotDir, { recursive: true });
    report.windowDebug = [];
    for (const [key, win] of windows.entries()) {
      if (!win.isDestroyed()) {
        report.windowDebug.push({
          key,
          url: win.webContents.getURL(),
          search: await win.webContents.executeJavaScript('location.search'),
          jsSessionId: await win.webContents.executeJavaScript('window.__visualSessionId || null'),
          title: await win.webContents.executeJavaScript('document.title'),
          header: await win.webContents.executeJavaScript('document.querySelector("#agentName")?.textContent || null'),
          footer: await win.webContents.executeJavaScript('document.querySelector("#sessionId")?.textContent || null'),
        });
      }
    }
    const debugById = new Map(report.windowDebug.map((entry) => [entry.jsSessionId, entry]));
    report.assertions.windowIdentityIsolation =
      debugById.get(a.id)?.header === 'Agent Alpha' && debugById.get(b.id)?.header === 'Agent Beta';

    for (const [name, windowId] of [['visual-alpha', winA2], ['visual-beta', winB]]) {
      const win = windows.get(windowId);
      if (win && !win.isDestroyed()) {
        const image = await win.webContents.capturePage();
        fs.writeFileSync(path.join(shotDir, `${name}.png`), image.toPNG());
      }
    }

    report.finishedAt = new Date().toISOString();
    report.ok = Object.values(report.assertions).every(Boolean);
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    for (const id of [a.id, b.id]) {
      try { visual.stop(id, 'visual-test-end'); } catch { /* ignore */ }
    }
    await delay(300);
    app.exit(report.ok ? 0 : 2);
  } catch (error) {
    report.errors.push((error && error.stack) || String(error));
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error(report.errors.join('\n'));
    app.exit(1);
  }
}

async function runAttachTest(sessionId) {
  const dir = path.join(root, 'runs', 'restart-test');
  fs.mkdirSync(dir, { recursive: true });
  const report = { sessionId, startedAt: new Date().toISOString() };
  try {
    const winId = await openRemoteSession(sessionId);
    await delay(1500);
    const win = windows.get(winId);
    if (!win || win.isDestroyed()) throw new Error('可视化窗口未创建');
    const image = await win.webContents.capturePage();
    fs.mkdirSync(path.join(root, 'shots'), { recursive: true });
    fs.writeFileSync(path.join(root, 'shots', 'restart-attach.png'), image.toPNG());
    const response = await adminFetch(`/api/visual/sessions/${encodeURIComponent(sessionId)}/attach`, { method: 'POST' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error || `attach HTTP ${response.status}`);
    report.ok = true;
    report.session = body.session;
    report.historyHasBeforeRestart = String(body.session.history || '').includes('BEFORE_RESTART');
    report.windowId = winId;
    report.title = win.getTitle();
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'attach-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.historyHasBeforeRestart ? 0 : 2);
  } catch (error) {
    report.error = (error && error.stack) || String(error);
    fs.writeFileSync(path.join(dir, 'attach-report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error(report.error);
    app.exit(1);
  }
}

async function runDashboardTest() {
  const dir = path.join(root, 'runs', 'dashboard-test');
  fs.mkdirSync(dir, { recursive: true });
  const report = { startedAt: new Date().toISOString(), assertions: {}, errors: [] };
  try {
    await delay(2800);
    const buttonAvailable = await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector(".visual-open"))',
    );
    report.assertions.buttonAvailable = buttonAvailable === true;
    report.assertions.autonomyPanel = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector("#runAutonomy") && document.querySelector("#autonomyResult"))',
    )) === true;
    report.assertions.threeAiPanel = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector("#aiRoster") && document.querySelector("#gptState"))',
    )) === true;
    report.assertions.takeoverTimeline = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector("#takeoverTimeline"))',
    )) === true;
    report.assertions.dagPanel = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector("#taskDag") && document.querySelector("#parallelTimeline"))',
    )) === true;
    report.assertions.opsPanel = (await mainWindow.webContents.executeJavaScript(
      'Boolean(document.querySelector("#agentHealth") && document.querySelector("#queueList"))',
    )) === true;
    if (!buttonAvailable) throw new Error('Dashboard 没有找到终端按钮（可能没有 Agent 数据）');
    await mainWindow.webContents.executeJavaScript('document.querySelector(".visual-open").click()');

    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && remoteSessions.size === 0) await delay(250);
    report.assertions.visualWindowOpened = remoteSessions.size > 0;
    if (remoteSessions.size === 0) throw new Error('点击终端按钮后没有打开可视化窗口');
    const [windowId, entry] = [...remoteSessions.entries()][0];
    report.windowId = windowId;
    report.sessionId = entry.sessionId;
    const sessionResponse = await adminFetch(`/api/visual/sessions/${encodeURIComponent(entry.sessionId)}`);
    const sessionBody = await sessionResponse.json();
    report.assertions.sessionCreated = Boolean(sessionResponse.ok && sessionBody.session);
    report.session = sessionBody.session;

    await delay(800);
    const win = windows.get(windowId);
    if (win && !win.isDestroyed()) {
      const image = await win.webContents.capturePage();
      fs.writeFileSync(path.join(root, 'shots', 'dashboard-visual.png'), image.toPNG());
    }

    await closeRemoteWindow(windowId);
    await delay(600);
    const detachedResponse = await adminFetch(`/api/visual/sessions/${encodeURIComponent(entry.sessionId)}`);
    const detachedBody = await detachedResponse.json();
    report.assertions.windowClosed = remoteSessions.size === 0;
    report.assertions.sessionDetachedNotStopped = detachedBody.session?.state === 'detached';
    report.assertions.backendStillRunning = detachedBody.session?.state !== 'stopped';

    await adminFetch(`/api/visual/sessions/${encodeURIComponent(entry.sessionId)}/stop`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ reason: 'dashboard-test-end' }),
    });
    report.ok = Object.values(report.assertions).every(Boolean);
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    app.exit(report.ok ? 0 : 2);
  } catch (error) {
    report.errors.push((error && error.stack) || String(error));
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
    console.error(report.errors.join('\n'));
    app.exit(1);
  }
}

async function start() {
  const { startServer } = require(path.join(root, 'dist', 'src', 'server.js'));

  if (visualTest) {
    serverHandle = await startServer({ port: 0, baseDir: root, dataDir: process.env.MDC_DATA_DIR || path.join(root, 'data') });
    serverUrl = serverHandle.url;
    visualWindows = createVisualWindowManager(serverHandle);
    await runVisualTest(serverHandle);
    return;
  }

  if (!capture && !dashboardTest && !visualTest && process.env.MDC_NO_SPLASH !== '1') await showSplash();
  const supervisor = await ensureSupervisor();
  serverUrl = supervisor.url;
  supervisorToken = supervisor.token;
  registerRemoteIpc();
  if (attachTestSessionId) {
    await runAttachTest(attachTestSessionId);
    return;
  }
  Menu.setApplicationMenu(null);
  await createDashboard();
  if (dashboardTest) {
    await runDashboardTest();
    return;
  }

  if (capture) {
    mainWindow.webContents.once('did-finish-load', async () => {
      await delay(6000);
      if (process.env.MDC_UI_THEME === 'light' || process.env.MDC_UI_THEME === 'dark') {
        await mainWindow.webContents.executeJavaScript(`localStorage.setItem('mdc.v12.theme','${process.env.MDC_UI_THEME}'); location.reload();`);
        await delay(1200);
      }
      if (process.argv.includes('--workspace')) {
        await mainWindow.webContents.executeJavaScript("localStorage.setItem('mdc.v12.mode','devops'); location.reload();");
        await delay(3500);
        await mainWindow.webContents.executeJavaScript("document.querySelector('.file-node')?.click();");
        await delay(1200);
        await mainWindow.webContents.executeJavaScript("document.getElementById('devopsDiff')?.click();");
        await delay(1200);
      }
      if (process.argv.includes('--rules')) {
        await mainWindow.webContents.executeJavaScript("localStorage.setItem('mdc.v12.mode','devops'); location.reload();");
        await delay(2500);
        await mainWindow.webContents.executeJavaScript("document.getElementById('rulesCenter')?.scrollIntoView({block:'start'});");
        await delay(1200);
      }
      const image = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.join(root, 'shots'), { recursive: true });
      fs.writeFileSync(path.join(root, 'shots', 'dashboard.png'), image.toPNG());
      const windowState = { at: new Date().toISOString(), normal: { width: mainWindow.getBounds().width, height: mainWindow.getBounds().height } };
      mainWindow.minimize();
      await delay(350);
      windowState.minimized = mainWindow.isMinimized();
      mainWindow.maximize();
      await delay(350);
      windowState.maximized = mainWindow.isMaximized();
      windowState.maximizedBounds = mainWindow.getBounds();
      mainWindow.unmaximize();
      await delay(350);
      windowState.restored = !mainWindow.isMaximized() && !mainWindow.isMinimized();
      windowState.restoredBounds = mainWindow.getBounds();
      fs.writeFileSync(path.join(root, 'shots', 'window-state.json'), JSON.stringify(windowState, null, 2));
      // capture 是开发/验收模式；如果 Supervisor 是本进程启动的，结束它，
      // 避免 detached 子进程持有 stdout 让 npm 管道不退出。
      if (supervisorOwned) {
        try {
          const state = JSON.parse(fs.readFileSync(supervisorStatePath(), 'utf8'));
          spawn('taskkill', ['/PID', String(state.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
          await delay(400);
          fs.rmSync(supervisorStatePath(), { force: true });
        } catch {
          /* ignore */
        }
      }
      app.exit(0);
    });
  }
}

app.whenReady().then(start).catch((error) => {
  console.error('启动失败:', error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  if (!visualTest) app.quit();
});

app.on('before-quit', () => {
  if (serverHandle) {
    serverHandle.close().catch(() => {});
    serverHandle = null;
  }
});
