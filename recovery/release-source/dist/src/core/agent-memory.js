'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');

class AgentMemory {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'agent-memory.json');
    this.data = { agents: {} };
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && typeof parsed === 'object' && parsed.agents && typeof parsed.agents === 'object') {
          this.data = { agents: parsed.agents };
        }
      }
    } catch { /* start clean */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }

  list(agentId, projectId = undefined) {
    const entries = (this.data.agents[agentId] || []).slice();
    return projectId === undefined ? entries : entries.filter((entry) => entry.projectId === projectId);
  }

  all() {
    return this.data.agents;
  }

  add(agentId, text, source = 'manual', projectId = '') {
    const id = String(agentId || '').trim();
    const content = String(text || '').trim();
    if (!id) throw new Error('缺少 agentId');
    if (!content) throw new Error('记忆内容不能为空');
    const entries = this.data.agents[id] || [];
    const now = new Date().toISOString();
    const entry = { id: 'mem_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), text: content.slice(0, 2000), source, projectId: String(projectId || ''), createdAt: now, updatedAt: now };
    entries.push(entry);
    this.data.agents[id] = entries.slice(-100);
    this.save();
    return entry;
  }

  remove(agentId, entryId) {
    const id = String(agentId || '').trim();
    const entries = (this.data.agents[id] || []).filter((entry) => entry.id !== entryId);
    this.data.agents[id] = entries;
    this.save();
    return true;
  }

  consolidate(agentId) {
    const id = String(agentId || '').trim();
    const entries = this.list(id);
    const norm = (text) => String(text || '').toLowerCase().replace(/[\s，。；：、,.!?！？;:'"“”‘’]/g, '');
    const kept = [];
    let removed = 0;
    for (const entry of entries.slice().sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))) {
      const text = norm(entry.text);
      const duplicate = kept.some((other) => {
        const otherText = norm(other.text);
        if (!text || !otherText) return false;
        return text === otherText || text.includes(otherText) || otherText.includes(text);
      });
      if (duplicate) removed += 1;
      else kept.push(entry);
    }
    if (removed) {
      this.data.agents[id] = kept.sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || ''))).slice(-100);
      this.save();
    }
    return { removed, remaining: this.list(id).length };
  }

  prompt(agentId, projectId = undefined) {
    const entries = this.list(agentId, projectId).slice(-20);
    if (!entries.length) return '';
    const lines = entries.map((entry) => `- ${String(entry.text || '').slice(0, 400)}`).join('\n');
    return `【长期记忆（只读，来自用户/历史沉淀）】\n${lines}\n使用规则：只在相关时参考，不要逐条复述；与当前对话事实冲突时，以当前事实为准。`;
  }

  captureFromMessage(agentId, text, projectId = '') {
    const content = String(text || '')
      .replace(/@[^\s@，。；、]{1,24}/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!content || content.length < 6) return null;
    if (!/(记住|以后|今后|每次|默认|不要|别|偏好|喜欢|习惯|统一|始终|一律)/.test(content)) return null;
    const normalized = content.replace(/^(请|帮我|麻烦)?(记住|记一下|记下)[：:，,\s]*/i, '').slice(0, 500).trim();
    if (!normalized) return null;
    const existing = this.list(agentId, projectId);
    if (existing.some((entry) => entry.text === normalized)) return null;
    return this.add(agentId, normalized, 'auto-chat', projectId);
  }
}
exports.AgentMemory = AgentMemory;
