'use strict';

const { app, BrowserWindow, Menu } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

let serverHandle = null;
let mainWindow = null;
const capture = process.argv.includes('--capture');

async function createWindow() {
  const { startServer } = require(path.join(__dirname, '..', 'dist', 'src', 'server.js'));
  serverHandle = await startServer({ port: 0, baseDir: path.join(__dirname, '..') });

  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#080b11',
    title: 'Multi-AI Dev Console',
    icon: path.join(__dirname, '..', 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadURL(serverHandle.url);
  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (capture) {
    mainWindow.webContents.once('did-finish-load', async () => {
      await new Promise((resolve) => setTimeout(resolve, 2200));
      const image = await mainWindow.webContents.capturePage();
      const dir = path.join(__dirname, '..', 'shots');
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'dashboard.png'), image.toPNG());
      app.exit(0);
    });
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow).catch((error) => {
  console.error('启动失败:', error);
  app.exit(1);
});

app.on('window-all-closed', () => {
  app.quit();
});

app.on('before-quit', () => {
  if (serverHandle) {
    serverHandle.close().catch(() => {});
    serverHandle = null;
  }
});
