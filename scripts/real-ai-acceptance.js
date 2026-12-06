'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { SettingsCenter } = require('../dist/src/core/settings-center.js');
const { DeepSeekProvider } = require('../dist/src/core/providers/deepseek.js');

(async () => {
const settingsSource = process.env.MULTI_SETTINGS_DIR || 'C:/Users/user/AppData/Roaming/Multi-AI Studio/studio/data';
const evidencePath = path.resolve(__dirname, '..', 'docs', 'evidence', 'real-ai-acceptance.json');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-real-ai-'));
const settingsDir = path.join(root, 'settings');
const project = path.join(root, 'project');
const artifacts = path.join(root, 'artifacts');
fs.mkdirSync(settingsDir); fs.mkdirSync(project); fs.mkdirSync(artifacts);
fs.copyFileSync(path.join(settingsSource, 'settings.json'), path.join(settingsDir, 'settings.json'));

const buggy = 'exports.add = (a, b) => a - b;\n';
fs.writeFileSync(path.join(project, 'math.js'), buggy);
fs.writeFileSync(path.join(project, 'math.test.js'), "const test=require('node:test');const assert=require('node:assert/strict');test('add',()=>assert.equal(require('./math').add(2,3),5));\n");

const center = new SettingsCenter(settingsDir);
const secret = center.providerSecret('provider-deepseek');
if (secret.storage !== 'readable' || !secret.apiKey) throw new Error(`DEEPSEEK_KEY_${secret.storage}`);

const safe = (relative) => {
  const target = path.resolve(project, relative);
  if (!target.startsWith(path.resolve(project) + path.sep)) throw new Error('PATH_ESCAPE');
  return target;
};
const tools = {
  async readFile(relative) { return fs.readFileSync(safe(relative), 'utf8'); },
  async writeFile(relative, content) {
    const target = safe(relative); fs.mkdirSync(path.dirname(target), { recursive: true }); fs.writeFileSync(target, content, 'utf8');
  },
  async listFiles(relative) { return fs.readdirSync(safe(relative)); },
};
const task = {
  id: 'real-ai-task', projectId: 'real-ai-project', taskKey: 'fix-add', inputHash: 'x', title: '修复加法函数',
  description: 'math.js 的 add 使用了减法，改成加法。只允许修改 math.js。',
  requirement: '让现有 math.test.js 通过。', role: 'worker', status: 'Running', priority: 1,
  dependsOn: [], fileClaims: ['math.js'], maxAttempts: 1,
  acceptance: { file: process.execPath, args: ['--test', 'math.test.js'], display: 'node --test math.test.js' },
};
const events = [];
const provider = new DeepSeekProvider({ apiKey: secret.apiKey, model: 'deepseek-chat', timeoutMs: 120000 });
let usage = null;
const result = await provider.run({
  task, workspace: {}, runId: task.id, workspacePath: project, artifactDir: artifacts, prompt: '',
  signal: new AbortController().signal, tools, log: (event) => events.push(event),
  reportUsage: (value) => { usage = value; },
  checkpoint: async () => {},
});
let testStatus = 'NOT_RUN'; let testOutput = '';
try {
  testOutput = execFileSync(process.execPath, ['--test', 'math.test.js'], { cwd: project, encoding: 'utf8', timeout: 30000 });
  testStatus = 'PASS';
} catch (error) {
  testStatus = 'FAIL';
  testOutput = `${error.stdout || ''}\n${error.stderr || ''}`;
}
const fixed = fs.readFileSync(path.join(project, 'math.js'), 'utf8');
const evidence = {
  at: new Date().toISOString(), provider: 'deepseek', model: 'deepseek-chat', keyHint: secret.provider.keyHint,
  providerOk: result.ok, summary: result.summary, usage,
  buggySha256: crypto.createHash('sha256').update(buggy).digest('hex'),
  fixedSha256: crypto.createHash('sha256').update(fixed).digest('hex'),
  fixedContent: fixed, testStatus, testOutput: testOutput.slice(0, 2000),
  events: events.slice(-10).map((event) => ({ type: event.type, message: String(event.message || '').slice(0, 200) })),
};
fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
fs.writeFileSync(evidencePath, JSON.stringify(evidence, null, 2), 'utf8');
console.log(JSON.stringify({ ok: result.ok && testStatus === 'PASS', provider: result.ok, testStatus, usage, summary: result.summary, evidencePath }, null, 2));
if (!result.ok || testStatus !== 'PASS') process.exitCode = 1;
})().catch((error) => { console.error(error); process.exit(1); });
