import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { Agent, Review, ReviewFinding, Task } from './types';
import { evaluateSecurityRules } from './security-rules';

export interface ReviewResult {
  review: Review;
  fixTask?: Task;
  maxRepairReached: boolean;
}

/** 将既有的 file:line: message 规范化为可机读 findings。 */
export function toReviewFindings(issues: string[]): ReviewFinding[] {
  return issues.map((issue) => {
    const match = issue.match(/^([^:]+):(\d+):\s*(.*)$/);
    const file = match?.[1];
    const line = match ? Number(match[2]) : undefined;
    const explanation = match ? match[3] : issue;
    const text = `${file || ''} ${explanation}`;
    const severity: ReviewFinding['severity'] =
      /password|secret|api[-_ ]?key|注入|凭据|密码|硬编码/i.test(text) || /eval/i.test(text) && /dynamic|动态|injection|注入|code execution|代码执行/i.test(text) ? 'Critical'
        : /测试失败|未声明|scope|功能回归|bug|漏洞/i.test(text) ? 'High'
          : /TODO|命名|注释|格式/i.test(text) ? 'Low'
            : 'Medium';
    const issueType =
      /eval|password|secret|注入|凭据|密码|硬编码/i.test(text) ? 'security'
        : /测试/.test(text) ? 'test'
          : /范围|未声明|scope/.test(text) ? 'scope'
            : /功能|回归|bug|逻辑/.test(text) ? 'logic'
              : 'quality';
    return {
      severity,
      file,
      line,
      issueType,
      explanation,
      suggestedFix: severity === 'Critical'
        ? '移除危险调用/凭据并改用安全实现，然后重新 Review + Test'
        : severity === 'High'
          ? '修复问题并补充测试后重新审查'
          : undefined,
    };
  });
}

/**
 * 独立 Review Gate：Reviewer 不能是 Developer 本人。
 * 当前 Reviewer 是确定性规则（真实测试/文件声明），不伪造 AI 审查结论；
 * 真实 Reviewer Provider 可在后续接入同一 Gate。
 */
export class ReviewGate {
  constructor(
    private readonly store: StateStore,
    private readonly workspaces?: WorkspaceManager,
  ) {}

  private latestTest(taskId: string) {
    return [...this.store.state.testResults].reverse().find((result) => result.taskId === taskId);
  }

  private workspaceFor(task: Task) {
    const run = this.store.state.runs.filter((candidate) => candidate.taskId === task.id).at(-1);
    return this.store.state.workspaces.find((workspace) => workspace.taskId === task.id && workspace.status === 'active') ||
      (task.role === 'fixer' && run
        ? this.store.state.workspaces.find((workspace) => workspace.path === run.workspacePath && workspace.status === 'active')
        : undefined);
  }

  private changedFiles(task: Task): string[] {
    if (!this.workspaces) return [];
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    if (!run) return [];
    try {
      const workspace = this.workspaceFor(task) || (task.parentTaskId
        ? this.store.state.workspaces.find((candidate) => candidate.taskId === task.parentTaskId && candidate.status === 'active')
        : undefined);
      return this.workspaces.changedFilesSince(run.workspacePath, workspace?.baseCommit);
    } catch {
      return [];
    }
  }

  private securityIssues(task: Task, changedFiles: string[]): { issues: string[]; findings: ReviewFinding[] } {
    if (!this.workspaces) return { issues: [], findings: [] };
    const workspace = this.workspaceFor(task);
    if (!workspace) return { issues: [], findings: [] };
    const issues: string[] = [];
    const findings: ReviewFinding[] = [];
    for (const file of changedFiles) {
      let content = '';
      try {
        content = this.workspaces.readWorkspaceFile(workspace, file);
      } catch {
        continue;
      }
      const matched = evaluateSecurityRules(file, content);
      findings.push(...matched);
      issues.push(...matched.map((finding) => `${file}: ${finding.explanation}`));
    }
    return { issues, findings };
  }

  ensureReviewer(developerAgentId?: string): Agent {
    const existing = this.store.state.agents.find(
      (agent) => agent.role === 'reviewer' && agent.id !== developerAgentId,
    );
    if (existing) return existing;
    return this.store.upsertAgent({
      id: newId('ag'),
      name: `Reviewer-${newId('r').slice(-4)}`,
      role: 'reviewer',
      provider: 'scripted',
      status: 'idle',
    });
  }

  createFixTask(task: Task, issues: string[]): Task | undefined {
    const cycles = task.repairCycles || 0;
    if (cycles >= (task.maxRepairCycles || 0)) return undefined;
    const run = this.store.state.runs.filter((item) => item.taskId === task.id).at(-1);
    const test = this.latestTest(task.id);
    const failedTest = task.status === 'Failed' && run?.errorCode === 'test_failed' &&
      test?.runId === run.id && (typeof test.exitCode === 'number' && test.exitCode !== 0 || Boolean(task.acceptance.requiredCases?.length && !test.passed));
    const now = nowIso();
    return this.store.createTask({
      ...task,
      id: newId('task'),
      taskKey: `${task.taskKey}:review-fix:${newId('rv')}`,
      inputHash: `${task.inputHash}:review-fix:${now}`,
      title: `修复 Review: ${task.title}`,
      description: `Review 未通过：${issues.join('；')}\n修复后重新 Review + Test。${task.acceptance.requiredCases?.length ? "\n必须执行的用例：\n" + task.acceptance.requiredCases.join("\n") : ""}`,
      role: 'fixer',
      status: 'Pending',
      // A failed test has already ended the parent attempt; a Fixer may reuse its worktree.
      dependsOn: failedTest ? [] : [task.id],
      attempts: 0,
      repairCycles: cycles + 1,
      parentTaskId: task.id,
      blockedReason: undefined,
      lastError: undefined,
      createdAt: now,
      updatedAt: now,
    });
  }

  review(taskId: string, reviewerAgentId?: string, createFix = true): ReviewResult {
    const task = this.store.getTask(taskId);
    if (!task) throw new Error(`任务不存在: ${taskId}`);
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === taskId);
    const developerAgentId = run?.agentId;
    const reviewer = reviewerAgentId
      ? this.store.state.agents.find((agent) => agent.id === reviewerAgentId)
      : this.ensureReviewer(developerAgentId);
    if (!reviewer) throw new Error('Reviewer 不存在');
    if (reviewer.id === developerAgentId) throw new Error('Reviewer 不能与 Developer 相同');

    const test = this.latestTest(taskId);
    const changedFiles = this.changedFiles(task);
    const issues: string[] = [];
    const testPassed = Boolean(test?.passed);
    if (!test) issues.push('缺少测试结果');
    else if (!test.passed) issues.push(run?.errorMessage || `测试失败: ${test.command} (exit ${test.exitCode})`);
    for (const file of changedFiles) {
      const normalizedFile = file.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+/g, '/');
      if (task.fileClaims.length && !task.fileClaims.some((claim) => {
        const normalizedClaim = claim.replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/\/+/g, '/');
        return normalizedFile === normalizedClaim || normalizedFile.startsWith(`${normalizedClaim}/`);
      })) {
        issues.push(`修改了未声明文件: ${file}`);
      }
    }
    const security = this.securityIssues(task, changedFiles);
    issues.push(...security.issues);
    const approved = testPassed && issues.length === 0;
    const review: Review = {
      id: newId('rv'),
      taskId,
      reviewerAgentId: reviewer.id,
      developerAgentId,
      approved,
      issues,
      findings: toReviewFindings(issues),
      systemFindings: security.findings,
      testPassed,
      changedFiles,
      createdAt: nowIso(),
    };
    this.store.addReview(review);

    let fixTask: Task | undefined;
    let maxRepairReached = false;
    if (!approved && createFix) {
      fixTask = this.createFixTask(task, issues);
      if (!fixTask) maxRepairReached = true;
    }
    return { review, fixTask, maxRepairReached };
  }

  /** Review + Test 同时通过才允许集成。 */
  canMerge(taskId: string): { allowed: boolean; reason: string } {
    const task = this.store.getTask(taskId);
    if (!task) return { allowed: false, reason: '任务不存在' };
    const test = this.latestTest(taskId);
    if (!test?.passed) return { allowed: false, reason: '测试未通过' };
    const review = [...this.store.state.reviews].reverse().find((candidate) => candidate.taskId === taskId);
    if (!review) return { allowed: false, reason: '尚无独立 Review' };
    if (!review.approved) return { allowed: false, reason: `Review 未通过: ${review.issues.join('；')}` };
    return { allowed: true, reason: 'Review + Test 通过' };
  }
}
