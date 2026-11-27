'use strict';
Object.defineProperty(exports, '__esModule', { value: true });
exports.ensureTls = ensureTls;
exports.tlsStatus = tlsStatus;

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

function findOpenSsl() {
  const candidates = [
    'C:/Program Files/Git/usr/bin/openssl.exe',
    'C:/Program Files/Git/mingw64/bin/openssl.exe',
    'C:/Program Files/OpenSSL-Win64/bin/openssl.exe',
    'openssl',
  ];
  for (const candidate of candidates) {
    try {
      if (candidate === 'openssl' || fs.existsSync(candidate)) return candidate;
    } catch { /* next */ }
  }
  return null;
}

function tlsStatus(dataDir) {
  const dir = path.join(dataDir, 'tls');
  return { cert: path.join(dir, 'server.crt'), key: path.join(dir, 'server.key'), ready: fs.existsSync(path.join(dir, 'server.crt')) && fs.existsSync(path.join(dir, 'server.key')) };
}

function ensureTls(dataDir) {
  const dir = path.join(dataDir, 'tls');
  const certPath = path.join(dir, 'server.crt');
  const keyPath = path.join(dir, 'server.key');
  if (fs.existsSync(certPath) && fs.existsSync(keyPath)) return { ok: true, ...tlsStatus(dataDir) };
  const openssl = findOpenSsl();
  if (!openssl) return { ok: false, error: '没有找到 openssl；请安装 Git for Windows 或 OpenSSL' };
  fs.mkdirSync(dir, { recursive: true });
  const ips = ['127.0.0.1'];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) ips.push(entry.address);
    }
  }
  const san = ['DNS:localhost', 'DNS:multi.local', ...ips.map((ip) => `IP:${ip}`)].join(',');
  try {
    execFileSync(openssl, ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', keyPath, '-out', certPath, '-days', '825', '-subj', '/CN=multi.local', '-addext', `subjectAltName=${san}`], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'], timeout: 30000 });
    return { ok: true, ...tlsStatus(dataDir), san };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}
