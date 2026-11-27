'use strict';

const fs = require('node:fs');
const path = require('node:path');

function makeId() {
  return `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

class GroupPlanStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'group-plans.json');
    this.plans = [];
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      this.plans = Array.isArray(parsed) ? parsed : [];
    } catch {
      this.plans = [];
    }
  }

  save() {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.plans, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }

  create({ projectId, conversationId, goal, summary, tasks, projectLeadAgentId, projectLeadName, projectLeadReason, blockedReason, requiredExePaths, requiredArtifacts, requirementCoverage, requirementGoal }) {
    const now = new Date().toISOString();
    const plan = {
      id: makeId(),
      projectId,
      conversationId: conversationId || '',
      goal: String(goal || ''),
      summary: String(summary || ''),
      projectLeadAgentId: String(projectLeadAgentId || ''),
      projectLeadName: String(projectLeadName || ''),
      projectLeadReason: String(projectLeadReason || ''),
      tasks: Array.isArray(tasks) ? tasks : [],
      status: 'draft',
      blockedReason: String(blockedReason || ''),
      ...(requirementCoverage ? { requirementCoverage, requirementGoal } : {}),
      ...(requiredArtifacts?.length ? { requiredArtifacts: [...requiredArtifacts] } : {}),
      ...(requiredExePaths?.length ? { requiredExePaths: [...requiredExePaths] } : {}),
      version: 1,
      createdAt: now,
      updatedAt: now,
      approvedAt: '',
      executedAt: '',
    };
    this.plans.unshift(plan);
    this.save();
    return plan;
  }

  get(id) {
    return this.plans.find((plan) => plan.id === id);
  }

  list(projectId, status) {
    return this.plans.filter((plan) => plan.projectId === projectId && (!status || plan.status === status));
  }

  update(id, patch = {}) {
    const plan = this.get(id);
    if (!plan) return null;
    Object.assign(plan, patch, { updatedAt: new Date().toISOString() });
    this.save();
    return plan;
  }

  approve(id) {
    return this.update(id, { status: 'approved', approvedAt: new Date().toISOString() });
  }

  markExecuting(id, orchestrationId) {
    return this.update(id, { status: 'executing', orchestrationId, executedAt: new Date().toISOString() });
  }
}

module.exports = { GroupPlanStore };
