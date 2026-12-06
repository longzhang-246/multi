import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { assertTransition } from './state-machine';
import { redactSecrets } from './security';
import {
  Agent,
  Approval,
  Checkpoint,
  EventRecord,
  Handoff,
  OrchestrationRun,
  PermissionAudit,
  Project,
  ProviderUsage,
  Review,
  Run,
  StoreData,
  Task,
  TaskStatus,
  TestResult,
  Workspace,
} from './types';

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

function emptyState(): StoreData {
  return {
    version: 1,
    projects: [],
    agents: [],
    tasks: [],
    dependencies: [],
    runs: [],
    checkpoints: [],
    workspaces: [],
    testResults: [],
    approvals: [],
    usage: [],
    handoffs: [],
    reviews: [],
    orchestratorRuns: [],
    permissionAudits: [],
    lastEventSeq: 0,
  };
}

export interface TaskSummary {
  total: number;
  byStatus: Record<string, number>;
  running: number;
  completed: number;
  failed: number;
}

export class StateStoreConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StateStoreConflictError';
  }
}

export interface StateStoreOptions {
  /** Only the long-lived Supervisor process should own the writer lease. */
  writerLease?: boolean;
}

export class StateStore extends EventEmitter {
  readonly dataDir: string;
  readonly statePath: string;
  readonly eventsPath: string;
  private readonly lockPath: string;
  private readonly pendingPath: string;
  private readonly ownerPath: string;
  private readonly writerLeaseEnabled: boolean;
  private ownerToken?: string;
  private ownerFence = 0;
  private leaseLost = false;
  private ownerTimer?: NodeJS.Timeout;
  private data: StoreData = emptyState();
  private loaded = false;
  private statusGuard?: (task: Task, to: TaskStatus, patch: Partial<Task>) => void;
  private readonly statusGuards = new Map<string, (task: Task, to: TaskStatus, patch: Partial<Task>) => void>();

  constructor(dataDir: string, options: StateStoreOptions = {}) {
    super();
    this.dataDir = path.resolve(dataDir);
    this.statePath = path.join(this.dataDir, 'state.json');
    this.eventsPath = path.join(this.dataDir, 'events.jsonl');
    this.lockPath = path.join(this.dataDir, 'state.lock');
    this.pendingPath = path.join(this.dataDir, 'event.pending.json');
    this.ownerPath = path.join(this.dataDir, 'state.owner.json');
    this.writerLeaseEnabled = options.writerLease === true;
  }

  private pidAlive(pid: number): boolean {
    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return (error as NodeJS.ErrnoException).code === 'EPERM';
    }
  }

  private claimWriterLease(): void {
    if (this.ownerToken) return;
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.withLock(() => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        let previousFence = 0;
        try {
          const owner = JSON.parse(fs.readFileSync(this.ownerPath, 'utf8')) as { pid?: unknown; token?: unknown; fence?: unknown };
          const pid = Number(owner.pid);
          previousFence = Number.isSafeInteger(owner.fence) ? Number(owner.fence) : 0;
          const age = Date.now() - fs.statSync(this.ownerPath).mtimeMs;
          // Never adopt another process's token, even if the OS reused its PID.
          // A stale same-PID owner is safe to replace after the heartbeat window.
          if (pid === process.pid && owner.token !== this.ownerToken && age < 1500) {
            throw new StateStoreConflictError('state store has a different live writer token for this pid');
          }
          if (Number.isSafeInteger(pid) && pid > 0 && this.pidAlive(pid) && age < 1500) {
            Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
            continue;
          }
          fs.rmSync(this.ownerPath, { force: true });
        } catch (inspectError) {
          if (inspectError instanceof StateStoreConflictError) throw inspectError;
          try {
            if (Date.now() - fs.statSync(this.ownerPath).mtimeMs < 1500) {
              Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
              continue;
            }
            fs.rmSync(this.ownerPath, { force: true });
          } catch {
            /* no owner file: proceed to create */
          }
        }
        const token = `${process.pid}:${Date.now()}:${randomUUID()}`;
        let fd: number | undefined;
        try {
          fd = fs.openSync(this.ownerPath, 'wx');
          fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, token, fence: previousFence + 1, at: Date.now() }), 'utf8');
          fs.closeSync(fd);
          this.ownerToken = token;
          this.ownerFence = previousFence + 1;
          this.leaseLost = false;
          this.ownerTimer = setInterval(() => {
            if (!this.ownerToken || this.leaseLost) return;
            try {
              const now = new Date();
              fs.utimesSync(this.ownerPath, now, now);
            } catch {
              /* owner file may be gone during shutdown; next write fences out */
            }
          }, 1000);
          this.ownerTimer.unref();
          return;
        } catch (error) {
          if (fd !== undefined) {
            try { fs.closeSync(fd); } catch { /* ignore */ }
          }
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        }
      }
      throw new StateStoreConflictError('state store already owned by another live writer');
    });
  }

  private assertWriterLeaseLocked(): void {
    if (!this.writerLeaseEnabled) return;
    if (this.leaseLost || !this.ownerToken) {
      this.leaseLost = true;
      throw new StateStoreConflictError('writer lease lost; refusing to write');
    }
    try {
      const owner = JSON.parse(fs.readFileSync(this.ownerPath, 'utf8')) as { pid?: unknown; token?: unknown; fence?: unknown };
      if (Number(owner.pid) !== process.pid || owner.token !== this.ownerToken || Number(owner.fence) !== this.ownerFence) {
        this.leaseLost = true;
        if (this.ownerTimer) clearInterval(this.ownerTimer);
        this.ownerTimer = undefined;
        throw new StateStoreConflictError('writer lease was taken over by another process; refusing stale write');
      }
    } catch (error) {
      if (error instanceof StateStoreConflictError) throw error;
      this.leaseLost = true;
      throw new StateStoreConflictError('writer lease is missing; refusing to write');
    }
  }

  releaseWriterLease(): void {
    if (this.ownerTimer) {
      clearInterval(this.ownerTimer);
      this.ownerTimer = undefined;
    }
    if (!this.ownerToken) return;
    try {
      this.withLock(() => {
        try {
          const owner = JSON.parse(fs.readFileSync(this.ownerPath, 'utf8')) as { token?: unknown; fence?: unknown };
          if (owner.token === this.ownerToken && Number(owner.fence) === this.ownerFence) fs.rmSync(this.ownerPath, { force: true });
        } catch {
          /* lease already gone */
        }
      });
    } catch {
      /* best effort during shutdown */
    }
    this.ownerToken = undefined;
    this.ownerFence = 0;
  }

  private withLock<T>(operation: () => T): T {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const deadline = Date.now() + 5000;
    let fd: number | undefined;
    while (fd === undefined) {
      try {
        fd = fs.openSync(this.lockPath, 'wx');
        fs.writeFileSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }), 'utf8');
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
        try {
          const age = Date.now() - fs.statSync(this.lockPath).mtimeMs;
          if (age > 30000) {
            fs.rmSync(this.lockPath, { force: true });
            continue;
          }
        } catch {
          /* retry */
        }
        if (Date.now() >= deadline) throw new StateStoreConflictError('state store is locked by another writer');
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
      }
    }
    try {
      return operation();
    } finally {
      try {
        fs.closeSync(fd);
      } catch {
        /* ignore */
      }
      try {
        fs.rmSync(this.lockPath, { force: true });
      } catch {
        /* ignore */
      }
    }
  }

  private diskEventSeq(): number {
    if (!fs.existsSync(this.statePath)) return 0;
    try {
      const value = JSON.parse(fs.readFileSync(this.statePath, 'utf8')) as { lastEventSeq?: unknown };
      return Number.isSafeInteger(value.lastEventSeq) ? Number(value.lastEventSeq) : 0;
    } catch {
      return 0;
    }
  }

  private eventExists(seq: number): boolean {
    if (!fs.existsSync(this.eventsPath)) return false;
    const lines = fs.readFileSync(this.eventsPath, 'utf8').split('\n').filter(Boolean);
    for (const line of lines) {
      try {
        if ((JSON.parse(line) as EventRecord).seq === seq) return true;
      } catch {
        /* ignore torn line */
      }
    }
    return false;
  }

  private recoverPendingEvent(): void {
    if (!fs.existsSync(this.pendingPath)) return;
    try {
      const event = JSON.parse(fs.readFileSync(this.pendingPath, 'utf8')) as EventRecord;
      if (Number.isSafeInteger(event.seq) && this.data.lastEventSeq >= event.seq && !this.eventExists(event.seq)) {
        this.appendDurable(`${redactSecrets(JSON.stringify(event))}\n`);
      }
    } catch {
      /* corrupt pending transaction is discarded */
    } finally {
      fs.rmSync(this.pendingPath, { force: true });
    }
  }

  load(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    if (this.writerLeaseEnabled) this.claimWriterLease();
    let recoveryError: string | undefined;
    if (fs.existsSync(this.statePath)) {
      const raw = fs.readFileSync(this.statePath, 'utf8');
      try {
        const parsed = JSON.parse(raw) as StoreData;
        if (!parsed || (parsed.version !== 1 && parsed.version !== 2)) throw new Error('不支持的 state 版本');
        this.data = { ...emptyState(), ...parsed };
      } catch (error) {
        const backup = `${this.statePath}.bak`;
        if (fs.existsSync(backup)) {
          const parsed = JSON.parse(fs.readFileSync(backup, 'utf8')) as StoreData;
          this.data = { ...emptyState(), ...parsed };
          recoveryError = String(error);
        } else {
          throw new Error(`state.json 损坏且没有 .bak: ${String(error)}`);
        }
      }
    } else {
      this.data = emptyState();
      this.save();
    }
    // The event may already have reached disk when the previous snapshot
    // write failed. Never issue that sequence again after a restart.
    for (const event of this.readEvents(0, Number.MAX_SAFE_INTEGER)) {
      if (Number.isSafeInteger(event.seq)) this.data.lastEventSeq = Math.max(this.data.lastEventSeq, event.seq);
    }
    this.loaded = true;
    this.recoverPendingEvent();
    if (recoveryError) this.appendEvent('state_recovered_from_backup', { data: { error: recoveryError } });
  }

  get state(): StoreData {
    if (!this.loaded) this.load();
    return this.data;
  }

  private saveUnlocked(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    const tmp = `${this.statePath}.tmp`;
    const body = JSON.stringify(this.data, null, 2);
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, body, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    if (fs.existsSync(this.statePath)) {
      try {
        fs.copyFileSync(this.statePath, `${this.statePath}.bak`);
      } catch {
        /* ignore */
      }
    }
    fs.renameSync(tmp, this.statePath);
  }

  private appendDurable(line: string): void {
    const fd = fs.openSync(this.eventsPath, 'a');
    try {
      fs.writeFileSync(fd, line, 'utf8');
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
  }

  save(): void {
    this.withLock(() => {
      this.assertWriterLeaseLocked();
      const diskSeq = this.diskEventSeq();
      if (diskSeq > this.data.lastEventSeq) {
        throw new StateStoreConflictError(`state event sequence changed on disk (${diskSeq} > ${this.data.lastEventSeq})`);
      }
      this.saveUnlocked();
    });
  }

  appendEvent(type: string, fields: Partial<Omit<EventRecord, 'seq' | 'type' | 'at'>> & { data?: unknown } = {}): EventRecord {
    return this.withLock(() => {
      this.assertWriterLeaseLocked();
      const diskSeq = this.diskEventSeq();
      if (diskSeq > this.data.lastEventSeq) {
        throw new StateStoreConflictError(`state event sequence changed on disk (${diskSeq} > ${this.data.lastEventSeq})`);
      }
      const record: EventRecord = {
        seq: ++this.data.lastEventSeq,
        at: nowIso(),
        type,
        projectId: fields.projectId,
        orchestrationId: fields.orchestrationId,
        taskId: fields.taskId,
        runId: fields.runId,
        agentId: fields.agentId,
        data: fields.data ?? {},
      };
      const line = redactSecrets(JSON.stringify(record));
      fs.mkdirSync(this.dataDir, { recursive: true });
      // Journal first: if the process dies after the snapshot is durable but
      // before the event append, startup recovery can complete this record.
      fs.writeFileSync(this.pendingPath, `${line}\n`, 'utf8');
      const pendingFd = fs.openSync(this.pendingPath, 'r+');
      try {
        fs.fsyncSync(pendingFd);
      } finally {
        fs.closeSync(pendingFd);
      }
      this.saveUnlocked();
      if (!this.eventExists(record.seq)) this.appendDurable(`${line}\n`);
      fs.rmSync(this.pendingPath, { force: true });
      this.emit('event', record);
      return record;
    });
  }

  readEvents(afterSeq = 0, limit = 500): EventRecord[] {
    if (!fs.existsSync(this.eventsPath)) return [];
    const lines = fs.readFileSync(this.eventsPath, 'utf8').split('\n').filter(Boolean);
    const events: EventRecord[] = [];
    for (const line of lines) {
      try {
        const record = JSON.parse(line) as EventRecord;
        if (record.seq > afterSeq) events.push(record);
      } catch {
        /* 丢弃损坏的半行 */
      }
    }
    return events.slice(-limit);
  }

  createProject(input: Omit<Project, 'id' | 'createdAt' | 'updatedAt' | 'archived'> & { id?: string }): Project {
    const project: Project = {
      ...input,
      id: input.id || newId('prj'),
      createdAt: nowIso(),
      updatedAt: nowIso(),
      archived: false,
    };
    this.data.projects.push(project);
    this.appendEvent('project_created', { projectId: project.id, data: { name: project.name, rootPath: project.rootPath } });
    return project;
  }

  updateProject(id: string, patch: Partial<Pick<Project, 'name' | 'description' | 'projectType' | 'teamId' | 'leadAgentId' | 'budgetUsd' | 'rootPath' | 'taskConcurrency'>>): Project {
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) throw new Error('项目不存在');
    Object.assign(project, patch, { id: project.id, updatedAt: nowIso() });
    this.appendEvent('project_updated', { projectId: id, data: { fields: Object.keys(patch) } });
    return project;
  }

  /** Hide a project group without deleting its source, tasks, history or workspaces. */
  archiveProject(id: string): Project {
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) throw new Error('项目不存在');
    project.archived = true;
    project.updatedAt = nowIso();
    this.appendEvent('project_archived', { projectId: id, data: { name: project.name } });
    return project;
  }

  restoreProject(id: string): Project {
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) throw new Error('项目不存在');
    project.archived = false;
    project.updatedAt = nowIso();
    this.appendEvent('project_restored', { projectId: id, data: { name: project.name } });
    return project;
  }

  /** Permanently remove application records for a project. Source directories are never deleted. */
  purgeProject(id: string): { project: Project; removedTasks: number; removedRuns: number; removedWorkspaces: number } {
    const project = this.data.projects.find((item) => item.id === id);
    if (!project) throw new Error('项目不存在');
    const taskIds = new Set(this.data.tasks.filter((task) => task.projectId === id).map((task) => task.id));
    const runIds = new Set(this.data.runs.filter((run) => taskIds.has(run.taskId)).map((run) => run.id));
    const removedTasks = taskIds.size;
    const removedRuns = runIds.size;
    const removedWorkspaces = this.data.workspaces.filter((workspace) => workspace.projectId === id || (workspace.taskId ? taskIds.has(workspace.taskId) : false)).length;
    this.data.projects = this.data.projects.filter((item) => item.id !== id);
    this.data.tasks = this.data.tasks.filter((task) => task.projectId !== id);
    this.data.dependencies = this.data.dependencies.filter((dependency) => !taskIds.has(dependency.taskId) && !taskIds.has(dependency.dependsOnId));
    this.data.runs = this.data.runs.filter((run) => !taskIds.has(run.taskId));
    this.data.checkpoints = this.data.checkpoints.filter((checkpoint) => !taskIds.has(checkpoint.taskId));
    this.data.workspaces = this.data.workspaces.filter((workspace) => workspace.projectId !== id && !(workspace.taskId && taskIds.has(workspace.taskId)));
    this.data.testResults = this.data.testResults.filter((result) => !(result.taskId && taskIds.has(result.taskId)));
    this.data.approvals = this.data.approvals.filter((approval) => !(approval.taskId && taskIds.has(approval.taskId)));
    this.data.usage = this.data.usage.filter((usage) => usage.projectId !== id && !(usage.taskId && taskIds.has(usage.taskId)));
    this.data.handoffs = this.data.handoffs.filter((handoff) => handoff.projectId !== id && !(handoff.taskId && taskIds.has(handoff.taskId)));
    this.data.reviews = this.data.reviews.filter((review) => !taskIds.has(review.taskId));
    this.data.orchestratorRuns = this.data.orchestratorRuns.filter((run) => run.projectId !== id);
    if (this.data.permissionAudits) this.data.permissionAudits = this.data.permissionAudits.filter((audit) => audit.projectId !== id && !taskIds.has(audit.taskId));
    this.appendEvent('project_purged', { projectId: id, data: { name: project.name, removedTasks, removedRuns, removedWorkspaces, sourceKept: true } });
    return { project, removedTasks, removedRuns, removedWorkspaces };
  }

  upsertAgent(input: Omit<Agent, 'createdAt' | 'updatedAt'> & { createdAt?: string; updatedAt?: string }): Agent {
    const existing = this.data.agents.find((agent) => agent.id === input.id);
    if (existing) {
      Object.assign(existing, input, { updatedAt: nowIso() });
      this.save();
      return existing;
    }
    const agent: Agent = { ...input, createdAt: nowIso(), updatedAt: nowIso() };
    this.data.agents.push(agent);
    this.appendEvent('agent_created', { agentId: agent.id, data: { name: agent.name, provider: agent.provider } });
    return agent;
  }

  createTask(task: Task): Task {    const duplicate = this.data.tasks.find(
      (candidate) =>
        candidate.projectId === task.projectId &&
        candidate.taskKey === task.taskKey &&
        candidate.inputHash === task.inputHash,
    );
    if (duplicate) {
      this.appendEvent('task_reused', { taskId: duplicate.id, projectId: duplicate.projectId });
      return duplicate;
    }
    this.data.tasks.push(task);
    for (const dependency of task.dependsOn) {
      this.data.dependencies.push({
        taskId: task.id,
        dependsOnId: dependency,
        createdAt: nowIso(),
      });
    }
    this.appendEvent('task_created', {
      taskId: task.id,
      projectId: task.projectId,
      data: { title: task.title, status: task.status, fileClaims: task.fileClaims },
    });
    return task;
  }

  getTask(id: string): Task | undefined {
    return this.data.tasks.find((task) => task.id === id);
  }

  listTasks(projectId?: string): Task[] {
    return projectId ? this.data.tasks.filter((task) => task.projectId === projectId) : [...this.data.tasks];
  }

  getProject(id: string): Project | undefined {
    return this.data.projects.find((project) => project.id === id);
  }

  /** 用于 Handoff/Fixer 注入 payload 等受控更新；不改变状态机。 */
  updateTask(id: string, patch: Partial<Task>): Task {
    const task = this.getTask(id);
    if (!task) throw new Error(`任务不存在: ${id}`);
    Object.assign(task, patch, { id: task.id, updatedAt: nowIso() });
    this.appendEvent('task_updated', { taskId: task.id, projectId: task.projectId, data: { fields: Object.keys(patch) } });
    return task;
  }

  setStatusGuard(guard?: (task: Task, to: TaskStatus, patch: Partial<Task>) => void): void { this.statusGuard = guard; }

  registerStatusGuard(orchestrationId: string, guard: (task: Task, to: TaskStatus, patch: Partial<Task>) => void): () => void {
    this.statusGuards.set(orchestrationId, guard);
    return () => { if (this.statusGuards.get(orchestrationId) === guard) this.statusGuards.delete(orchestrationId); };
  }

  setTaskStatus(id: string, to: TaskStatus, patch: Partial<Task> = {}): Task {
    const task = this.getTask(id);
    if (!task) throw new Error(`任务不存在: ${id}`);
    assertTransition(task.status, to);
    if (task.purpose !== 'capability_retest' && (to === 'Completed' || to === 'Failed' || to === 'Blocked')) {
      let guard = this.statusGuard;
      if (task.orchestrationId) guard = this.statusGuards.get(task.orchestrationId);
      else if (this.statusGuards.size > 0) throw new Error('terminal task has no orchestrationId; refusal to use another run guard');
      guard?.(task, to, patch);
    }
    const from = task.status;
    task.status = to;
    task.updatedAt = nowIso();
    if (to === 'Running' && !task.startedAt) task.startedAt = nowIso();
    if (to === 'Completed' || to === 'Failed' || to === 'Cancelled') task.completedAt = nowIso();
    Object.assign(task, patch);
    this.appendEvent('task_status_changed', {
      taskId: id,
      projectId: task.projectId,
      data: { from, to, attempts: task.attempts, reason: task.blockedReason || task.lastError },
    });
    return task;
  }

  createRun(run: Run): Run {
    const duplicate = this.data.runs.find((candidate) => candidate.runToken === run.runToken);
    if (duplicate) return duplicate;
    this.data.runs.push(run);
    this.appendEvent('run_created', {
      runId: run.id,
      taskId: run.taskId,
      agentId: run.agentId,
      data: { provider: run.provider, workspacePath: run.workspacePath },
    });
    return run;
  }

  getRun(id: string): Run | undefined {
    return this.data.runs.find((run) => run.id === id);
  }

  updateRun(id: string, patch: Partial<Run>): Run {
    const run = this.data.runs.find((candidate) => candidate.id === id);
    if (!run) throw new Error(`Run 不存在: ${id}`);
    Object.assign(run, patch);
    this.save();
    return run;
  }

  addCheckpoint(checkpoint: Checkpoint): Checkpoint {
    this.data.checkpoints.push(checkpoint);
    this.appendEvent('checkpoint_created', {
      taskId: checkpoint.taskId,
      runId: checkpoint.runId,
      data: { phase: checkpoint.phase, summary: checkpoint.summary },
    });
    return checkpoint;
  }

  addTestResult(result: TestResult): TestResult {
    this.data.testResults.push(result);
    this.appendEvent('test_result', {
      taskId: result.taskId,
      runId: result.runId,
      data: { command: result.command, exitCode: result.exitCode, passed: result.passed, durationMs: result.durationMs },
    });
    return result;
  }

  addWorkspace(workspace: Workspace): Workspace {
    this.data.workspaces.push(workspace);
    this.appendEvent('workspace_created', {
      taskId: workspace.taskId,
      data: { path: workspace.path, branch: workspace.branch },
    });
    return workspace;
  }

  updateWorkspace(id: string, patch: Partial<Workspace>): Workspace {
    const workspace = this.data.workspaces.find((candidate) => candidate.id === id);
    if (!workspace) throw new Error(`工作区不存在: ${id}`);
    Object.assign(workspace, patch, { updatedAt: nowIso() });
    this.save();
    return workspace;
  }

  addApproval(approval: Approval): Approval {
    this.data.approvals.push(approval);
    this.appendEvent('approval_requested', {
      taskId: approval.taskId,
      runId: approval.runId,
      data: { action: approval.action, risk: approval.risk, status: approval.status, reason: approval.reason },
    });
    return approval;
  }

  addPermissionAudit(audit: PermissionAudit): PermissionAudit {
    if (!this.data.permissionAudits) this.data.permissionAudits = [];
    this.data.permissionAudits.push(audit);
    if (this.data.permissionAudits.length > 2000) this.data.permissionAudits.splice(0, this.data.permissionAudits.length - 2000);
    this.appendEvent('permission_decision', { taskId: audit.taskId, runId: audit.runId, agentId: audit.agentId, projectId: audit.projectId, data: { operation: audit.operation, target: audit.target, allowed: audit.allowed, rule: audit.rule, reason: audit.reason } });
    return audit;
  }

  listPermissionAudits(limit = 100): PermissionAudit[] {
    return (this.data.permissionAudits || []).slice(-Math.max(1, limit));
  }

  addUsage(usage: ProviderUsage): ProviderUsage {
    this.data.usage.push(usage);
    this.appendEvent('provider_usage', {
      taskId: usage.taskId,
      runId: usage.runId,
      data: { provider: usage.provider, calls: usage.calls, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens },
    });
    return usage;
  }

  addHandoff(handoff: Handoff): Handoff {
    this.data.handoffs.push(handoff);
    this.appendEvent('handoff_created', {
      taskId: handoff.taskId,
      projectId: handoff.projectId,
      data: {
        handoffId: handoff.id,
        continuationTaskId: handoff.continuationTaskId,
        contextUsage: handoff.contextUsage,
      },
    });
    return handoff;
  }

  addReview(review: Review): Review {
    this.data.reviews.push(review);
    this.appendEvent('review_recorded', {
      taskId: review.taskId,
      data: { reviewId: review.id, approved: review.approved, reviewer: review.reviewerAgentId, issues: review.issues },
    });
    return review;
  }

  createOrchestrationRun(run: OrchestrationRun): OrchestrationRun {
    this.data.orchestratorRuns.push(run);
    this.appendEvent('orchestration_run_created', {
      projectId: run.projectId,
      data: { runId: run.id, goal: run.goal, status: run.status },
    });
    return run;
  }

  getOrchestrationRun(id: string): OrchestrationRun | undefined {
    return this.data.orchestratorRuns.find((run) => run.id === id);
  }

  updateOrchestrationRun(id: string, patch: Partial<OrchestrationRun>): OrchestrationRun {
    const run = this.getOrchestrationRun(id);
    if (!run) throw new Error(`编排运行不存在: ${id}`);
    Object.assign(run, patch);
    this.save();
    return run;
  }

  listOrchestrationRuns(): OrchestrationRun[] {
    return [...this.data.orchestratorRuns];
  }

  latestCheckpoint(taskId: string): Checkpoint | undefined {
    return [...this.data.checkpoints].reverse().find((checkpoint) => checkpoint.taskId === taskId);
  }

  findByTaskKey(projectId: string, taskKey: string): Task | undefined {
    return this.data.tasks.find((task) => task.projectId === projectId && task.taskKey === taskKey);
  }

  summary(): TaskSummary {
    const byStatus: Record<string, number> = {};
    for (const task of this.data.tasks) byStatus[task.status] = (byStatus[task.status] || 0) + 1;
    return {
      total: this.data.tasks.length,
      byStatus,
      running: byStatus.Running || 0,
      completed: byStatus.Completed || 0,
      failed: byStatus.Failed || 0,
    };
  }

  activeClaims(): Map<string, string> {
    const claims = new Map<string, string>();
    for (const task of this.data.tasks) {
      if (task.status !== 'Running') continue;
      for (const claim of task.fileClaims) claims.set(claim, task.id);
    }
    return claims;
  }

  reset(): void {
    this.data = emptyState();
    this.save();
    try {
      fs.rmSync(this.eventsPath, { force: true });
    } catch {
      /* ignore */
    }
    this.appendEvent('store_reset', { data: {} });
  }
}
