'use strict';

/**
 * 跨 Electron 重启验收：
 * 1. 启动独立 Supervisor
 * 2. 创建 Agent PTY，写入 BEFORE_RESTART
 * 3. 启动 Electron 正常窗口，然后强杀 Electron
 * 4. 核对 Supervisor/PTY 仍存活
 * 5. 重新启动 Electron 并 attach 原 session，验证历史
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const root = path.resolve(__dirname, '..');
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const statePath = path.join(root, 'data', 'supervisor.json');
const reportPath = path.join(root, 'runs', 'restart-test', 'report.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let adminToken = '';

async function healthy(url) {
  try {
    const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureSupervisor() {
  try {
    const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (state.url && state.token && (await healthy(state.url))) return { ...state, spawned: false };
  } catch {
    /* start new */
  }
  const supervisor = spawn(process.execPath, [path.join(root, 'dist', 'src', 'supervisor-main.js')], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  supervisor.unref();
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    await wait(250);
    try {
      const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
      if (state.url && state.token && (await healthy(state.url))) return { ...state, spawned: true };
    } catch {
      /* waiting */
    }
  }
  throw new Error('supervisor not ready');
}

async function api(base, method, pathname, body) {
  const headers = {};
  if (adminToken) headers.authorization = `Bearer ${adminToken}`;
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, json };
}

function spawnElectron(args) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return spawn(electronExe, ['.', ...args], {
    cwd: root,
    env,
    stdio: 'ignore',
    windowsHide: false,
  });
}

function killTree(pid) {
  return new Promise((resolve) => {
    const child = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('exit', resolve);
    child.on('error', resolve);
  });
}

function waitExit(child, timeoutMs) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timedOut: true, code: null }), timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ timedOut: false, code });
    });
  });
}

async function main() {
  fs.mkdirSync(path.dirname(reportPath), { recursive: true });
  const report = { startedAt: new Date().toISOString(), assertions: {}, steps: [] };
  let supervisorState = null;
  let session = null;
  try {
    supervisorState = await ensureSupervisor();
    adminToken = supervisorState.token;
    const base = supervisorState.url;
    report.supervisor = { pid: supervisorState.pid, url: base, spawned: supervisorState.spawned };

    const created = await api(base, 'POST', '/api/visual/sessions', {
      agentId: 'restart_agent',
      agentName: 'Restart Agent',
      provider: 'scripted',
      model: 'mock',
      taskTitle: 'restart test',
      cwd: root,
    });
    if (!created.ok) throw new Error(`create failed: ${JSON.stringify(created.json)}`);
    session = created.json.session;
    await api(base, 'POST', `/api/visual/sessions/${session.id}/input`, {
      data: 'echo BEFORE_RESTART\r',
      source: 'agent',
    });
    await wait(800);
    const before = await api(base, 'POST', `/api/visual/sessions/${session.id}/attach`);
    report.assertions.sessionRunningBeforeRestart = before.json.session?.state === 'running';
    report.assertions.beforeHistory = String(before.json.session?.history || '').includes('BEFORE_RESTART');

    // 启动 Electron 正常窗口，模拟用户关闭/强杀
    const electron1 = spawnElectron([]);
    await wait(3500);
    const electronAlive = electron1.exitCode === null;
    report.assertions.electronStarted = electronAlive;
    await killTree(electron1.pid);
    await wait(2200);

    const afterKill = await api(base, 'GET', `/api/visual/sessions/${session.id}`);
    report.assertions.supervisorSurvivesElectron = await healthy(base);
    report.assertions.sessionSurvivesElectron = afterKill.json.session?.state === 'running';
    report.assertions.historySurvivesElectron = String(await (async () => {
      const attached = await api(base, 'POST', `/api/visual/sessions/${session.id}/attach`);
      return attached.json.session?.history || '';
    })()).includes('BEFORE_RESTART');

    // 模拟重新打开 Electron，用 attach-test 恢复同一个 session
    fs.rmSync(path.join(root, 'runs', 'restart-test', 'attach-report.json'), { force: true });
    const electron2 = spawnElectron([`--attach-test=${session.id}`]);
    const exit = await waitExit(electron2, 20000);
    const attachReport = JSON.parse(
      fs.readFileSync(path.join(root, 'runs', 'restart-test', 'attach-report.json'), 'utf8'),
    );
    report.attach = attachReport;
    report.assertions.electronReopened = !exit.timedOut;
    report.assertions.attachRestoredHistory = attachReport.historyHasBeforeRestart === true;
    report.assertions.attachWindowTitle = String(attachReport.title || '').includes('Restart Agent');

    const fake = await api(base, 'POST', '/api/visual/sessions/does-not-exist/attach');
    report.assertions.missingSessionRejected = fake.ok === false;

    await api(base, 'POST', `/api/visual/sessions/${session.id}/input`, {
      data: 'exit\r\n',
      source: 'human',
    });
    await wait(2200);
    const exited = await api(base, 'GET', `/api/visual/sessions/${session.id}`);
    report.assertions.agentExitState = exited.json.session?.state === 'stopped';
    const stoppedAttach = await api(base, 'POST', `/api/visual/sessions/${session.id}/attach`);
    report.assertions.stoppedSessionRejected = stoppedAttach.ok === false;

    await api(base, 'POST', `/api/visual/sessions/${session.id}/stop`, { reason: 'restart-test-end' });
    report.ok = Object.values(report.assertions).every(Boolean);
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 2;
  } catch (error) {
    report.error = (error && error.stack) || String(error);
    report.finishedAt = new Date().toISOString();
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
    console.error(report.error);
    process.exitCode = 1;
  } finally {
    try {
      if (session) {
        await api(supervisorState.url, 'POST', `/api/visual/sessions/${session.id}/stop`, { reason: 'cleanup' });
      }
    } catch {
      /* ignore */
    }
    if (supervisorState?.spawned) {
      await killTree(supervisorState.pid);
      await wait(300);
      try {
        fs.rmSync(statePath, { force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

main();

