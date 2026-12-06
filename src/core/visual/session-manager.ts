import fs from 'node:fs';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { newId, nowIso } from '../store';
import { VisualActionLog } from './action-log';
import { InputBroker, InputLeaseError } from './input-broker';
import { ConPtyTerminal } from './terminal';
import { TerminalCommandPolicy } from './terminal-policy';
import { WorkspaceBoundary } from '../workspace-guard';
import {
  InputDevice,
  TakeoverResult,
  VisualAction,
  VisualSession,
  VisualSessionSpec,
  VisualSessionState,
} from './types';

interface InternalSession {
  session: VisualSession;
  terminal: ConPtyTerminal;
  log: VisualActionLog;
  lineBuffer: string;
  escapeMode: boolean;
  policy: TerminalCommandPolicy;
}

export interface VisualSessionManagerOptions {
  runsDir: string;
  defaultCwd?: string;
  assertExternalExecution?: () => void;
  shell?: string;
  cols?: number;
  rows?: number;
  workspaceRoot?: string;
  protectedPaths?: string[];
  onPolicyViolation?: (violation: {
    session: VisualSession;
    command: string;
    source: 'agent' | 'human';
    reason: string;
  }) => void;
}

export class VisualSessionError extends Error {
  constructor(
    message: string,
    public readonly code: 'not_found' | 'agent_paused' | 'input_denied' | 'stopped' = 'input_denied',
  ) {
    super(message);
    this.name = 'VisualSessionError';
  }
}

/**
 * 后台 Supervisor 的可视化会话层。
 * 终端/PTY 生命周期独立于 Electron 窗口；detach 只改观察状态，不停进程。
 */
export class VisualSessionManager extends EventEmitter {
  private readonly sessions = new Map<string, InternalSession>();
  private readonly pausedAgents = new Set<string>();
  readonly inputBroker: InputBroker;
  private readonly options: VisualSessionManagerOptions;

  constructor(options: VisualSessionManagerOptions) {
    super();
    this.options = options;
    this.inputBroker = new InputBroker();
    fs.mkdirSync(options.runsDir, { recursive: true });
  }

  async create(spec: VisualSessionSpec): Promise<VisualSession> {
    this.options.assertExternalExecution?.();
    const agentId = spec.identity.agentId;
    const existing = [...this.sessions.values()].find(
      (entry) => entry.session.identity.agentId === agentId && entry.session.state !== 'stopped' && entry.session.state !== 'failed',
    );
    if (existing) return this.publicSession(existing, false);

    const id = newId('vs');
    const dir = path.join(this.options.runsDir, id);
    fs.mkdirSync(dir, { recursive: true });
    const log = new VisualActionLog(path.join(dir, 'actions.jsonl'), id, agentId);
    const sessionCwd = spec.identity.cwd || this.options.defaultCwd || process.cwd();
    const boundary = new WorkspaceBoundary(
      [this.options.workspaceRoot || this.options.defaultCwd || process.cwd()],
      this.options.protectedPaths || [],
    );
    boundary.assertAllowed(sessionCwd);
    let terminal!: ConPtyTerminal;
    try {
      terminal = new ConPtyTerminal({
        shell: spec.shell || this.options.shell,
        shellArgs: spec.shellArgs,
        cwd: sessionCwd,
        cols: spec.cols ?? this.options.cols ?? 100,
        rows: spec.rows ?? this.options.rows ?? 30,
        env: spec.env,
        historyPath: path.join(dir, 'terminal.log'),
      });
      // ConPtyHost 在 CreateProcessW(CREATE_SUSPENDED) 内完成 Job 加入后才 Resume，
      // 这里等待 READY 握手，确保 shell 已经处于受监管状态。
      await terminal.ready;
    } catch (error) {
      try {
        terminal?.kill();
      } catch {
        /* ignore */
      }
      throw error;
    }

    const session: VisualSession = {
      id,
      identity: { ...spec.identity, agentId },
      kind: spec.kind || 'terminal',
      backend: spec.backend || 'conpty',
      state: 'running',
      capabilities: {
        observeFrames: false,
        observeTerminal: true,
        injectKeyboard: true,
        injectMouse: false,
        independentInput: true,
        parallelSafe: true,
      },
      pid: terminal.pid,
      supervised: true,
      jobKeeperPid: terminal.hostPid,
      startedAt: nowIso(),
      lastSeenAt: nowIso(),
      lastAction: '终端已创建（suspended ConPTY + Job Object）',
      autoInputPaused: this.pausedAgents.has(agentId),
      contextUsage: {
        usedTokens: null,
        limitTokens: null,
        percent: null,
        status: 'not_tracked',
      },
      historyBytes: 0,
      logPath: log.filePath,
    };
    const internal: InternalSession = {
      session,
      terminal,
      log,
      lineBuffer: '',
      escapeMode: false,
      policy: new TerminalCommandPolicy(this.options.protectedPaths || []),
    };
    this.sessions.set(id, internal);

    terminal.on('data', (data: string) => {
      session.lastSeenAt = nowIso();
      session.historyBytes += Buffer.byteLength(data, 'utf8');
      this.emit('data', { sessionId: id, data, at: nowIso() });
      this.record(internal, 'terminal.output', {
        bytes: Buffer.byteLength(data, 'utf8'),
        preview: data.length > 2000 ? `${data.slice(0, 2000)}…` : data,
      });
    });
    terminal.on('exit', (event: { exitCode: number; signal?: number }) => {
      const alreadyStopped = session.state === 'stopped';
      session.state = 'stopped';
      session.lastSeenAt = nowIso();
      if (!alreadyStopped) {
        session.lastAction = `终端退出 (${event.exitCode})`;
        this.record(internal, 'session.exit', event);
        this.emitState(internal);
      }
      this.emit('exit', { sessionId: id, ...event });
    });

    this.record(internal, 'session.start', {
      shell: terminal.shell,
      pid: terminal.pid,
      cwd: terminal.cwd,
    });
    this.emitState(internal);
    return this.publicSession(internal, false);
  }

  list(agentId?: string): VisualSession[] {
    return [...this.sessions.values()]
      .filter((entry) => !agentId || entry.session.identity.agentId === agentId)
      .map((entry) => this.publicSession(entry, false));
  }

  get(sessionId: string): VisualSession | undefined {
    const entry = this.sessions.get(sessionId);
    return entry ? this.publicSession(entry, false) : undefined;
  }

  history(sessionId: string): string {
    return this.require(sessionId).terminal.snapshot();
  }

  attach(sessionId: string): VisualSession {
    const entry = this.require(sessionId);
    if (entry.session.state === 'stopped') throw new VisualSessionError('会话已停止', 'stopped');
    entry.session.state = entry.session.autoInputPaused ? 'paused' : 'running';
    entry.session.lastSeenAt = nowIso();
    this.record(entry, 'session.attach', {});
    this.emitState(entry);
    return this.publicSession(entry, true);
  }

  detach(sessionId: string, windowId?: string): VisualSession {
    const entry = this.require(sessionId);
    if (entry.session.state !== 'stopped') {
      entry.session.state = entry.session.autoInputPaused ? 'paused' : 'detached';
    }
    entry.session.windowId = undefined;
    entry.session.lastSeenAt = nowIso();
    this.record(entry, 'session.detach', { windowId });
    this.emitState(entry);
    return this.publicSession(entry, false);
  }

  setWindow(sessionId: string, windowId: string): void {
    const entry = this.require(sessionId);
    entry.session.windowId = windowId;
    entry.session.lastSeenAt = nowIso();
    this.emitState(entry);
  }

  writeInput(
    sessionId: string,
    data: string,
    source: 'agent' | 'human' = 'human',
    sensitive = false,
  ): void {
    this.options.assertExternalExecution?.();
    const entry = this.require(sessionId);
    if (entry.session.state === 'stopped') throw new VisualSessionError('会话已停止', 'stopped');
    if (source === 'agent' && this.pausedAgents.has(entry.session.identity.agentId)) {
      throw new VisualSessionError('人工接管期间禁止 Agent 自动输入', 'agent_paused');
    }
    if (sensitive) entry.terminal.markSensitiveOutput();
    // 逐字符写入以允许终端回显，但在 Enter 前做命令策略校验。
    // 被拒绝的命令不会发送换行；发送 Ctrl+C 清空当前命令行。
    for (const char of data) {
      if (char === '\x1b') {
        entry.escapeMode = true;
        entry.terminal.write(char);
        continue;
      }
      if (entry.escapeMode) {
        entry.terminal.write(char);
        if (/[A-Za-z~]/.test(char)) entry.escapeMode = false;
        continue;
      }
      if (char === '\r' || char === '\n') {
        const check = entry.policy.validate(entry.lineBuffer, source);
        if (!check.allowed) {
          const blockedCommand = entry.lineBuffer;
          entry.terminal.write('\x03');
          entry.lineBuffer = '';
          this.record(entry, 'error', {
            type: 'terminal_policy_blocked',
            source,
            reason: check.reason,
          });
          this.options.onPolicyViolation?.({
            session: entry.session,
            command: blockedCommand,
            source,
            reason: check.reason || '终端命令被策略拒绝',
          });
          throw new VisualSessionError(check.reason || '终端命令被策略拒绝', 'input_denied');
        }
        entry.terminal.write('\r');
        entry.lineBuffer = '';
      } else if (char === '\x7f' || char === '\b') {
        entry.lineBuffer = entry.lineBuffer.slice(0, -1);
        entry.terminal.write(char);
      } else {
        entry.lineBuffer += char;
        entry.terminal.write(char);
      }
    }
    entry.session.lastSeenAt = nowIso();
    entry.session.lastAction = `${source === 'human' ? '人工' : 'Agent'}输入`;
    this.record(entry, 'input.terminal', {
      source,
      data: sensitive ? '***REDACTED***' : data.length > 4000 ? `${data.slice(0, 4000)}…` : data,
      sensitive,
    });
    this.emitState(entry);
  }

  resize(sessionId: string, cols: number, rows: number): void {
    const entry = this.require(sessionId);
    if (entry.session.state === 'stopped') return;
    entry.terminal.resize(cols, rows);
    entry.session.lastSeenAt = nowIso();
    this.record(entry, 'terminal.output', { resize: { cols, rows } });
  }

  takeover(sessionId: string, taskId?: string): TakeoverResult {
    const entry = this.require(sessionId);
    const previous = this.pausedAgents.has(entry.session.identity.agentId) ? 'paused' : 'running';
    this.pausedAgents.add(entry.session.identity.agentId);
    entry.session.autoInputPaused = true;
    entry.session.state = 'paused';
    entry.session.lastSeenAt = nowIso();
    entry.session.lastAction = '人工接管，Agent 自动输入已暂停';
    let lease: ReturnType<InputBroker['forceTakeover']> | null = null;
    if (entry.session.backend !== 'conpty') {
      lease = this.inputBroker.forceTakeover(sessionId, entry.session.identity.agentId);
    }
    this.record(entry, 'takeover.start', { taskId, leaseId: lease?.id });
    this.emitState(entry);
    return {
      sessionId,
      agentId: entry.session.identity.agentId,
      lease,
      pausedTaskId: taskId,
      previousAgentState: previous,
    };
  }

  releaseTakeover(sessionId: string): void {
    const entry = this.require(sessionId);
    const agentId = entry.session.identity.agentId;
    this.pausedAgents.delete(agentId);
    entry.session.autoInputPaused = false;
    if (entry.session.state !== 'stopped') entry.session.state = 'running';
    entry.session.lastSeenAt = nowIso();
    entry.session.lastAction = '人工接管结束，Agent 可继续输入';
    const lease = this.inputBroker.current();
    if (lease && lease.ownerSessionId === sessionId) {
      try {
        this.inputBroker.release(lease.id, 'takeover-end');
      } catch (error) {
        if (!(error instanceof InputLeaseError)) throw error;
      }
    }
    this.record(entry, 'takeover.end', {});
    this.emitState(entry);
  }

  stop(sessionId: string, reason = 'user'): VisualSession {
    const entry = this.require(sessionId);
    if (entry.session.state === 'stopped') return this.publicSession(entry, false);
    entry.terminal.kill();
    entry.session.state = 'stopped';
    entry.session.lastSeenAt = nowIso();
    entry.session.lastAction = `已停止: ${reason}`;
    const lease = this.inputBroker.current();
    if (lease && lease.ownerSessionId === sessionId) this.inputBroker.release(lease.id, 'session-stop');
    this.record(entry, 'session.stop', { reason });
    this.emitState(entry);
    return this.publicSession(entry, false);
  }

  stopAll(): void {
    for (const id of this.sessions.keys()) {
      try {
        this.stop(id, 'shutdown');
      } catch {
        /* ignore */
      }
    }
    this.inputBroker.releaseAll();
  }

  actions(sessionId: string): VisualAction[] {
    return this.require(sessionId).log.read();
  }

  verifyLog(sessionId: string): boolean {
    return this.require(sessionId).log.verify();
  }

  isAgentPaused(agentId: string): boolean {
    return this.pausedAgents.has(agentId);
  }

  private require(sessionId: string): InternalSession {
    const entry = this.sessions.get(sessionId);
    if (!entry) throw new VisualSessionError(`可视化会话不存在: ${sessionId}`, 'not_found');
    return entry;
  }

  private publicSession(entry: InternalSession, includeHistory: boolean): VisualSession {
    const { session } = entry;
    const result: VisualSession = { ...session, historyBytes: entry.terminal.historyBytes };
    if (includeHistory) {
      (result as VisualSession & { history?: string }).history = entry.terminal.snapshot();
    }
    return result;
  }

  private record(entry: InternalSession, type: Parameters<VisualActionLog['record']>[0], data?: unknown): void {
    const action = entry.log.record(type, data);
    entry.session.lastAction =
      type === 'terminal.output' ? entry.session.lastAction : String(data && (data as { message?: string }).message || type);
    this.emit('action', { sessionId: entry.session.id, action });
  }

  private emitState(entry: InternalSession): void {
    this.emit('state', {
      sessionId: entry.session.id,
      state: entry.session.state,
      session: this.publicSession(entry, false),
    });
  }
}
