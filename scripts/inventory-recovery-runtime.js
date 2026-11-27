'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8').replace(/^\uFEFF/, '');
const release = JSON.parse(read('recovery/release-files.json'));
const backupManifest = 'F25F8BD177E267F495093DE0E86B513C0D33325FDC2AEC2C22DF2EBE40B32BBA';
const runtime = release.files.filter((entry) => entry.path.startsWith('dist/src/'));
const byPath = new Map(runtime.map((entry) => [entry.path, entry]));
const graph = new Map();
const surfaces = new Map();

function imports(entry, contents, ast) {
  const result = new Set();
  const visit = (node) => {
    if (ts.isCallExpression(node) && (node.expression.getText(ast) === 'require' ||
        node.expression.kind === ts.SyntaxKind.ImportKeyword) && node.arguments.length === 1 &&
        ts.isStringLiteralLike(node.arguments[0])) {
      const value = node.arguments[0].text;
      const target = path.posix.normalize(path.posix.join(path.posix.dirname(entry.path), value));
      result.add(value.startsWith('.') ? [target, target + '.js', target + '/index.js'].find((name) => byPath.has(name)) || value : value);
    }
    ts.forEachChild(node, visit);
  };
  visit(ast);
  // The Python attachment helper is started as a subprocess.
  if (contents.includes('chat-document-reader.py')) result.add('dist/src/core/chat-document-reader.py');
  return [...result].sort();
}

for (const entry of runtime) {
  const text = read(entry.input);
  if (entry.path.endsWith('.py')) {
    graph.set(entry.path, [...text.matchAll(/^(?:from|import) ([\w.]+)/gm)].map((match) => match[1]));
    surfaces.set(entry.path, [...text.matchAll(/^def (\w+)/gm)].map((match) => match[1]));
    continue;
  }
  const ast = ts.createSourceFile(entry.path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  graph.set(entry.path, imports(entry, text, ast));
  const exports = [...text.matchAll(/(?:^|\n)exports\.(\w+)\s*=/g)].map((match) => match[1]);
  const declarations = ast.statements.filter((node) => ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node))
    .map((node) => node.name?.text).filter(Boolean);
  surfaces.set(entry.path, [...new Set([...exports, ...declarations])]);
}

const sourceBase = new Set(execFileSync('git', ['ls-tree', '-r', '--name-only', release.sourceCommit], {
  cwd: root, encoding: 'utf8',
}).split(/\r?\n/));

const critical = /\/(?:server|supervisor-main|auth|store|security|exec|scheduler|orchestrator|agent-runtime|workspace|task-executor|test-runner|settings-center|budget-manager|remote-access|tls|tunnel|provider-probe|codex-chat)\.js$|\/providers\//;
const inventory = runtime.filter((item) => item.origin === 'verified-release-recovery').map((entry) => {
  const bytes = fs.readFileSync(path.join(root, entry.input));
  if (createHash('sha256').update(bytes).digest('hex') !== entry.sha256) throw new Error('Hash mismatch: ' + entry.path);
  const source = entry.path.replace(/^dist\//, '').replace(/\.js$/, '.ts');
  const candidate = sourceBase.has(source) ? source : null;
  const python = entry.path.endsWith('.py');
  const callers = [...graph].filter(([, deps]) => deps.includes(entry.path)).map(([name]) => name);
  if (entry.path === 'dist/src/supervisor-main.js') callers.push('desktop/main.js (process entry)');
  if (entry.path === 'dist/src/server.js') callers.push('desktop/main.js (development entry); dashboard (HTTP/SSE)');
  return {
    output: entry.path,
    maintenanceInput: entry.input,
    provenance: { kind: 'verified installed 2.0.1 runtime', backupManifest, sha256: entry.sha256 },
    functionalitySymbols: surfaces.get(entry.path),
    directDependencies: graph.get(entry.path),
    knownCallers: callers,
    typescript: candidate ? { candidate, commit: release.sourceCommit, exact: false } : null,
    typeRecovery: python ? 'Maintain Python interface; check the subprocess JSON contract.' : (candidate
      ? 'Reconcile exported types with recovered runtime before replacing JavaScript.'
      : 'Add typed declarations when a TypeScript consumer is introduced; preserve current JavaScript.'),
    risk: critical.test(entry.path) ? 'high' : 'medium',
    maintenance: 'Edit the verified recovery input on the recovery branch, with runtime regression. Replace with TypeScript only after functional parity.',
  };
});
if (inventory.length !== 58) throw new Error('Expected 58 recovered runtime records');
const report = { scope: 'Static literal imports, exports and selected launch references. Computed loads and consumers inside string templates remain unresolved.', files: inventory };
fs.writeFileSync(path.join(root, 'docs/evidence/q002-r-58-files.json'), JSON.stringify(report, null, 2) + '\n');
