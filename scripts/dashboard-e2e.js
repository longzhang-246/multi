'use strict';

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const electronExe = path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe');
const statePath = path.join(root, 'data', 'supervisor.json');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    /* start */
  }
  const child = spawn(process.execPath, [path.join(root, 'dist', 'src', 'supervisor-main.js')], {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
  });
  child.unref();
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

function killTree(pid) {
  return new Promise((resolve) => {
    const child = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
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
  const supervisor = await ensureSupervisor();
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electronExe, ['.', '--dashboard-test'], {
    cwd: root,
    env,
    stdio: 'ignore',
    windowsHide: false,
  });
  const exit = await waitExit(child, 30000);
  const reportPath = path.join(root, 'runs', 'dashboard-test', 'report.json');
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  console.log(JSON.stringify({ exit, supervisor, report }, null, 2));
  if (supervisor.spawned) {
    await killTree(supervisor.pid);
    await wait(300);
    try { fs.rmSync(statePath, { force: true }); } catch { /* ignore */ }
  }
  process.exitCode = report.ok && !exit.timedOut && exit.code === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
