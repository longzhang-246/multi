import type { RequirementFingerprint } from './requirement-scope';

export type TaskStatus =
  | 'Pending'
  | 'Ready'
  | 'Running'
  | 'Blocked'
  | 'Retrying'
  | 'Review'
  | 'Completed'
  | 'Failed'
  | 'Cancelled';

export type AgentRole = 'orchestrator' | 'planner' | 'worker' | 'fixer' | 'tester' | 'reviewer' | 'integrator';
export type AgentStatus = 'idle' | 'assigned' | 'running' | 'offline' | 'error';
export type ProviderKind = 'codex' | 'deepseek' | 'scripted' | 'openai' | 'qwen' | 'claude' | 'doubao' | 'custom';
export type RunStatus =
  | 'starting'
  | 'running'
  | 'testing'
  | 'reviewing'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'crashed'
  | 'timed_out';
export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';
export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'expired';

export interface Project {
  id: string;
  name: string;
  description?: string;
  projectType?: string;
  rootPath: string;
  baseBranch: string;
  /** Project-level team binding. Missing for legacy projects; the default team is used. */
  teamId?: string;
  leadAgentId?: string;
  /** Explicit project budget; enforcement is added in the budget phase. */
  budgetUsd?: number;
  /** Per-project task concurrency (1-5); defaults to 2. */
  taskConcurrency?: number;
  createdAt: string;
  updatedAt: string;
  archived: boolean;
}

export interface TeamMember {
  agentId: string;
  projectRole: string;
  isLead: boolean;
  enabled: boolean;
  priority: number;
}

export interface TeamRoleAssignment {
  primaryAgentId?: string;
  fallbackAgentIds: string[];
}

export interface TeamSnapshot {
  teamId: string;
  name: string;
  leadAgentId?: string;
  members: TeamMember[];
  assignments?: Record<string, TeamRoleAssignment>;
  capturedAt: string;
}

export interface Team {
  id: string;
  name: string;
  description: string;
  members: TeamMember[];
  /** Optional explicit primary/fallback chain per project role. */
  assignments?: Record<string, TeamRoleAssignment>;
  createdAt: string;
  updatedAt: string;
}

export interface Conversation {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
}

export type AgentMessageType =
  | 'user_message'
  | 'agent_message'
  | 'progress_query'
  | 'summary'
  | 'requirement_update'
  | 'system_event'
  | 'proposal_final';

export interface AgentMessage {
  id: string;
  projectId: string;
  conversationId: string;
  runId?: string;
  taskId?: string;
  senderAgentId?: string;
  receiverAgentId?: string;
  senderRole?: string;
  baselineId?: string;
  baselineVersion?: number;
  messageType: AgentMessageType;
  content: string;
  createdAt: string;
}

export interface Agent {
  id: string;
  name: string;
  role: AgentRole;
  provider: ProviderKind;
  model?: string;
  status: AgentStatus;
  currentTaskId?: string;
  currentRunId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface AcceptanceSpec {
  /** 可执行文件，例如 node / npm.cmd */
  file: string;
  args: string[];
  /** 人类可读命令，用于 UI/日志 */
  display: string;
  timeoutMs?: number;
  expectedFiles?: string[];
  /** 是否允许 worker 修改测试文件，默认 false */
  allowTestEdits?: boolean;
  requiredCases?: string[];
  referenceFiles?: string[];
}

export interface ScriptedFile {
  path: string;
  content: string;
}

export interface TaskPayload {
  files?: ScriptedFile[];
  notes?: string;
}

export interface InterfaceContract {
  id: string;
  version: string;
  compatibility: 'backward-compatible' | 'breaking';
  request: string;
  response: string;
  errors: string[];
  test: string;
}

export interface TaskContract {
  inputs: string[];
  outputs: string[];
  forbidden: string[];
  interface: string;
  interfaceVersion: string;
  compatibility: string;
  interfaces?: InterfaceContract[];
  reviewer: string;
  timeoutPolicy: string;
  retryPolicy: string;
  recoveryPolicy: string;
  /** Requirement IDs frozen for this task (R1...Rn). */
  requirementIds?: string[];
  evidence: string[];
}

export interface Task {
  purpose?: 'capability_retest';
  id: string;
  projectId: string;
  taskKey: string;
  inputHash: string;
  title: string;
  description: string;
  /** Frozen user requirement; members may not rewrite it. */
  requirement?: string;
  requirementVersion?: string;
  requirementFingerprint?: RequirementFingerprint;
  /** Standard task-book contract; independent of model/provider. */
  contract?: TaskContract;
  role: AgentRole;
  status: TaskStatus;
  priority: number;
  dependsOn: string[];
  fileClaims: string[];
  acceptance: AcceptanceSpec;
  /** false = 文档/方案类任务可直接提交，不强制跑验收测试。 */
  testRequired?: boolean;
  provider: ProviderKind;
  providerId?: string;
  teamId?: string;
  teamSnapshot?: TeamSnapshot;
  model?: string;
  /** Commander 明确分配后锁定 Provider；ExecutionRouter 不再静默改写。 */
  providerLocked?: boolean;
  /** 本任务实际加载的 ACTIVE 工程规则；用于 Planner/Worker/Reviewer/Fixer/Integrator 一致读取。 */
  ruleIds?: string[];
  ruleContext?: string;
  payload?: TaskPayload;
  attempts: number;
  maxAttempts: number;
  repairCycles: number;
  maxRepairCycles: number;
  /** 续接/修复任务的父任务；用于 Handoff 和修复轮次追踪。 */
  parentTaskId?: string;
  repairCoversTaskIds?: string[];
  handoffId?: string;
  /** 后台自主编排运行 ID；同一项目多次 run 必须隔离。 */
  orchestrationId?: string;
  timeoutMs: number;
  blockedReason?: string;
  lastError?: string;
  /** Provider 故障接管次数；防止无限换模型。 */
  takeoverCount?: number;
  primaryRecoveredAt?: string;
  primaryRecoveryAction?: 'stay_fallback' | 'switch_back';
  /** UI-05 runtime permission snapshot. Absent means a legacy task (backwards compatible). */
  manualPaused?: boolean;
  agentProfileId?: string;
  agentName?: string;
  agentPermissions?: string[];
  agentLifecycle?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
}

export interface TaskDependency {
  taskId: string;
  dependsOnId: string;
  createdAt: string;
}

export interface Run {
  id: string;
  taskId: string;
  agentId: string;
  provider: ProviderKind;
  model?: string;
  status: RunStatus;
  runToken: string;
  workspacePath: string;
  pid?: number;
  heartbeatAt?: string;
  startedAt: string;
  endedAt?: string;
  exitCode?: number;
  errorCode?: string;
  errorMessage?: string;
  summary?: string;
  logPath?: string;
  rawEventPath?: string;
}

export interface Checkpoint {
  id: string;
  taskId: string;
  runId?: string;
  phase: string;
  gitHead?: string;
  summary: string;
  data: unknown;
  version?: number;
  createdAt: string;
}

export interface Workspace {
  id: string;
  projectId: string;
  taskId?: string;
  path: string;
  branch: string;
  baseBranch: string;
  baseCommit?: string;
  status: 'creating' | 'active' | 'merged' | 'removed' | 'broken';
  fileClaims: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TestResult {
  id: string;
  taskId: string;
  runId?: string;
  command: string;
  cwd: string;
  exitCode: number;
  passed: boolean;
  durationMs: number;
  stdoutPath?: string;
  stderrPath?: string;
  outputDigest?: string;
  failedFunctionalCases?: string[];
  createdAt: string;
}

export interface Approval {
  id: string;
  taskId?: string;
  runId?: string;
  action: string;
  risk: RiskLevel;
  status: ApprovalStatus;
  requestedAt: string;
  decidedAt?: string;
  decidedBy?: string;
  reason?: string;
  payload?: unknown;
}

export interface ProviderUsage {
  id: string;
  provider: ProviderKind;
  model?: string;
  projectId?: string;
  taskId?: string;
  runId?: string;
  orchestrationId?: string;
  agentId?: string;
  workerId?: string;
  purpose?: string;
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  cachedInputTokens?: number;
  requestId?: string;
  attemptId?: string;
  costUsd?: number;
  calls: number;
  /** actual=Provider 返回真实 usage；unknown=未返回，不得伪造 token/cost。 */
  usageStatus?: 'actual' | 'unknown';
  meta?: unknown;
  createdAt: string;
}

export interface ContextUsage {
  usedTokens: number | null;
  limitTokens: number | null;
  percent: number | null;
  status: 'actual' | 'estimated' | 'not_tracked';
  provider?: ProviderKind;
  model?: string;
  runId?: string;
  workerId?: string;
  nextRequestTokens?: number | null;
  thresholdState?: 'normal' | 'warning' | 'continuation_ready' | 'blocked' | 'unknown';
}

export interface Handoff {
  id: string;
  taskId: string;
  parentTaskId?: string;
  projectId: string;
  goal: string;
  completed: string[];
  filesChanged: string[];
  tests: Array<{ command: string; passed: boolean; exitCode: number }>;
  unresolved: string[];
  nextSteps: string[];
  contextUsage: ContextUsage;
  continuationTaskId?: string;
  checkpointId?: string;
  createdAt: string;
  /** context=正常上下文续接；failure=Provider 故障接管。 */
  kind?: 'context' | 'failure';
  failedProvider?: ProviderKind;
  failedModel?: string;
  failureType?: string;
  errorMessage?: string;
  gitHead?: string;
  baseCommit?: string;
  diff?: string;
  takeoverCount?: number;
}

export interface ReviewFinding {
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  file?: string;
  line?: number;
  issueType: string;
  explanation: string;
  suggestedFix?: string;
  ruleId?: string;
  ruleName?: string;
  evidence?: string;
  source?: 'reviewer' | 'rule' | 'merged';
}

export interface SeverityConflict {
  type: 'severity_conflict';
  ruleId?: string;
  file?: string;
  line?: number;
  reviewerSeverity: ReviewFinding['severity'];
  ruleSeverity: ReviewFinding['severity'];
  reviewerExplanation: string;
  ruleExplanation: string;
}

export interface Review {
  id: string;
  taskId: string;
  reviewerAgentId: string;
  developerAgentId?: string;
  approved: boolean;
  issues: string[];
  findings?: ReviewFinding[];
  reviewerProvider?: ProviderKind;
  reviewerModel?: string;
  reviewerRunId?: string;
  reviewerWorkerId?: string;
  reviewMode?: 'single_model' | 'cross_model';
  /** 最终合并前的独立 Final Reviewer。 */
  final?: boolean;
  testPassed: boolean;
  changedFiles: string[];
  /** Reviewer 原始响应与解析/重试记录；用于失败审计。 */
  rawResponsePath?: string;
  parseError?: string;
  repairAttempts?: number;
  reviewerFindings?: ReviewFinding[];
  systemFindings?: ReviewFinding[];
  severityConflicts?: SeverityConflict[];
  createdAt: string;
}

export type OrchestrationStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'timed_out'
  | 'interrupted';

export interface OrchestrationEvent {
  seq?: number;
  at: string;
  stage: string;
  status: 'started' | 'completed' | 'failed' | 'info' | 'paused' | 'cancelled';
  message?: string;
  data?: unknown;
}

export interface OrchestrationRun {
  manualPlanId?: string;
  manualPlanVersion?: number;
  id: string;
  projectId: string;
  goal: string;
  status: OrchestrationStatus;
  realAi: boolean;
  provider?: ProviderKind;
  currentStage?: string;
  createdAt: string;
  startedAt?: string;
  finishedAt?: string;
  pausedAt?: string;
  resumedAt?: string;
  maxDurationMs?: number;
  /** 队列模式：defer=true 时 create 只入队，由 RunQueue 启动。 */
  defer?: boolean;
  priority?: number;
  maxConcurrent?: number;
  plannerMode?: 'rules' | 'ai';
  reviewerMode?: 'deterministic' | 'ai';
  allowScripted?: boolean;
  providerOverride?: ProviderKind;
  error?: string;
  blockedReason?: string;
  reportPath?: string;
  reportSummary?: Record<string, unknown>;
  lastEventSeq?: number;
  events: OrchestrationEvent[];
}

export interface EventRecord {
  seq: number;
  at: string;
  type: string;
  projectId?: string;
  orchestrationId?: string;
  taskId?: string;
  runId?: string;
  agentId?: string;
  data: unknown;
}

export interface PermissionAudit {
  id: string;
  agentId: string;
  agentProfileId: string;
  taskId: string;
  runId: string;
  projectId: string;
  operation: string;
  target: string;
  allowed: boolean;
  reason: string;
  rule: string;
  legacy: boolean;
  at: string;
}

export interface StoreData {
  version: number;
  projects: Project[];
  agents: Agent[];
  tasks: Task[];
  dependencies: TaskDependency[];
  runs: Run[];
  checkpoints: Checkpoint[];
  workspaces: Workspace[];
  testResults: TestResult[];
  approvals: Approval[];
  usage: ProviderUsage[];
  handoffs: Handoff[];
  reviews: Review[];
  orchestratorRuns: OrchestrationRun[];
  permissionAudits?: PermissionAudit[];
  lastEventSeq: number;
}

export type ProviderErrorCode =
  | 'quota'
  | 'auth'
  | 'timeout'
  | 'network'
  | 'provider_error'
  | 'file_validation'
  | 'policy'
  | 'config'
  | 'budget'
  | 'context_limit';
  

export interface ProviderHealth {
  id: string;
  kind: ProviderKind;
  available: boolean;
  authenticated: boolean;
  reason?: string;
  retryAt?: string;
  version?: string;
}

export interface ProviderEvent {
  type: string;
  message?: string;
  data?: unknown;
  at: string;
}

export interface ProviderUsageInput {
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  costUsd?: number;
  calls?: number;
}

export interface ProviderResult {
  ok: boolean;
  summary: string;
  errorCode?: ProviderErrorCode;
  retryable?: boolean;
  blocked?: boolean;
  sessionId?: string;
  usage?: ProviderUsageInput;
  rawEventPath?: string;
}

export interface AgentTools {
  writeFile(relativePath: string, content: string): Promise<void>;
  readFile(relativePath: string): Promise<string>;
  listFiles(relativeDir: string): Promise<string[]>;
  deleteFile?(relativePath: string): Promise<void>;
  runCommand?(command: string, args?: string[]): Promise<string>;
  fetchUrl?(url: string): Promise<{ status: number; body: string }>;
}

export interface ProviderRunContext {
  task: Task;
  workspace: Workspace;
  runId: string;
  workspacePath: string;
  artifactDir: string;
  prompt: string;
  /** 故障接管时的结构化 Handoff Prompt；普通任务为空。 */
  handoffPrompt?: string;
  signal: AbortSignal;
  tools: AgentTools;
  log: (event: ProviderEvent) => void;
  /** Provider 支持时在流式事件中上报真实 usage；不支持则不要调用。 */
  reportUsage?: (usage: ProviderUsageInput) => void;
  checkpoint: (phase: string, summary: string, data?: unknown) => Promise<void>;
}

export interface Provider {
  id: string;
  kind: ProviderKind;
  health(): Promise<ProviderHealth>;
  run(context: ProviderRunContext): Promise<ProviderResult>;
}

export interface ExecutionEvidence {
  testResult?: TestResult;
  changedFiles?: string[];
  gitHead?: string;
}

export interface ExecutionOutcome {
  ok: boolean;
  summary: string;
  errorCode?: ProviderErrorCode | 'test_failed' | 'file_claim_violation' | 'rule_violation' | 'permission_denied' | 'internal';
  retryable?: boolean;
  blocked?: boolean;
  evidence?: ExecutionEvidence;
}

export type TaskExecutor = (task: Task, signal: AbortSignal) => Promise<ExecutionOutcome>;

export interface SchedulerOptions {
  concurrency: number;
  retryBaseDelayMs?: number;
  retryMaxDelayMs?: number;
  heartbeatTimeoutMs?: number;
  watchdogIntervalMs?: number;
  signal?: AbortSignal;
  /** 返回 true 表示已创建 Handoff 并让任务重新 Ready，不再标记失败。 */
  onFailure?: (task: Task, outcome: ExecutionOutcome) => boolean;
}

export interface SchedulerSummary {
  completed: number;
  failed: number;
  blocked: number;
  cancelled: number;
  total: number;
}
