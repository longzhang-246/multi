'use strict';
const fs = require('node:fs');
const path = require('node:path');

const SECRET_PATTERN = /(sk-[A-Za-z0-9_-]{12,}|api[_-]?key\s*[:=]\s*\S+|密码\s*[:=]\s*\S+|token\s*[:=]\s*\S+)/i;
const PRIVATE_PATTERN = /(客户|甲方|隐私|身份证|手机号|银行卡|密钥|secret)/i;

class PublicIdeas {
  constructor(dataDir) {
    this.file = path.join(dataDir, 'public-ideas.json');
    this.data = { ideas: [] };
    try {
      if (fs.existsSync(this.file)) {
        const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        if (parsed && Array.isArray(parsed.ideas)) this.data.ideas = parsed.ideas;
      }
    } catch { /* start clean */ }
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const temp = this.file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }

  list(status) {
    return this.data.ideas
      .filter((idea) => !status || idea.status === status)
      .slice()
      .sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
  }

  approved() {
    return this.list('approved');
  }

  score(input) {
    const evidence = String(input.evidence || '');
    const scope = String(input.scope || '');
    const benefit = String(input.benefit || '');
    const idea = String(input.idea || '');
    const risks = String(input.risks || '');
    let reuse = 10;
    if (/所有|多个|跨群|通用|全部|任意/.test(scope)) reuse = 30;
    else if (/同类|任务|项目|未来/.test(scope)) reuse = 20;
    let proof = 5;
    if (/(任务|测试|日志|报错|文件|截图|链接|https?:)/i.test(evidence)) proof = 18;
    if (evidence.length >= 30) proof = 25;
    let gain = 5;
    if (/(省|减少|降低|提升|加速|避免|返工|费用|时间|错误)/.test(benefit)) gain = 14;
    if (benefit.length >= 20) gain = 20;
    let safety = PRIVATE_PATTERN.test(idea + evidence + risks) ? 0 : 15;
    if (SECRET_PATTERN.test(idea + evidence + risks)) safety = 0;
    let novelty = idea.length >= 12 && idea.length <= 600 ? 10 : 5;
    const total = reuse + proof + gain + safety + novelty;
    return { total, reuse, proof, gain, safety, novelty };
  }

  normalize(value) {
    return String(value || '').toLowerCase().replace(/[\s，。；：、,.!?！？;:'"“”‘’（）()【】\[\]]/g, '');
  }

  tokens(value) {
    const text = this.normalize(value);
    const tokens = new Set();
    for (const word of text.match(/[a-z0-9_]{2,}|[\u4e00-\u9fff]{2,}/g) || []) {
      if (word.length <= 4) tokens.add(word);
      for (let i = 0; i < word.length - 1; i += 1) tokens.add(word.slice(i, i + 2));
    }
    return tokens;
  }

  similarity(left, right) {
    const a = this.tokens(left);
    const b = this.tokens(right);
    if (!a.size || !b.size) return 0;
    let overlap = 0;
    for (const token of a) if (b.has(token)) overlap += 1;
    return overlap / Math.min(a.size, b.size);
  }

  brainOpinion(input, scores) {
    if (String(input.brainOpinion || '').trim()) return String(input.brainOpinion).trim().slice(0, 800);
    const parts = [];
    if (scores.reuse >= 30) parts.push('适用范围较广，可能跨群复用');
    else if (scores.reuse >= 20) parts.push('有复用可能，建议先观察');
    else parts.push('目前更像单项目做法，复用性有限');
    if (scores.proof >= 25) parts.push('证据较完整');
    else parts.push('证据偏少，建议补充任务或测试记录');
    if (scores.gain >= 20) parts.push('收益描述清楚');
    else parts.push('收益还不够具体');
    if (scores.safety < 15) parts.push('存在隐私或密钥风险，不建议公开');
    else parts.push('未发现明显公开风险');
    return `系统初评：${parts.join('；')}。`;
  }

  propose(input) {
    const title = String(input.title || '').trim().slice(0, 120);
    const idea = String(input.idea || '').trim().slice(0, 2000);
    const evidence = String(input.evidence || '').trim().slice(0, 1200);
    const scope = String(input.scope || '').trim().slice(0, 500);
    const benefit = String(input.benefit || '').trim().slice(0, 800);
    const risks = String(input.risks || '').trim().slice(0, 500);
    if (!title || !idea || !evidence || !scope || !benefit) throw new Error('标题、点子、证据、适用范围、收益都必须填写');
    if (SECRET_PATTERN.test(idea + evidence + risks)) throw new Error('检测到密钥/令牌，不能进入公共库');
    if (PRIVATE_PATTERN.test(idea + evidence + risks)) throw new Error('检测到隐私/客户信息，不能进入公共库');
    const normalizedTitle = this.normalize(title);
    const normalizedIdea = this.normalize(idea);
    const duplicate = this.data.ideas.find((item) => {
      const otherTitle = this.normalize(item.title);
      const otherIdea = this.normalize(item.idea);
      return otherTitle === normalizedTitle || otherIdea === normalizedIdea
        || (otherTitle.length >= 8 && normalizedTitle.length >= 8 && (otherTitle.includes(normalizedTitle) || normalizedTitle.includes(otherTitle)))
        || (otherIdea.length >= 12 && normalizedIdea.length >= 12 && (otherIdea.includes(normalizedIdea) || normalizedIdea.includes(otherIdea)))
        || this.similarity(item.title, title) >= 0.5
        || this.similarity(item.idea, idea) >= 0.5;
    });
    if (duplicate) throw new Error(`公共库已有相同点子：${duplicate.title}`);
    const scores = this.score({ idea, evidence, scope, benefit, risks });
    const now = new Date().toISOString();
    const entry = {
      id: 'idea_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title, idea, evidence, scope, benefit, risks,
      brainOpinion: this.brainOpinion(input, scores),
      brainOpinionSource: String(input.brainOpinion || '').trim() ? 'agent' : 'system',
      sourceProjectId: String(input.sourceProjectId || ''),
      projectName: String(input.projectName || ''),
      proposerAgentId: String(input.proposerAgentId || ''),
      proposerName: String(input.proposerName || 'BOSS'),
      status: 'candidate',
      score: scores.total,
      scores,
      reviews: [],
      approvals: [],
      createdAt: now,
      updatedAt: now,
    };
    this.data.ideas.push(entry);
    this.save();
    return entry;
  }

  review(id, reviewer, decision, note = '') {
    const entry = this.data.ideas.find((item) => item.id === id);
    if (!entry) throw new Error('点子不存在');
    const by = String(reviewer || '').trim() || '审查员';
    if (by === entry.proposerName) throw new Error('提案人不能给自己复核');
    if (!['approve', 'reject'].includes(decision)) throw new Error('复核决定必须是 approve 或 reject');
    if (entry.reviews.some((item) => item.reviewer === by)) throw new Error('这个审查员已经复核过');
    entry.reviews.push({ reviewer: by, decision, note: String(note || '').slice(0, 500), at: new Date().toISOString() });
    entry.updatedAt = new Date().toISOString();
    if (decision === 'reject') entry.status = 'rejected';
    this.save();
    return entry;
  }

  approve(id, approver) {
    const entry = this.data.ideas.find((item) => item.id === id);
    if (!entry) throw new Error('点子不存在');
    if (entry.status === 'rejected') throw new Error('已拒绝的点子不能批准');
    const by = String(approver || '').trim() || 'BOSS';
    if (!entry.approvals.includes(by)) entry.approvals.push(by);
    entry.status = 'approved';
    entry.approvedAt = new Date().toISOString();
    entry.updatedAt = entry.approvedAt;
    this.save();
    return entry;
  }
}

exports.PublicIdeas = PublicIdeas;
