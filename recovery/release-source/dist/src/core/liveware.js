'use strict';
Object.defineProperty(exports, '__esModule', { value: true });

const fs = require('node:fs');
const path = require('node:path');

const DEFAULTS = [
  {
    id: 'tool_weekly_report',
    name: '周报生成器',
    icon: '📝',
    description: '把本周进展整理成周报：结果、风险、下周计划。',
    prompt: '帮我写一份本周周报：先给结论，再按 1. 本周完成 2. 风险/卡点 3. 下周计划 输出；用大白话，不要空话。',
  },
  {
    id: 'tool_doc_digest',
    name: '文档提炼',
    icon: '📄',
    description: '把长文提炼成结论、要点和待办。',
    prompt: '请提炼我接下来提供的文档：先给一句话结论，再列 3-5 个关键点和待办；不要照搬原文。',
  },
  {
    id: 'tool_ppt_outline',
    name: 'PPT 大纲',
    icon: '📊',
    description: '把主题变成 8 页 PPT 大纲，每页 4 个信息块。',
    prompt: '围绕这个主题做一份 8 页 PPT 大纲：每页一句结论标题 + 4 个信息块，每个信息块 40-80 字；不要只列目录。',
  },
  {
    id: 'tool_code_review',
    name: '代码审查',
    icon: '🔍',
    description: '按严重级别审查改动，指出风险和测试缺口。',
    prompt: '请审查我接下来提供的代码改动：按 P0/P1/P2 分级，每条写文件位置、问题、影响和建议；不要改文件，最后给通过/不通过结论。',
  },
];

class LivewareStore {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'liveware-tools.json');
    this.tools = [];
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (Array.isArray(parsed.tools)) this.tools = parsed.tools;
      }
    } catch { this.tools = []; }
    if (!this.tools.length) {
      this.tools = DEFAULTS.map((tool) => ({ ...tool, createdAt: new Date().toISOString() }));
      this.save();
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ tools: this.tools }, null, 2), 'utf8');
  }

  list() { return this.tools.slice(); }

  get(id) { return this.tools.find((tool) => tool.id === id) || null; }

  create(input) {
    const name = String(input?.name || '').trim();
    const prompt = String(input?.prompt || '').trim();
    if (!name || !prompt) throw new Error('名称和提示词必填');
    const requestedAction = String(input?.action || 'chat').toLowerCase();
    const action = ['chat', 'pptx', 'docx', 'xlsx'].includes(requestedAction) ? requestedAction : 'chat';
    const tool = {
      id: 'tool_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: name.slice(0, 40),
      icon: String(input?.icon || '⚡').trim().slice(0, 8) || '⚡',
      description: String(input?.description || '').trim().slice(0, 160),
      prompt: prompt.slice(0, 4000),
      action,
      createdAt: new Date().toISOString(),
    };
    this.tools.unshift(tool);
    this.save();
    return tool;
  }

  remove(id) {
    this.tools = this.tools.filter((tool) => tool.id !== id);
    this.save();
    return true;
  }
}
exports.LivewareStore = LivewareStore;
