/** C 模式可视化会话契约（P2-V00/V01）。 */

export type VisualSessionKind = 'terminal' | 'editor' | 'browser' | 'desktop';
export type VisualBackendKind = 'conpty' | 'shared-desktop' | 'isolated-session';
export type VisualSessionState =
  | 'starting'
  | 'running'
  | 'detached'
  | 'paused'
  | 'stopped'
  | 'failed';

export interface VisualAgentIdentity {
  agentId: string;
  agentName: string;
  provider: string;
  model?: string;
  taskId?: string;
  taskTitle?: string;
  cwd: string;
}

export interface VisualContextUsage {
  /** null 表示尚未接入 token 统计，不允许伪造百分比 */
  usedTokens: number | null;
  limitTokens: number | null;
  percent: number | null;
  status: 'not_tracked' | 'ok' | 'warning' | 'critical';
}

export interface VisualCapabilities {
  observeFrames: boolean;
  observeTerminal: boolean;
  injectKeyboard: boolean;
  injectMouse: boolean;
  independentInput: boolean;
  parallelSafe: boolean;
}

export interface VisualSessionSpec {
  identity: VisualAgentIdentity;
  kind?: VisualSessionKind;
  backend?: VisualBackendKind;
  shell?: string;
  shellArgs?: string[];
  cols?: number;
  rows?: number;
  env?: Record<string, string>;
}

export interface VisualSession {
  id: string;
  identity: VisualAgentIdentity;
  kind: VisualSessionKind;
  backend: VisualBackendKind;
  state: VisualSessionState;
  windowId?: string;
  capabilities: VisualCapabilities;
  pid?: number;
  /** 是否已纳入 Windows Job Object 监管 */
  supervised: boolean;
  jobKeeperPid?: number;
  startedAt: string;
  lastSeenAt: string;
  lastAction: string;
  autoInputPaused: boolean;
  contextUsage: VisualContextUsage;
  historyBytes: number;
  /** 仅在 attach 响应中携带 */
  history?: string;
  logPath: string;
}

export interface VisualSessionPublic extends VisualSession {
  history?: string;
}

export interface VisualFrame {
  sessionId: string;
  at: string;
  width: number;
  height: number;
  format: 'jpeg' | 'png' | 'webp';
  data: Buffer;
  cursor?: { x: number; y: number; visible: boolean };
}

export type InputDevice = 'keyboard' | 'mouse' | 'clipboard';

export interface InputLease {
  id: string;
  ownerAgentId: string;
  ownerSessionId: string;
  devices: InputDevice[];
  acquiredAt: string;
  expiresAt: string;
}

export interface TakeoverResult {
  sessionId: string;
  agentId: string;
  lease: InputLease | null;
  pausedTaskId?: string;
  previousAgentState: 'running' | 'idle' | 'paused';
}

export type VisualActionType =
  | 'session.start'
  | 'session.detach'
  | 'session.attach'
  | 'session.stop'
  | 'session.exit'
  | 'session.error'
  | 'input.mouse'
  | 'input.key'
  | 'input.terminal'
  | 'terminal.output'
  | 'input.lease.acquire'
  | 'input.lease.release'
  | 'takeover.start'
  | 'takeover.end'
  | 'file.read'
  | 'file.write'
  | 'editor.change'
  | 'window.focus'
  | 'error';

export interface VisualAction {
  seq: number;
  sessionId: string;
  agentId: string;
  type: VisualActionType;
  at: string;
  data: unknown;
  prevHash: string;
  hash: string;
}

export interface VisualWindowInfo {
  windowId: string;
  sessionId: string;
  title: string;
  state: VisualSessionState;
}

export interface VisualWindowHost {
  open(session: VisualSession, title: string, url: string): Promise<string>;
  close(windowId: string): Promise<void>;
  focus(windowId: string): Promise<void>;
}

export interface VisualSessionEvents {
  data: { sessionId: string; data: string; at: string };
  state: { sessionId: string; state: VisualSessionState; session: VisualSession };
  action: { sessionId: string; action: VisualAction };
  exit: { sessionId: string; exitCode: number; signal?: number };
}
