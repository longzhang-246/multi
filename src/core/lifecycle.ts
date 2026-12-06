import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { DevelopmentPlan, PlannedTask } from './planner';
import { Task } from './types';

export type ComplexityLevel = 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
export type LifecycleStatus = 'PASS' | 'BLOCKED' | 'PARTIAL';

export interface LifecycleRequirement {
  id: string;
  text: string;
  behavior?: string;
  boundary?: string;
  acceptance?: string;
  verify: string;
}

export interface RequirementBaseline {
  baselineId: string;
  projectId: string;
  version: number;
  goal: string;
  requirements: LifecycleRequirement[];
  requiredArtifacts: string[];
  complexity: ComplexityLevel;
  hash: string;
  frozenAt: string;
  frozenBy: 'BOSS';
  confirmedAt?: string;
  confirmedBy?: string;
  runId: string;
  feasibility?: { status: 'PASS' | 'BLOCKED'; checkedAt: string; checks: string[]; source: 'automated' | 'BOSS' };
}

export interface InterfaceApproval {
  approvalId: string;
  projectId: string;
  interfaceId: string;
  version: string;
  compatibility: 'backward-compatible' | 'breaking';
  reason: string;
  approvedBy: string;
  createdAt: string;
}

export interface TraceLink {
  requirementId: string;
  designId?: string;
  taskIds: string[];
  files: string[];
  tests: string[];
  evidence: string[];
}

export interface DesignAssessment {
  designId: string;
  projectId: string;
  baselineId: string;
  baselineVersion: number;
  complexity: ComplexityLevel;
  status: LifecycleStatus;
  issues: string[];
  taskIssues: string[];
  requiredSections: string[];
  missingSections: string[];
  createdAt: string;
}

export interface DesignSubmission {
  submissionId: string;
  projectId: string;
  baselineId: string;
  sections: Record<string, string>;
  submittedBy: string;
  createdAt: string;
}

export interface LifecycleChangeRequest {
  requestId: string;
  projectId: string;
  baselineId: string;
  oldVersion: number;
  requestedGoal: string;
  reason: string;
  requestedBy: string;
  impact: string[];
  regressionScope: string[];
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  createdAt: string;
  decidedAt?: string;
  decidedBy?: string;
  newBaselineId?: string;
  newVersion?: number;
}

export interface DeliveryAssessment {
  deliveryId: string;
  projectId: string;
  baselineId: string;
  baselineVersion: number;
  status: LifecycleStatus;
  issues: string[];
  testedTasks: string[];
  acceptedAt?: string;
  acceptedBy?: string;
  trace: TraceLink[];
  createdAt: string;
}

interface LifecycleFile {
  version: 1;
  projectId: string;
  baselines: RequirementBaseline[];
  designs: DesignAssessment[];
  designSubmissions: DesignSubmission[];
  changeRequests: LifecycleChangeRequest[];
  interfaceApprovals: InterfaceApproval[];
  deliveries: DeliveryAssessment[];
}

const L2_TERMS = /(多功能|工具箱|工具|模块|转换器|格式化|编解码|编辑器|管理)/i;
const L3_TERMS = /(库存|进销存|数据库|持久化|登录|权限|接口|API|SCADA|Modbus|TCP|服务端|多模块|工作流|报表|审计|同步|协议)/i;
const L4_TERMS = /(SCADA|多协议|实时数据库|多用户|集群|权限体系|审计日志)/i;
const REQUIRED_L3_SECTIONS = ['architecture', 'data', 'interfaces', 'exceptions', 'security', 'ui_design', 'prototype', 'business_flow', 'test_plan', 'acceptance_map'];

function now(): string { return new Date().toISOString(); }
function hash(value: unknown): string { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }

export function classifyComplexity(goal: string, taskCount: number, fileClaims: number): ComplexityLevel {
  const text = String(goal || '');
  let score = 0;
  if (L2_TERMS.test(text)) score += 1;
  if (L3_TERMS.test(text)) score += 2;
  if (L4_TERMS.test(text)) score += 2;
  if (taskCount >= 4) score += 1;
  if (taskCount >= 7) score += 1;
  if (fileClaims >= 8) score += 1;
  if (fileClaims >= 20) score += 1;
  if (score >= 5) return 'L5';
  if (score >= 4) return 'L4';
  if (score >= 2) return 'L3';
  if (score >= 1) return 'L2';
  return 'L1';
}

function normalizeRequirements(goal: string, plan: DevelopmentPlan): LifecycleRequirement[] {
  const raw = Array.isArray(plan.requirements) ? plan.requirements : [];
  const items = raw.map((item, index) => ({
    id: String(item.id || `R${index + 1}`).trim(),
    text: String(item.text || '').trim(),
    behavior: String((item as any).behavior || item.text || '').trim(),
    boundary: String((item as any).boundary || '仅限用户目标与已声明文件范围').trim(),
    acceptance: String((item as any).acceptance || item.verify || '实际运行并核对交付物').trim(),
    verify: String(item.verify || '实际运行并核对交付物').trim(),
  })).filter((item) => item.text);
  if (items.length) return items;
  return [
    { id: 'R1', text: `必须实现用户目标：${goal}`, verify: '实际运行交付物并验证核心行为' },
    { id: 'R2', text: '不得添加用户未要求的模块、页面或功能', verify: '逐项对照用户目标检查交付物' },
  ];
}

export class LifecycleManager {
  constructor(private readonly baseDir: string) {}

  private fileFor(projectId: string): string {
    const safe = String(projectId).replace(/[^a-zA-Z0-9_-]/g, '_');
    return path.join(this.baseDir, 'lifecycle', `${safe}.json`);
  }

  private load(projectId: string): LifecycleFile {
    const file = this.fileFor(projectId);
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as LifecycleFile;
      if (parsed && Array.isArray(parsed.baselines)) return { ...parsed, designs: parsed.designs || [], designSubmissions: parsed.designSubmissions || [], changeRequests: parsed.changeRequests || [], interfaceApprovals: parsed.interfaceApprovals || [], deliveries: parsed.deliveries || [], projectId };
    } catch { /* new project */ }
    return { version: 1, projectId, baselines: [], designs: [], designSubmissions: [], changeRequests: [], interfaceApprovals: [], deliveries: [] };
  }

  private save(data: LifecycleFile): void {
    const file = this.fileFor(data.projectId);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  freeze(input: { projectId: string; goal: string; plan: DevelopmentPlan; runId: string }): RequirementBaseline {
    const data = this.load(input.projectId);
    const requirements = normalizeRequirements(input.goal, input.plan);
    const requiredArtifacts = [...new Set([...String(input.goal).matchAll(/(?:^|[\s，。；、和])([^\s，。；、和]+\.(?:html?|md|css|js|json|py))/giu)].map((match) => match[1].replace(/^.*[\\/]/, '')))];
    if (!requiredArtifacts.length) requiredArtifacts.push(...new Set(input.plan.tasks.flatMap((task) => task.fileClaims || [])));
    const requirementHash = hash({ goal: input.goal, requirements });
    const latest = data.baselines.at(-1);
    if (latest && latest.goal === input.goal && latest.hash === requirementHash) {
      if (!latest.complexity) { latest.complexity = classifyComplexity(latest.goal, 0, 0); this.save(data); }
      return latest;
    }
    const version = data.baselines.length + 1;
    const baseline: RequirementBaseline = {
      baselineId: `req_${createHash('sha256').update(`${input.projectId}:${version}:${input.goal}`).digest('hex').slice(0, 16)}`,
      projectId: input.projectId,
      version,
      goal: input.goal,
      requirements,
      requiredArtifacts,
      complexity: classifyComplexity(input.goal, 0, 0),
      hash: requirementHash,
      frozenAt: now(),
      frozenBy: 'BOSS',
      runId: input.runId,
    };
    data.baselines.push(baseline);
    this.save(data);
    return baseline;
  }

  recordFeasibility(projectId: string, baselineId: string, checks: string[], actor: 'automated' | 'BOSS' = 'automated'): RequirementBaseline {
    const data = this.load(projectId);
    const baseline = data.baselines.find((item) => item.baselineId === baselineId);
    if (!baseline) throw new Error('需求基线不存在');
    baseline.feasibility = { status: 'PASS', checkedAt: now(), checks, source: actor };
    this.save(data);
    return baseline;
  }

  acceptDelivery(projectId: string, deliveryId: string, actor = 'BOSS'): DeliveryAssessment {
    const data = this.load(projectId);
    const delivery = data.deliveries.find((item) => item.deliveryId === deliveryId);
    if (!delivery) throw new Error('交付记录不存在');
    if (delivery.status !== 'PASS') throw new Error('未通过交付门禁的记录不能签收');
    delivery.acceptedAt = now();
    delivery.acceptedBy = actor;
    this.save(data);
    return delivery;
  }

  confirmBaseline(projectId: string, baselineId: string, actor = 'BOSS'): RequirementBaseline {
    const data = this.load(projectId);
    const baseline = data.baselines.find((item) => item.baselineId === baselineId);
    if (!baseline) throw new Error('需求基线不存在');
    baseline.confirmedAt = now();
    baseline.confirmedBy = actor;
    this.save(data);
    return baseline;
  }

  ensureBaseline(input: { projectId: string; goal: string; runId?: string }): RequirementBaseline {
    const plan = {
      id: `preflight_${input.projectId}`, projectId: input.projectId, goal: input.goal, summary: 'BOSS 设计前置基线',
      assumptions: [], risks: [], requirements: [], scan: { rootPath: '', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
      tasks: [], createdAt: now(), aiBacked: false, maxRepairCycles: 1,
    } as unknown as DevelopmentPlan;
    return this.freeze({ projectId: input.projectId, goal: input.goal, plan, runId: input.runId || 'preflight' });
  }

  submitDesign(input: { projectId: string; baselineId: string; sections: Record<string, string>; submittedBy?: string }): DesignSubmission {
    const data = this.load(input.projectId);
    const baseline = data.baselines.find((item) => item.baselineId === input.baselineId);
    if (!baseline) throw new Error('需求基线不存在，禁止提交设计资料');
    const sections: Record<string, string> = {};
    for (const [key, value] of Object.entries(input.sections || {})) {
      const text = String(value || '').trim();
      if (text) sections[key] = text.slice(0, 20000);
    }
    if (!Object.keys(sections).length) throw new Error('设计资料不能为空');
    const submission: DesignSubmission = {
      submissionId: `designsub_${createHash('sha256').update(`${input.projectId}:${input.baselineId}:${now()}`).digest('hex').slice(0, 16)}`,
      projectId: input.projectId, baselineId: input.baselineId, sections, submittedBy: String(input.submittedBy || 'BOSS'), createdAt: now(),
    };
    data.designSubmissions.push(submission);
    this.save(data);
    return submission;
  }

  approveInterface(projectId: string, input: { interfaceId: string; version: string; compatibility: 'backward-compatible' | 'breaking'; reason: string; approvedBy?: string }): InterfaceApproval {
    const data = this.load(projectId);
    if (!data.baselines.length) throw new Error('没有需求基线，禁止接口审批');
    const approval: InterfaceApproval = {
      approvalId: `iface_${createHash('sha256').update(`${projectId}:${input.interfaceId}:${input.version}:${now()}`).digest('hex').slice(0, 16)}`,
      projectId, interfaceId: input.interfaceId, version: input.version, compatibility: input.compatibility,
      reason: String(input.reason || '').trim(), approvedBy: String(input.approvedBy || 'BOSS'), createdAt: now(),
    };
    data.interfaceApprovals.push(approval);
    this.save(data);
    return approval;
  }

  requestChange(input: { projectId: string; baselineId?: string; goal: string; reason: string; requestedBy?: string; impact?: string[]; regressionScope?: string[] }): LifecycleChangeRequest {
    const data = this.load(input.projectId);
    const current = input.baselineId
      ? data.baselines.find((item) => item.baselineId === input.baselineId)
      : data.baselines.at(-1);
    if (!current) throw new Error('没有可变更的冻结基线');
    const requestedGoal = String(input.goal || '').trim();
    if (!requestedGoal || requestedGoal === current.goal) throw new Error('变更目标必须与当前冻结需求不同');
    const request: LifecycleChangeRequest = {
      requestId: `chg_${createHash('sha256').update(`${input.projectId}:${requestedGoal}:${now()}`).digest('hex').slice(0, 16)}`,
      projectId: input.projectId, baselineId: current.baselineId, oldVersion: current.version,
      requestedGoal, reason: String(input.reason || '').trim(), requestedBy: String(input.requestedBy || 'BOSS'),
      impact: Array.isArray(input.impact) ? input.impact.map(String).filter(Boolean) : [],
      regressionScope: Array.isArray(input.regressionScope) ? input.regressionScope.map(String).filter(Boolean) : [],
      status: 'PENDING', createdAt: now(),
    };
    data.changeRequests.push(request);
    this.save(data);
    return request;
  }

  decideChange(input: { projectId: string; requestId: string; approve: boolean; actor?: string }): { request: LifecycleChangeRequest; baseline?: RequirementBaseline } {
    const data = this.load(input.projectId);
    const request = data.changeRequests.find((item) => item.requestId === input.requestId);
    if (!request) throw new Error('变更申请不存在');
    if (request.status !== 'PENDING') throw new Error('变更申请已处理');
    request.status = input.approve ? 'APPROVED' : 'REJECTED';
    request.decidedAt = now();
    request.decidedBy = String(input.actor || 'BOSS');
    let baseline: RequirementBaseline | undefined;
    if (input.approve) {
      const plan = {
        id: `change_${request.requestId}`, projectId: input.projectId, goal: request.requestedGoal, summary: 'BOSS 批准的变更',
        assumptions: [], risks: [], requirements: [], scan: { rootPath: '', branch: 'main', files: [], languages: [], packageScripts: {}, hasTests: false },
        tasks: [], createdAt: now(), aiBacked: false, maxRepairCycles: 1,
      } as unknown as DevelopmentPlan;
      // freeze() reloads/saves its own lifecycle snapshot; update the request in
      // a fresh snapshot so the new baseline is not overwritten by stale data.
      baseline = this.freeze({ projectId: input.projectId, goal: request.requestedGoal, plan, runId: `change:${request.requestId}` });
      const refreshed = this.load(input.projectId);
      const refreshedRequest = refreshed.changeRequests.find((item) => item.requestId === input.requestId);
      if (refreshedRequest) {
        refreshedRequest.status = 'APPROVED';
        refreshedRequest.decidedAt = request.decidedAt;
        refreshedRequest.decidedBy = request.decidedBy;
        refreshedRequest.newBaselineId = baseline.baselineId;
        refreshedRequest.newVersion = baseline.version;
      }
      this.save(refreshed);
      return { request: refreshedRequest || request, baseline };
    }
    this.save(data);
    return { request, baseline };
  }

  snapshot(projectId: string) {
    const data = this.load(projectId);
    return { baselines: data.baselines, designs: data.designs, designSubmissions: data.designSubmissions, changeRequests: data.changeRequests, interfaceApprovals: data.interfaceApprovals, deliveries: data.deliveries };
  }

  assessDesign(input: {
    projectId: string;
    baseline: RequirementBaseline;
    plan: DevelopmentPlan;
    tasks: Task[];
  }): DesignAssessment {
    const tasks = input.tasks.filter((task) => task.role !== 'integrator');
    const fileClaims = new Set(tasks.flatMap((task) => task.fileClaims));
    const complexity = input.baseline.complexity || classifyComplexity(input.baseline.goal, tasks.length, fileClaims.size);
    const taskIssues: string[] = [];
    for (const task of tasks) {
      if (!task.title?.trim()) taskIssues.push(`${task.id}: 缺少标题`);
      if (!task.description?.trim()) taskIssues.push(`${task.id}: 缺少任务说明`);
      if (!task.fileClaims?.length) taskIssues.push(`${task.id}: 缺少允许修改文件范围`);
      if (!task.acceptance?.display) taskIssues.push(`${task.id}: 缺少验收命令`);
      if (task.contract && (!task.contract.inputs?.length || !task.contract.outputs?.length || !task.contract.forbidden?.length || !task.contract.interface || !task.contract.interfaceVersion || !task.contract.compatibility || !task.contract.interfaces?.length || !task.contract.reviewer || !task.contract.timeoutPolicy || !task.contract.retryPolicy || !task.contract.recoveryPolicy || !task.contract.evidence?.length)) taskIssues.push(`${task.id}: 任务契约不完整`);
      const ids = new Set(tasks.map((item) => item.id));
      for (const dependency of task.dependsOn || []) if (!ids.has(dependency)) taskIssues.push(`${task.id}: 依赖不存在 ${dependency}`);
    }
    const taskText = tasks.map((task) => `${task.title} ${task.description} ${task.fileClaims.join(' ')}`).join('\n');
    const unmapped = input.baseline.requirements.filter((requirement) => !taskText.includes(requirement.id) && !taskText.includes(requirement.text));
    if (unmapped.length) taskIssues.push(`需求未映射到任务: ${unmapped.map((item) => `${item.id} ${item.text}`).join('；')}`);
    const requiredSections = complexity === 'L3' || complexity === 'L4' || complexity === 'L5' ? REQUIRED_L3_SECTIONS : [];
    const data = this.load(input.projectId);
    const submission = [...data.designSubmissions].reverse().find((item) => item.baselineId === input.baseline.baselineId);
    const missingSections = requiredSections.filter((section) => !String(submission?.sections?.[section] || (input.plan as unknown as Record<string, unknown>)[section] || '').trim());
    const issues = [...taskIssues, ...missingSections.map((section) => `缺少设计资料: ${section}`)];
    const status: LifecycleStatus = issues.length ? 'BLOCKED' : (missingSections.length ? 'PARTIAL' : 'PASS');
    const assessment: DesignAssessment = {
      designId: `design_${createHash('sha256').update(`${input.projectId}:${input.baseline.baselineId}`).digest('hex').slice(0, 16)}`,
      projectId: input.projectId,
      baselineId: input.baseline.baselineId,
      baselineVersion: input.baseline.version,
      complexity,
      status,
      issues,
      taskIssues,
      requiredSections,
      missingSections,
      createdAt: now(),
    };
    const designData = this.load(input.projectId);
    designData.designs.push(assessment);
    this.save(designData);
    return assessment;
  }

  assessDelivery(input: {
    projectId: string;
    baseline: RequirementBaseline;
    tasks: Task[];
    integrationPassed: boolean;
    finalReviewPassed: boolean;
    deliveredFiles?: string[];
  }): DeliveryAssessment {
    const issues: string[] = [];
    const design = this.load(input.projectId).designs.find((item) => item.baselineId === input.baseline.baselineId);
    const trace: TraceLink[] = input.baseline.requirements.map((requirement) => {
      const related = input.tasks.filter((task) => task.role !== 'integrator' && (task.contract?.requirementIds?.includes(requirement.id) || `${task.title} ${task.description} ${task.requirement || ''}`.includes(requirement.text)));
      return {
        requirementId: requirement.id,
        designId: design?.designId,
        taskIds: related.map((task) => task.id),
        files: [...new Set(related.flatMap((task) => task.fileClaims || []))],
        tests: [...new Set(related.map((task) => task.acceptance?.display).filter(Boolean) as string[])],
        evidence: [...new Set(related.flatMap((task) => task.contract?.evidence || []))],
      };
    });
    const delivered = new Set((input.deliveredFiles || []).map((file) => file.replace(/\\/g, '/')));
    for (const artifact of input.baseline.requiredArtifacts || []) {
      if (!delivered.has(artifact)) issues.push(`缺少目标声明的交付文件: ${artifact}`);
    }
    const workers = input.tasks.filter((task) => task.role === 'worker' || task.role === 'fixer');
    const completed = workers.filter((task) => task.status === 'Completed');
    if (!workers.length) issues.push('没有可追踪的开发任务');
    if (completed.length !== workers.length) issues.push(`未完成开发任务 ${workers.length - completed.length} 个`);
    if (!input.integrationPassed) issues.push('集成测试未通过');
    if (!input.finalReviewPassed) issues.push('独立最终审查未通过');
    const taskText = workers.map((task) => `${task.title} ${task.description} ${task.fileClaims.join(' ')}`).join('\n');
    for (const requirement of input.baseline.requirements) {
      if (!taskText.includes(requirement.id) && !taskText.includes(requirement.text)) issues.push(`交付未覆盖需求 ${requirement.id}`);
    }
    const assessment: DeliveryAssessment = {
      deliveryId: `delivery_${createHash('sha256').update(`${input.projectId}:${input.baseline.baselineId}:${now()}`).digest('hex').slice(0, 16)}`,
      projectId: input.projectId,
      baselineId: input.baseline.baselineId,
      baselineVersion: input.baseline.version,
      status: issues.length ? 'BLOCKED' : 'PASS',
      issues,
      testedTasks: completed.map((task) => task.id),
      trace,
      createdAt: now(),
    };
    const data = this.load(input.projectId);
    data.deliveries.push(assessment);
    this.save(data);
    return assessment;
  }
}
