'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');

function preserveExamEvidence(root, repository, packet) {
  const git = (...args) => execFileSync('git', ['-C', repository, ...args], {
    encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  if (git('rev-parse', 'HEAD') !== packet.commitHash || !packet.manifest) {
    throw new Error('Exam source HEAD or evidence manifest missing');
  }

  fs.mkdirSync(root, { recursive: true });
  const directory = fs.mkdtempSync(path.join(root, 'attempt-'));
  const bundle = path.join(directory, 'source.bundle');
  const evidence = path.join(directory, 'evidence.json');
  git('bundle', 'create', bundle, 'HEAD');
  const bundledHead = git('bundle', 'list-heads', bundle).split(/\s+/)[0];
  if (bundledHead !== packet.commitHash) throw new Error('Bundled HEAD does not match exam evidence');
  fs.writeFileSync(evidence, JSON.stringify(packet, null, 2) + '\n', { flag: 'wx' });
  const sha256 = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  return {
    directory: path.basename(directory),
    head: bundledHead,
    bundle: { path: 'source.bundle', sha256: sha256(bundle) },
    packet: { path: 'evidence.json', sha256: sha256(evidence) },
  };
}

module.exports = { preserveExamEvidence };
