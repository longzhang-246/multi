import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { StateStore, newId, nowIso } from './store';
import { createRequirementFingerprint } from './requirement-scope';
import { AcceptanceSpec, AgentRole, Project, ProviderKind, Task, TaskPayload } from './types';

export interface PlannedTask {
  key: string;
  title: string;
  description: string;
  role: AgentRole;
  provider: ProviderKind;
  providerLocked?: boolean;
  dependsOn: string[];
  fileClaims: string[];
  acceptance: AcceptanceSpec;
  payload?: TaskPayload;
  repairOf?: string;
  priority?: number;
  model?: string;
  agentProfileId?: string;
  agentName?: string;
  agentPermissions?: string[];
  agentLifecycle?: string;
  manualApproval?: string;
}

export interface RepoScan {
  rootPath: string;
  branch: string;
  files: string[];
  languages: string[];
  packageScripts: Record<string, string>;
  testCommand?: AcceptanceSpec;
  hasTests: boolean;
}

export interface PlanRequirement {
  id: string;
  text: string;
  verify: string;
}

export interface DevelopmentPlan {
  id: string;
  projectId: string;
  goal: string;
  summary: string;
  assumptions: string[];
  functionalCases?: string[];
  requirements?: PlanRequirement[];
  risks: string[];
  scan: RepoScan;
  tasks: PlannedTask[];
  createdAt: string;
  aiBacked: boolean;
  maxRepairCycles: number;
}

export interface PlannerOptions {
  provider?: ProviderKind;
  availableProviders?: ProviderKind[];
  maxRepairCycles?: number;
  maxFiles?: number;
}

function walkFiles(root: string, limit: number): string[] {
  const files: string[] = [];
  const skip = new Set(['.git', 'node_modules', 'dist', 'runs', 'workspaces', 'data', '.cache']);
  const visit = (dir: string, prefix: string) => {
    if (files.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= limit) return;
      if (skip.has(entry.name)) continue;
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) visit(path.join(dir, entry.name), relative);
      else files.push(relative);
    }
  };
  visit(root, '');
  return files;
}

function git(root: string, args: string[]): string | null {
  try {
    return execFileSync('git', ['-C', root, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

export class DynamicPlanner {
  constructor(private readonly options: PlannerOptions = {}) {}

  scan(rootPath: string): RepoScan {
    const root = path.resolve(rootPath);
    const files = walkFiles(root, this.options.maxFiles ?? 800);
    const languages = [...new Set(files.map((file) => path.extname(file)).filter(Boolean))].sort();
    let packageScripts: Record<string, string> = {};
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
        scripts?: Record<string, string>;
      };
      packageScripts = pkg.scripts || {};
    } catch {
      /* no package.json */
    }
    const testFiles = files.filter((file) => /(^|\/)(test|tests|__tests__)\//i.test(file) || /\.(test|spec)\.(js|cjs|mjs|ts)$/i.test(file));
    let testCommand: AcceptanceSpec | undefined;
    if (packageScripts.test) {
      testCommand = {
        file: process.platform === 'win32' ? 'npm.cmd' : 'npm',
        args: ['test'],
        display: 'npm test',
        timeoutMs: 300000,
      };
    } else if (testFiles.length) {
      testCommand = {
        file: process.execPath,
        args: ['--test', ...testFiles.slice(0, 30)],
        display: `node --test ${testFiles.slice(0, 3).join(' ')}${testFiles.length > 3 ? ' …' : ''}`,
        timeoutMs: 300000,
      };
    }
    return {
      rootPath: root,
      branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
      files,
      languages,
      packageScripts,
      testCommand,
      hasTests: Boolean(testCommand && testFiles.length > 0),
    };
  }

  private splitGoal(goal: string): string[] {
    const items = goal
      .split(/\r?\n|[;；]+/)
      .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim())
      .filter((line) => line.length >= 2);
    return items.length ? items : [goal.trim()].filter(Boolean);
  }

  private chooseProvider(): { provider: ProviderKind; aiBacked: boolean; note: string } {
    const available = this.options.availableProviders || [];
    const selected = this.options.provider
      || available.find((provider) => provider === 'codex')
      || available.find((provider) => provider === 'deepseek')
      || 'scripted';
    return {
      provider: selected,
      aiBacked: selected !== 'scripted',
      note: selected === 'scripted'
        ? '未发现可用的真实 AI Provider；计划使用 scripted 仅验证调度，不是 AI 拆解。'
        : `使用 ${selected} 执行；调用前仍受预算/审批限制。`,
    };
  }

  plan(project: Project, goal: string): DevelopmentPlan {
    const scan = this.scan(project.rootPath);
    const provider = this.chooseProvider();
    const items = this.splitGoal(goal);
    const acceptance = scan.testCommand || {
      file: process.execPath,
      args: ['--test'],
      display: 'node --test（未发现测试）',
      timeoutMs: 120000,
    };
    const tasks: PlannedTask[] = [];
    const pathPattern = /([A-Za-z0-9_.-]+(?:[\\/][A-Za-z0-9_.-]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|css|html))/g;
    items.forEach((item, index) => {
      const claims = [...new Set([...item.matchAll(pathPattern)].map((match) => match[1].replace(/\\/g, '/')))]
        .filter((entry) => !entry.startsWith('/') && !entry.includes('..'));
      const fileClaims = claims.length ? claims : [`src/planned-${index + 1}.js`];
      const taskAcceptance = scan.testCommand || {
        file: process.execPath,
        args: ['-e', `const fs=require('node:fs');for(const f of ${JSON.stringify(fileClaims)}){if(!fs.existsSync(f))process.exit(1)}`],
        display: `node -e verify ${fileClaims.join(', ')}`,
        timeoutMs: 300000,
      };
      tasks.push({
        key: `work-${index + 1}`,
        title: item.length > 80 ? `${item.slice(0, 77)}…` : item,
        description: `${item}\n\n验收命令：${taskAcceptance.display}\n修改文件：${fileClaims.join(', ')}`,
        role: 'worker',
        provider: provider.provider,
        dependsOn: [],
        fileClaims,
        acceptance: { ...taskAcceptance, expectedFiles: fileClaims },
      });
    });
    const integration: PlannedTask = {
      key: 'integration',
      title: '集成与验收',
      description: '合并各任务结果，运行完整测试；Review 与 Test 都通过后才允许集成。',
      role: 'integrator',
      provider: provider.provider,
      dependsOn: tasks.map((task) => task.key),
      fileClaims: [],
      acceptance: { ...acceptance },
    };
    tasks.push(integration);
    return {
      id: newId('plan'),
      projectId: project.id,
      goal,
      summary: `扫描 ${scan.files.length} 个文件，拆分为 ${tasks.length - 1} 个开发任务 + 1 个集成任务。`,
      assumptions: [
        '任务按用户目标的自然语言条目拆分；不把猜测当事实。',
        provider.note,
        scan.hasTests ? `发现测试命令：${scan.testCommand?.display}` : '未发现可执行测试，验收将显式标记为不足。',
      ],
      risks: [
        '文件声明由目标文本提取；未写文件路径时使用 planned-*.js 占位，需要人工确认。',
        '真实 AI 不可用时不会伪装成 AI 计划。',
      ],
      scan,
      tasks,
      createdAt: nowIso(),
      aiBacked: provider.aiBacked,
      maxRepairCycles: this.options.maxRepairCycles ?? 3,
    };
  }

  materialize(plan: DevelopmentPlan, store: StateStore, orchestrationId?: string): Task[] {
    const project = store.getProject(plan.projectId);
    if (!project) throw new Error(`项目不存在: ${plan.projectId}`);
    // Last line of defense: never materialize a cyclic DAG, even if an
    // upstream planner/repair path reintroduced one after validation.
    const drafts = plan.tasks.map((task) => ({ ...task, dependsOn: [...(task.dependsOn || [])] }));
    const byKey = new Map(drafts.map((task) => [task.key, task]));
    let cycle: { taskKey: string; dependency: string } | undefined;
    do {
      const visiting = new Set<string>();
      const visited = new Set<string>();
      const visit = (key: string): { taskKey: string; dependency: string } | undefined => {
        if (visited.has(key)) return undefined;
        visiting.add(key);
        const task = byKey.get(key);
        for (const dependency of task?.dependsOn || []) {
          if (!byKey.has(dependency)) continue;
          if (visiting.has(dependency)) return { taskKey: key, dependency };
          const found = visit(dependency);
          if (found) return found;
        }
        visiting.delete(key);
        visited.add(key);
        return undefined;
      };
      cycle = undefined;
      for (const task of drafts) {
        const found = visit(task.key);
        if (found) { cycle = found; break; }
      }
      if (cycle) {
        const task = byKey.get(cycle.taskKey);
        if (task) task.dependsOn = task.dependsOn.filter((key) => key !== cycle!.dependency);
      }
    } while (cycle);
    plan = { ...plan, tasks: drafts };
    const ids = new Map<string, string>();
    for (const draft of plan.tasks) ids.set(draft.key, newId('task'));
    const effectivePlanRequirements = (plan.requirements || []).length
      ? plan.requirements!
      : [
          { id: 'R1', text: `必须实现用户目标：${plan.goal}`, verify: '实际运行交付物并验证核心行为' },
          { id: 'R2', text: '不得添加用户未要求的模块、页面或功能', verify: '逐项对照用户目标检查交付物' },
        ];
    plan = { ...plan, requirements: effectivePlanRequirements };
    const requirementText = effectivePlanRequirements.length
      ? '\n\n逐条验收需求（必须全部满足，不得多出未要求模块）：' + effectivePlanRequirements.map((item) => `${item.id}｜${item.text}｜验证：${item.verify}`).join('；')
      : '';
    const created: Task[] = [];
    for (const draft of plan.tasks) {
      const id = ids.get(draft.key) as string;
      const acceptance = {
        ...draft.acceptance,
        expectedFiles: draft.acceptance.expectedFiles || draft.fileClaims,
      };
      const base = {
        id,
        projectId: plan.projectId,
        orchestrationId,
        taskKey: `${plan.id}:${draft.key}`,
        inputHash: createHash('sha256')
          .update(JSON.stringify({ title: draft.title, claims: draft.fileClaims, acceptance }))
          .digest('hex'),
        title: draft.title,
        description: draft.description + requirementText,
        requirement: plan.goal,
        requirementVersion: plan.id,
        requirementFingerprint: createRequirementFingerprint({ goal: plan.goal, projectId: plan.projectId, coreFunctions: (plan.requirements || []).map((item) => item.text), allowedFiles: draft.fileClaims }),
        contract: {
          inputs: draft.dependsOn.length ? draft.dependsOn.map((key) => `dependency:${key}`) : ['user_requirement'],
          outputs: draft.fileClaims,
          forbidden: ['修改允许范围之外的文件', '修改验收测试或伪造结果'],
          interface: acceptance.display,
          interfaceVersion: 'v1',
          compatibility: 'backward-compatible',
          interfaces: [{ id: 'task-contract', version: 'v1', compatibility: 'backward-compatible', request: 'files + summary + evidence', response: 'validated files and test evidence', errors: ['invalid content', 'undeclared file', 'failed test'], test: acceptance.display }],
          reviewer: 'independent-reviewer',
          timeoutPolicy: 'inherit task timeout; block on expiry',
          retryPolicy: 'max 2 retries, then blocked',
          recoveryPolicy: 'checkpoint + handoff',
          requirementIds: (plan.requirements || []).map((requirement) => requirement.id),
          evidence: ['test command output', 'git diff', 'review decision'],
        },
        role: draft.role,
        status: 'Pending' as const,
        dependsOn: draft.dependsOn.map((key) => ids.get(key)).filter((value): value is string => Boolean(value)),
        fileClaims: draft.fileClaims,
        acceptance,
        provider: draft.provider,
        providerLocked: draft.providerLocked || Boolean(draft.agentProfileId),
        model: draft.model,
        agentProfileId: draft.agentProfileId,
        agentName: draft.agentName,
        agentPermissions: draft.agentPermissions,
        agentLifecycle: draft.agentLifecycle,
        payload: draft.payload,
        priority: draft.priority ?? (draft.role === 'integrator' ? 1 : 10),
        attempts: 0,
        maxAttempts: 2,
        repairCycles: 0,
        maxRepairCycles: plan.maxRepairCycles,
        timeoutMs: 300000,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      } satisfies Task;
      created.push(store.createTask(base));
    }
    return created;
  }

  revise(plan: DevelopmentPlan, failedTaskKey: string, reason: string): DevelopmentPlan {
    const failed = plan.tasks.find((task) => task.key === failedTaskKey);
    if (!failed) throw new Error(`计划任务不存在: ${failedTaskKey}`);
    const existing = plan.tasks.find((task) => task.repairOf === failedTaskKey);
    if (existing) return plan;
    const fixKey = `fix-${failedTaskKey}`;
    const fix: PlannedTask = {
      key: fixKey,
      title: `修复：${failed.title}`,
      description: `修复失败任务 ${failedTaskKey}：${reason}\n修复后必须重新 Review + Test。`,
      role: 'fixer',
      provider: failed.provider,
      dependsOn: [failedTaskKey],
      fileClaims: failed.fileClaims,
      acceptance: { ...failed.acceptance },
      repairOf: failedTaskKey,
    };
    const integration = plan.tasks.find((task) => task.key === 'integration');
    if (integration && !integration.dependsOn.includes(fixKey)) integration.dependsOn.push(fixKey);
    return {
      ...plan,
      tasks: [...plan.tasks, fix],
      summary: `${plan.summary} 新增修复任务 ${fixKey}。`,
      risks: [...plan.risks, `修复轮次：${reason}`],
    };
  }
}
