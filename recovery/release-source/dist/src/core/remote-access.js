'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function makeCode() {
  let out = '';
  for (let i = 0; i < 8; i += 1) out += ALPHABET[crypto.randomInt(ALPHABET.length)];
  return out;
}

class RemoteAccess {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'remote-access.json');
    this.data = { enabled: false, code: makeCode(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && typeof parsed === 'object') this.data = { ...this.data, ...parsed };
      }
    } catch { /* keep defaults */ }
    if (!this.data.code || String(this.data.code).length < 6) this.data.code = makeCode();
    this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 2), 'utf8');
  }

  status() {
    return { enabled: this.data.enabled === true, code: this.data.code, updatedAt: this.data.updatedAt };
  }

  setEnabled(enabled) {
    this.data.enabled = enabled === true;
    if (this.data.enabled && !this.data.code) this.data.code = makeCode();
    this.data.updatedAt = new Date().toISOString();
    this.save();
    return this.status();
  }

  rotate() {
    this.data.code = makeCode();
    this.data.updatedAt = new Date().toISOString();
    this.save();
    return this.status();
  }

  verify(code) {
    if (!this.data.enabled) return false;
    const a = Buffer.from(String(code || '').trim().toUpperCase());
    const b = Buffer.from(String(this.data.code || ''));
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
}
exports.RemoteAccess = RemoteAccess;
