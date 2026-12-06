'use strict';

const path = require('node:path');
const { EngineeringRuleCenter } = require('../dist/src/core/engineering-rules');
const { newId, nowIso } = require('../dist/src/core/store');

function task(project, suffix, extra = {}) {
  const at = nowIso();
  return { id: newId('task'), projectId: project.id, taskKey: suffix, inputHash: suffix, title: suffix, description: suffix, role: 'worker', status: 'Completed', priority: 1, dependsOn: [], fileClaims: ['app.js'], acceptance: { file: process.execPath, args: ['--test'], display: 'node --test', timeoutMs: 60000 }, provider: 'scripted', attempts: 0, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 1, timeoutMs: 60000, createdAt: at, updatedAt: at, ...extra };
}

function buildEngineeringFixture({ store, project, dataDir }) {
  const center = new EngineeringRuleCenter(path.join(dataDir, 'engineering-rules.json'));
  const primary = store.createTask(task(project, '实现缓存加载'));
  const other = store.createTask(task(project, '调整 app.js 返回值'));
  const errors = [
    center.addError({ title: '缓存加载失败导致页面空白', description: '开发时将无效缓存当成命中，页面加载后没有回退。', rootCause: '缺少缓存有效性校验', impact: '用户看到空白页面', solution: '校验缓存版本并回退到真实请求', source: 'deepseek', severity: 'High', status: 'open', projectId: project.id, taskId: primary.id, category: 'logic', evidence: [{ path: 'app.js' }] }, 'deepseek'),
    center.addError({ title: '测试输出被截断', description: '长测试输出没有完整写入日志。', rootCause: '日志缓冲上限过小', impact: '排障信息不足', solution: '流式写入日志', source: 'codex', severity: 'Medium', status: 'reviewing', projectId: project.id, taskId: other.id, category: 'observability' }, 'codex'),
    center.addError({ title: '模型返回格式不一致', description: '返回内容缺少文件数组。', rootCause: 'Provider 输出协议不稳定', impact: 'Worker 重试一次', solution: '增加结构校验和重试', source: 'openai', severity: 'High', status: 'rule_created', projectId: project.id, category: 'provider' }, 'openai'),
    center.addError({ title: '规则读取遗漏', description: '开发前没有加载手工规则。', rootCause: '上下文拼接遗漏', impact: '可能违反审批规则', solution: '统一规则注入入口', source: 'qwen', severity: 'Medium', status: 'resolved', projectId: project.id, category: 'rule', solutionConfirmed: true }, 'qwen'),
    center.addError({ title: '用户补充：手动发布前忘记检查变更', description: '人工记录一次发布前漏检查。', rootCause: '发布清单未执行', impact: '需要回滚', solution: '执行发布前清单', source: 'user', severity: 'Low', status: 'archived', category: 'process' }, 'user'),
    center.addError({ title: '来源不明的旧问题', description: '历史报告没有记录来源。', source: 'unknown', severity: 'Low', status: 'open', category: 'legacy' }, 'unknown'),
  ];
  const conflictBase = center.addRule({ key: 'cache-policy', name: '缓存必须校验版本', content: '所有缓存读取必须先校验版本，否则回退真实请求。', source: 'user', level: 'high', enforced: true, action: 'block', appliesTo: ['worker'], check: { type: 'manual' } }, 'user').rule;
  center.addRule({ key: 'cache-policy', name: '缓存必须校验版本', content: 'AI 试图放宽缓存版本校验。', source: 'deepseek', level: 'high' }, 'deepseek');
  const draft = center.addRule({ name: 'AI 建议：所有错误都要有解决方案', content: '错误记录必须包含 rootCause 和 solution。', source: 'deepseek', level: 'medium' }, 'deepseek').rule;
  const pendingRule = center.addRule({ name: '发布前必须人工确认', content: '发布动作必须经过用户审批。', source: 'deepseek', level: 'critical', requiresApproval: true, enforced: true }, 'deepseek').rule;
  center.submitRuleReview(pendingRule.ruleId);
  const hardRule = center.addRule({ name: '禁止修改缓存策略', content: '未经规则中心批准不得修改 cache-policy。', source: 'user', level: 'critical', enforced: true, action: 'block', appliesTo: ['worker'], check: { type: 'forbidden_path', pattern: 'app\\.js' } }, 'user').rule;
  const hitTask = store.createTask(task(project, '命中规则的任务', { fileClaims: ['app.js'] }));
  center.selectRules({ text: '缓存 app.js 规则', role: 'worker', taskId: hitTask.id, projectId: project.id, stage: 'worker', provider: 'scripted' });
  center.check({ task: hitTask, stage: 'worker', changedFiles: ['app.js'] });
  const manualTask = store.createTask(task(project, '需要人工批准的任务', { status: 'Running' }));
  center.awaitManualApproval(manualTask, new AbortController().signal, 90_000).catch(() => undefined);
  const defectBase = { projectId: project.id, taskId: primary.id, rootCause: '缓存校验缺失', evidence: [{ path: 'app.js' }] };
  center.addDefect({ ...defectBase, title: '缓存错误可能导致页面空白', description: 'P0 级门禁演练', severity: 'P0' });
  center.addDefect({ ...defectBase, title: '规则读取遗漏', description: '修复中', severity: 'P1', status: 'in_progress' });
  center.addDefect({ ...defectBase, title: '测试日志被截断', description: '已修复', severity: 'P2', status: 'resolved', resolution: '改为流式日志' });
  center.addDefect({ ...defectBase, title: '提示文案小问题', description: '轻微问题', severity: 'P3', status: 'verified', resolution: '文案已修复' });
  store.addApproval({ id: newId('approval'), taskId: primary.id, action: '发布前人工确认', risk: 'medium', status: 'pending', requestedAt: nowIso(), reason: '发布前需要人工确认变更范围' });
  return { projectId: project.id, errors: errors.map((error) => error.errorId), conflict: conflictBase.ruleId, draft: draft.ruleId, pendingRule: pendingRule.ruleId, hardRule: hardRule.ruleId };
}

module.exports = { buildEngineeringFixture };
