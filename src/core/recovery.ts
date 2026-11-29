import { StateStore, nowIso, newId } from './store';
import { isTerminal } from './state-machine';

export interface RecoveryReport {
  recoveredAt: string;
  crashedRuns: string[];
  resetTasks: string[];
  keptReview: string[];
  paused: boolean;
  notes: string[];
}

/**
 * 启动恢复：
 * - Running/Testing 的 Run 视为崩溃；
 * - 对应任务回到 Ready（保留 attempts），默认暂停，等待人工确认；
 * - 已经 Completed 的任务不重跑。
 */
export function recover(store: StateStore): RecoveryReport {
  const report: RecoveryReport = {
    recoveredAt: nowIso(),
    crashedRuns: [],
    resetTasks: [],
    keptReview: [],
    paused: true,
    notes: [],
  };

  for (const run of store.state.runs) {
    if (['starting', 'running', 'testing', 'reviewing'].includes(run.status)) {
      store.updateRun(run.id, {
        status: 'crashed',
        endedAt: nowIso(),
        errorCode: 'recovery',
        errorMessage: '控制平面重启时发现未结束的 Run',
      });
      report.crashedRuns.push(run.id);
    }
  }

  for (const task of store.state.tasks) {
    if (isTerminal(task.status)) continue;
    if (task.purpose === 'capability_retest') {
      if (['Pending', 'Ready', 'Running'].includes(task.status)) {
        store.setTaskStatus(task.id, 'Blocked', { blockedReason: '上次能力复考中断，需要重新发起' });
      } else if (task.status === 'Review') {
        store.setTaskStatus(task.id, 'Failed', { lastError: '能力复考在完成归档确认前中断' });
      }
      continue;
    }
    if (task.status === 'Running') {
      store.setTaskStatus(task.id, 'Ready', {
        lastError: '上次运行中断，已从检查点恢复',
      });
      report.resetTasks.push(task.id);
    } else if (task.status === 'Review') {
      report.keptReview.push(task.id);
    }
  }

  report.notes.push('恢复后默认 paused，不自动发起付费 Provider 调用');
  if (report.resetTasks.length) {
    store.addCheckpoint({
      id: newId('cp'),
      taskId: report.resetTasks[0],
      phase: 'recovery',
      summary: `恢复完成：${report.crashedRuns.length} 个 Run 标记 crashed，${report.resetTasks.length} 个任务回到 Ready`,
      data: report,
      createdAt: nowIso(),
    });
  }
  store.appendEvent('recovery_completed', { data: report });
  return report;
}
