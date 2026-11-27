'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

class TunnelService {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.child = null;
    this.url = '';
    this.error = '';
  }

  executable() {
    const local = path.join(this.dataDir, 'tools', 'cloudflared.exe');
    if (fs.existsSync(local)) return local;
    return 'cloudflared';
  }

  status() {
    return { running: Boolean(this.child), url: this.url, error: this.error, executable: this.executable() };
  }

  start(port) {
    if (this.child) return { ok: true, ...this.status() };
    const exe = this.executable();
    if (exe !== 'cloudflared' && !fs.existsSync(exe)) return { ok: false, error: '没有找到 cloudflared.exe' };
    this.error = '';
    this.url = '';
    const child = spawn(exe, ['tunnel', '--url', `http://127.0.0.1:${port}`, '--no-autoupdate'], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    let buffer = '';
    const onData = (chunk) => {
      buffer += chunk.toString();
      const match = buffer.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/i);
      if (match && !this.url) this.url = match[0];
      if (buffer.length > 20000) buffer = buffer.slice(-10000);
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (error) => { this.error = error.message; this.child = null; });
    child.on('exit', () => { this.child = null; });
    return new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (this.url) {
          clearInterval(timer);
          resolve({ ok: true, ...this.status() });
        } else if (Date.now() - started > 30000) {
          clearInterval(timer);
          resolve({ ok: false, error: this.error || 'cloudflared 启动超时', ...this.status() });
        }
      }, 300);
    });
  }

  stop() {
    if (this.child) {
      try { this.child.kill(); } catch { /* ignore */ }
      this.child = null;
    }
    const url = this.url;
    this.url = '';
    return { ok: true, stopped: Boolean(url), ...this.status() };
  }
}
exports.TunnelService = TunnelService;
