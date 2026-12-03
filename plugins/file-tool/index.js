'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function safe(root, rel) {
  if (!rel || path.isAbsolute(rel) || rel.includes('\0')) throw new Error('PLUGIN_PATH_INVALID');
  if (rel.split(/[\\/]+/).some(p => p === '..')) throw new Error('PLUGIN_PATH_TRAVERSAL');
  const rootReal = fs.realpathSync(root);
  const target = path.resolve(rootReal, rel);
  if (fs.existsSync(target)) {
    const real = fs.realpathSync(target);
    if (real !== rootReal && !real.startsWith(rootReal + path.sep)) throw new Error('PLUGIN_PATH_ESCAPE');
  }
  return target;
}

exports.run = async (input) => {
  const root = input.root;
  const op = input.op;
  if (!root || !fs.existsSync(root)) throw new Error('PLUGIN_ROOT_INVALID');
  if (op === 'read') return { content: fs.readFileSync(safe(root, input.path), 'utf8') };
  if (op === 'write' || op === 'create' || op === 'modify') {
    const target = safe(root, input.path);
    const before = fs.existsSync(target) ? crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex') : null;
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = target + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, String(input.content ?? ''));
    fs.renameSync(tmp, target);
    const hash = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
    return { before, after: hash, size: fs.statSync(target).size };
  }
  if (op === 'delete') return { deleted: fs.rmSync(safe(root, input.path), { force: true }) === undefined };
  if (op === 'hash') return { sha256: crypto.createHash('sha256').update(fs.readFileSync(safe(root, input.path))).digest('hex') };
  if (op === 'list') return { files: fs.readdirSync(safe(root, input.path || '.'), { recursive: true }).map(String) };
  if (op === 'diff') {
    const a = fs.readFileSync(safe(root, input.a), 'utf8');
    const b = fs.readFileSync(safe(root, input.b), 'utf8');
    return { changed: a !== b, a, b };
  }
  throw new Error('PLUGIN_FILE_OP_UNSUPPORTED');
};
