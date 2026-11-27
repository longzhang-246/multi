'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');
const webpush = require('web-push');

class PushService {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'push-subscriptions.json');
    this.subscriptions = [];
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.keys = parsed.keys;
        this.subscriptions = Array.isArray(parsed.subscriptions) ? parsed.subscriptions : [];
      }
    } catch { /* regenerate below */ }
    if (!this.keys?.publicKey || !this.keys?.privateKey) {
      this.keys = webpush.generateVAPIDKeys();
    }
    webpush.setVapidDetails('mailto:multi@localhost', this.keys.publicKey, this.keys.privateKey);
    this.save();
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ keys: this.keys, subscriptions: this.subscriptions }, null, 2), 'utf8');
  }

  publicKey() { return this.keys.publicKey; }

  subscribe(input) {
    const endpoint = String(input?.endpoint || '').trim();
    const p256dh = String(input?.keys?.p256dh || '').trim();
    const auth = String(input?.keys?.auth || '').trim();
    if (!endpoint || !p256dh || !auth) throw new Error('无效的推送订阅');
    const existing = this.subscriptions.find((sub) => sub.endpoint === endpoint);
    const record = { endpoint, keys: { p256dh, auth }, updatedAt: new Date().toISOString() };
    if (existing) Object.assign(existing, record);
    else this.subscriptions.push(record);
    this.subscriptions = this.subscriptions.slice(-100);
    this.save();
    return { count: this.subscriptions.length };
  }

  unsubscribe(endpoint) {
    this.subscriptions = this.subscriptions.filter((sub) => sub.endpoint !== endpoint);
    this.save();
    return { count: this.subscriptions.length };
  }

  async send(payload) {
    const body = JSON.stringify(payload || {});
    let sent = 0;
    let failed = 0;
    const stale = [];
    for (const sub of this.subscriptions.slice()) {
      try {
        await webpush.sendNotification(sub, body, { TTL: 3600 });
        sent += 1;
      } catch (error) {
        failed += 1;
        if (error?.statusCode === 404 || error?.statusCode === 410) stale.push(sub.endpoint);
      }
    }
    if (stale.length) {
      this.subscriptions = this.subscriptions.filter((sub) => !stale.includes(sub.endpoint));
      this.save();
    }
    return { sent, failed, total: this.subscriptions.length };
  }
}
exports.PushService = PushService;
