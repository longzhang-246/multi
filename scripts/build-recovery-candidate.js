'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const vendorManifestHash = 'f25f8bd177e267f495093de0e86b513c0d33325fdc2aec2c22df2ebe40b32bba';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

function beneath(base, relative) {
  const resolved = path.resolve(base, relative);
  if (!resolved.startsWith(base + path.sep)) throw new Error('Out-of-tree path: ' + relative);
  return resolved;
}

function assemble(backup, output) {
  if (git('status', '--porcelain')) throw new Error('Build requires a clean tracked source checkout');
  if (fs.existsSync(output)) throw new Error('Use a new output directory');
  const manifest = fs.readFileSync(path.join(backup, 'installation.sha256'));
  if (digest(manifest) !== vendorManifestHash) throw new Error('Unrecognized vendor manifest');
  const release = JSON.parse(fs.readFileSync(path.join(root, 'recovery', 'release-files.json'), 'utf8').replace(/^\uFEFF/, ''));
  const appPrefix = 'resources/app/';
  const appFiles = new Map(release.files.map((file) => [appPrefix + file.path, file]));
  const overrides = new Map((release.candidateOverrides || []).map((file) => [appPrefix + file.path, file]));
  const appliedOverrides = [];
  const inputs = manifest.toString('utf8').replace(/^\uFEFF/, '').trimEnd().split(/\r?\n/).map((line) => {
    const match = /^([0-9a-f]{64})  (.+)$/i.exec(line);
    if (!match) throw new Error('Malformed vendor manifest line');
    return { name: match[2], hash: match[1].toLowerCase() };
  });
  for (const { name, hash } of inputs) {
    const file = appFiles.get(name);
    const override = overrides.get(name);
    if (file && file.sha256 !== hash) throw new Error('Source and reference mismatch: ' + name);
    if (override && !file) throw new Error('Override has no release reference: ' + name);
    const source = file ? beneath(root, override?.input || file.input) : beneath(path.join(backup, 'installation'), name);
    const target = beneath(output, name);
    const bytes = fs.readFileSync(source);
    if (digest(bytes) !== (override?.sha256 || hash)) throw new Error('Build input hash differs: ' + name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, bytes);
    appFiles.delete(name);
    if (override) {
      appliedOverrides.push({ path: override.path, originalSha256: hash, sha256: override.sha256 });
      overrides.delete(name);
    }
  }
  if (appFiles.size) throw new Error('Release manifest contains unmatched paths');
  if (overrides.size) throw new Error('Candidate overrides contain unmatched paths');
  const origin = {
    version: release.version,
    sourceCommit: git('rev-parse', 'HEAD'),
    typescriptBase: release.sourceCommit,
    vendorManifestSha256: vendorManifestHash,
    toolchain: { node: process.version },
    status: 'recovery-candidate',
    matchedFiles: inputs.length - appliedOverrides.length,
    candidateOverrides: appliedOverrides,
  };
  fs.writeFileSync(beneath(output, appPrefix + 'dashboard/build-origin.json'), JSON.stringify(origin, null, 2) + '\n');
  console.log(JSON.stringify(origin));
}

const [backupRoot, outputDir] = process.argv.slice(2);
if (!backupRoot || !outputDir) throw new Error('Usage: node scripts/build-recovery-candidate.js <verified-backup> <new-output-dir>');
assemble(path.resolve(backupRoot), path.resolve(outputDir));
