'use strict';
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const serverUrl = 'http://127.0.0.1:7791';
let mainWindow = null;
let serverProcess = null;
let startedServer = false;

async function healthy() {
  try {
    const response = await fetch(serverUrl + '/api/health', { signal: AbortSignal.timeout(1200) });
    return response.ok;
  } catch { return false; }
}

async function startServer() {
  if (await healthy()) return;
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  const log = fs.openSync(path.join(root, 'data', 'desktop-server.log'), 'a');
  const bundledNode = path.join(root, 'runtime', 'node.exe');
  const nodeExe = fs.existsSync(bundledNode) ? bundledNode : (process.env.MULTI_NODE || 'node');
  serverProcess = spawn(nodeExe, ['dist/src/cli.js', 'serve'], {
    cwd: root,
    env: { ...process.env },
    windowsHide: true,
    stdio: ['ignore', log, log],
  });
  startedServer = true;
  serverProcess.on('exit', () => { serverProcess = null; });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    if (await healthy()) return;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  throw new Error('本地服务启动超时，请查看 data\\desktop-server.log');
}

function stopServer() {
  if (!startedServer || !serverProcess) return;
  const pid = serverProcess.pid;
  try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {}
  serverProcess = null;
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 1080,
    minHeight: 720,
    title: 'Multi 3.0',
    backgroundColor: '#f4f6fb',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('page-title-updated', (event) => { event.preventDefault(); mainWindow.setTitle('Multi 3.0'); });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url) && !url.startsWith(serverUrl)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(serverUrl)) { event.preventDefault(); shell.openExternal(url); }
  });
  mainWindow.center();
  mainWindow.loadURL(serverUrl + '/workbench.html?desktop=' + Date.now());
  mainWindow.webContents.on('did-finish-load', () => { try { fs.writeFileSync(path.join(root, 'data', 'desktop-url.txt'), mainWindow.webContents.getURL()); } catch {} });
  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('mdc:choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow || undefined, { title: '选择项目文件夹', properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? null : result.filePaths[0] || null;
});
ipcMain.handle('mdc:open-folder', async (_event, folder) => {
  const target = path.resolve(String(folder || ''));
  if (!fs.existsSync(target)) throw new Error('文件夹不存在');
  const error = await shell.openPath(target);
  if (error) throw new Error(error);
  return true;
});
ipcMain.handle('mdc:open-external', async (_event, url) => {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('只允许 HTTP(S) 链接');
  await shell.openExternal(String(url));
  return true;
});
ipcMain.handle('auth:get-token', async () => '');
ipcMain.handle('auth:refresh-token', async () => '');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { mainWindow.show(); mainWindow.focus(); } });
  app.whenReady().then(async () => {
    Menu.setApplicationMenu(null);
    try {
      await session.defaultSession.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
      await startServer();
      createWindow();
    }
    catch (error) { dialog.showErrorBox('Multi 3.0 启动失败', String(error && error.message || error)); app.quit(); }
  });
  app.on('window-all-closed', () => { stopServer(); app.quit(); });
  app.on('before-quit', stopServer);
  app.on('activate', () => { if (!mainWindow && app.isReady()) createWindow(); });
}
