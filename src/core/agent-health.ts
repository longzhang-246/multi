import { StateStore } from './store';
import { Agent, OrchestrationRun, Run } from './types';

export type AgentHealthStatus =
  | 'Starting'
  | 'Running'
  | 'Idle'
  | 'Paused'
  | 'Stalled'
  | 'ProcessCrashed'
  | 'ProviderFailed'
  | 'Failed'
  | 'Recovering'
  | 'Completed'
  | 'Blocked';

export interface AgentHealth {
  agentId: string;
  name: string;
  role: string;
  provider: string;
  status: AgentHealthStatus;
  taskId?: string;
  runId?: string;
  pid?: number;
  processAlive?: boolean;
  jobStatus?: 'alive' | 'dead' | 'unknown';
  heartbeatAt?: string;
  heartbeatAgeMs?: number;
  reason: string;
  progressAt?: string;
}

export interface AgentHealthOptions {
  /** 只有存在真实 heartbeat 时才用此阈值判 Stalled；无 heartbeat 不误判长任务。 */
  heartbeatTimeoutMs?: number;
}

/**
 * 基于 Store 的 Agent 健康快照。
 * 不伪造 heartbeat：没有 heartbeat 数据时只显示 Running/Starting，并明确 reason。
 */
export class AgentHealthMonitor {
  private readonly heartbeatTimeoutMs: number;

  constructor(
    private readonly store: StateStore,
    options: AgentHealthOptions = {},
  ) {
    this.heartbeatTimeoutMs = Math.max(1000, options.heartbeatTimeoutMs ?? 30000);
  }

  snapshot(now = Date.now()): AgentHealth[] {
    return this.store.state.agents.map((agent) => this.agentHealth(agent, now));
  }

  summary(): Record<AgentHealthStatus, number> {
    const result: Record<AgentHealthStatus, number> = {
      Starting: 0, Running: 0, Idle: 0, Paused: 0, Stalled: 0,
      ProcessCrashed: 0, ProviderFailed: 0, Failed: 0, Recovering: 0, Completed: 0, Blocked: 0,
    };
    for (const health of this.snapshot()) result[health.status] += 1;
    return result;
  }

  private agentHealth(agent: Agent, now: number): AgentHealth {
    const run = this.currentRun(agent);
    const heartbeatAt = run?.heartbeatAt || run?.startedAt;
    const heartbeatAgeMs = heartbeatAt ? Math.max(0, now - Date.parse(heartbeatAt)) : undefined;
    const pid = run?.pid;
    let processAlive: boolean | undefined;
    if (pid) {
      try { process.kill(pid, 0); processAlive = true; }
      catch (error) {
        processAlive = (error as NodeJS.ErrnoException).code === 'EPERM' ? true : false;
      }
    }
    const base = {
      agentId: agent.id,
      name: agent.name,
      role: agent.role,
      provider: String(agent.provider),
      taskId: agent.currentTaskId,
      runId: run?.id || agent.currentRunId,
      pid,
      processAlive,
      jobStatus: 'unknown' as const,
      heartbeatAt,
      heartbeatAgeMs,
    };
    if (!agent.currentTaskId && !run) {
      return { ...base, status: 'Idle', reason: '无当前任务' };
    }
    if (!run) return { ...base, status: 'Starting', reason: '任务已分配，尚无 run' };
    if (run.status === 'completed') return { ...base, status: 'Completed', reason: 'run 已完成' };
    if (run.status === 'failed' || run.status === 'crashed') {
      if (pid && processAlive === false) {
        return { ...base, status: 'ProcessCrashed', reason: `PID ${pid} 不存在/已退出` };
      }
      if (/auth|quota|provider|network/i.test(run.errorCode || '')) {
        return { ...base, status: 'ProviderFailed', reason: run.errorMessage || run.errorCode || 'Provider 失败' };
      }
      return { ...base, status: 'Failed', reason: run.errorMessage || run.errorCode || run.status };
    }
    if (run.status === 'cancelled') return { ...base, status: 'Failed', reason: 'run 已取消' };
    if (run.status === 'timed_out') return { ...base, status: 'Stalled', reason: 'run 超时' };
    if (run.status === 'starting') return { ...base, status: 'Starting', reason: 'run 启动中' };
    if (run.status === 'running' || run.status === 'testing' || run.status === 'reviewing') {
      if (pid && processAlive === false) {
        return { ...base, status: 'ProcessCrashed', reason: `PID ${pid} 不存在/已退出` };
      }
      if (run.heartbeatAt && heartbeatAgeMs !== undefined && heartbeatAgeMs > this.heartbeatTimeoutMs) {
        return { ...base, status: 'Stalled', reason: `heartbeat 超过 ${this.heartbeatTimeoutMs}ms` };
      }
      return {
        ...base,
        status: 'Running',
        reason: run.heartbeatAt ? 'heartbeat 正常' : '无 heartbeat 数据（不判死机）',
        progressAt: run.heartbeatAt,
      };
    }
    return { ...base, status: 'Starting', reason: `run=${run.status}` };
  }

  private currentRun(agent: Agent): Run | undefined {
    const runs = this.store.state.runs;
    if (agent.currentRunId) {
      const exact = runs.find((run) => run.id === agent.currentRunId);
      if (exact) return exact;
    }
    if (agent.currentTaskId) {
      return [...runs].reverse().find((run) => run.taskId === agent.currentTaskId);
    }
    return undefined;
  }
}
