'use strict';
/**
 * Create a release manifest from already-built artifacts. It never rebuilds or
 * signs; it records the exact files and hashes that an operator can approve.
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const [version, installer, sourceArchive, testLog, previewProject, previewEntry, status = 'CANDIDATE'] = process.argv.slice(2);
if (!version || !installer || !sourceArchive || !testLog) {
  throw new Error('Usage: node scripts/create-release-manifest.js <version> <installer> <source.zip> <test.log> [projectId] [entrypoint] [status]');
}
const sha256 = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const commit = execFileSync('git', ['-C', root, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const testBytes = fs.readFileSync(testLog);
const tests = (testBytes[0] === 0xff && testBytes[1] === 0xfe ? testBytes.toString('utf16le') : testBytes.toString('utf8')).replace(/\0/g, '');
const testCounts = [...tests.matchAll(/# tests (\d+)/g)].map((match) => Number(match[1]));
const passCounts = [...tests.matchAll(/# pass (\d+)/g)].map((match) => Number(match[1]));
const failCounts = [...tests.matchAll(/# fail (\d+)/g)].map((match) => Number(match[1]));
const total = testCounts.reduce((sum, value) => sum + value, 0);
const passed = passCounts.reduce((sum, value) => sum + value, 0);
const failed = failCounts.reduce((sum, value) => sum + value, 0);
const releaseDir = path.join(root, 'release');
fs.mkdirSync(releaseDir, { recursive: true });
const manifest = {
  schemaVersion: 1,
  version,
  gitCommit: commit,
  builtAt: new Date().toISOString(),
  installer: path.basename(installer),
  installerSha256: sha256(installer),
  sourceArchive: path.basename(sourceArchive),
  sourceArchiveSha256: sha256(sourceArchive),
  status,
  tests: { total, passed, failed, log: path.basename(testLog) },
  preview: { projectId: previewProject && previewProject !== '__none__' ? previewProject : '', entrypoint: previewEntry && previewEntry !== '__none__' ? previewEntry : '', verified: Boolean(previewProject && previewProject !== '__none__') },
  approvals: [],
};
const target = path.join(releaseDir, `${version}-${commit.slice(0, 12)}.json`);
fs.writeFileSync(target, JSON.stringify(manifest, null, 2) + '\n');
fs.writeFileSync(path.join(releaseDir, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log(JSON.stringify({ manifest: target, ...manifest }, null, 2));
