import { StateStore } from './store';
import { ProviderKind, Task } from './types';

const ACTIVE_RUN_STATUS = new Set(['starting', 'running', 'testing', 'reviewing']);

export interface PrimaryRecoveryResult {
  task: Task;
  handoffId: string;
  action: 'stay_fallback' | 'switch_back';
  provider: ProviderKind;
  model?: string;
  resumed: boolean;
}

/**
 * Record/apply a user decision after a failed primary Agent recovers.
 * This never resumes a Blocked task automatically and never touches an active Run.
 */
export function recordPrimaryRecovery(
  store: StateStore,
  taskId: string,
  action: 'stay_fallback' | 'switch_back',
  providerIdForKind: (kind: ProviderKind) => string | undefined,
  options: { resume?: boolean } = {},
): PrimaryRecoveryResult {
  const task = store.getTask(taskId);
  if (!task) throw new Error('任务不存在');
  const handoff = [...store.state.handoffs].reverse().find((item) => item.taskId === taskId && item.kind === 'failure');
  if (!handoff?.failedProvider) throw new Error('任务没有可恢复的主 Agent 记录');
  if (action === 'switch_back') {
    const active = store.state.runs.some((run) => run.taskId === taskId && ACTIVE_RUN_STATUS.has(run.status));
    if (active) throw new Error('任务仍有活动 Run，禁止中途切回主 Agent');
  }
  const at = new Date().toISOString();
  const providerId = action === 'switch_back' ? providerIdForKind(handoff.failedProvider) : task.providerId;
  const patch: Partial<Task> = {
    primaryRecoveredAt: at,
    primaryRecoveryAction: action,
    ...(action === 'switch_back' ? {
      provider: handoff.failedProvider,
      providerId,
      model: handoff.failedModel || task.model,
    } : {}),
  };
  const updated = store.updateTask(taskId, patch);
  let resumed = false;
  if (action === 'switch_back' && options.resume && updated.status === 'Blocked') {
    store.setTaskStatus(taskId, 'Ready', { blockedReason: undefined, lastError: undefined });
    resumed = true;
  }
  store.appendEvent('primary_agent_recovered', {
    taskId,
    projectId: task.projectId,
    data: {
      action,
      handoffId: handoff.id,
      failedProvider: handoff.failedProvider,
      failedModel: handoff.failedModel,
      activeProvider: updated.provider,
      automaticallyResumed: false,
      resumed,
    },
  });
  return { task: updated, handoffId: handoff.id, action, provider: updated.provider, model: updated.model, resumed };
}
