'use strict';

const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

let serverHandle = null;
let mainWindow = null;
let visualWindows = null;
const visualTest = process.argv.includes('--visual-test');
const capture = process.argv.includes('--capture');
const windows = new Map();

const root = path.join(__dirname, '..');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function createVisualWindowManager() {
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
      await win.loadURL(`${serverHandle.url}${url}`);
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
  return new VisualWindowManager(host, serverHandle.visual, (sessionId) => `/visual.html?session=${encodeURIComponent(sessionId)}`);
}

async function runVisualTest() {
  const visual = serverHandle.visual;
  const dir = path.join(root, 'runs', 'visual-test');
  fs.mkdirSync(dir, { recursive: true });
  const report = {
    startedAt: new Date().toISOString(),
    windows: {},
    sessions: {},
    assertions: {},
    logs: {},
    errors: [],
  };
  try {
    const a = visual.create({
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
    const b = visual.create({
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
    report.sessions.a = { id: a.id, pid: a.pid };
    report.sessions.b = { id: b.id, pid: b.pid };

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
    report.sessions.a.stateBeforeClose = visual.get(a.id)?.state;
    report.sessions.b.stateBeforeClose = visual.get(b.id)?.state;

    // 关闭第一个窗口；后台 PTY 必须继续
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

    // 人工接管：Agent 输入必须被拒绝，人工输入允许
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
    report.sessions.b.stateAfterRelease = visual.get(b.id)?.state;

    // 敏感输入：终端会回显，但 ActionLog / terminal.log 必须脱敏
    visual.writeInput(b.id, 'echo password=SuperSecret123 api_key=sk-test-should-not-log\r', 'human', true);
    await delay(900);
    const actionFile = visual.actions(b.id);
    const actionText = JSON.stringify(actionFile);
    const terminalLogPath = path.join(path.dirname(visual.get(b.id)?.logPath || ''), 'terminal.log');
    const terminalLogText = fs.existsSync(terminalLogPath) ? fs.readFileSync(terminalLogPath, 'utf8') : '';
    report.assertions.actionLogHasNoSecret =
      !actionText.includes('SuperSecret123') && !actionText.includes('sk-test-should-not-log');
    report.assertions.terminalLogHasNoSecret =
      !terminalLogText.includes('SuperSecret123') && !terminalLogText.includes('sk-test-should-not-log');
    report.assertions.actionLogChainValid = visual.verifyLog(a.id) && visual.verifyLog(b.id);
    report.logs.a = visual.get(a.id)?.logPath;
    report.logs.b = visual.get(b.id)?.logPath;
    report.logs.terminalB = terminalLogPath;

    // 截图证据
    const shotDir = path.join(root, 'shots');
    fs.mkdirSync(shotDir, { recursive: true });
    report.windowUrls = {};
    report.windowDebug = [];
    for (const [name, windowId] of [['a2', winA2], ['b', winB]]) {
      const win = windows.get(windowId);
      report.windowUrls[name] = win ? win.webContents.getURL() : 'missing';
    }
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
      debugById.get(a.id)?.header === 'Agent Alpha' &&
      debugById.get(b.id)?.header === 'Agent Beta';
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

async function createWindow() {
  const { startServer } = require(path.join(root, 'dist', 'src', 'server.js'));
  serverHandle = await startServer({ port: 0, baseDir: root });
  visualWindows = createVisualWindowManager();

  ipcMain.handle('visual:open', (_event, sessionId) => visualWindows.attach(String(sessionId)));
  ipcMain.handle('visual:list', () => visualWindows.list());

  if (visualTest) {
    await runVisualTest();
    return;
  }

  Menu.setApplicationMenu(null);
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1100,
    minHeight: 720,
    backgroundColor: '#080b11',
    title: 'Multi-AI Dev Console',
    icon: path.join(root, 'assets', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadURL(serverHandle.url);
  mainWindow.once('ready-to-show', () => mainWindow.show());

  if (capture) {
    mainWindow.webContents.once('did-finish-load', async () => {
      await delay(2200);
      const image = await mainWindow.webContents.capturePage();
      fs.mkdirSync(path.join(root, 'shots'), { recursive: true });
      fs.writeFileSync(path.join(root, 'shots', 'dashboard.png'), image.toPNG());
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
  if (!visualTest) app.quit();
});

app.on('before-quit', () => {
  if (serverHandle) {
    serverHandle.close().catch(() => {});
    serverHandle = null;
  }
});
