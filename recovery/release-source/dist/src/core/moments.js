'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');

class MomentsStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'moments.json');
    this.posts = [];
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (Array.isArray(parsed.posts)) this.posts = parsed.posts;
      }
    } catch { this.posts = []; }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ posts: this.posts.slice(0, 200) }, null, 2), 'utf8');
  }

  list(limit = 100) {
    return this.posts.slice(0, Math.max(1, Math.min(200, Number(limit) || 100)));
  }

  create(input) {
    const text = String(input?.text || '').trim().slice(0, 2000);
    if (!text) throw new Error('动态内容不能为空');
    const sourceId = String(input?.sourceId || '').trim().slice(0, 120);
    if (sourceId && this.posts.some((post) => post.sourceId === sourceId)) return this.posts.find((post) => post.sourceId === sourceId);
    const post = {
      id: 'moment_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      agentId: String(input?.agentId || 'user').trim() || 'user',
      authorName: String(input?.authorName || '').trim().slice(0, 80),
      sourceId: String(input?.sourceId || '').trim().slice(0, 120),
      text,
      createdAt: new Date().toISOString(),
    };
    this.posts.unshift(post);
    this.posts = this.posts.slice(0, 200);
    this.save();
    return post;
  }

  remove(id) {
    const before = this.posts.length;
    this.posts = this.posts.filter((post) => post.id !== id);
    this.save();
    return this.posts.length !== before;
  }
}
exports.MomentsStore = MomentsStore;
