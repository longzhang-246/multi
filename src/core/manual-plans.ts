import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { PlannedTask, DevelopmentPlan } from './planner';
import { SettingsCenter } from './settings-center';

export type ManualPlanStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected';
export type ManualTaskStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export interface ManualTask extends PlannedTask {
  agentProfileId?: string;
  agentName?: string;
  agentPermissions?: string[];
  agentLifecycle?: string;
  priority?: number;
  approvalStatus?: ManualTaskStatus;
  approvalAt?: string;
  approvalBy?: string;
}

export interface ManualPlanVersion {
  version: number;
  tasks: ManualTask[];
  actor: string;
  reason: string;
  createdAt: string;
}

export interface ManualPlan {
  id: string;
  projectId: string;
  goal: string;
  summary: string;
  originalTasks: ManualTask[];
  versions: ManualPlanVersion[];
  currentVersion: number;
  status: ManualPlanStatus;
  approvals: Array<{ version?: number; actor: string; decision: 'approved' | 'rejected'; reason: string; at: string }>;
  execution?: { runId: string; createdAt: string };
  createdAt: string;
  updatedAt: string;
}

export interface ManualPlanUpdate {
  version: number;
  tasks: ManualTask[];
  actor?: string;
  reason?: string;
}

const now = () => new Date().toISOString();

function taskContent({ approvalStatus, approvalAt, approvalBy, ...fields }: ManualTask) {
  return {
    ...Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)),
    priority: fields.priority ?? 0,
  };
}

export function sameManualTask(left: ManualTask, right: ManualTask): boolean {
  return isDeepStrictEqual(taskContent(left), taskContent(right));
}

export function validateDag(tasks: ManualTask[]): void {
  const keys = new Set<string>();
  for (const task of tasks) {
    if (!task.key || !task.key.trim()) throw new Error('任务 key 不能为空');
    if (keys.has(task.key)) throw new Error(`任务 key 重复: ${task.key}`);
    keys.add(task.key);
  }
  for (const task of tasks) {
    for (const dependency of task.dependsOn || []) {
      if (!keys.has(dependency)) throw new Error(`任务 ${task.key} 依赖不存在: ${dependency}`);
      if (dependency === task.key) throw new Error(`任务 ${task.key} 不能依赖自身`);
    }
  }
  const visiting = new Set<string>(); const visited = new Set<string>();
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  const visit = (key: string) => {
    if (visiting.has(key)) throw new Error(`检测到循环依赖: ${key}`);
    if (visited.has(key)) return;
    visiting.add(key);
    for (const dependency of byKey.get(key)?.dependsOn || []) visit(dependency);
    visiting.delete(key); visited.add(key);
  };
  for (const task of tasks) visit(task.key);
  const integrators = tasks.filter((task) => task.role === 'integrator');
  if (integrators.length > 1 || integrators.some((integrator) => tasks.some((task) => task.dependsOn.includes(integrator.key)))) {
    throw new Error('集成任务只能有一个，且只能作为最终步骤');
  }
}

export class ManualPlanStore {
  readonly file: string;
  private plans: ManualPlan[] = [];
  constructor(private readonly dataDir: string, private readonly settings?: SettingsCenter) {
    this.file = path.join(dataDir, 'manual-plans.json');
    this.load();
  }
  private load(): void {
    try { const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')); if (Array.isArray(parsed)) this.plans = parsed; } catch { this.plans = []; }
  }
  private save(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.plans, null, 2), 'utf8');
    fs.renameSync(temp, this.file);
  }
  list(projectId?: string): ManualPlan[] { return this.plans.filter((plan) => !projectId || plan.projectId === projectId); }
  get(id: string): ManualPlan | undefined { return this.plans.find((plan) => plan.id === id); }

  private validateAgents(tasks: ManualTask[]): void {
    if (!this.settings) return;
    for (const task of tasks) {
      if (!task.agentProfileId) {
        delete task.agentName;
        delete task.agentPermissions;
        delete task.agentLifecycle;
        continue;
      }
      const agent = this.settings.listAgents().find((item) => item.id === task.agentProfileId);
      if (!agent) throw new Error(`任务 ${task.key} 指定的 Agent 不存在`);
      if (agent.lifecycle !== 'ENABLED') throw new Error(`任务 ${task.key} 的 Agent 未启用`);
      if (!agent.test?.passed) throw new Error(`任务 ${task.key} 的 Agent 未通过测试`);
      if (agent.role !== task.role) throw new Error(`任务 ${task.key} 的 Agent 角色不匹配: ${agent.role} != ${task.role}`);
      const provider = this.settings.listProviders().find((item) => item.id === agent.providerId && item.enabled);
      const model = provider?.models.find((item) => item.id === agent.modelId);
      if (!provider || !model?.enabled) throw new Error(`任务 ${task.key} 的 Agent Provider/Model 不可用`);
      const required = task.role === 'integrator' ? ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'] : ['project.read', 'file.read', 'file.write', 'git'];
      const missing = required.filter((permission) => !agent.permissions.includes(permission as any));
      if (missing.length) throw new Error(`任务 ${task.key} 的 Agent 缺少权限: ${missing.join(', ')}`);
      task.provider = provider.kind;
      task.model = model.modelId;
      task.providerLocked = true;
      task.agentName = agent.name;
      task.agentPermissions = [...agent.permissions];
      task.agentLifecycle = agent.lifecycle;
    }
  }

  create(input: { projectId: string; goal: string; plan: DevelopmentPlan; actor?: string }, version = 1): ManualPlan {
    if (!input.projectId || !input.goal?.trim()) throw new Error('projectId/goal 必填');
    const tasks = input.plan.tasks.map((task) => ({ ...task, priority: task.priority ?? 0, approvalStatus: 'pending' as const }));
    validateDag(tasks); this.validateAgents(tasks);
    const at = now();
    const plan: ManualPlan = {
      id: `plan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      projectId: input.projectId, goal: input.goal.trim(), summary: input.plan.summary,
      originalTasks: JSON.parse(JSON.stringify(tasks)), versions: [{ version, tasks: JSON.parse(JSON.stringify(tasks)), actor: input.actor || 'planner', reason: 'AI 原始计划', createdAt: at }],
      currentVersion: version, status: 'draft', approvals: [], createdAt: at, updatedAt: at,
    };
    this.plans.push(plan); this.save(); return plan;
  }

  update(id: string, update: ManualPlanUpdate, validateRevision?: (old: ManualTask[], next: ManualTask[]) => void): ManualPlan {
    const plan = this.get(id);
    if (!plan) throw new Error('计划不存在');
    if (plan.execution && !validateRevision) throw new Error('运行必须安全暂停后才能编辑计划');
    if (!update.tasks.length) throw new Error('已批准计划或草案至少保留一项任务');
    if (update.version !== plan.currentVersion) throw new Error(`版本冲突：当前 v${plan.currentVersion}，提交 v${update.version}`);
    if (!update.reason?.trim()) throw new Error('计划修改原因不能为空');
    validateDag(update.tasks); this.validateAgents(update.tasks);
    const previousTasks = plan.versions.at(-1)!.tasks;
    validateRevision?.(previousTasks, update.tasks);
    const old = new Map(previousTasks.map((task) => [task.key, task]));
    const tasks = update.tasks.map((task) => {
      const previous = old.get(task.key);
      const changed = !previous || !sameManualTask(previous, task);
      return { ...taskContent(task), approvalStatus: changed ? 'pending' as const : previous.approvalStatus,
        approvalAt: changed ? undefined : previous.approvalAt, approvalBy: changed ? undefined : previous.approvalBy } as ManualTask;
    });
    const nextVersion = plan.currentVersion + 1;
    plan.versions.push({ version: nextVersion, tasks: JSON.parse(JSON.stringify(tasks)), actor: update.actor || 'user', reason: update.reason, createdAt: now() });
    plan.currentVersion = nextVersion; plan.status = 'draft'; plan.updatedAt = now(); this.save(); return plan;
  }

  approve(id: string, actor = 'user', reason = '用户批准计划'): ManualPlan {
    const plan = this.get(id); if (!plan) throw new Error('计划不存在');
    if (plan.status === 'rejected') throw new Error('已拒绝的计划不能直接批准，请修改后重新提交');
    plan.status = 'approved'; plan.approvals.push({ version: plan.currentVersion, actor, decision: 'approved', reason, at: now() }); plan.updatedAt = now(); this.save(); return plan;
  }
  reject(id: string, actor = 'user', reason = '用户拒绝计划'): ManualPlan {
    const plan = this.get(id); if (!plan) throw new Error('计划不存在');
    if (plan.execution) throw new Error('运行中的计划请通过运行控制取消');
    plan.status = 'rejected'; plan.approvals.push({ version: plan.currentVersion, actor, decision: 'rejected', reason, at: now() }); plan.updatedAt = now(); this.save(); return plan;
  }
  decideTask(id: string, taskKey: string, decision: 'approved' | 'rejected' | 'cancelled', actor = 'user', reason = '', revisingActiveRun = false): ManualPlan {
    const plan = this.get(id); if (!plan) throw new Error('计划不存在');
    if (plan.execution?.runId && !revisingActiveRun) throw new Error('计划已创建 Run，暂停并保存新版本后才能审批修改');
    const version = plan.versions.at(-1)!; const task = version.tasks.find((item) => item.key === taskKey);
    if (!task) throw new Error('任务不存在');
    task.approvalStatus = decision; task.approvalAt = now(); task.approvalBy = actor;
    plan.updatedAt = now(); this.save(); return plan;
  }

  executionTasks(id: string, selectAutomaticAgents = false): ManualTask[] {
    const plan = this.get(id); if (!plan) throw new Error('计划不存在');
    if (plan.status !== 'approved') throw new Error('计划尚未批准');
    const tasks = plan.versions.at(-1)?.tasks || [];
    if (!tasks.length) throw new Error('计划没有任务');
    const blocked = tasks.filter((task) => task.approvalStatus !== 'approved');
    if (blocked.length) throw new Error(`仍有未批准的任务: ${blocked.map((task) => task.key).join(', ')}`);
    validateDag(tasks);
    const verified = tasks.map((task) => {
      if (!selectAutomaticAgents || task.agentProfileId) return { ...task };
      const agent = this.settings?.selectAgent(task.role);
      if (!agent) throw new Error(`任务 ${task.key} 没有可用且已测试的 ${task.role} Agent`);
      return { ...task, agentProfileId: agent.id };
    });
    this.validateAgents(verified);
    for (const [index, task] of verified.entries()) {
      if (tasks[index].agentProfileId && (task.provider !== tasks[index].provider || task.model !== tasks[index].model ||
          JSON.stringify(task.agentPermissions) !== JSON.stringify(tasks[index].agentPermissions))) {
        throw new Error(`任务 ${task.key} 的 Agent 配置已变化，请更新计划并重新审批`);
      }
    }
    return verified;
  }

  attachRun(id: string, runId: string): ManualPlan {
    const plan = this.get(id); if (!plan) throw new Error('计划不存在');
    if (plan.execution?.runId && plan.execution.runId !== runId) throw new Error('计划已经创建过 Run');
    plan.execution = { runId, createdAt: now() }; plan.updatedAt = now(); this.save(); return plan;
  }
}
