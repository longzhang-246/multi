import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { Agent, Review, Task } from './types';

export interface ReviewResult {
  review: Review;
  fixTask?: Task;
  maxRepairReached: boolean;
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

  private changedFiles(task: Task): string[] {
    if (!this.workspaces) return [];
    const run = [...this.store.state.runs].reverse().find((candidate) => candidate.taskId === task.id);
    if (!run) return [];
    try {
      return this.workspaces.changedFiles(run.workspacePath);
    } catch {
      return [];
    }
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

  review(taskId: string, reviewerAgentId?: string): ReviewResult {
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
    else if (!test.passed) issues.push(`测试失败: ${test.command} (exit ${test.exitCode})`);
    for (const file of changedFiles) {
      if (task.fileClaims.length && !task.fileClaims.some((claim) => file === claim || file.startsWith(`${claim}/`))) {
        issues.push(`修改了未声明文件: ${file}`);
      }
    }
    const approved = testPassed && issues.length === 0;
    const review: Review = {
      id: newId('rv'),
      taskId,
      reviewerAgentId: reviewer.id,
      developerAgentId,
      approved,
      issues,
      testPassed,
      changedFiles,
      createdAt: nowIso(),
    };
    this.store.addReview(review);

    let fixTask: Task | undefined;
    let maxRepairReached = false;
    if (!approved) {
      const cycles = task.repairCycles || 0;
      if (cycles >= (task.maxRepairCycles || 0)) {
        maxRepairReached = true;
      } else {
        const now = nowIso();
        fixTask = this.store.createTask({
          ...task,
          id: newId('task'),
          taskKey: `${task.taskKey}:review-fix:${review.id}`,
          inputHash: `${task.inputHash}:${review.id}`,
          title: `修复 Review: ${task.title}`,
          description: `Review 未通过：${issues.join('；')}\n修复后重新 Review + Test。`,
          role: 'fixer',
          status: 'Pending',
          dependsOn: [task.id],
          attempts: 0,
          repairCycles: cycles + 1,
          parentTaskId: task.id,
          blockedReason: undefined,
          lastError: undefined,
          createdAt: now,
          updatedAt: now,
        });
        fixTask.repairCycles = cycles + 1;
      }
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
