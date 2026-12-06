'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { startServer } = require('../dist/src/server');

const root = path.resolve(__dirname, '..');
const evidence = path.resolve(process.argv[2] || 'docs/evidence/ui-02-final-check');
fs.mkdirSync(evidence, { recursive: true });

async function runCase(name, options, projectNames) {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-ui02-final-'));
  const server = await startServer({ port: 0, baseDir, dashboardDir: path.join(root, 'dashboard'), scriptedOnly: options });
  const cases = [];
  try {
    for (const projectName of projectNames) {
      const projectDir = fs.mkdtempSync(path.join(baseDir, 'project-'));
      fs.writeFileSync(path.join(projectDir, 'app.js'), 'module.exports = 1;\n');
      fs.writeFileSync(path.join(projectDir, 'app.test.js'), `const test = require('node:test');
const assert = require('node:assert/strict');
test('requires value 2', async () => {
  const value = require('./app');
  if (value !== 0) await new Promise(resolve => setTimeout(resolve, 1800));
  assert.equal(value, 2);
});
`);
      const git = (...args) => execFileSync('git', args, { cwd: projectDir, stdio: 'ignore' });
      git('init', '-b', 'main');
      git('config', 'user.name', 'UI fixture');
      git('config', 'user.email', 'ui@example.invalid');
      git('add', '.');
      git('commit', '-m', 'Seed');
      cases.push(server.store.createProject({ name: projectName, rootPath: projectDir, baseBranch: 'main' }));
    }
    const guards = [];
    for (const provider of ['deepseek', 'openai', 'qwen', 'codex']) {
      const response = await fetch(server.url + '/api/orchestrator/runs', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ projectId: cases[0].id, goal: 'Guard test', provider }),
      });
      guards.push({ provider, status: response.status });
      assert.equal(response.status, 403);
    }
    const config = { name, cases, url: server.url, evidence, profile: path.join(baseDir, 'electron'), guards };
    const configPath = path.join(baseDir, 'config.json');
    fs.writeFileSync(configPath, JSON.stringify(config));
    const launch = async (phase) => {
      const env = { ...process.env };
      delete env.ELECTRON_RUN_AS_NODE;
      const child = spawn(path.join(root, 'node_modules', 'electron', 'dist', 'electron.exe'),
        [path.join(__dirname, 'ui-02-final-electron.js'), configPath, phase], { env, stdio: 'inherit' });
      const [exitCode] = await once(child, 'exit');
      assert.equal(exitCode, 0, name + ' ' + phase);
    };
    await launch('exercise');
    if (options.manualApproval) await launch('reopen');
  } finally {
    const events = path.join(baseDir, 'data', 'events.jsonl');
    if (fs.existsSync(events)) fs.copyFileSync(events, path.join(evidence, name + '-events.jsonl'));
    server.server.closeAllConnections();
    await server.close();
  }
}

async function main() {
  await runCase('approval', { payloads: { 'app.js': 'module.exports = 2;\n' }, manualApproval: true, workerMode: true }, ['批准验收项目', '拒绝验收项目']);
  for (const name of ['fix-pass', 'fix-fail']) {
    await runCase(name, {
      payloads: { 'app.js': 'module.exports = 0;\n' },
      fixPayloads: { 'app.js': name === 'fix-pass' ? 'module.exports = 2;\n' : 'module.exports = 3;\n' },
      workerMode: true,
    }, [name === 'fix-pass' ? '修复成功项目' : '修复失败项目']);
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
