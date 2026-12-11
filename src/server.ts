import { readQuotaSnapshot } from './core/quota-bridge';
import { allowWorkBuddyLaunch, readWorkBuddyQuota } from './core/workbuddy-quota';
import { startWorkBuddyGateway } from './core/workbuddy-gateway';
import { WorkerRegistry } from './core/worker/worker-registry';
import { projectRows, taskRows, pageRows, createProjectFromInput } from './management';
import { WorkerSupervisor } from './core/worker/worker-supervisor';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { StateStore, nowIso, newId } from './core/store';
import { runDemo } from './core/demo';
import { CodexProvider, listCodexModels } from './core/providers/codex';
import { providerConnection } from './core/provider-connection-status';
import { streamFinish, streamList, streamStart, streamUpdate } from './core/chat-stream';
import { DeepSeekProvider } from './core/providers/deepseek';
import { QwenProvider } from './core/providers/qwen-provider';
import { OpenAiProvider } from './core/providers/openai';
import { ClaudeProvider } from './core/providers/claude';
import { ConnectorRegistry } from './core/connectors/registry';
import { ScriptedProvider } from './core/providers/scripted';
import { ProviderHealth, ProviderKind } from './core/types';
import { modelFor } from './core/model-config';
import { VisualSessionManager } from './core/visual/session-manager';
import { VisualSessionSpec } from './core/visual/types';
import { ApprovalService } from './core/approvals';
import { redactSecrets } from './core/security';
import { recover } from './core/recovery';
import { AuthService, extractToken } from './core/auth';
import { createMulti3Context } from './core/multi3/bootstrap';
import { AutoRecoveryService } from './core/multi3/auto-recovery';
import { taskResponders } from './core/multi3/chat-policy';
import { createWorkerControlServer, WorkerControlTls } from './core/multi3/worker-control-server';
import { assertLegacyExternalExecution, HOST_EXECUTION_DENIED } from './core/external-execution-policy';
import { assertLegacyWrite } from './core/legacy-write-guard';
import { PluginRoutes } from './core/multi3/plugin-routes';
import { PluginRegistry } from './core/multi3/plugins';
import { PluginGate } from './core/multi3/plugin-gate';
import { Multi3Api } from './core/multi3/api';
import { DynamicPlanner } from './core/planner';
import { ContextManager } from './core/context-manager';
import { WorkspaceManager } from './core/workspace';
import { ReviewGate } from './core/review';
import { EngineeringRuleCenter } from './core/engineering-rules';
import { LifecycleManager } from './core/lifecycle';
import { AutonomousOrchestrator } from './core/orchestrator';
import { OrchestrationService } from './core/orchestration-service';
import { DeepSeekPlanningClient, DeepSeekPlanner, DeepSeekReviewer } from './core/ai-planner';
import { CodexReviewer } from './core/codex-reviewer';
import { GptSupervisor, OpenAiGptProvider } from './core/supervisor/gpt-supervisor';
import { GptReviewer } from './core/gpt-reviewer';
import { QwenCommander } from './core/supervisor/qwen-commander';
import { ModelRegistry } from './core/model-registry';
import { RunQueue } from './core/run-queue';
import { AgentHealthMonitor } from './core/agent-health';
import { buildCostHistory, buildCostReport } from './core/cost-report';
import { loadBudgetConfig } from './core/budget';
import { CostPolicy, loadCostPolicyConfig, modelPriceKey, priceEndpoint, readPriceHistory, saveCostPolicyConfig, validModelPrice, type ModelPrice } from './core/cost-policy';
import { BudgetManager, UnknownModelPriceError } from './core/budget-manager';
import { execFileSync } from 'node:child_process';
import { CONTEXT_THRESHOLDS } from './core/context-config';
import { SettingsCenter, ProviderVerification } from './core/settings-center';
import { CollaborationStore } from './core/collaboration';
import { chatWithProvider, probeEndpoint, probeProviderModel, PROBE_INPUT_TOKEN_BUDGET, PROBE_OUTPUT_TOKEN_LIMIT, chatWithProviderStream } from './core/provider-probe';
import { chatWithCodex } from './core/codex-chat';
import { projectProgress } from './core/task-progress';
import { recordPrimaryRecovery } from './core/primary-recovery';
import { readBudgetAudit, updateBudgetConfig, restoreBudgetDefaults } from './core/budget-settings';
import { ManualPlanStore, sameManualTask, type ManualPlan, type ManualTask } from './core/manual-plans';
import { PlanValidationError, repairAndValidatePlan, repairExecutionPlan } from './core/plan-validator';
import { AiPlanRepairer, PlanAiRepairError } from './core/ai-plan-repair';
import { ROLE_PERMISSION_CAPS } from './core/agent-permissions';
import { normalizeClaimPath } from './core/security';
import { clipHistory } from './core/token-budget';
import { MODEL_HARD_RULES } from './core/model-rules';
import { buildExamCenterView, buildExamTeamView } from './core/exam-center-view';
import { ExamDecisionStore } from './core/exam-decision';
import { ArtifactPreview } from './core/artifact-preview';
import { isLivePreviewFile, PreviewHistory } from './core/preview-history';
import { ReleaseCenter } from './core/release-center';
import { BASE_EXAM_BANK, buildCapabilitySnapshot, discoverExamCandidates, EXAM_BANK_VERSION, examCapabilityScore, ExamAnswer, ExamArchive, ExamDimension, scoreExam, scoreRequirementsRetestResponse } from './core/ai-exam';
import { randomUUID } from 'node:crypto';

export interface ServerOptions {
  workerControl?: { tls: WorkerControlTls; host: string; port: number };
  port?: number;
  baseDir?: string;
  dataDir?: string;
  /** Supervisor 模式下必须提供；未提供时用于单元测试/内嵌演示，关闭认证。 */
  authToken?: string;
  /** Enables local deterministic scripted orchestration for isolated tests only. */
  allowScriptedOrchestrator?: boolean;
  /** Restricted server for the Electron interaction fixture. */
  scriptedOnly?: {
    payloads: Record<string, string>;
    fixPayloads?: Record<string, string>;
    manualApproval?: boolean;
    workerMode?: boolean;
  };
  dashboardDir?: string;
  enableLeadershipGroup?: boolean;
}

export interface ConsoleServer {
  workerControl?: ReturnType<typeof createWorkerControlServer>;
  server: http.Server;
  url: string;
  store: StateStore;
  visual: VisualSessionManager;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function writeJson(res: http.ServerResponse, code: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? (JSON.parse(body) as Record<string, unknown>) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res: http.ServerResponse, dashboardDir: string, pathname: string): void {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(dashboardDir, relative);
  if (!file.startsWith(path.resolve(dashboardDir))) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    const extension = path.extname(file).toLowerCase();
    let response = data;
    if (extension === '.html') {
      const html = data.toString('utf8');
      if (!html.includes('/ui/shell.js')) {
        const inject = '<link rel="stylesheet" href="/ui/tokens.css"><script src="/ui/shell.js"></script>';
        response = Buffer.from(html.replace('</head>', inject + '</head>'), 'utf8');
      }
    }
    res.writeHead(200, {
      'content-type': MIME[extension] || 'application/octet-stream',
      'cache-control': 'no-store, must-revalidate',
      pragma: 'no-cache',
      expires: '0',
    });
    res.end(response);
  });
}

function publicState(store: StateStore, providers: Record<string, ProviderHealth>, demoRunning: boolean, baseDir: string): unknown {
  const context = store.state.tasks.map((task) => {
    const usage = [...store.state.usage].reverse().find((entry) => entry.taskId === task.id && typeof entry.inputTokens === 'number');
    const limit = Number(process.env.MDC_CONTEXT_LIMIT_TOKENS || 0) || null;
    const used = usage ? (usage.inputTokens || 0) + (usage.outputTokens || 0) : null;
    const percent = used !== null && limit ? Number(((used / limit) * 100).toFixed(2)) : null;
    return { taskId: task.id, parentTaskId: task.parentTaskId, continuationTaskId: store.state.handoffs.find((handoff) => handoff.taskId === task.id)?.continuationTaskId, provider: usage?.provider || task.provider, model: usage?.model || task.model, usedTokens: used, limitTokens: limit, percent, thresholds: CONTEXT_THRESHOLDS, state: percent === null ? 'UNKNOWN' : percent >= CONTEXT_THRESHOLDS.hardStop ? 'blocked' : percent >= CONTEXT_THRESHOLDS.continuation ? 'continuation_ready' : percent >= CONTEXT_THRESHOLDS.warning ? 'warning' : 'normal' };
  });
  const state = store.state;
  return {
    at: nowIso(),
    summary: store.summary(),
    projects: state.projects.slice(-10).reverse(),
    agents: state.agents,
    tasks: [...state.tasks].slice(-100).reverse(),
    dependencies: state.dependencies,
    runs: [...state.runs].slice(-100).reverse(),
    workspaces: [...state.workspaces].slice(-100).reverse(),
    tests: [...state.testResults].slice(-100).reverse(),
    usage: state.usage.slice(-50).reverse(),
    eventsSeq: state.lastEventSeq,
    providers,
    demoRunning,
    costReport: buildCostReport(state.usage, loadBudgetConfig(baseDir)),
    costPolicy: new CostPolicy(loadCostPolicyConfig(baseDir)).report(state.usage),
    context,
  };
}

const PROJECT_EXCLUDED_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
const PROJECT_TEXT_EXTENSIONS = new Set(['.ts', '.tsx', '.js', '.jsx', '.json', '.md', '.css', '.html', '.yml', '.yaml', '.py', '.go', '.rs', '.java', '.c', '.cpp', '.h', '.sql', '.sh']);

function projectPath(projectRoot: string, relativePath = ''): string {
  const root = path.resolve(projectRoot);
  const target = path.resolve(root, relativePath);
  if (target !== root && !target.startsWith(`${root}${path.sep}`)) throw new Error('path outside project');
  return target;
}

function listProjectFiles(projectRoot: string, max = 500): Array<{ path: string; size: number; modifiedAt: string; kind: 'file' }> {
  const root = projectPath(projectRoot);
  const result: Array<{ path: string; size: number; modifiedAt: string; kind: 'file' }> = [];
  const walk = (dir: string): void => {
    if (result.length >= max) return;
    let entries: fs.Dirent[] = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      if (result.length >= max || PROJECT_EXCLUDED_DIRS.has(entry.name)) continue;
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(absolute); continue; }
      if (!entry.isFile()) continue;
      const stat = fs.statSync(absolute);
      result.push({ path: path.relative(root, absolute).replaceAll(path.sep, '/'), size: stat.size, modifiedAt: stat.mtime.toISOString(), kind: 'file' });
    }
  };
  walk(root);
  return result;
}

function gitOutput(projectRoot: string, args: string[]): string {
  try { return execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8', timeout: 8000, maxBuffer: 2 * 1024 * 1024, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { return ''; }
}

export async function startServer(options: ServerOptions = {}): Promise<ConsoleServer> {
  const scriptedOnly = options.scriptedOnly;
  const appVersion: string = require('../../package.json').version;
  const baseDir = path.resolve(options.baseDir || path.resolve(__dirname, '..', '..'));
  const dataDir = path.resolve(options.dataDir || path.join(baseDir, 'data'));

async function readRawBody(req: http.IncomingMessage, limitBytes = 12 * 1024 * 1024): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > limitBytes) {
        reject(new Error('附件过大，最多 12MB'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function attachmentIndexFile(): string {
  return path.join(process.cwd(), 'data', 'attachments', 'index.json');
}
function readAttachmentIndex(): Record<string, { id: string; name: string; mime: string; size: number; file: string }> {
  try {
    const raw = fs.readFileSync(attachmentIndexFile(), 'utf8');
    return JSON.parse(raw) as Record<string, { id: string; name: string; mime: string; size: number; file: string }>;
  } catch {
    return {};
  }
}
function writeAttachmentIndex(next: Record<string, { id: string; name: string; mime: string; size: number; file: string }>): void {
  const dir = path.join(process.cwd(), 'data', 'attachments');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(attachmentIndexFile(), JSON.stringify(next, null, 2), 'utf8');
}

  const dashboardDir = path.resolve(options.dashboardDir || path.join(baseDir, 'dashboard'));
  const leadershipProjectId = 'project-leadership-software';
  const leadershipProjectType = 'leadership-software';
  const suggestionProjectType = 'suggestion';
  const softwareReportsPath = path.join(dataDir, 'software-reports.json');
  const isSoftwareSourcePath = (candidate: string): boolean => {
    const target = path.resolve(candidate);
    const roots = [process.env.MDC_SOFTWARE_ROOT, path.resolve(__dirname, '..', '..')]
      .filter((root): root is string => Boolean(root))
      .map((root) => path.resolve(root));
    if (roots.some((root) => target === root || target.startsWith(root + path.sep))) return true;
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(target, 'package.json'), 'utf8'));
      return pkg?.name === 'multi-ai-dev-console' || pkg?.productName === 'Multi-AI Studio';
    } catch { return false; }
  };
  const readSoftwareReports = (): Array<Record<string, any>> => {
    try { const parsed = JSON.parse(fs.readFileSync(softwareReportsPath, 'utf8')); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  };
  const writeSoftwareReports = (items: Array<Record<string, any>>) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const temporary = softwareReportsPath + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(items.slice(-1000), null, 2));
    fs.renameSync(temporary, softwareReportsPath);
  };
  const isLeadership = (project: { id?: string; projectType?: string } | undefined) =>
    Boolean(project && project.projectType === leadershipProjectType);
  const isSuggestion = (project: { id?: string; projectType?: string } | undefined) =>
    Boolean(project && project.projectType === suggestionProjectType);
  const planChangesPath = path.join(dataDir, 'plan-changes.json');
  const roleTemplatesPath = path.join(dataDir, 'config', 'role-templates.json');
  const defaultRoleTemplates: Record<string, string[]> = {
    plan: ['project.read', 'file.read', 'task.create'],
    build: ['project.read', 'file.read', 'file.write', 'terminal'],
    review: ['project.read', 'file.read'],
    test: ['project.read', 'file.read', 'terminal'],
    deliver: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'],
  };
  const readRoleTemplates = (): Record<string, string[]> => {
    try {
      const parsed = JSON.parse(fs.readFileSync(roleTemplatesPath, 'utf8'));
      const result: Record<string, string[]> = {};
      for (const key of Object.keys(defaultRoleTemplates)) result[key] = Array.isArray(parsed[key]) && parsed[key].length ? parsed[key] : defaultRoleTemplates[key];
      return result;
    } catch { return { ...defaultRoleTemplates }; }
  };
  const writeRoleTemplates = (value: Record<string, unknown>) => {
    const result: Record<string, string[]> = {};
    for (const key of Object.keys(defaultRoleTemplates)) {
      const permissions = Array.isArray(value[key]) ? value[key].map(String) : defaultRoleTemplates[key];
      result[key] = permissions.length ? permissions : defaultRoleTemplates[key];
    }
    fs.mkdirSync(path.dirname(roleTemplatesPath), { recursive: true });
    const temporary = roleTemplatesPath + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(result, null, 2));
    fs.renameSync(temporary, roleTemplatesPath);
    return result;
  };
  const readPlanChanges = (): Array<Record<string, any>> => {
    try { const parsed = JSON.parse(fs.readFileSync(planChangesPath, 'utf8')); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  };
  const writePlanChanges = (items: Array<Record<string, any>>) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const temporary = planChangesPath + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify(items.slice(-500), null, 2));
    fs.renameSync(temporary, planChangesPath);
  };
  if (scriptedOnly && (!options.baseDir || (fs.existsSync(dataDir) && !fs.existsSync(path.join(dataDir, '.scripted-only'))))) {
    throw new Error('Scripted-only server requires a fresh isolated data directory');
  }
  // 本地执行器使用的模型调用桥：优先 DeepSeek，其次任意已配置且已验证的服务商
// 记录当前调用属于哪个项目/用途，便于把消费归到群聊
let usageContext: { projectId?: string; purpose?: string; agentId?: string } = {};
// 通过 Codex CLI 执行一次对话（无工作区写入，只取回答/代码）
function runCodexCli(prompt: string): string {
  try {
    const root = path.join(process.env.LOCALAPPDATA || '', 'OpenAI', 'Codex', 'bin');
    if (!fs.existsSync(root)) return '';
    const dirs = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());
    let exe = '';
    let newest = 0;
    for (const dir of dirs) {
      const candidate = path.join(root, dir.name, 'codex.exe');
      if (!fs.existsSync(candidate)) continue;
      const mtime = fs.statSync(candidate).mtimeMs;
      if (mtime > newest) { newest = mtime; exe = candidate; }
    }
    if (!exe) return '';
    const workDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-codex-'));
    const { spawnSync } = require('node:child_process');
    const result = spawnSync(exe, ['exec', '--ephemeral', '--json', '--sandbox', 'read-only', '--skip-git-repo-check', '-C', workDir], {
      input: prompt,
      encoding: 'utf8',
      timeout: 300000,
      maxBuffer: 16 * 1024 * 1024,
    });
    try { fs.rmSync(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
    const out = String(result.stdout || '');
    const texts: string[] = [];
    for (const line of out.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const event = JSON.parse(trimmed);
        if (event?.type === 'item.completed' && event?.item?.text) texts.push(String(event.item.text));
      } catch { /* ignore */ }
    }
    return texts.join('\n').trim();
  } catch {
    return '';
  }
}
// 图片识别：依次尝试支持视觉的 OpenAI 兼容服务
async function describeImage(buffer: Buffer, mime: string): Promise<{ ok: boolean; text: string; provider?: string }> {
  const center = new SettingsCenter(dataDir);
  const providers = center.listProviders() as any[];
  const b64 = buffer.toString('base64');
  const dataUrl = 'data:' + (mime || 'image/png') + ';base64,' + b64;
  const candidates: Array<{ kind: string; model: string; baseUrl: string }> = [
    { kind: 'doubao', model: '', baseUrl: 'https://ark.cn-beijing.volces.com/api/v3' },
    { kind: 'custom', model: 'moonshot-v1-8k-vision-preview', baseUrl: 'https://api.moonshot.cn/v1' },
    { kind: 'openai', model: 'gpt-4o', baseUrl: 'https://api.openai.com/v1' },
  ];
  const logFile = path.join(dataDir, 'vision-debug.log');
  const logIt = (line: string) => { try { fs.appendFileSync(logFile, new Date().toISOString() + ' ' + line + String.fromCharCode(10)); } catch { /* ignore */ } };

  for (const candidate of candidates) {
    const provider = providers.find((p: any) => p.kind === candidate.kind && p.enabled && p.hasKey && (candidate.kind !== 'custom' || /moonshot|kimi/i.test(String(p.name || '') + String(p.baseUrl || ''))));
    if (!provider) { logIt('skip kind=' + candidate.kind + ' (无可用服务)'); continue; }
    const secret = center.providerSecret(provider.id) as any;
    if (!secret?.apiKey) { logIt('skip kind=' + candidate.kind + ' (无 key)'); continue; }
    const model = candidate.model || String((provider.models || []).find((m: any) => m.enabled)?.modelId || '');
    if (!model) { logIt('skip kind=' + candidate.kind + ' (无模型)'); continue; }
    const base = String(provider.baseUrl || candidate.baseUrl).replace(/\/+$/, '');
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 90000);
      const resp = await fetch(base + '/chat/completions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret.apiKey },
        body: JSON.stringify({
          model,
          max_tokens: 400,
          messages: [{
            role: 'user',
            content: [
              { type: 'text', text: '用中文简洁描述这张截图：关键文字、数字、按钮、异常提示，200 字以内。' },
              { type: 'image_url', image_url: { url: dataUrl } },
            ],
          }],
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);
      const text = await resp.text();
      logIt('try kind=' + candidate.kind + ' model=' + model + ' status=' + resp.status + ' body=' + text.slice(0, 200));
      if (!resp.ok) continue;
      const parsed = JSON.parse(text) as any;
      const content = String(parsed?.choices?.[0]?.message?.content || '').trim();
      if (content) return { ok: true, text: content.replace(/^#+\s*/gm, '').trim(), provider: candidate.kind + '/' + model };
    } catch (error) {
      logIt('error kind=' + candidate.kind + ': ' + (error as Error).message);
      if (candidate.kind === 'doubao') {
        try {
          const c2 = new AbortController();
          const t2 = setTimeout(() => c2.abort(), 90000);
          const r2 = await fetch(base + '/chat/completions', {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: 'Bearer ' + secret.apiKey },
            body: JSON.stringify({ model, max_tokens: 400, messages: [{ role: 'user', content: [{ type: 'text', text: '用中文简洁描述这张截图，200 字以内。' }, { type: 'image_url', image_url: { url: dataUrl } }] }] }),
            signal: c2.signal,
          });
          clearTimeout(t2);
          const text2 = await r2.text();
          logIt('retry kind=doubao status=' + r2.status + ' body=' + text2.slice(0, 160));
          if (r2.ok) {
            const parsed2: any = JSON.parse(text2);
            const content2 = String(parsed2?.choices?.[0]?.message?.content || '').replace(/^#+\s*/gm, '').trim();
            if (content2) return { ok: true, text: content2, provider: 'doubao' };
          }
        } catch (retryError) {
          logIt('retry error kind=doubao: ' + (retryError as Error).message);
        }
      }
    }
  }
  return { ok: false, text: '' };
}

const localChat = async (messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>, options?: { stream?: boolean; onDelta?: (text: string, full: string) => void; maxOutputTokens?: number; json?: boolean; provider?: string; model?: string }) => {
  try {
    if (options?.provider === 'codex') {
      const prompt = messages.map((m) => (m.role === 'system' ? '要求：' + m.content : m.content)).join(String.fromCharCode(10, 10));
      return { ok: false, error: 'CODEX_CLI_FAILED' };
    }
    const center = new SettingsCenter(dataDir);
    const providers = center.listProviders();
    const wanted = options?.provider;
    const byKind = wanted ? providers.filter((p: any) => p.hasKey && p.kind === wanted) : [];
    const wantedId = (options as any)?.providerId;
    const byId = wantedId ? providers.filter((p: any) => p.hasKey && p.id === wantedId) : [];
    const usable = providers.filter((p: any) => p.hasKey && p.kind !== 'codex' && p.kind !== 'scripted');
    const chosen = byId[0] || byKind[0]
      || usable.find((p: any) => p.verification?.status === 'verified')
      || usable.find((p: any) => p.kind === 'deepseek')
      || usable[0];
    if (!chosen) return { ok: false, error: 'NO_USABLE_PROVIDER' };
    const wantedModel = options?.model;
    const model = (wantedModel ? (chosen.models || []).find((m: any) => m.modelId === wantedModel) : null)
      || (chosen.models || []).find((m: any) => m.default && m.enabled)
      || (chosen.models || []).find((m: any) => m.enabled)
      || (chosen.models || [])[0];
    if (!model) return { ok: false, error: 'NO_MODEL' };
    const secret = center.providerSecret(chosen.id) as any;
    if (!secret?.apiKey) return { ok: false, error: 'NO_API_KEY' };
    const FALLBACK = ['deepseek', 'openai', 'qwen', 'custom'];
    const queue: Array<{ provider: any; model: any; key: string }> = [{ provider: chosen, model, key: secret.apiKey }];
    for (const kind of FALLBACK) {
      if (queue.some((item) => item.provider.kind === kind)) continue;
      for (const alt of providers.filter((p: any) => p.hasKey && p.kind === kind)) {
        const altModel = (alt.models || []).find((mm: any) => mm.default && mm.enabled) || (alt.models || [])[0];
        const altSecret = center.providerSecret(alt.id) as any;
        if (altModel && altSecret?.apiKey) queue.push({ provider: alt, model: altModel, key: altSecret.apiKey });
      }
    }
    let lastFailure = '';
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
      if (item.provider.kind === 'codex') {
        const codexReply = await chatWithCodex({
          messages,
          cwd: process.cwd(),
          timeoutMs: 120000,
          model: item.model.modelId,
        });
        if (codexReply.ok && codexReply.content) {
          return { ok: true, content: String(codexReply.content), usage: {} } as any;
        }
        lastFailure = String((codexReply as any).reason || "CODEX_FAILED");
        continue;
      }
      let result: any;
      if (options?.stream && item.provider.kind !== 'codex') {
        result = await chatWithProviderStream({
          kind: item.provider.kind,
          baseUrl: item.provider.baseUrl || '',
          model: item.model.modelId,
          apiKey: item.key,
          messages,
          maxOutputTokens: item.provider.kind === 'custom' ? Math.max(1024, options?.maxOutputTokens ?? 0) : (options?.maxOutputTokens ?? 8192),
          onDelta: options?.onDelta,
        } as any);
        if (!result.ok) {
          try { fs.appendFileSync(path.join(dataDir, 'stream-debug.log'), new Date().toISOString() + ' fail kind=' + item.provider.kind + ' model=' + item.model.modelId + ' reason=' + String(result.reason || '') + String.fromCharCode(10)); } catch { /* ignore */ }
          result = await chatWithProvider({
            kind: item.provider.kind,
            baseUrl: item.provider.baseUrl || '',
            model: item.model.modelId,
            apiKey: item.key,
            messages,
            maxOutputTokens: item.provider.kind === 'custom' ? Math.max(1024, options?.maxOutputTokens ?? 0) : (options?.maxOutputTokens ?? 8192),
            deepSeekJson: !!options?.json && item.provider.kind === 'deepseek',
            timeoutMs: 120000,
          } as any);
        }
      } else {
        result = await chatWithProvider({
          kind: item.provider.kind,
          baseUrl: item.provider.baseUrl || '',
          model: item.model.modelId,
          apiKey: item.key,
          messages,
          maxOutputTokens: item.provider.kind === 'custom' ? Math.max(1024, options?.maxOutputTokens ?? 0) : (options?.maxOutputTokens ?? 8192),
          deepSeekJson: !!options?.json && item.provider.kind === 'deepseek',
          timeoutMs: 120000,
        } as any);
      }
      if (result.ok) {
        try {
          const usage = (result as any).usage || {};
          const inputTokens = Number(usage.inputTokens || 0);
          const outputTokens = Number(usage.outputTokens || 0);
          const totalTokens = Number(usage.totalTokens || (inputTokens + outputTokens));
          store.addUsage({
            id: 'use_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 8),
            provider: item.provider.kind,
            model: item.model.modelId,
            agentId: usageContext.agentId || 'agent-local',
            purpose: usageContext.purpose || 'project_chat',
            inputTokens,
            outputTokens,
            cachedInputTokens: Number(usage.cachedInputTokens || 0),
            totalTokens,
            requestId: String((result as any).requestId || ''),
            costUsd: Math.round((inputTokens / 1000000 * 0.28 + outputTokens / 1000000 * 0.42) * 1e6) / 1e6,
            calls: 1,
            usageStatus: 'actual',
            createdAt: new Date().toISOString(),
            projectId: usageContext.projectId,
          } as any);
        } catch { /* 记账失败不影响对话 */ }
        return {
          ok: true,
          content: result.content || '',
          provider: item.provider.name,
          model: item.model.modelId,
          fallbackFrom: index > 0 ? chosen.name : undefined,
        };
      }
      lastFailure = result.reason || 'MODEL_CALL_FAILED';
    }
    return { ok: false, error: lastFailure || 'MODEL_CALL_FAILED' };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
};
const multi3 = createMulti3Context(path.join(dataDir, 'multi3.db'), path.join(dataDir, 'multi3.audit.anchor.json'), { chat: localChat });
  new PluginRegistry(multi3.db).ensureDefaults();
  try { multi3.workerTasks.recoverStale(); } catch { /* startup recovery must not block the server */ }
  const dispatchRecoveryTimer = setInterval(() => { try { multi3.workerTasks.recoverStale(); } catch { /* next tick retries */ } }, 60_000);
  dispatchRecoveryTimer.unref();
  const autoRecovery = new AutoRecoveryService(multi3.db, multi3.audit, multi3.scheduler);
  autoRecovery.start(5000);
  const multi3Api = new Multi3Api(multi3);

// 群（v1 项目）与 3.0 项目自动绑定：建群时顺手建一个同名 3.0 项目，
// 群聊右侧「本群执行进度」即可显示真实任务状态。
// 群消息 → 自动生成方案：规划 / 开发 / 审查 三步，等待操作者点「审批并执行」
// 群里 @ 某个 AI 时，由它本人回复（走对应的服务商）
// 身份纠正：模型偶尔会自称成别的 AI，这里按真实成员名改回来
const KNOWN_AI_NAMES = ['DeepSeek', '豆包', 'Kimi', 'Codex', 'WorkBuddy', 'WorkBuddy CLI', 'OpenAI', 'GPT', 'Qwen', 'Claude', '大脑', 'CodeBuddy', 'CodeBuddy Code', '腾讯混元', '混元', '百度文心', '文心', 'Ernie'];
const VENDOR_WORDS = ['腾讯混元', '百度文心', '字节跳动', 'Moonshot', 'Anthropic', 'Hunyuan', '混元', '文心', 'Ernie'];
// 聊天回复限长：群里闲聊不要长篇大论
// 过滤「不对，应该…」这类自我纠正独白，只保留最终回答
function stripSelfTalk(content: string): string {
  const raw = String(content || '').trim();
  if (!raw) return raw;
  const selfTalk = /不对[，,]|应该是|应该说|要符合|改成|修正一下|重来|这样不对/;
  if (!selfTalk.test(raw)) return raw;
  // 优先取最后的引号内容（模型往往在引号里给出最终答案）
  const quoted = [...raw.matchAll(/[“"]([^”"]{2,80})[”"]/g)].map((m) => String(m[1] || "").trim()).filter(Boolean);
  if (quoted.length) return quoted[quoted.length - 1];
  // 否则删掉含自我纠正的句子
  const kept = raw.split(/(?<=[。！!？?\n])/).filter((part) => part.trim() && !selfTalk.test(part));
  const merged = kept.join('').trim();
  return merged || raw;
}
// 按提问类型决定回复长度：点名/身份类保持简短，正式问题给足空间
function chatReplyMaxLen(userText: string): number {
  const ask = String(userText || '');
  if (/(你是谁|在不在|在吗|报个到|报到|介绍一下自己|说句话)/.test(ask) && ask.length < 30) return 60;
  return 400;
}

function shortenChatReply(content: string, maxLen = 100): string {
  const clean = String(content || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const cut = clean.slice(0, maxLen);
  const lastStop = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('.'));
  if (lastStop > 30) return cut.slice(0, lastStop + 1);
  return cut.replace(/[，、,]$/, '') + '…';
}

function fixSelfIdentity(content: string, ownName: string): string {
  let out = String(content || '').trim();
  const own = String(ownName || '').trim();
  if (!out || !own) return out;
  // ① 名称纠正：把「我是 别人」改成「我是 自己」
  const ordered = [...KNOWN_AI_NAMES].sort((a, b) => b.length - a.length);
  for (const other of ordered) {
    if (!other || other === own) continue;
    for (const prefix of ['我是', '我叫', '我是来自', '这里是', '本助手是']) {
      for (const gap of ['', ' ', '　']) {
        out = out.split(prefix + gap + other).join(prefix + own);
      }
    }
  }
  // ② 按分句删掉讲「底层模型 / 厂商 / 自研」的句子
  const isNoise = (clause: string): boolean => {
    const c = clause.trim();
    if (!c) return true;
    if (VENDOR_WORDS.some((word) => c.includes(word))) return true;
    if (/(大模型|模型|引擎)/.test(c) && /(底层|依托|基于|采用|搭载|来自|驱动|自研|开发|提供)/.test(c)) return true;
    return false;
  };
  const original = out;
  const kept = out.split(/(?<=[。；;！!？?])/).filter((clause) => !isNoise(clause));
  let cleaned = kept.join('').trim();
  // ③ 标点清理：去尾部残渣，补句号
  cleaned = cleaned.replace(/[，,；;\s]+$/, '');
  if (cleaned && !/[。！!？?]$/.test(cleaned)) cleaned += '。';
  // ④ 如果把自己删没了，退回原文；原文过长则只保留第一句
  if (!cleaned || (own && !cleaned.includes(own))) {
    const first = original.split(/(?<=[。！!？?])/)[0] || original;
    cleaned = first.replace(/[，,；;\s]+$/, '');
    if (cleaned && !/[。！!？?]$/.test(cleaned)) cleaned += '。';
    if (!cleaned) cleaned = '我是' + own + '。';
  }
  return cleaned;
}
// 群聊焦点：记住这个会话上一次 @ 的是谁，后续不写 @ 也由他继续回答
const chatFocus = new Map<string, string>();
function focusKey(projectId: string, conversationId: string): string {
  return projectId + ':' + conversationId;
}
function setChatFocus(projectId: string, conversationId: string, agentId: string): void {
  chatFocus.set(focusKey(projectId, conversationId), agentId);
}
function getChatFocus(projectId: string, conversationId: string): string {
  return chatFocus.get(focusKey(projectId, conversationId)) || '';
}

function groupRoster(project: any): string {
  try {
    const team = settingsCenter.getTeam(project?.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
    const agents = settingsCenter.listAgents() as any[];
    const list = (team?.members || [])
      .filter((m: any) => m.enabled)
      .map((m: any) => {
        const agent = agents.find((a: any) => a.id === m.agentId);
        const name = String(agent?.name || m.agentId);
        return m.isLead ? name + '（负责人）' : name;
      });
    if (!list.length) return '';
    return '本群共 ' + list.length + ' 位 AI 成员：' + list.join('、') + '，另外还有 BOSS（人类）。';
  } catch {
    return '';
  }
}

async function replyAsMentionedAgent(project: any, conversationId: string, projectId: string, text: string, forcedAgentId = ''): Promise<void> {
  const agents = settingsCenter.listAgents();
  let target: any = null;
  if (forcedAgentId) {
    target = agents.find((a: any) => a.id === forcedAgentId) || null;
  } else {
    const hit = /@\s*([^\s，,。：:、]+)/.exec(String(text || ''));
    if (!hit) return;
    const token = hit[1].trim();
    target = agents.find((a: any) => a.name === token)
      || agents.find((a: any) => String(a.name || '').replace('智能体', '') === token)
      || agents.find((a: any) => String(a.name || '').includes(token))
      || null;
  }
  if (!target) return;
  // 记住本次对话对象，后续不带 @ 也找他
  try { setChatFocus(projectId, conversationId, (target as any).id); } catch { /* ignore */ }
  let route: any = {};
  try {
    const pid = String((target as any).providerId || '');
    const provider = settingsCenter.listProviders().find((p: any) => p.id === pid);
    if (provider) {
      route = { provider: provider.kind, model: String((target as any).modelId || '') || undefined, providerId: String(provider.id) };
  // Codex CLI 在聊天链路里响应不稳定，先用 DeepSeek 兜底保证有回复
  if (provider.kind === 'codex') route = { provider: 'deepseek', model: 'deepseek-flash' };
  // 本地网关（WorkBuddy）对参数敏感，易 502，聊天先用 DeepSeek 兜底
  if (provider.kind === 'custom' && /127\.0\.0\.1|localhost/.test(String(provider.baseUrl || ''))) route = { provider: 'deepseek', model: 'deepseek-flash' };
    }
  } catch { /* ignore */ }
  if (!route.provider) {
    route = {
      planner: { provider: 'deepseek', model: 'deepseek-flash' },
      worker: { provider: 'qwen', model: 'qwen-max' },
      reviewer: { provider: 'openai', model: 'gpt-4o-mini' },
      integrator: { provider: 'deepseek', model: 'deepseek-flash' },
    }[String(target.role || '')] || {};
  }
  const __sid = "mention:" + String((target as any).id) + ":" + Date.now().toString(36);
  try {
  streamStart(conversationId, __sid, String((target as any).id), String(target.name));
  const reply = await localChat(
    [
      { role: 'system', content: groupRoster(project) + ' 大家称呼你为「' + target.name + '」。别人问起时按这个称呼回答，问成员数就按上面名单回答；称呼提问者为 BOSS，不确定就说不确定，用中文简洁回答，不超过 150 字，不要输出代码块标记。' },
      { role: 'user', content: String(text) },
    ],
    { maxOutputTokens: 220, stream: true, onDelta: (_t: string, full: string) => streamUpdate(conversationId, __sid, full), ...route } as any,
  );
  if (!reply || !reply.ok || !reply.content) return;
  collaboration.appendMessage(projectId, conversationId, {
    senderAgentId: target.id,
    messageType: 'text',
    content: fixSelfIdentity(String(reply.content).trim(), String(target.name)).slice(0, 1500),
  } as any);
  } finally {
    streamFinish(conversationId, __sid);
  }
}
// 三段式大纲：大脑定框架 → 各 AI 补细节 → 大脑整合
const OUTLINE_AI: Record<string, { provider: string; model: string; agent: string; label: string }> = {
  planner: { provider: 'deepseek', model: 'deepseek-flash', agent: 'agent-local-planner', label: 'DeepSeek' },
  dev: { provider: 'deepseek', model: 'deepseek-flash', agent: 'agent-local-dev', label: 'DeepSeek' },
  review: { provider: 'openai', model: 'gpt-4o-mini', agent: 'agent-local-review', label: 'OpenAI' },
  docs: { provider: 'custom', model: 'kimi-k3', agent: 'agent-local-docs', label: 'Kimi' },
  gpt: { provider: 'openai', model: 'gpt-4o-mini', agent: 'agent-local-gpt', label: 'GPT' },
  doubao: { provider: 'doubao', model: 'ep-m-20261108105747-4ds8b', agent: 'agent-local-doubao', label: '豆包' },
  workbuddy: { provider: 'custom', model: 'auto', agent: 'agent-local-workbuddy', label: 'WorkBuddy' },
  ui: { provider: 'qwen', model: 'qwen-max', agent: 'agent-local-ui', label: 'UI' },
  codex: { provider: 'codex', model: 'gpt-6.2-sol', agent: 'agent-local-codex', label: 'Codex' },
};
// 各 AI 的可承接能力范围（豆包只做文本/内容相关）
const ROLE_CAPABILITIES: Record<string, string[]> = {
  planner: ['requirements', 'architecture', 'task_split', 'long_task', 'collaboration'],
  dev: ['development', 'bug_fix', 'testing'],
  review: ['testing', 'independent_review', 'bug_fix'],
  docs: ['documentation', 'collaboration'],
  gpt: ['requirements', 'architecture', 'independent_review'],
  doubao: ['documentation', 'collaboration'],
  ui: ['ui'],
  codex: ['development', 'bug_fix', 'independent_review', 'testing'],
  workbuddy: ['development', 'bug_fix'],
};

function extractJson(text: string): any {
  let value = String(text || '').trim().replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '');
  const start = value.indexOf('{');
  const end = value.lastIndexOf('}');
  if (start >= 0 && end > start) value = value.slice(start, end + 1);
  try { return JSON.parse(value); } catch { return null; }
}

async function askAI(role: string, system: string, user: string, maxTokens = 1200): Promise<any> {
  const conf = OUTLINE_AI[role] || OUTLINE_AI.planner;
  const reply = await localChat(
    [{ role: 'system', content: '称呼项目负责人为 BOSS。' + system }, { role: 'user', content: user }],
    { maxOutputTokens: maxTokens, json: true, provider: conf.provider, model: conf.model } as any,
  );
  if (!reply || !reply.ok || !reply.content) return null;
  return extractJson(reply.content);
}

// ① 大脑出框架：分几大类、每类交给谁
async function outlineSkeleton(requirement: string): Promise<any[] | null> {
  const data = await askAI('planner',
    '你是项目总负责人。只输出 JSON，不要解释。',
    [
      '针对下面的需求，先给出方案框架。',
      '类别数量按项目复杂度决定：简单需求 2-3 类，中等 4 类，复杂才 5-6 类；不要为了凑数硬分。',
      '负责人也按需要指派：简单的项目 1-2 个 AI 就够，只有确实需要不同专长时才拆给多个 AI。',
      '每个大类指定负责人，可选：planner、dev、review、docs、gpt、doubao、workbuddy、ui、codex；只用真正需要的，不要每个都用一遍。',
      '只要需求里涉及页面、界面、交互、视觉设计，就单独分一类交给 ui。',
      '开发和缺陷修复优先交给 dev（DeepSeek）或 codex（Codex CLI）。',
      '输出格式：{"sections":[{"key":"A","title":"需求与边界","owner":"planner","goal":"这一块要解决什么"}]}',
      '',
      '需求：' + requirement.slice(0, 1000),
    ].join('\n'), 900);
  const sections = Array.isArray(data?.sections) ? data.sections : [];
  return sections.length >= 2 ? sections.slice(0, 6) : null;
}

// ② 各 AI 补自己那部分的细节
async function outlineSectionItems(section: any, requirement: string, notes?: string): Promise<any[]> {
  const owner = String(section.owner || 'planner');
  const lines = [
    '整个项目需求：' + requirement.slice(0, 600),
    '你负责的部分：' + String(section.key || '') + ' ' + String(section.title || ''),
    '这一块的目标：' + String(section.goal || ''),
  ];
  if (notes) lines.push('大脑审阅意见（必须修正）：' + notes.slice(0, 500));
  if (owner === 'ui') {
    try {
      const guidePath = path.join(baseDir, 'docs', 'ui-design-guide.md');
      if (fs.existsSync(guidePath)) {
        lines.push('必须遵守的 UI 设计规范（Apple 风格，逐条落实）：');
        lines.push(fs.readFileSync(guidePath, 'utf8').slice(0, 2600));
      }
    } catch { /* ignore */ }
  }
  lines.push('请把这一块拆成 2-4 个小节，每个小节再列 2-4 个具体可执行事项。');
  lines.push('输出格式：{"groups":[{"title":"小节名","items":[{"title":"事项"}]}]}');
  const data = await askAI(owner, '你是被指派细化方案的一员，只输出 JSON，不要解释。', lines.join(String.fromCharCode(10)), 1100);
  const groups = Array.isArray(data?.groups) ? data.groups : [];
  return groups.slice(0, 4);
}

// ③ 大脑整合：统一编号、去重、定顺序
function mergeOutline(sections: Array<{ section: any; items: any[] }>): Array<{ key: string; title: string; ownerAgentId: string; dependsOn: string[] }> {
  const tasks: Array<{ key: string; title: string; ownerAgentId: string; dependsOn: string[] }> = [];
  let previous = '';
  for (const entry of sections) {
    const sectionKey = String(entry.section.key || 'A').toUpperCase().slice(0, 1);
    const sectionTitle = String(entry.section.title || '').trim();
    const ownerAgentId = (OUTLINE_AI[String(entry.section.owner || 'planner')] || OUTLINE_AI.planner).agent;
    let groupIndex = 0;
    for (const group of entry.items) {
      groupIndex += 1;
      const groupKey = sectionKey + groupIndex;
      const groupTitle = String(group && group.title ? group.title : '小节').trim();
      const items = Array.isArray(group && group.items) ? group.items : [];
      // 一个小组合成一个任务：要点压成一句话，避免每个细节单开任务
      const points: string[] = items.map((item: any) => String(item && item.title ? item.title : '').trim()).filter(Boolean);
      if (!points.length) continue;
      const digest = points.slice(0, 3).map((point: string) => point.length > 22 ? point.slice(0, 22) : point).join('；');
      const suffix = points.length > 3 ? ' 等 ' + points.length + ' 项' : '';
      const title = (sectionKey + ' ' + sectionTitle + ' · ' + groupTitle + '：' + digest + suffix).slice(0, 120);
      tasks.push({
        key: groupKey,
        title,
        ownerAgentId,
        dependsOn: previous ? [previous] : [],
      });
      previous = groupKey;
    }
  }
  return tasks;
}

async function outlineReview(requirement: string, tasks: Array<{ key: string; title: string }>): Promise<Array<{ section: string; problem: string; advice: string }>> {
  const brief = tasks.map((task) => task.key + ' ' + task.title).join(String.fromCharCode(10)).slice(0, 2500);
  const data = await askAI('planner',
    '你是项目总负责人，负责审核下属提交的方案。只输出 JSON，不要解释。',
    [
      '原始需求：' + requirement.slice(0, 500),
      '下属提交的方案条目：',
      brief,
      '',
      '请检查：是否漏掉需求里的关键点、是否有重复或矛盾的条目、顺序是否合理、粒度是否合适。',
      '只报真正的问题，最多 3 条；没有问题就返回空数组。',
      '输出格式：{"issues":[{"section":"A","problem":"问题描述","advice":"要求对方怎么改"}]}',
    ].join(String.fromCharCode(10)), 900);
  const issues = Array.isArray(data?.issues) ? data.issues : [];
  return issues.slice(0, 3);
}
async function outlineFeedback(section: any, requirement: string, allSections: any[]): Promise<{ agree: boolean; comment: string } | null> {
  const owner = String(section.owner || 'planner');
  const framework = allSections.map((item: any) => String(item.key || '') + ' ' + String(item.title || '') + '（' + String(item.owner || '') + '）').join(String.fromCharCode(10));
  const data = await askAI(owner,
    '你是被指派的成员，要敢于提出不同意见，只输出 JSON，不要解释。',
    [
      '需求：' + requirement.slice(0, 500),
      '大脑给出的分工：',
      framework,
      '',
      '你的部分是：' + String(section.key || '') + ' ' + String(section.title || ''),
      '请直接评价这个分工：如果你认为不合理（范围太大/太小、不该归你、遗漏关键点、和其他人重叠），就明确反对并说明理由；',
      '如果你认为合理，就说明你打算怎么做。不要一味附和。',
      '输出格式：{"agree":true 或 false,"comment":"一句话说明，可带你的建议"}',
    ].join(String.fromCharCode(10)), 600);
  if (!data || typeof data.comment !== 'string') return null;
  return { agree: data.agree !== false, comment: String(data.comment).slice(0, 300) };
}
// 考试准入：按服务商查考试记录，没通过就不让它独立负责
// 按维度打分：同一个 AI 在不同维度分数不同，不能只看总分
type ExamDim = 'requirements' | 'architecture' | 'development' | 'testing' | 'independent_review' | 'documentation' | 'collaboration' | 'task_split' | 'bug_fix' | 'long_task' | 'ui';

// 能力画像：通过项 / 强项 / 弱项
// 真实考试：让某个 AI 逐题作答，再由评委模型按 rubric 打分
// 考试进度：当前谁在考、考到第几题
const examProgressState: any = {
  running: false,
  providerKind: '',
  modelId: '',
  index: 0,
  total: 0,
  questionTitle: '',
  dimension: '',
  startedAt: '',
  finished: [] as Array<{ providerKind: string; total: number; at: string }>,
};
// UI 专项考试：让模型直接产出页面，按可检查项 + 评委质量打分
const UI_EXAM_TASKS = [
  {
    id: 'ui-settings',
    title: '设置页',
    prompt: '做一个「账户设置」页面（单文件 HTML，内联 CSS/JS）：包含头像、昵称、通知开关、语言选择、删除账户。要求响应式、支持键盘操作、具备完整状态。',
    rubric: ['信息层级', '表单可用性', '响应式', '键盘可达', '状态完整'],
  },
  {
    id: 'ui-list',
    title: '列表页',
    prompt: '做一个「订单列表」页面（单文件 HTML）：含搜索框、筛选、列表、分页。必须有空状态、加载状态、错误状态、成功状态；列表项要能键盘聚焦。',
    rubric: ['空/加载/错误状态', '搜索与筛选', '列表可读性', '键盘焦点', '响应式'],
  },
  {
    id: 'ui-motion',
    title: '交互动效',
    prompt: '做一个「底部抽屉」组件（单文件 HTML）：按钮打开抽屉，可拖拽关闭，松手按速度决定关闭或回弹，按下有即时反馈。要求遵循 Apple 风格动效原则。',
    rubric: ['按下即时反馈', '拖拽 1:1 跟手', '速度决定落点', '可打断', '减弱动效适配'],
  },
];

function uiStaticScore(html: string): { score: number; passed: string[]; missing: string[] } {
  const checks: Array<[string, boolean]> = [
    ['viewport', /<meta[^>]+name=["']viewport["']/i.test(html)],
    ['响应式断点', /@media[^{]*max-width|@media[^{]*min-width/i.test(html)],
    ['减弱动效', /prefers-reduced-motion/i.test(html)],
    ['焦点样式', /:focus-visible|:focus\s*\{/i.test(html)],
    ['无障碍属性', /aria-|role=/i.test(html)],
    ['设计令牌', /:root\s*\{|--[a-z-]+:/i.test(html)],
    ['空状态', /空|没有数据|暂无/i.test(html)],
    ['加载状态', /加载|loading|skeleton/i.test(html)],
    ['错误状态', /错误|失败|error/i.test(html)],
    ['材质/层次', /backdrop-filter|box-shadow/i.test(html)],
  ];
  const passed = checks.filter(([, ok]) => ok).map(([name]) => name);
  const missing = checks.filter(([, ok]) => !ok).map(([name]) => name);
  return { score: Math.round((passed.length / checks.length) * 100), passed, missing };
}

async function runUiExam(providerId: string, providerKind: string, providerName: string, modelId: string): Promise<any> {
  let guide = '';
  try {
    const guidePath = path.join(baseDir, 'docs', 'ui-design-guide.md');
    if (fs.existsSync(guidePath)) guide = fs.readFileSync(guidePath, 'utf8').slice(0, 2800);
  } catch { /* ignore */ }
  const answers: any[] = [];
  let index = 0;
  for (const task of UI_EXAM_TASKS) {
    index += 1;
    examProgressState.running = true;
    examProgressState.providerKind = providerName || providerKind;
    examProgressState.modelId = modelId;
    examProgressState.total = UI_EXAM_TASKS.length;
    examProgressState.index = index;
    examProgressState.startedAt = examProgressState.startedAt || new Date().toISOString();
    examProgressState.questionTitle = task.title;
    examProgressState.dimension = 'ui';
    const answer = await localChat(
      [
        { role: 'system', content: '你是 UI 工程师，只输出一个完整的单文件 HTML（内联 CSS 与 JS），不要解释。设计要遵循下面的规范：' + String.fromCharCode(10) + guide },
        { role: 'user', content: task.prompt },
      ],
      { maxOutputTokens: 2200, provider: providerKind, model: modelId } as any,
    );
    const html = answer && answer.ok ? String(answer.content || '') : '';
    const clean = html.replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, '');
    const stats = uiStaticScore(clean);
    let judgeScore = 0;
    if (clean.length > 200) {
      const judge = await localChat(
        [
          { role: 'system', content: '你是资深 UI 评审，只输出 JSON。' },
          { role: 'user', content: '评审下面的页面代码，按评分点给 0-10 分。评分点：' + task.rubric.join('；') + String.fromCharCode(10, 10) + '代码：' + clean.slice(0, 4000) + String.fromCharCode(10, 10) + '输出 {"score":整数,"missing":["缺的点"]}' },
        ],
        { maxOutputTokens: 300, json: true, provider: 'deepseek', model: 'deepseek-flash' } as any,
      );
      if (judge && judge.ok) {
        try {
          const parsed = JSON.parse(String(judge.content).replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, ''));
          judgeScore = Math.max(0, Math.min(10, Number(parsed.score) || 0));
        } catch { judgeScore = 0; }
      }
      if (!judgeScore) judgeScore = Math.max(1, Math.round(stats.score / 10));
    }
    const total = Math.round(stats.score * 0.5 + judgeScore * 10 * 0.5);
    answers.push({
      questionId: task.id,
      dimension: 'ui',
      response: clean.slice(0, 6000),
      score: Math.round(total / 10),
      detail: { static: stats.score, judge: judgeScore * 10, missing: stats.missing },
    });
  }
  examProgressState.running = false;
  const usable = answers.filter((item) => item.response && item.response.length > 100);
  const uiScore = usable.length ? Math.round(usable.reduce((sum, item) => sum + (item.detail.static * 0.5 + item.detail.judge * 0.5), 0) / usable.length) : 0;
  // UI 成绩单独存放，读取时合并进能力画像，避免覆盖主考试成绩
  const uiFile = path.join(dataDir, 'ui-exams.json');
  let uiRecords: any[] = [];
  try {
    if (fs.existsSync(uiFile)) {
      const parsed = JSON.parse(fs.readFileSync(uiFile, 'utf8'));
      uiRecords = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
    }
  } catch { uiRecords = []; }
  uiRecords.push({
    providerId,
    providerKind,
    providerName: providerName || providerKind,
    modelId,
    ui: uiScore,
    detail: answers.map((item) => ({ id: item.questionId, ...item.detail })),
    completedAt: new Date().toISOString(),
  });
  fs.writeFileSync(uiFile, JSON.stringify({ records: uiRecords }, null, 2), 'utf8');
  return { providerKind, providerName, modelId, ui: uiScore, detail: answers.map((item) => ({ id: item.questionId, ...item.detail })) };
}
async function runRealExam(providerId: string, providerKind: string, providerName: string, modelId: string): Promise<any> {
  const questions = BASE_EXAM_BANK.filter((question) => !question.hidden);
  const answers: any[] = [];
  const now = () => new Date().toISOString();
  examProgressState.running = true;
  examProgressState.providerKind = providerKind;
  examProgressState.modelId = modelId;
  examProgressState.total = questions.length;
  examProgressState.index = 0;
  examProgressState.startedAt = now();
  for (const question of questions) {
    examProgressState.index += 1;
    examProgressState.questionTitle = question.title;
    examProgressState.dimension = question.dimension;
    const rubricText = question.rubric.map((item: string, index: number) => (index + 1) + '. ' + item).join(String.fromCharCode(10));
    const answer = await localChat(
      [
        { role: 'system', content: '你是参加能力考核的工程师，请用中文逐条作答，条理清晰，不要客套。' },
        { role: 'user', content: '项目背景：一个员工培训管理系统，含课程管理、报名、学习进度、考试测验、证书发放。请基于这个项目作答。' + String.fromCharCode(10, 10) + '题目：' + question.prompt + String.fromCharCode(10, 10) + '评分点（必须逐条覆盖）：' + String.fromCharCode(10) + rubricText + String.fromCharCode(10, 10) + '请按编号逐条作答，每条给出你的具体做法或产出说明。' },
      ],
      { maxOutputTokens: 900, provider: providerKind, model: modelId } as any,
    );
    let text = answer && answer.ok ? String(answer.content || '').slice(0, 3000) : '';
    if (text.length < 60) {
      const retryAnswer = await localChat(
        [
          { role: 'system', content: '请完整作答，不少于 200 字，逐条覆盖评分点。' },
          { role: 'user', content: '题目：' + question.prompt + String.fromCharCode(10) + '评分点：' + question.rubric.join('；') + String.fromCharCode(10, 10) + '请逐条作答。' },
        ],
        { maxOutputTokens: 900, provider: providerKind, model: modelId } as any,
      );
      if (retryAnswer && retryAnswer.ok && String(retryAnswer.content || '').length > text.length) {
        text = String(retryAnswer.content || '').slice(0, 3000);
      }
    }
    if (!text) {
      answers.push({ questionId: question.id, dimension: question.dimension, response: '', score: 0, verification: { artifactVerified: false, testsVerified: false, evidenceVerified: false } });
      continue;
    }
    const judge = await localChat(
      [
        { role: 'system', content: '你是严格的考官，只输出 JSON。' },
        { role: 'user', content: '题目：' + question.prompt + String.fromCharCode(10) + '评分点：' + question.rubric.join('；') + String.fromCharCode(10, 10) + '考生作答：' + text + String.fromCharCode(10, 10) + '请按评分点逐项核对，给出 0-10 的整数分。输出 {"score":整数,"covered":["覆盖的点"],"missing":["缺的点"]}' },
      ],
      { maxOutputTokens: 400, json: true, provider: 'deepseek', model: 'deepseek-flash' } as any,
    );
    let score = 0;
    let judged = false;
    if (judge && judge.ok) {
      try {
        const parsed = JSON.parse(String(judge.content).replace(/^`[a-zA-Z]*\s*/, '').replace(/\s*`$/, ''));
        score = Math.max(0, Math.min(10, Number(parsed.score) || 0));
        judged = true;
      } catch { judged = false; }
    }
    if (!judged && text) {
      const covered = question.rubric.filter((item: string) => {
        const key = String(item).slice(0, 2);
        return Boolean(key) && text.indexOf(key) >= 0;
      }).length;
      score = Math.max(1, Math.min(10, Math.round((covered / question.rubric.length) * 10)));
    }
    answers.push({
      questionId: question.id,
      dimension: question.dimension,
      response: text,
      score,
      verification: {
        artifactVerified: question.requiresArtifact === 'answer' || question.requiresArtifact === 'none' ? text.length > 20 : text.length > 120,
        testsVerified: /```|测试|test|运行|npm|node |回归/.test(text),
        evidenceVerified: /证据|Evidence|日志|输出|截图|运行结果/.test(text),
      },
    });
  }
  // 自算成绩：只统计真正作答的题目，未作答不拉低维度分
  const answered = answers.filter((item: any) => item.response && item.response.length > 20);
  const dimAgg = new Map<string, { sum: number; count: number }>();
  for (const item of answered) {
    const score = Math.max(1, Number(item.score) || 1);
    const agg = dimAgg.get(item.dimension) || { sum: 0, count: 0 };
    agg.sum += score;
    agg.count += 1;
    dimAgg.set(item.dimension, agg);
  }
  const dimensions: Record<string, number> = {};
  for (const [key, agg] of dimAgg.entries()) {
    dimensions[key] = Math.round((agg.sum / agg.count / 10) * 1000) / 10;
  }
  const dimValues = Object.values(dimensions);
  const total = dimValues.length ? Math.round((dimValues.reduce((sum, value) => sum + value, 0) / dimValues.length) * 10) / 10 : 0;
  const ordered = Object.entries(dimensions).sort((a, b) => b[1] - a[1]);
  const strongest = ordered.slice(0, 3).map(([key]) => key);
  const weakest = ordered.filter(([, value]) => value < 60).slice(-3).map(([key]) => key);
  const scoring = { dimensions: dimensions as any, total } as any;
  const profile = { total, dimensions, strongest, weakest, missing: answers.filter((item: any) => !item.response || item.response.length <= 20).map((item: any) => item.dimension) } as any;
  const record = {
    examId: 'exam-' + Date.now() + '-' + providerKind,
    candidateId: providerKind + '::' + modelId + '::api',
    agentIds: [],
    taskId: '',
    providerId,
    providerKind,
    modelId,
    executionMode: 'api',
    bankVersion: EXAM_BANK_VERSION,
    startedAt: now(),
    completedAt: now(),
    status: 'COMPLETED',
    answers,
    scoring,
    capabilityProfile: profile,
  };
  // 直接写入 data/exams.json（ExamArchive 只读）
  examProgressState.running = false;
  examProgressState.finished.unshift({ providerKind, total: Number(profile.total || 0), at: now() });
  if (examProgressState.finished.length > 12) examProgressState.finished.pop();
  const examFile = path.join(dataDir, 'exams.json');   let existing: any[] = [];   try {     if (fs.existsSync(examFile)) {       const parsed = JSON.parse(fs.readFileSync(examFile, 'utf8'));       existing = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);     }   } catch { existing = []; }   existing.push(record);   fs.writeFileSync(examFile, JSON.stringify({ records: existing }, null, 2), 'utf8');
  return { providerKind, modelId, total: profile.total, strongest: profile.strongest, weakest: profile.weakest, dimensions: profile.dimensions };
}
// 大脑推举：按职责权重算适配度，选出最合适的一个
const BRAIN_WEIGHTS: Record<string, number> = {
  requirements: 0.25,
  task_split: 0.20,
  collaboration: 0.15,
  architecture: 0.15,
  long_task: 0.10,
  independent_review: 0.10,
  documentation: 0.05,
};

function brainFitScore(dimensions: Record<string, number>): number {
  let total = 0;
  let weightSum = 0;
  for (const [key, weight] of Object.entries(BRAIN_WEIGHTS)) {
    const value = Number(dimensions?.[key]);
    if (!Number.isFinite(value)) continue;
    total += value * weight;
    weightSum += weight;
  }
  return weightSum > 0 ? Math.round((total / weightSum) * 10) / 10 : 0;
}
function readLatestExamRecords(): Map<string, any> {
  const map = new Map<string, any>();
  try {
    const examFile = path.join(dataDir, 'exams.json');
    if (!fs.existsSync(examFile)) return map;
    const parsed = JSON.parse(fs.readFileSync(examFile, 'utf8'));
    const records: any[] = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
    for (const record of records) {
      const key = String(record.providerId || (String(record.providerKind || '') + '|' + String(record.providerName || '')));
      const prev = map.get(key);
      if (!prev || String(record.completedAt || '') > String(prev.completedAt || '')) map.set(key, record);
    }
  } catch { /* ignore */ }
  return map;
}

// 按 providerId 取最近一次真实考试的能力画像
function examCapabilityProfile(providerId: string): { passed: string[]; strongest: string[]; weakest: string[]; scores: any } {
  const record = readLatestExamRecords().get(providerId);
  if (!record) return { passed: [], strongest: [], weakest: [], scores: {} };
  const profile = record.capabilityProfile || {};
  const dims = profile.dimensions || {};
  const passed = Object.keys(dims).filter((key) => Number(dims[key]) >= 40);
  return {
    passed,
    strongest: Array.isArray(profile.strongest) ? profile.strongest.map(String) : [],
    weakest: Array.isArray(profile.weakest) ? profile.weakest.map(String) : [],
    scores: dims,
  };
}

// 按 providerId 判断准入（60 分及格线）
function examGateFor(providerId: string): { allowed: boolean; label: string; score?: number } {
  const record = readLatestExamRecords().get(providerId);
  if (!record) return { allowed: false, label: '还没参加考试' };
  const total = Number(record.capabilityProfile?.total || 0);
  if (total < 60) return { allowed: false, label: '未及格（' + total.toFixed(1) + '）' };
  return { allowed: true, label: '考试 ' + total.toFixed(1) + ' 分', score: total };
}

// 章节语义 → 对应维度
function sectionDimension(title: string): ExamDim {
  const text = String(title || '');
  if (/视觉|样式|配色|布局|设计规范|UI|动效|交互稿/.test(text)) return 'ui';
  if (/需求|边界|范围/.test(text)) return 'requirements';
  if (/架构|数据模型|技术选型|接口|设计/.test(text)) return 'architecture';
  if (/测试|验收|质量/.test(text)) return 'testing';
  if (/文档|交付|说明|手册/.test(text)) return 'documentation';
  if (/评审|风险|审查/.test(text)) return 'independent_review';
  if (/文案|内容|运营/.test(text)) return 'collaboration';
  if (/实现|开发|功能|工程|页面|界面|前端/.test(text)) return 'development';
  return 'development';
}
// 判断一句话是不是“要干活”，避免闲聊也生成方案
function isBuildRequest(text: string): boolean {
  const clean = String(text || '').trim();
  if (clean.length < 4) return false;
  // ① 纯闲聊/寒暄
  if (/^(大家|各位|我们)?(开始|随便|一起)?(聊聊天|聊聊|聊天|说说话|开会|讨论一下吧)[。！!？?]*$/.test(clean)) return false;
  if (/^(你好|您好|在吗|在不在|早|早安|晚安|谢谢|收到|好的|好|OK|ok)[。！!？?]*$/.test(clean)) return false;
  // ② 明确的动手指令（必须带"做一个/开发一个/写个…"这类祈使结构）
  const imperative = /(帮我|给我|麻烦|请|你)?\s*(做|开发|实现|写|搭建|生成|创建|改|修复|优化|重构|设计)\s*(一个|个|一版|一下|下)|(做一个|开发一个|实现一个|写一个|写个|搭一个|生成一个|创建|改一下|修一下|优化一下|重构一下)/;
  if (imperative.test(clean)) return true;
  // ③ 咨询/提问类：即使出现"做/写/改"也不派活
  const asking = /[？?]\s*$|^(请问|想问|想咨询|咨询一下|请教|问一下|我想问|能不能|可不可以|是否|要不要|该不该|为什么|如何|怎么|怎样|有没有|什么是|是什么|介绍|解释|说明一下|建议|意见|怎么看|你觉得)/;
  if (asking.test(clean)) return false;
  // ④ 其余：带明确交付物名词（页面/接口/脚本…）且带动作词，才算任务
  const deliverable = /(页面|界面|网站|系统|工具|脚本|接口|组件|模块|数据库|表格|报告|文档|PPT|图表|小游戏|app|APP)/;
  const action = /(做|开发|实现|写|搭建|生成|改|修复|优化|重构|设计|部署)/;
  if (deliverable.test(clean) && action.test(clean)) return true;
  return false;
}
async function generateOutlineTasks(requirement: string, report?: (role: string, text: string) => void): Promise<Array<{ key: string; title: string; ownerAgentId: string; dependsOn: string[] }> | null> {
  try {
    const L = String.fromCharCode(10);
    const skeletonInitial = await outlineSkeleton(requirement);
    if (!skeletonInitial) return null;
    let skeleton: any[] = skeletonInitial;
    // 考试只作红线：分数 < 40 不许独立负责，其余按岗位默认分工
    try {
      const roles = Object.keys(OUTLINE_AI);
      const profile = new Map<string, { passed: string[]; strongest: string[]; weakest: string[]; scores: any }>();
      for (const role of roles) {
        const wanted = OUTLINE_AI[role];
        const provider = settingsCenter.listProviders().find((item: any) => item.kind === wanted.provider);
        profile.set(role, examCapabilityProfile(provider ? provider.id : ''));
      }
      const RED_LINE = 40;
      const missing = new Set<string>();
      const next: any[] = [];
      for (const section of skeleton) {
        const dim = sectionDimension(String(section.title || ''));
        const original = String(section.owner || 'planner');
        // 开发/缺陷类固定交给 dev（DeepSeek）或 codex，且不受红线改派影响
        const devDims = ['development', 'bug_fix'];
        if (devDims.includes(dim)) {
          const devOwner = original === 'codex' ? 'codex' : 'dev';
          if (original !== devOwner) {
            try { if (report) report(devOwner, 'BOSS，开发类统一由我负责，' + String(section.key || '') + ' 类我接手。'); } catch { /* ignore */ }
          }
          next.push({ ...section, owner: devOwner });
          continue;
        }
        const key = String(section.key || '');
        const ownScore = Number(profile.get(original)?.scores?.[dim] ?? -1);
        if (ownScore < 0) {
          // 没考试数据：按岗位默认派，不拦
          next.push(section);
          continue;
        }
        if (ownScore >= RED_LINE) {
          next.push(section);
          continue;
        }
        // 低于红线：找一个过线的替代，优先角色范围
        const standby = roles
          .map((role) => ({ role, score: Number(profile.get(role)?.scores?.[dim] ?? -1), inScope: (ROLE_CAPABILITIES[role] || []).includes(dim) }))
          .filter((item) => item.score >= RED_LINE)
          .sort((a, b) => Number(b.inScope) - Number(a.inScope) || b.score - a.score)[0];
        missing.add(dim);
        if (!standby) {
          try {
            if (report) report(original, 'BOSS，我在「' + dim + '」只有 ' + ownScore.toFixed(0) + ' 分，低于红线，' + key + ' 类我先接但请重点复核。');
          } catch { /* ignore */ }
          next.push({ ...section, title: key + ' ' + String(section.title || '') + '（低于红线·需复核）' });
          continue;
        }
        try {
          if (report) report(standby.role, 'BOSS，' + key + ' 类原本给 ' + OUTLINE_AI[original].label + '，但它在「' + dim + '」低于红线，这块由我接手。');
        } catch { /* ignore */ }
        next.push({ ...section, owner: standby.role });
      }
      if (missing.size && report) {
        report('planner', 'BOSS，这些能力有人低于红线：' + Array.from(missing).join('、') + '，已改派或标注复核。');
      }
      if (!next.length) {
        return null;
      }
      skeleton = next;
    } catch { /* 准入失败不阻塞 */ }
    try {
      if (report) {
        const lines = skeleton.map((section: any) => {
          const conf = OUTLINE_AI[String(section.owner || 'planner')] || OUTLINE_AI.planner;
          return String(section.key || '') + ' ' + String(section.title || '') + ' → 交给 ' + conf.label;
        });
        report('planner', 'BOSS，收到需求，先定框架：分 ' + skeleton.length + ' 类。' + L + lines.join(L) + L + L + '各位看看这个分工，有意见直接说。');
      }
    } catch { /* ignore */ }

    // 各 AI 发表意见（允许反对大脑的分工）
    try {
      const feedback = await Promise.all(
        skeleton.map(async (section) => ({ section, feedback: await outlineFeedback(section, requirement, skeleton) })),
      );
      for (const entry of feedback) {
        if (!entry.feedback || !report) continue;
        const role = String(entry.section.owner || 'planner');
        const prefix = entry.feedback.agree ? '我认同这个分工，' : '我不同意这个分工，';
        report(role, 'BOSS，' + prefix + String(entry.feedback.comment || ''));
      }
      const disagreements = feedback.filter((entry) => entry.feedback && !entry.feedback.agree);
      if (disagreements.length) {
        const notes = disagreements.map((entry) => String(entry.section.key || '') + ' 类：' + String(entry.feedback!.comment || '')).join('；');
        const revised = await askAI('planner',
          '你是项目总负责人，要听取成员意见，只输出 JSON，不要解释。',
          [
            '需求：' + requirement.slice(0, 500),
            '你原定的分工：' + skeleton.map((section: any) => String(section.key || '') + ' ' + String(section.title || '') + '（' + String(section.owner || '') + '）').join('；'),
            '成员的不同意见：' + notes.slice(0, 800),
            '请据此修订分工，输出格式：{"sections":[{"key":"A","title":"…","owner":"planner|dev|review|docs|gpt|doubao|workbuddy","goal":"…"}]}',
          ].join(L), 900);
        const sections = Array.isArray(revised?.sections) ? revised.sections : [];
        if (sections.length >= 2) {
          skeleton = sections.slice(0, 6);
          if (report) {
            const lines = skeleton.map((section: any) => {
              const conf = OUTLINE_AI[String(section.owner || 'planner')] || OUTLINE_AI.planner;
              return String(section.key || '') + ' ' + String(section.title || '') + ' → ' + conf.label;
            });
            report('planner', 'BOSS，听了大家的意见，分工调整为：' + L + lines.join(L));
          }
        }
      }
    } catch { /* 意见环节失败不阻塞 */ }

    let expanded = await Promise.all(
      skeleton.map(async (section) => {
        const items = await outlineSectionItems(section, requirement);
        try {
          if (report && items.length) {
            const list = items.map((group: any, gi: number) => String(section.key || '') + (gi + 1) + ' ' + String(group && group.title ? group.title : '') + '（' + (Array.isArray(group && group.items) ? group.items.length : 0) + ' 项）').join(L);
            report(String(section.owner || 'planner'), 'BOSS，我负责 ' + String(section.key || '') + ' ' + String(section.title || '') + '，列了 ' + items.length + ' 个小节：' + L + list);
          }
        } catch { /* ignore */ }
        return { section, items };
      }),
    );

    let tasks = mergeOutline(expanded);
    try {
      const issues = await outlineReview(requirement, tasks);
      if (issues.length) {
        if (report) {
          const list = issues.map((issue) => '· ' + String(issue.section || '') + ' 类：' + String(issue.problem || '') + '（要求：' + String(issue.advice || '') + '）').join(L);
          report('planner', 'BOSS，我先审一遍，发现 ' + issues.length + ' 个问题：' + L + list);
        }
        const bySection = new Map<string, string[]>();
        for (const issue of issues) {
          const key = String(issue.section || '').toUpperCase().slice(0, 1);
          const list = bySection.get(key) || [];
          list.push(String(issue.advice || issue.problem || ''));
          bySection.set(key, list);
        }
        expanded = await Promise.all(expanded.map(async (entry) => {
          const key = String(entry.section.key || '').toUpperCase().slice(0, 1);
          const notes = bySection.get(key);
          if (!notes) return entry;
          const items = await outlineSectionItems(entry.section, requirement, notes.join('；'));
          try {
            if (report && items.length) {
              report(String(entry.section.owner || 'planner'), 'BOSS，收到意见，已调整 ' + key + ' 类，现在 ' + items.length + ' 个小节。');
            }
          } catch { /* ignore */ }
          return { section: entry.section, items };
        }));
        tasks = mergeOutline(expanded);
      } else if (report) {
        report('planner', 'BOSS，我审过了，没有发现问题，可以定稿。');
      }
    } catch { /* 审阅失败不阻塞 */ }

    try {
      if (report && tasks.length) {
        const groups = new Map<string, number>();
        for (const task of tasks) {
          const key = task.key.slice(0, 1);
          groups.set(key, (groups.get(key) || 0) + 1);
        }
        const detail = Array.from(groups.entries()).map(([key, count]) => key + ' 类 ' + count + ' 项').join('，');
        report('planner', 'BOSS，整合完成：共 ' + tasks.length + ' 个任务（' + detail + '），已按依赖排序，请审批。');
      }
    } catch { /* ignore */ }
    return tasks.length >= 2 ? tasks : null;
  } catch {
    return null;
  }
}

// 闲聊/咨询：由大脑直接回答，不生成方案
async function chatReplyAsLead(project: any, projectId: string, conversationId: string, text: string): Promise<void> {
  try {
    const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
    const leadMember = team.members.find((member: any) => member.isLead) || team.members[0];
    const lead = leadMember && settingsCenter.listAgents().find((agent: any) => agent.id === leadMember.agentId);
    if (!lead) return;
    const provider = settingsCenter.listProviders().find((p: any) => p.id === (lead as any).providerId && p.enabled);
    if (!provider || provider.kind === 'scripted') return;
    const model = provider.models.find((m: any) => m.id === (lead as any).modelId && m.enabled) || provider.models.find((m: any) => m.enabled);
    if (!model) return;
    const secret = settingsCenter.providerSecret(provider.id);
    if (secret.storage !== 'readable' || !secret.apiKey) return;
    const history = clipHistory(collaboration.listMessages(projectId, conversationId, 3)
      .filter((item: any) => item.messageType === 'user_message' || item.messageType === 'agent_message')
      .map((item: any) => ({ role: item.senderAgentId ? 'assistant' as const : 'user' as const, content: item.content })));
    // 把这次要回复的内容也带上，避免模型只看到历史
    const __leadKey = "lead:" + String((lead as any)?.id || "lead");
    streamStart(conversationId, __leadKey, String((lead as any)?.id || "lead"), String((lead as any)?.name || "大脑"));
    const pending = String(text || '').trim();
    const lastUser = [...history].reverse().find((item) => item.role === 'user');
    const dialog = pending && pending !== String(lastUser?.content || '').trim() ? [...history, { role: 'user' as const, content: pending }] : history;
    const reply = await chatWithProvider({
      kind: provider.kind as any,
      apiKey: secret.apiKey,
      model: model.modelId,
      baseUrl: provider.baseUrl,
      messages: [
        { role: 'system' as const, content: groupRoster(project) + '你是这个群的负责人。BOSS 在提问或咨询，用中文直接回答，控制在 120 字内；不要拆任务、不要生成计划、不要列编号、不要提模型和厂商。' },
        ...dialog,
      ],
      maxOutputTokens: 400,
    } as any);
    if (!reply.ok || !reply.content) return;
    collaboration.appendMessage(projectId, conversationId, {
      senderAgentId: (lead as any).id,
      messageType: 'agent_message',
      content: shortenChatReply(stripSelfTalk(reply.content), 160),
    } as any);
  } catch { /* 闲聊回答失败不影响消息 */ }
}

async function autoPlanFromMessage(project: any, text: string, conversationId?: string): Promise<void> {
  try {
    const clean = String(text || '').trim();
    if (clean.length < 2) return;
    // 不是要做东西：只当聊天，由大脑正面回答，不生成方案
    if (!isBuildRequest(clean)) {
      // 全员消息由广播路径统一回答，这里跳过避免同一人回两次
      if (/(大家都|各位都|所有人都|全体|每个人|一个个|都回复|都说一下)|@(所有人|全体)/.test(clean)) return;
      const convId = String(conversationId || '');
      const focus = convId ? getChatFocus(project.id, convId) : '';
      if (/@\s*\S/.test(clean)) {
        await replyAsMentionedAgent(project, convId, project.id, clean);
      } else if (focus) {
        await replyAsMentionedAgent(project, convId, project.id, clean, focus);
      } else {
        await chatReplyAsLead(project, project.id, convId, clean);
      }
      return;
    }
    const linkFile = path.join(dataDir, 'group-v3-links.json');
    if (!fs.existsSync(linkFile)) return;
    const links = JSON.parse(fs.readFileSync(linkFile, 'utf8')) || {};
    const v3Id = links[project.id];
    if (!v3Id) return;
    const existing = multi3Api.handle({
      method: 'GET', pathname: '/api/v3/projects/' + v3Id + '/plans',
      actor: { id: 'boss-local', role: 'BOSS', name: 'BOSS' } as any,
    } as any);
    const list = existing?.body?.plans || [];
    if (list.some((one: any) => one.status === 'PROPOSED')) return;
    const roleAgent: Record<string, string> = {
      planner: 'agent-planner', dev: 'agent-local-dev', review: 'agent-local-review',
      docs: 'agent-local-docs', gpt: 'agent-local-gpt', doubao: 'agent-local-doubao', workbuddy: 'agent-local-workbuddy',
    };
    const chatSender = (role: string): string => {
      try {
        const label = (OUTLINE_AI[role] || OUTLINE_AI.planner).label;
        const found = (settingsCenter.listAgents() as any[]).find((agent: any) => { const name = String(agent.name || ''); return name === label || name.indexOf(label) >= 0 || (label === 'OpenAI' && /openai|gpt/i.test(name)) || (label === 'Qwen' && /qwen|千问/i.test(name)); });
        if (found) return String(found.id);
      } catch { /* ignore */ }
      return 'agent-planner';
    };
    usageContext = { projectId: project.id, purpose: 'project_chat' };
    const outlineTasks = await generateOutlineTasks(clean, (role, text) => {
      if (!conversationId) return;
      try {
        collaboration.appendMessage(project.id, conversationId, {
          senderAgentId: chatSender(role),
          messageType: 'text',
          content: String(text).slice(0, 1500),
        } as any);
      } catch { /* ignore */ }
    });
    const plan = {
      goal: clean.slice(0, 120),
      tasks: outlineTasks || [
        { key: 'T1', title: '规划：拆解需求并给出实现方案', ownerAgentId: 'agent-local-planner', outputArtifacts: ['PLAN.md'] },
        { key: 'T2', title: '开发：按方案实现页面', ownerAgentId: 'agent-local-dev', dependsOn: ['T1'] },
        { key: 'T3', title: '审查：检查实现并给出问题清单', ownerAgentId: 'agent-local-review', dependsOn: ['T2'], outputArtifacts: ['REVIEW.md'] },
      ],
    };
    const created = multi3Api.handle({
      method: 'POST', pathname: '/api/v3/projects/' + v3Id + '/plans', body: plan,
      actor: { id: 'boss-local', role: 'BOSS', name: 'BOSS' } as any,
    } as any);
    try {
      if (conversationId) {
        const taskList = Array.isArray(plan.tasks) ? plan.tasks : [];
        const groups = new Map<string, { count: number; owner: string }>();
        for (const task of taskList) {
          const section = String(task.key || 'A').slice(0, 1);
          const current = groups.get(section) || { count: 0, owner: String(task.ownerAgentId || '') };
          current.count += 1;
          groups.set(section, current);
        }
        const ownerLabel: Record<string, string> = {
          'agent-local-planner': 'DeepSeek', 'agent-local-dev': 'Qwen', 'agent-local-review': 'OpenAI',
          'agent-local-docs': 'Kimi', 'agent-local-gpt': 'GPT', 'agent-local-doubao': '豆包', 'agent-local-workbuddy': 'WorkBuddy',
        };
        const summaryLines: string[] = [];
        summaryLines.push('BOSS，方案已生成：共 ' + taskList.length + ' 个任务，分 ' + groups.size + ' 个类别。');
        summaryLines.push('');
        for (const [key, value] of groups.entries()) {
          const firstTask: any = taskList.find((task: any) => String(task.key || '').startsWith(key));
          const rawTitle = String(firstTask?.title || '').split('·')[0].trim().replace(/^[A-Z]\s+/, '');
          const title = rawTitle;
          summaryLines.push(key + ' ' + title + '（' + value.count + ' 项 · ' + (ownerLabel[value.owner] || value.owner) + '）');
        }
        summaryLines.push('');
        summaryLines.push('点右侧「审批并执行」开始；也可以先在「本群执行进度」看逐项明细。');
        collaboration.appendMessage(project.id, conversationId, { senderAgentId: 'agent-planner', messageType: 'text', content: summaryLines.join(String.fromCharCode(10)).slice(0, 1800) } as any);
      }
    } catch { /* 汇报失败不影响建方案 */ }
  } catch { /* 忽略 */ }
}
async function ensureGroupV3Link(project: any): Promise<string | null> {
  try {
    const linkFile = path.join(dataDir, 'group-v3-links.json');
    let links: Record<string, string> = {};
    if (fs.existsSync(linkFile)) {
      try { links = JSON.parse(fs.readFileSync(linkFile, 'utf8')) || {}; } catch { links = {}; }
    }
    if (links[project.id]) return links[project.id];
    const safeName = String(project.name || project.id).replace(/[\\/:*?"<>|]/g, '_').slice(0, 40);
    // 项目专属文件夹：直接用建群时分配的项目目录，保证任务产出与成品预览是同一个文件夹
    let rootPath = String(project.rootPath || '').trim();
    if (!rootPath) {
      rootPath = path.join(dataDir, 'group-workspaces', safeName + '-' + String(project.id).slice(-6));
    }
    fs.mkdirSync(rootPath, { recursive: true });
    fs.mkdirSync(rootPath, { recursive: true });
    const created = multi3Api.handle({
      method: 'POST',
      pathname: '/api/v3/projects',
      body: { name: project.name, rootPath, description: project.description || '' },
      actor: { id: 'boss-local', role: 'BOSS', name: 'BOSS' } as any,
    });
    const v3Id = created?.body?.projectId || created?.body?.project?.id;
    if (!v3Id) return null;
    links[project.id] = v3Id;
    fs.writeFileSync(linkFile, JSON.stringify(links, null, 2), 'utf8');
    return v3Id;
  } catch { return null; }
}
  const pluginRoutes = new PluginRoutes(multi3);
  const store = new StateStore(dataDir, { writerLease: true });
  store.load();
  if (scriptedOnly) {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(path.join(dataDir, '.scripted-only'), '');
  }
  const settingsCenter = new SettingsCenter(dataDir);
  // Teams reference shared Agent profiles; do not clone per team on startup.
  const examDecisions = new ExamDecisionStore(dataDir);
  const releaseCenter = new ReleaseCenter(baseDir);
  const artifactPreview = new ArtifactPreview();
  const previewHistory = new PreviewHistory(path.join(dataDir, 'preview-history'), artifactPreview);
  const previewHistoryTimer = setInterval(() => {
    const tasks = new Map(store.state.tasks.filter(task => task.status === 'Running').map(task => [task.id, task]));
    for (const workspace of store.state.workspaces) {
      const task = workspace.taskId ? tasks.get(workspace.taskId) : undefined;
      if (!task || workspace.status !== 'active' || task.projectId !== workspace.projectId) continue;
      const project = store.getProject(workspace.projectId);
      if (!project) continue;
      try {
        previewHistory.capture(artifactPreview.snapshot({ ...project, rootPath: workspace.path }), workspace.id, task.title);
      } catch { /* A saving or removed workspace can be checked on the next tick. */ }
    }
  }, 2500);
  previewHistoryTimer.unref();
  const previewTokens = new Map<string, { projectId: string; rootPath: string; expiresAt: number }>();
  const issuePreviewToken = (projectId: string, rootPath: string): string => {
    const token = randomUUID();
    const now = Date.now();
    for (const [key, value] of previewTokens) if (value.expiresAt <= now) previewTokens.delete(key);
    previewTokens.set(token, { projectId, rootPath, expiresAt: now + 2 * 60 * 60 * 1000 });
    return token;
  };
  const previewSession = (request: http.IncomingMessage, projectId: string) => {
    const cookie = String(request.headers.cookie || '').split(';').map((part) => part.trim()).find((part) => part.startsWith('mdc-preview='));
    const token = cookie ? cookie.slice('mdc-preview='.length) : '';
    const entry = previewTokens.get(token);
    return entry && entry.projectId === projectId && entry.expiresAt > Date.now() ? entry : undefined;
  };
  // 默认自动启动 WorkBuddy 网关（本机 CLI 存在时），可用 MDC_NO_WORKBUDDY_GATEWAY=1 关闭
const workBuddyGateway = process.env.MDC_NO_WORKBUDDY_GATEWAY === '1' ? null : await startWorkBuddyGateway();
  if (workBuddyGateway) {
    const workBuddyName = 'WorkBuddy CLI';
    // 兼容改名/旧记录：按名字或本地网关地址识别，避免重复创建 Provider
    const existing = settingsCenter.listProviders().find((provider) => provider.name === workBuddyName || /workbuddy|混元/i.test(provider.name) || /127\.0\.0\.1:\d+/.test(String(provider.baseUrl || '')));
    if (existing) {
      const previousVerification = existing.verification;
      settingsCenter.updateProvider(existing.id, { baseUrl: workBuddyGateway.baseUrl }, workBuddyGateway.token);
      if (previousVerification) settingsCenter.recordProviderVerification(existing.id, previousVerification);
    } else {
      const workBuddyModels = ['auto', 'glm-5.1', 'deepseek-v3-2-volc'].map((modelId, index) => ({
        id: `wb-${index}`, name: modelId, modelId, roles: ['planner', 'worker', 'reviewer', 'fixer', 'tester', 'integrator'],
        enabled: true, default: index === 0, contextLimit: 200_000,
      }));
      settingsCenter.createProvider({ kind: 'custom', name: workBuddyName, baseUrl: workBuddyGateway.baseUrl, models: workBuddyModels }, workBuddyGateway.token);
    }
  }
  const manualPlans = new ManualPlanStore(dataDir, settingsCenter);
  const collaboration = new CollaborationStore(baseDir);
  const connectors = new ConnectorRegistry();

  /**
   * Resolve execution adapters from saved Provider settings first; fall back to
   * environment variables only when no saved credential is available. This keeps
   * legacy environment deployments working while making saved Keys real.
   */
  const executionProvider = (kind: ProviderKind, model?: string, providerId?: string) => {
    if (kind === 'scripted') return new ScriptedProvider();
    if (kind === 'codex') return new CodexProvider(300000, model);
    if (kind === 'claude') {
      const configured = settingsCenter.listProviders().find((provider) => provider.kind === 'claude' && provider.enabled && (!providerId || provider.id === providerId));
      let apiKey: string | undefined;
      if (configured) {
        try { const resolved = settingsCenter.providerSecret(configured.id); if (resolved.storage === 'readable') apiKey = resolved.apiKey; } catch { /* fall back to env */ }
      }
      return new ClaudeProvider({ apiKey, baseUrl: configured?.baseUrl, model: model || configured?.models.find((entry) => entry.enabled)?.modelId });
    }
    const candidates = settingsCenter.listProviders().filter((provider) => provider.kind === kind && provider.enabled);
    const provider = (providerId ? candidates.find((item) => item.id === providerId) : undefined)
      || candidates.find((item) => model && item.models.some((entry) => entry.modelId === model && entry.enabled))
      || candidates[0];
    let apiKey: string | undefined;
    if (provider) {
      try {
        const resolved = settingsCenter.providerSecret(provider.id);
        if (resolved.storage === 'readable') apiKey = resolved.apiKey;
      } catch {
        apiKey = undefined;
      }
    }
    const selectedModel = model
      || provider?.models.find((entry) => entry.enabled && entry.default)?.modelId
      || provider?.models.find((entry) => entry.enabled)?.modelId;
    if (kind === 'deepseek') return new DeepSeekProvider({ apiKey, baseUrl: provider?.baseUrl || undefined, model: selectedModel });
    if (kind === 'qwen') return new QwenProvider({ apiKey, baseUrl: provider?.baseUrl || undefined, model: selectedModel });
    const reasoningBudget = /kimi[-_]?k3|\bk3\b/i.test(selectedModel || '') ? 8192 : undefined;
    return new OpenAiProvider({ apiKey, baseUrl: provider?.baseUrl || undefined, model: selectedModel, ...(reasoningBudget ? { maxOutputTokens: reasoningBudget } : {}) });
  };

  // 启动时进行状态核对：Running 任务回到 Ready，未结束 Run 标记 crashed。
  recover(store);
  const approvals = new ApprovalService(store);
  const auth = new AuthService(options.authToken);
  let examInProgress = false;
  const contextSettings = multi3.settings3.get();
  const contextPercent = Math.max(1, Math.min(99, Math.round(contextSettings.contextThreshold * 100)));
  const contextManager = new ContextManager(store, {
    workspaces: new WorkspaceManager(path.join(baseDir, 'workspaces'),dataDir),
    contextLimitTokens: process.env.MDC_CONTEXT_LIMIT_TOKENS
      ? Number(process.env.MDC_CONTEXT_LIMIT_TOKENS)
      : undefined,
    warningThreshold: Math.max(1, contextPercent - 10),
    continuationThreshold: contextPercent,
    hardStopThreshold: Math.min(100, contextPercent + 5),
  });
  const reviewGate = new ReviewGate(store, new WorkspaceManager(path.join(baseDir, 'workspaces'),dataDir));
  const engineeringRules = new EngineeringRuleCenter(path.join(dataDir, 'engineering-rules.json'));
  if (scriptedOnly?.manualApproval && !fs.existsSync(path.join(dataDir, 'engineering-rules.json'))) {
    engineeringRules.addRule({
      name: '隔离验收人工审批', content: '修改测试项目文件前，需要确认变更风险。',
      appliesTo: ['worker'], level: 'high', enforced: true, requiresApproval: true, check: { type: 'manual' },
    }, 'user');
  }
  const orchestrationService = new OrchestrationService(store, {
    baseDir,
    runsDir: path.join(baseDir, 'runs'),
    workspacesDir: path.join(baseDir, 'workspaces'),
    concurrency: 2,
    plannerMode: 'ai',
    reviewerMode: 'ai',
    requireRealProvider: true,
    providerFactory: executionProvider,
    capabilityExecutionBlock: (task) => settingsCenter.capabilityExecutionBlock(task),
    engineeringRules,
    maxDurationMs: 15 * 60 * 1000,
  });
  orchestrationService.recover();
  const runControls = new Set<string>();
  const manualAgentLifecycle = (id: string, task?: import('./core/types').Task) => {
    const agent = settingsCenter.listAgents().find((item) => item.id === id && item.test?.passed);
    const provider = settingsCenter.listProviders().find((item) => item.id === agent?.providerId && item.enabled);
    const model = provider?.models.find((item) => item.id === agent?.modelId && item.enabled);
    if (!agent || !model || !provider) return 'DISABLED';
    if (task && settingsCenter.capabilityExecutionBlock(task)) return 'DISABLED';
    if (task && (task.provider !== provider.kind || task.model !== model.modelId ||
        !task.agentPermissions?.every((permission) => agent.permissions.some((current) => current === permission)))) return 'DISABLED';
    return agent.lifecycle;
  };

  /**
   * Project-aware role selection. Legacy projects without teamId fall back to
   * the default team; if a team has no usable member for the role we still fall
   * back to the previous global selector so 1.0.8 behavior is preserved.
   */
  const configuredDeepSeekClient = () => {
    const provider = settingsCenter.listProviders().find((item) => item.kind === 'deepseek' && item.enabled);
    if (!provider) return new DeepSeekPlanningClient();
    try {
      const secret = settingsCenter.providerSecret(provider.id);
      const model = provider.models.find((item) => item.enabled && item.default)?.modelId
        || provider.models.find((item) => item.enabled)?.modelId
        || modelFor('deepseek');
      if (secret.storage === 'readable' && secret.apiKey) {
        return new DeepSeekPlanningClient(secret.apiKey, provider.baseUrl || 'https://api.deepseek.com', model);
      }
    } catch { /* fall back to environment */ }
    return new DeepSeekPlanningClient();
  };
  const providerQuotaKeys = () => {
    const keys: { openaiKey?: string; openaiBaseUrl?: string; moonshotKey?: string; moonshotBaseUrl?: string; qwenKey?: string; qwenBaseUrl?: string; aliyunAccessKeyId?: string; aliyunAccessKeySecret?: string; volcAccessKeyId?: string; volcSecretKey?: string; volcFreeQuotaTokens?: number } = {};
    for (const provider of settingsCenter.listProviders()) {
      const isKimi = provider.kind === 'custom' && (/kimi|moonshot/i.test(provider.name) || /moonshot\.(cn|ai)/i.test(String(provider.baseUrl || '')));
      if (!provider.enabled || (provider.kind !== 'openai' && provider.kind !== 'qwen' && !isKimi)) continue;
      try {
        const secret = settingsCenter.providerSecret(provider.id);
        if (secret.storage !== 'readable' || !secret.apiKey) continue;
        if (provider.kind === 'openai') { keys.openaiKey = settingsCenter.getOpenAiAdminKey() || secret.apiKey; keys.openaiBaseUrl = provider.baseUrl; }
        if (provider.kind === 'qwen') { keys.qwenKey = secret.apiKey; keys.qwenBaseUrl = provider.baseUrl; }
        if (isKimi) { keys.moonshotKey = secret.apiKey; keys.moonshotBaseUrl = provider.baseUrl; }
      } catch { /* provider secret unavailable */ }
    }
    const aliyun = settingsCenter.getAliyunCredentials();
    if (aliyun) { keys.aliyunAccessKeyId = aliyun.accessKeyId; keys.aliyunAccessKeySecret = aliyun.accessKeySecret; }
    const volc = settingsCenter.getVolcengineCredentials();
    if (volc) { keys.volcAccessKeyId = volc.accessKeyId; keys.volcSecretKey = volc.secretKey; keys.volcFreeQuotaTokens = settingsCenter.getVolcFreeQuota(); }
    return keys;
  };
  const selectProjectAgent = (projectId: string, role: string, preferredId?: string, task?: import('./core/types').Task, strictTeam = false, requiredProvider?: ProviderKind) => {
    const project = store.getProject(projectId);
    const leadershipPermissions: Record<string, string[]> = {
      planner: ['project.read', 'file.read', 'task.create'],
      worker: ['project.read', 'file.read', 'file.write', 'terminal'],
      fixer: ['project.read', 'file.read', 'file.write', 'terminal'],
      reviewer: ['project.read', 'file.read'],
      tester: ['project.read', 'file.read', 'terminal'],
      integrator: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'],
    };
    const constrain = (selected: any) => {
      if (!selected || !isLeadership(project)) return selected;
      return { ...selected, permissions: leadershipPermissions[role] || leadershipPermissions.worker };
    };
    const team = settingsCenter.getTeam(project?.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
    if (task && !task.teamSnapshot) {
      task.teamId = team.id;
      task.teamSnapshot = {
        teamId: team.id,
        name: team.name,
        leadAgentId: team.members.find((member) => member.isLead)?.agentId,
        members: team.members.map((member) => ({ ...member })),
        assignments: team.assignments ? JSON.parse(JSON.stringify(team.assignments)) : undefined,
        capturedAt: new Date().toISOString(),
      };
    }
    const members = team.members
      .filter((member) => member.enabled)
      .sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority);
    const assignment = team.assignments?.[role]
      || ((role === 'worker' || role === 'fixer') ? team.assignments?.member : undefined);
    const assignmentIds = assignment
      ? [assignment.primaryAgentId, ...assignment.fallbackAgentIds].filter((id): id is string => Boolean(id))
      : [];
    const scoreDimension: Record<string, ExamDimension> = {
      planner: 'requirements', worker: 'development', fixer: 'bug_fix',
      reviewer: 'independent_review', tester: 'testing', integrator: 'collaboration',
    };
    const dimension = scoreDimension[role];
    if (!assignmentIds.length && dimension && members.length > 1 && !scriptedOnly) {
      try {
        const packaged = new ExamArchive(path.join(baseDir, 'docs', 'evidence', 'qual-002-exam-archive.json')).list();
        const runtime = new ExamArchive(path.join(dataDir, 'exams.json')).list();
        const records = [...packaged, ...runtime];
        const candidates = discoverExamCandidates({ providers: settingsCenter.listProviders(), agents: settingsCenter.listAgents() });
        const scores = new Map<string, number>();
        for (const candidate of candidates) {
          const score = examCapabilityScore(records, candidate.examUnitId, dimension);
          if (score !== undefined) candidate.agentIds.forEach((id) => scores.set(id, score));
        }
        members.sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority ||
          (scores.get(b.agentId) ?? -1) - (scores.get(a.agentId) ?? -1));
      } catch {
        store.appendEvent('exam_routing_evidence_unreadable', { projectId, data: { role } });
      }
    }
    const roleMembers = assignmentIds.length
      ? assignmentIds.map((agentId) => members.find((member) => member.agentId === agentId)).filter((member): member is typeof members[number] => Boolean(member))
      : role === 'planner'
        ? members.filter((member) => member.isLead || member.projectRole === role)
        : (role === 'worker' || role === 'fixer')
          ? members.filter((member) => member.projectRole === role || member.projectRole === 'member')
          : members.filter((member) => member.projectRole === role);
    const eligibleMembers = [];
    for (const member of roleMembers) {
      const selected = settingsCenter.selectAgentExecution(role, member.agentId);
      if (selected?.agentId !== member.agentId || (requiredProvider && selected.provider !== requiredProvider)) continue;
      if (strictTeam && (role === 'worker' || role === 'fixer' || (role === 'tester' && task?.role === 'worker')) && !selected.permissions.includes('file.write')) continue;
      eligibleMembers.push(selected);
    }
    if (eligibleMembers.length) {
      let selected = eligibleMembers[0];
      if ((role === 'worker' || role === 'fixer') && eligibleMembers.length > 1) {
        const seed = String(task?.id || task?.taskKey || task?.title || 'worker');
        let hash = 0;
        for (let i = 0; i < seed.length; i += 1) hash = ((hash << 5) - hash + seed.charCodeAt(i)) | 0;
        selected = eligibleMembers[Math.abs(hash) % eligibleMembers.length];
      }
      if (task) task.providerId = selected.providerId;
      return constrain(selected);
    }
    if (strictTeam) {
      // A project team created from the group UI contains a planner plus generic
      // members. It has no integrator role; use the default team's integrator
      // rather than leaving the final task unassigned.
      if (role === 'integrator') {
        const defaultTeam = settingsCenter.getDefaultTeam();
        const integratorId = defaultTeam.assignments?.integrator?.primaryAgentId;
        const selected = integratorId ? settingsCenter.selectAgentExecution('integrator', integratorId) : undefined;
        if (selected) {
          if (task) task.providerId = selected.providerId;
          return constrain(selected);
        }
      }
      return undefined;
    }
    const currentSettings = settingsCenter.settings();
    const fallbackSelected = settingsCenter.selectAgentExecution(role,
      currentSettings.defaultMode === 'manual' && role === 'worker' ? currentSettings.manualAgentId : preferredId);
    if (fallbackSelected && task) task.providerId = fallbackSelected.providerId;
    return constrain(fallbackSelected);
  };

  const directCapabilityBlock = (provider: { id: string; kind: ProviderKind }, model: { modelId: string },
    role: string, projectId: string, agentProfileId?: string, dimension?: ExamDimension) => {
    const reason = settingsCenter.capabilityExecutionBlock({ role, dimension, provider: provider.kind,
      providerId: provider.id, model: model.modelId, agentProfileId });
    if (reason) store.appendEvent('capability_execution_blocked', {
      projectId, data: { providerId: provider.id, model: model.modelId, role, dimension, reason },
    });
    return reason;
  };

  const projectTeamTakeoverPreference = (projectId: string): ProviderKind[] => {
    const project = store.getProject(projectId);
    const team = settingsCenter.getTeam(project?.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
    const kinds = team.members
      .filter((member) => member.enabled)
      .sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority)
      .map((member) => settingsCenter.listAgents().find((agent) => agent.id === member.agentId))
      .map((agent) => settingsCenter.listProviders().find((provider) => provider.id === agent?.providerId))
      .map((provider) => provider?.kind)
      .filter((kind): kind is ProviderKind => Boolean(kind));
    const brainOrder: ProviderKind[] = ['openai', 'codex', 'qwen', 'deepseek'];
    return [...new Set([...brainOrder, ...kinds])];
  };
  function revisionTasks(run: import('./core/types').OrchestrationRun, old: ManualTask[], next: ManualTask[]) {
    const original = new Map(old.map((task) => [task.key, task]));
    if (old.length !== next.length || next.some((task) => !original.has(task.key))) {
      throw new Error('运行期间只能修订已有任务');
    }
    const materialized = new Map(store.listTasks(run.projectId).filter((task) => task.orchestrationId === run.id)
      .map((task) => [task.taskKey, task]));
    return next.flatMap((draft) => {
      const previous = original.get(draft.key)!;
      if (sameManualTask(previous, draft)) return [];
      const task = materialized.get(run.manualPlanId + ':' + draft.key);
      if (!task || task.attempts !== 0 || !['Pending', 'Ready'].includes(task.status)) {
        throw new Error('只能修订尚未启动的任务: ' + draft.title);
      }
      if (previous.role !== draft.role || JSON.stringify(previous.dependsOn) !== JSON.stringify(draft.dependsOn) ||
          JSON.stringify(previous.fileClaims) !== JSON.stringify(draft.fileClaims)) {
        throw new Error('运行期间不能修改任务角色、依赖或文件范围');
      }
      if (previous.agentProfileId && !draft.agentProfileId) throw new Error('运行期间请明确指定替换 Agent');
      if (run.allowScripted && draft.providerLocked && draft.provider !== 'scripted') {
        throw new Error('Scripted 验收只允许 Scripted Agent');
      }
      return [{ task, draft }];
    });
  }

  function applyApprovedRevision(run: import('./core/types').OrchestrationRun, plan: ManualPlan) {
    const approved = manualPlans.executionTasks(plan.id);
    if (plan.currentVersion === run.manualPlanVersion) return;
    const applied = plan.versions.find((version) => version.version === run.manualPlanVersion);
    if (!applied) throw new Error('未找到已执行的计划版本');
    const updates = revisionTasks(run, applied.tasks, approved);
    const saved = updates.map(({ task }) => ({ ...task }));
    const version = run.manualPlanVersion;
    try {
      for (const { task, draft } of updates) {
        Object.assign(task, {
          title: draft.title, description: draft.description, priority: draft.priority,
          acceptance: { ...draft.acceptance, expectedFiles: draft.acceptance.expectedFiles || draft.fileClaims },
          payload: draft.payload,
          ...(draft.agentProfileId ? { provider: draft.provider, providerLocked: true, model: draft.model,
            agentProfileId: draft.agentProfileId, agentName: draft.agentName,
            agentPermissions: draft.agentPermissions, agentLifecycle: draft.agentLifecycle } : {}),
          updatedAt: nowIso(),
        });
      }
      run.manualPlanVersion = plan.currentVersion;
      store.save();
    } catch (error) {
      for (const [index, { task }] of updates.entries()) Object.assign(task, saved[index]);
      run.manualPlanVersion = version;
      throw error;
    }
    store.appendEvent('manual_plan_revision_applied', { projectId: run.projectId, orchestrationId: run.id,
      data: { planId: plan.id, version: plan.currentVersion, taskIds: updates.map(({ task }) => task.id) } });
  }

  const disabledProvider = (id: 'codex' | 'deepseek' | 'qwen'): ProviderHealth =>
    ({ id, kind: id, available: false, authenticated: false, reason: 'scripted-only' });
  const storedProviderKey = (kind: 'deepseek' | 'qwen' | 'openai'): string | undefined => {
    try {
      const provider = settingsCenter.listProviders().find((item) => item.kind === kind && item.hasKey);
      if (!provider) return undefined;
      const secret = settingsCenter.providerSecret(provider.id);
      return secret.storage === 'readable' ? secret.apiKey : undefined;
    } catch { return undefined; }
  };
  const [codex, deepseek, qwen, scripted] = scriptedOnly ? [
    disabledProvider('codex'), disabledProvider('deepseek'), disabledProvider('qwen'), await new ScriptedProvider().health(),
  ] : await Promise.all([
    new CodexProvider().health(),
    new DeepSeekProvider({ apiKey: storedProviderKey('deepseek') }).health(),
    new QwenProvider({ apiKey: storedProviderKey('qwen') }).health(),
    new ScriptedProvider().health(),
  ]);
  const providers: Record<string, ProviderHealth> = { codex, deepseek, qwen, scripted };
  const gptProvider = new OpenAiGptProvider({ apiKey: storedProviderKey('openai') });
  const gptHealth = scriptedOnly
    ? { available: false, authenticated: false, reason: 'scripted-only' }
    : await gptProvider.checkConnection();
  providers.openai = {
    id: 'openai',
    kind: 'openai',
    available: gptHealth.available,
    authenticated: gptHealth.authenticated,
    reason: gptHealth.reason,
  };
  let codexConnectionHealth = codex;
  const displayConnection = (kind: ProviderKind, savedKey: boolean, verification?: ProviderVerification) => {
    const flags = {
      openai: Boolean(process.env.OPENAI_API_KEY || process.env.GPT_API_KEY),
      deepseek: Boolean(process.env.DEEPSEEK_API_KEY),
      qwen: Boolean(process.env.DASHSCOPE_API_KEY),
      codex: false,
      scripted: false,
      claude: false,
      doubao: false,
      custom: false,
    };
    return providerConnection(kind, {
      savedKey, environmentConfigured: !scriptedOnly && flags[kind], isolated: Boolean(scriptedOnly),
      health: kind === 'codex' ? codexConnectionHealth : providers[kind],
      verification,
    });
  };
  let probeInProgress = false;
  const unreadableStorage = new Map<string, string>();
  const withStorageCheck = (connection: ReturnType<typeof displayConnection>, unreadable: boolean) =>
    unreadable && connection.source === 'windows' ? { ...connection, state: 'connection_failed' as const } : connection;
  const settingProviders = () => settingsCenter.listProviders().map((provider) => {
    const unreadable = unreadableStorage.get(provider.id) === provider.updatedAt;
    return { ...provider, storageUnreadable: unreadable,
      connection: withStorageCheck(displayConnection(provider.kind, provider.hasKey, provider.verification), unreadable) };
  });
  const gptSupervisor = new GptSupervisor(gptProvider, BudgetManager.fromStore(store, baseDir));
  const gptReviewer = new GptReviewer(new OpenAiGptProvider({ maxOutputTokens: 1024 }));
  const gptStatus = { ...gptSupervisor.status(), ...gptHealth };
  const startupQuotaPromise = scriptedOnly
    ? Promise.resolve(undefined)
    : readQuotaSnapshot(false, providerQuotaKeys()).catch(() => undefined);
  const modelRegistry = new ModelRegistry(store, {
    deepseek: { health: deepseek, model: modelFor('deepseek', process.env.DEEPSEEK_MODEL), quota: 'ok' },
    codex: { health: codex, model: 'codex-cli', quota: 'unknown' as 'ok' | 'unknown' },
    qwen: {
      health: qwen,
      model: process.env.QWEN_MODEL || 'qwen-max',
      quota: 'ok',
    },
    openai: {
      health: {
        id: 'openai',
        kind: 'openai',
        available: gptStatus.available,
        authenticated: gptStatus.authenticated,
        reason: gptStatus.reason,
      },
      model: gptStatus.model || modelFor('openai', process.env.OPENAI_MODEL),
      quota: gptStatus.available ? 'ok' : 'unknown',
    },
  });
  const refreshModelRegistryFromSettings = () => {
    const refresh: Record<string, any> = {};
    for (const provider of settingsCenter.listProviders()) {
      if (!provider.enabled || !['deepseek', 'qwen', 'openai'].includes(provider.kind)) continue;
      let authenticated = false;
      try {
        const secret = settingsCenter.providerSecret(provider.id);
        authenticated = secret.storage === 'readable' && Boolean(secret.apiKey);
      } catch { authenticated = false; }
      if (!authenticated) continue;
      const model = provider.models.find((item) => item.enabled && item.default)?.modelId
        || provider.models.find((item) => item.enabled)?.modelId;
      if (!model) continue;
      refresh[provider.kind] = {
        health: { id: provider.kind, kind: provider.kind, available: true, authenticated: true, reason: '本地设置已配置 Key' },
        model,
        quota: 'ok',
      };
    }
    modelRegistry.refresh(refresh);
  };
  refreshModelRegistryFromSettings();
  orchestrationService.setModelRegistry(modelRegistry);
  void startupQuotaPromise.then((quota) => {
    if (!quota?.codex?.ok) return;
    const five = Math.max(0, 100 - Number(quota.codex.primaryUsed || 0));
    const weekly = Math.max(0, 100 - Number(quota.codex.secondaryUsed || 0));
    modelRegistry.refresh({ codex: { health: codexConnectionHealth, model: 'codex-cli', quota: five > 30 && weekly > 20 ? 'ok' : 'unknown' } });
  });
  const runQueue = new RunQueue(orchestrationService, {
    maxConcurrent: Number(process.env.MDC_QUEUE_CONCURRENCY || 2),
    canStart: () => {
      const budget = BudgetManager.fromStore(store, baseDir);
      const capacity = budget.canStartNewRun();
      if (!capacity.allowed) {
        store.appendEvent('queue_budget_blocked', { data: capacity });
      }
      return capacity.allowed;
    },
  });
  if (!scriptedOnly && process.env.MDC_RUN_QUEUE_CONTINUOUS === '1') {
    runQueue.startContinuous(Number(process.env.MDC_QUEUE_INTERVAL_MS || 5000));
  }
  const healthMonitor = new AgentHealthMonitor(store, {
    heartbeatTimeoutMs: Number(process.env.MDC_AGENT_HEARTBEAT_TIMEOUT_MS || 30000),
  });
  const protectedPaths = (process.env.MDC_PROTECTED_PATHS || '')
    .split(';')
    .map((entry) => entry.trim())
    .filter(Boolean);
  const visual = new VisualSessionManager({
    assertExternalExecution:()=>assertLegacyExternalExecution(dataDir),
    runsDir: path.join(baseDir, 'runs'),
    defaultCwd: baseDir,
    workspaceRoot: baseDir,
    protectedPaths,
    onPolicyViolation: ({ session, command, source, reason }) => {
      approvals.request({
        taskId: session.identity.taskId,
        action: 'terminal_command',
        risk: 'high',
        reason: `${source} 终端命令被拒绝：${reason}`,
        payload: { sessionId: session.id, command, source },
      });
    },
  });

  const workers = new WorkerRegistry(path.join(baseDir, 'runs'));
  let systemCpu = process.cpuUsage();
  let systemCpuAt = Date.now();
  const loopHistogram = monitorEventLoopDelay({ resolution: 20 });
  loopHistogram.enable();
  const fixtureWorkers = new Map<string, WorkerSupervisor>();
  let demoRunning = false;
  let latestDemo: { demoId: string; summaryPath: string; finishedAt: string } | null = null;

  const activeAutonomousProjects = new Set<string>();
  const eventStreams = new Set<http.ServerResponse>();
  // 启动后预热额度缓存，让用户第一次打开额度面板时也能立即出结果
setTimeout(() => {
  try {
    readQuotaSnapshot(true, providerQuotaKeys())
      .then((value) => { (globalThis as any).__mdcQuotaCache = { value, at: Date.now(), inflight: null }; })
      .catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}, 3000);
setInterval(() => {
  try {
    readQuotaSnapshot(true, providerQuotaKeys())
      .then((value) => { (globalThis as any).__mdcQuotaCache = { value, at: Date.now(), inflight: null }; })
      .catch(() => { /* ignore */ });
  } catch { /* ignore */ }
}, 120000);
const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      const m3Preview = /^\/api\/v3\/projects\/([^/]+)\/preview\/(.+)$/.exec(pathname);
      if (req.method === 'GET' && m3Preview) {
        const principal = auth.verify(extractToken(req.headers));
        if (auth.enabled && !principal) return writeJson(res, 401, { error: 'unauthorized' });
        try {
          const preview = multi3.preview.resolve(decodeURIComponent(m3Preview[1]), decodeURIComponent(m3Preview[2]));
          res.writeHead(200, { 'content-type': preview.mime, 'content-length': preview.size, 'cache-control': 'no-store', 'x-content-sha256': createHash('sha256').update(preview.content).digest('hex') });
          return res.end(preview.content);
        } catch (error) {
          return writeJson(res, 404, { error: (error as Error).message });
        }
      }
      const assignmentExecute = /^\/api\/v3\/plugin-assignments\/([^/]+)\/execute$/.exec(pathname);
      if (req.method === 'POST' && assignmentExecute) {
        const principal = auth.verify(extractToken(req.headers));
        if (!principal || principal.role !== 'admin') return writeJson(res, 403, { error: 'BOSS_REQUIRED' });
        const body = await readBody(req);
        if (!body?.token) return writeJson(res, 400, { error: 'AGENT_TOKEN_REQUIRED' });
        const id = decodeURIComponent(assignmentExecute[1]);
        const assignment = multi3.db.prepare("SELECT a.id,a.plugin_id AS pluginId,a.status,p.project_id AS projectId FROM plugin_assignments a JOIN plan_tasks t ON t.id=a.task_id JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id WHERE a.id=?").get(id) as any;
        if (!assignment) return writeJson(res, 404, { error: 'ASSIGNMENT_NOT_FOUND' });
        if (assignment.status !== 'CONFIRMED') return writeJson(res, 409, { error: 'ASSIGNMENT_NOT_CONFIRMED' });
        try {
          const result = await new PluginGate(multi3.db, multi3.audit).execute(String(body.token), assignment.projectId, assignment.pluginId, body.input || {});
          multi3.db.prepare("UPDATE plugin_assignments SET status='EXECUTED' WHERE id=?").run(id);
          return writeJson(res, 200, { ok: true, assignmentId: id, runId: result.runId, output: result.output });
        } catch (error) { return writeJson(res, 403, { error: (error as Error).message }); }
      }
      if (pathname.startsWith('/api/v3/plugins/')) {
        const token = extractToken(req.headers) || '';
        const result = await pluginRoutes.handle(req.method || 'GET', pathname,
          ['POST','PATCH','DELETE'].includes(req.method || '') ? await readBody(req) : {}, token, auth.verify(token)?.role === 'admin');
        return writeJson(res,result.status,result.body);
      }
      if (pathname.startsWith('/api/v3/')) {
        const principal = auth.verify(extractToken(req.headers));
        if (auth.enabled && !principal) return writeJson(res, 401, { error: 'unauthorized' });
        const body = ['POST', 'PUT', 'PATCH'].includes(req.method || '') ? await readBody(req) : undefined;
        const actor = principal ? {
          type: principal.role === 'admin' ? 'BOSS' : principal.role === 'session' ? 'AI' : 'SYSTEM',
          id: principal.id,
          role: principal.role === 'admin' ? 'BOSS' : principal.role === 'session' ? 'AGENT' : 'DASHBOARD',
        } : { type: 'BOSS', id: 'local-dashboard', role: 'BOSS' };
        const response = await multi3Api.handleAsync({ method: req.method || 'GET', pathname, body, actor: actor as any });
        if (req.method === 'PATCH' && pathname === '/api/v3/settings' && response.status === 200) {
          const percent = Number((response.body as any)?.settings?.contextThreshold) * 100;
          if (Number.isFinite(percent)) { try { contextManager.updateContinuationPercent(percent); } catch { /* setting validation already rejected bad values */ } }
        }
        return writeJson(res, response.status, response.body);
      }

      const legacyContinue = /^\/api\/projects\/([^/]+)\/plans\/continue$/.exec(pathname);
      if (req.method==='POST' && legacyContinue) {
        const project=store.getProject(decodeURIComponent(legacyContinue[1]));
        if (project) {
          try { assertLegacyWrite(dataDir,project.rootPath,project.id); }
          catch(error) { return writeJson(res,403,{error:(error as Error).message}); }
        }
      }
      if (scriptedOnly && pathname.startsWith('/api/')) {
        const allowedPost = req.method === 'POST' && (
          pathname === '/api/orchestrator/runs' || pathname === '/api/autonomous/run' || pathname === '/api/projects' || pathname === '/api/auth/session' ||
          /^\/api\/orchestrator\/runs\/[^/]+\/(?:tasks\/[^/]+\/)?(pause|resume|cancel|recover)$/.test(pathname) ||
          /^\/api\/manual\/plans(?:\/[^/]+\/(?:approve|reject|execute|tasks\/[^/]+\/(?:approve|reject|cancel)))?$/.test(pathname) ||
          /^\/api\/rules\/approvals\/[^/]+\/(approve|deny)$/.test(pathname) ||
          /^\/api\/settings\/(?:providers(?:\/[^/]+\/test)?|teams)$/.test(pathname) ||
          /^\/api\/projects\/[^/]+\/conversations(?:\/[^/]+\/messages)?$/.test(pathname)
        );
        const readOnly = req.method === 'GET' && (
          /^\/api\/(state|system|health|workers|events|usage|fallback-attempts|takeover-blocks|costs(?:\/history)?|cost-prices(?:\/history)?|rules\/approvals|exams)$/.test(pathname) || pathname === '/api/connectors' ||
          /^\/api\/orchestrator\/runs(?:\/[^/]+(?:\/(events|workspace|recovery))?)?$/.test(pathname) ||
          /^\/api\/(projects|tasks)(?:\/[^/]+(?:\/(files|file|diff))?)?$/.test(pathname) ||
          /^\/api\/projects\/[^/]+\/(?:activity|progress|preview)$/.test(pathname) ||
          /^\/api\/projects\/[^/]+\/conversations(?:\/[^/]+\/(?:messages|summary))?$/.test(pathname) ||
          /^\/api\/workers\/[^/]+\/logs$/.test(pathname) || pathname === '/api/settings' || /^\/api\/settings\/teams(?:\/[^/]+)?$/.test(pathname) || /^\/api\/manual\/plans(?:\/[^/]+)?$/.test(pathname)
        );
        const isolatedEdit = req.method === 'PATCH' && (pathname === '/api/settings' || /^\/api\/manual\/plans\/[^/]+$/.test(pathname)
          || /^\/api\/settings\/providers\/[^/]+$/.test(pathname) || /^\/api\/settings\/teams\/[^/]+$/.test(pathname));
        const isolatedPricing = req.method === 'PUT' && /^\/api\/settings\/providers\/[^/]+\/models\/[^/]+\/price$/.test(pathname);
        const isolatedNavigation = req.method === 'PUT' && pathname === '/api/settings/project-navigation';
        if (!allowedPost && !readOnly && !isolatedEdit && !isolatedPricing && !isolatedNavigation) {
          if (req.method === 'GET') return writeJson(res, 404, { error: '隔离测试接口未启用' });
          store.appendEvent('scripted_only_blocked', { data: { pathname } });
          return writeJson(res, 403, { error: '隔离测试仅允许 Scripted Provider' });
        }
      }
      // 健康检查不要求凭据（只用于 Electron/守护进程探活，不含任务/终端数据）。
      if (pathname.startsWith('/api/') && pathname !== '/api/health' && auth.enabled) {
        const principal = auth.verify(extractToken(req.headers));
        if (!principal) return writeJson(res, 401, { error: 'unauthorized' });
        if (!auth.authorize(principal, req.method || 'GET', pathname)) {
          return writeJson(res, 403, { error: 'forbidden' });
        }
      }

      if (req.method === 'POST' && pathname === '/api/auth/session') {
        if (!auth.enabled) return writeJson(res, 503, { error: '认证未启用' });
        const body = await readBody(req);
        const scope = body.scope === 'session' ? 'session' : 'dashboard';
        if (scope === 'session') {
          const sessionId = String(body.sessionId || '');
          const session = visual.get(sessionId);
          if (!session) return writeJson(res, 404, { error: '会话不存在' });
          const credential = auth.issue('session', {
            sessionId,
            agentId: session.identity.agentId,
          });
          return writeJson(res, 200, { credential });
        }
        return writeJson(res, 200, { credential: auth.issue('dashboard') });
      }

      if (req.method === 'GET' && pathname === '/api/rules') {
        return writeJson(res, 200, {
          stats: engineeringRules.stats(),
          rules: engineeringRules.listRules(),
          errors: engineeringRules.listErrors(),
          pending: engineeringRules.listRules('PENDING_REVIEW'),
          hits: engineeringRules.listHits(50),
          reads: engineeringRules.listReads(50),
          conflicts: engineeringRules.listConflicts(),
          approvals: engineeringRules.listApprovals(),
          defects: engineeringRules.listDefects(),
        });
      }
      if (req.method === 'GET' && pathname === '/api/rules/errors') {
        return writeJson(res, 200, { errors: engineeringRules.listErrors(url.searchParams.get('archived') === '1') });
      }
      if (req.method === 'POST' && pathname === '/api/rules/errors') {
        const body = await readBody(req);
        if (!body.title || !body.description) return writeJson(res, 400, { error: 'title/description required' });
        const error = engineeringRules.addError(body as any, (body.source || 'unknown') as any);
        return writeJson(res, 201, { error });
      }
      const errorMatch = /^\/api\/rules\/errors\/([^/]+)$/.exec(pathname);
      if (errorMatch && req.method === 'PATCH') {
        const body = await readBody(req);
        const error = engineeringRules.updateError(decodeURIComponent(errorMatch[1]), body as any);
        return error ? writeJson(res, 200, { error }) : writeJson(res, 404, { error: 'not found' });
      }
      if (req.method === 'GET' && pathname === '/api/rules/rules') {
        return writeJson(res, 200, { rules: engineeringRules.listRules(url.searchParams.get('state') as any || undefined), pending: engineeringRules.listRules('PENDING_REVIEW') });
      }
      if (req.method === 'POST' && pathname === '/api/rules/rules') {
        const body = await readBody(req);
        if (!body.name || !body.content) return writeJson(res, 400, { error: 'name/content required' });
        const actor = body.actor === 'user' || body.source === 'user' ? 'user' : (body.source || 'unknown');
        const result = engineeringRules.addRule({ ...body, source: actor } as any, actor as any);
        return writeJson(res, 201, result);
      }
      const approveMatch = /^\/api\/rules\/rules\/([^/]+)\/(approve|deprecate)$/.exec(pathname);
      if (approveMatch && req.method === 'POST') {
        const id = decodeURIComponent(approveMatch[1]);
        const rule = approveMatch[2] === 'approve'
          ? engineeringRules.approveRule(id, 'user')
          : engineeringRules.deprecateRule(id, 'user');
        return rule ? writeJson(res, 200, { rule }) : writeJson(res, 404, { error: 'rule not found or protected' });
      }
      if (req.method === 'GET' && pathname === '/api/rules/defects') {
        return writeJson(res, 200, { defects: engineeringRules.listDefects(url.searchParams.get('closed') === '1'), gate: engineeringRules.defectGate(url.searchParams.get('projectId') || undefined) });
      }
      if (req.method === 'POST' && pathname === '/api/rules/defects') {
        const body = await readBody(req);
        if (!body.title || !body.description || !body.severity) return writeJson(res, 400, { error: 'title/description/severity required' });
        if (!['P0', 'P1', 'P2', 'P3'].includes(String(body.severity))) return writeJson(res, 400, { error: 'severity P0-P3 required' });
        return writeJson(res, 201, { defect: engineeringRules.addDefect(body as any, String(body.owner || 'DeepSeek')) });
      }
      const defectMatch = /^\/api\/rules\/defects\/([^/]+)$/.exec(pathname);
      if (defectMatch && req.method === 'PATCH') {
        const body = await readBody(req);
        const defect = engineeringRules.updateDefect(decodeURIComponent(defectMatch[1]), body as any, String(body.actor || 'user'));
        return defect ? writeJson(res, 200, { defect }) : writeJson(res, 404, { error: 'defect not found' });
      }
      const ruleReviewMatch = /^\/api\/rules\/rules\/([^/]+)\/(approve|review|reject)$/.exec(pathname);
      if (ruleReviewMatch && req.method === 'POST') {
        const id = decodeURIComponent(ruleReviewMatch[1]);
        const rule = ruleReviewMatch[2] === 'approve' ? engineeringRules.approveRule(id, 'user')
          : ruleReviewMatch[2] === 'review' ? engineeringRules.submitRuleReview(id)
          : engineeringRules.rejectRule(id, 'user');
        return rule ? writeJson(res, 200, { rule }) : writeJson(res, 404, { error: 'rule not found or protected' });
      }
      if (req.method === 'GET' && pathname === '/api/rules/approvals') {
        return writeJson(res, 200, { approvals: engineeringRules.listApprovals() });
      }
      const ruleApprovalMatch = /^\/api\/rules\/approvals\/([^/]+)\/(approve|deny)$/.exec(pathname);
      if (ruleApprovalMatch && req.method === 'POST') {
        const body = await readBody(req);
        const approval = engineeringRules.decideApproval(decodeURIComponent(ruleApprovalMatch[1]), ruleApprovalMatch[2] === 'approve' ? 'approve' : 'deny', String(body.actor || 'user'), String(body.note || ''));
        return approval ? writeJson(res, 200, { approval }) : writeJson(res, 404, { error: 'approval not found or already decided' });
      }
      const conflictMatch = /^\/api\/rules\/conflicts\/([^/]+)\/resolve$/.exec(pathname);
      if (conflictMatch && req.method === 'POST') {
        const body = await readBody(req);
        if (!['approve', 'reject'].includes(String(body.decision))) return writeJson(res, 400, { error: 'decision approve|reject required' });
        const conflict = engineeringRules.resolveConflict(decodeURIComponent(conflictMatch[1]), body.decision === 'approve' ? 'approve' : 'reject', String(body.actor || 'user'), String(body.resolution || ''));
        return conflict ? writeJson(res, 200, { conflict }) : writeJson(res, 404, { error: 'conflict not found' });
      }
      if (req.method === 'POST' && pathname === '/api/rules/import') {
        const body = await readBody(req);
        const items = Array.isArray(body.errors) ? body.errors : Array.isArray(body) ? body : [];
        if (!items.length) return writeJson(res, 400, { error: 'errors[] required' });
        const errors = engineeringRules.importErrors(items as any, (body.source || 'unknown') as any);
        return writeJson(res, 201, { imported: errors.length, errors });
      }
      if (req.method === 'GET' && pathname === '/api/rules/hits') {
        return writeJson(res, 200, { hits: engineeringRules.listHits(Number(url.searchParams.get('limit') || 100)), reads: engineeringRules.listReads(100) });
      }
      if (req.method === 'GET' && pathname === '/api/rules/stats') {
        return writeJson(res, 200, engineeringRules.stats());
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return writeJson(res, 200, {
          ...((publicState(store, providers, demoRunning, baseDir) as object) || {}),
          latestDemo,
          visualSessions: visual.list(),
          approvals: approvals.list(),
          handoffs: store.state.handoffs,
          reviews: store.state.reviews,
        });
      }

      const changeMatch = /^\/api\/lifecycle\/([^/]+)\/change-requests(?:\/([^/]+)\/(approve|reject))?$/.exec(pathname);
      if (changeMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(changeMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        const lifecycle = new LifecycleManager(baseDir);
        const body = await readBody(req);
        try {
          if (!changeMatch[2]) {
            const request = lifecycle.requestChange({ projectId, baselineId: body.baselineId ? String(body.baselineId) : undefined, goal: String(body.goal || ''), reason: String(body.reason || ''), requestedBy: 'BOSS', impact: Array.isArray(body.impact) ? body.impact.map(String) : [], regressionScope: Array.isArray(body.regressionScope) ? body.regressionScope.map(String) : [] });
            return writeJson(res, 201, { request });
          }
          const decided = lifecycle.decideChange({ projectId, requestId: decodeURIComponent(changeMatch[2]), approve: changeMatch[3] === 'approve', actor: 'BOSS' });
          return writeJson(res, 200, decided);
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }

      const baselineConfirmMatch = /^\/api\/lifecycle\/([^/]+)\/baselines\/([^/]+)\/confirm$/.exec(pathname);
      if (baselineConfirmMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(baselineConfirmMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        try {
          const baseline = new LifecycleManager(baseDir).confirmBaseline(projectId, decodeURIComponent(baselineConfirmMatch[2]), 'BOSS');
          return writeJson(res, 200, { baseline });
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }

      const lifecycleMatch = /^\/api\/lifecycle\/([^/]+)(?:\/design)?$/.exec(pathname);
      if (lifecycleMatch) {
        const projectId = decodeURIComponent(lifecycleMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        const lifecycle = new LifecycleManager(baseDir);
        if (req.method === 'GET') return writeJson(res, 200, lifecycle.snapshot(projectId));
        if (req.method === 'POST' && pathname.endsWith('/design')) {
          const body = await readBody(req);
          try {
            const goal = String(body.goal || '').trim();
            const baseline = body.baselineId
              ? { baselineId: String(body.baselineId) }
              : lifecycle.ensureBaseline({ projectId, goal });
            const submission = lifecycle.submitDesign({
              projectId, baselineId: baseline.baselineId, sections: (body.sections && typeof body.sections === 'object' ? body.sections : {}) as Record<string, string>, submittedBy: 'BOSS',
            });
            return writeJson(res, 201, { submission });
          } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
        }
        return writeJson(res, 405, { error: 'method not allowed' });
      }

      if (pathname === '/api/group-links/backfill' && req.method === 'POST') {
        try {
          const all = store.state.projects || [];
          let created = 0;
          for (const one of all) {
            if (one.archived) continue;
            const before = fs.existsSync(path.join(dataDir, 'group-v3-links.json'))
              ? JSON.parse(fs.readFileSync(path.join(dataDir, 'group-v3-links.json'), 'utf8')) : {};
            const linked = await ensureGroupV3Link(one);
            if (linked && !before[one.id]) created += 1;
          }
          return writeJson(res, 200, { ok: true, created, total: all.length });
        } catch (error) {
          return writeJson(res, 500, { error: (error as Error).message });
        }
      }
      if (pathname === '/api/projects' && req.method === 'POST') {
        const body = await readBody(req);
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const description = typeof body.description === 'string' ? body.description.trim() : '';
        if (!name || name.length > 80 || description.length > 1000) {
          return writeJson(res, 400, { error: '请输入 1–80 字的项目名称，描述最多 1000 字。' });
        }
        const teamId = typeof body.teamId === 'string' && body.teamId.trim()
          ? body.teamId.trim()
          : settingsCenter.getDefaultTeam().id;
        const team = settingsCenter.getTeam(teamId);
        if (!team) return writeJson(res, 400, { error: '项目团队不存在' });
        const enabledMembers = team.members.filter((member) => member.enabled);
        if (!enabledMembers.length) return writeJson(res, 400, { error: '项目团队没有启用的 Agent' });
        const requestedLead = typeof body.leadAgentId === 'string' && body.leadAgentId.trim()
          ? body.leadAgentId.trim()
          : enabledMembers.find((member) => member.isLead)?.agentId;
        if (!requestedLead || !enabledMembers.some((member) => member.agentId === requestedLead)) {
          return writeJson(res, 400, { error: '项目负责人必须是该项目团队中已启用的 Agent' });
        }
        let project;
        try {
          const requestedRoot = typeof body.rootPath === 'string' ? body.rootPath.trim() : '';
          if (requestedRoot && isSoftwareSourcePath(requestedRoot)) {
            return writeJson(res, 403, { error: '不允许任何群把软件本体源码目录绑定为项目；软件改进只接收建议。' });
          }
          project = createProjectFromInput(store, dataDir, {
            name,
            description,
            projectType: typeof body.projectType === 'string' ? body.projectType.trim().slice(0, 80) : undefined,
            rootPath: typeof body.rootPath === 'string' ? body.rootPath.trim() : undefined,
            baseBranch: typeof body.baseBranch === 'string' ? body.baseBranch.trim() : undefined,
            initGit: body.initGit === true,
            teamId,
            leadAgentId: requestedLead,
            budgetUsd: body.budgetUsd === undefined ? undefined : Number(body.budgetUsd),
          });
        } catch (error) {
          return writeJson(res, 400, { error: (error as Error).message });
        }
        try { await ensureGroupV3Link(project); } catch { /* ignore */ }
        return writeJson(res, 201, { project });
      }
      if (pathname === '/api/projects' && req.method === 'GET') {
        const page = pageRows(projectRows(store, url.searchParams), url.searchParams);
        // 旧版的群方案存在 data/group-plans.json，3.0 未读取；这里按 projectId 挂到项目对象上，
        // 群聊右侧「当前方案 / 任务明细」才能显示历史方案。
        try {
          const plansFile = path.join(dataDir, 'group-plans.json');
          if (fs.existsSync(plansFile)) {
            const rawPlans = JSON.parse(fs.readFileSync(plansFile, 'utf8'));
            const list = Array.isArray(rawPlans) ? rawPlans : (rawPlans.plans || []);
            const byProject = new Map<string, any>();
            for (const plan of list) {
              if (!plan || !plan.projectId) continue;
              const prev = byProject.get(plan.projectId);
              if (!prev || String(plan.updatedAt || '') > String(prev.updatedAt || '')) byProject.set(plan.projectId, plan);
            }
            if (Array.isArray(page.items)) {
              page.items = page.items.map((item: any) => {
                const plan = byProject.get(item.id);
                return plan ? { ...item, activePlan: plan, pendingPlan: undefined } : item;
              });
            }
          }
        } catch { /* 忽略：方案挂载失败不影响项目列表 */ }
// 群 ↔ 3.0 项目绑定：让群聊右侧方案面板能显示真实执行进度
        try {
          const linkFile = path.join(dataDir, 'group-v3-links.json');
          if (fs.existsSync(linkFile) && Array.isArray(page.items)) {
            const links = JSON.parse(fs.readFileSync(linkFile, 'utf8')) || {};
            const Database = require('better-sqlite3');
            const v3db = new Database(path.join(dataDir, 'multi3.db'), { readonly: true });
            page.items = page.items.map((item: any) => {
              const v3Id = links[item.id];
              if (!v3Id) return item;
              try {
                const version = v3db.prepare(
                  "SELECT v.id AS versionId, v.status AS planStatus FROM plan_versions v JOIN plans p ON p.id = v.plan_id WHERE p.project_id = ? ORDER BY CASE v.status WHEN 'ACTIVE' THEN 0 WHEN 'PROPOSED' THEN 1 ELSE 2 END, v.created_at DESC, v.version DESC LIMIT 1",
                ).get(v3Id) as any;
                if (!version) return { ...item, v3ProjectId: v3Id };
                const pending = v3db.prepare(
                  "SELECT v.id AS versionId FROM plan_versions v JOIN plans p ON p.id = v.plan_id WHERE p.project_id = ? AND v.status = 'PROPOSED' ORDER BY v.created_at DESC, v.version DESC LIMIT 1",
                ).get(v3Id) as any;
                const tasks = v3db.prepare(
                  
                  'SELECT task_key AS "key", title, status, owner_agent_id AS agentId FROM plan_tasks WHERE plan_version_id = ? ORDER BY task_key',
                ).all(version.versionId) as any[];
                const done = tasks.filter((row: any) => row.status === 'COMPLETED').length;
                return {
                  ...item,
                  v3ProjectId: v3Id,
                  v3Snapshot: {
                    planStatus: version.planStatus,
                    pendingVersionId: pending ? pending.versionId : null,
                    percent: tasks.length ? Math.round((done / tasks.length) * 100) : 0,
                    completed: done,
                    total: tasks.length,
                    tasks,
                  },
                };
              } catch { return { ...item, v3ProjectId: v3Id }; }
            });
            try { v3db.close(); } catch { /* ignore */ }
          }
        } catch { /* 忽略：绑定信息不可用时不影响列表 */ }

        return writeJson(res, 200, page);
      }
      const softwareReportMatch = /^\/api\/projects\/([^/]+)\/software-reports$/.exec(pathname);
      if (softwareReportMatch && (req.method === 'GET' || req.method === 'POST')) {
        const sourceProjectId = decodeURIComponent(softwareReportMatch[1]);
        const sourceProject = store.getProject(sourceProjectId);
        if (!sourceProject) return writeJson(res, 404, { error: '项目不存在' });
        if (req.method === 'GET') {
          const reports = readSoftwareReports();
          if (!isSuggestion(sourceProject)) return writeJson(res, 200, { reports: reports.filter((item) => item.sourceProjectId === sourceProjectId) });
          const queue = reports.filter((item) => item.status === 'queued').sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
          return writeJson(res, 200, {
            reports: reports.map((item) => ({
              ...item,
              queuePosition: item.status === 'queued' ? queue.findIndex((row) => row.id === item.id) + 1 : 0,
            })),
            processing: reports.find((item) => item.status === 'processing') || null,
          });
        }
        if (isSuggestion(sourceProject)) return writeJson(res, 400, { error: '建议群只接收其他群提交的建议，不处理代码任务' });
        const body = await readBody(req);
        const title = String(body.title || '').trim();
        const description = String(body.description || '').trim();
        if (!title || !description) return writeJson(res, 400, { error: '建议标题和说明必填' });
        const suggestion = store.state.projects.find((project) => isSuggestion(project));
        if (!suggestion) return writeJson(res, 409, { error: '建议群不存在，无法接收建议' });
        const sourceTeam = settingsCenter.getTeam(sourceProject.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const sourceManagerId = sourceProject.leadAgentId
          || sourceTeam.members.find((member) => member.isLead)?.agentId
          || sourceTeam.members.find((member) => member.enabled)?.agentId;
        const sourceManager = settingsCenter.listAgents().find((agent) => agent.id === sourceManagerId);
        if (!sourceManager) return writeJson(res, 409, { error: '项目群没有可用的群管理 Agent' });
        const leadershipTeam = settingsCenter.getTeam(suggestion.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const leadershipManagerId = suggestion.leadAgentId
          || leadershipTeam.members.find((member) => member.isLead)?.agentId
          || leadershipTeam.members.find((member) => member.enabled)?.agentId;
        const leadershipManager = settingsCenter.listAgents().find((agent) => agent.id === leadershipManagerId);
        const report = {
          id: newId('sreport'), sourceProjectId, sourceProjectName: sourceProject.name,
          title: title.slice(0, 160), description: description.slice(0, 2000),
          area: String(body.area || 'software').slice(0, 80), status: 'queued',
          reporterAgentId: sourceManager.id, reporterName: sourceManager.name,
          reportedBy: sourceManager.name,
          leaderAgentId: leadershipManager?.id || '',
          leaderName: leadershipManager?.name || '建议群',
          createdAt: nowIso(), updatedAt: nowIso(),
        };
        writeSoftwareReports([...readSoftwareReports(), report]);
        try {
          const conversation = collaboration.ensureDefault(suggestion.id);
          collaboration.appendMessage(suggestion.id, conversation.id, {
            senderAgentId: sourceManager.id,
            receiverAgentId: leadershipManager?.id,
            messageType: 'agent_message',
            content: `【软件改进建议 · 来自「${sourceProject.name}」群管理 ${sourceManager.name}】${report.title}\n${report.description}\n范围：${report.area}`,
          });
        } catch { /* report remains actionable even if chat file is unavailable */ }
        return writeJson(res, 201, { report });
      }
      const softwareReportChecklistMatch = /^\/api\/projects\/([^/]+)\/software-reports\/([^/]+)\/(checklist|check|complete-all)$/.exec(pathname);
      if (softwareReportChecklistMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(softwareReportChecklistMatch[1]);
        const reportId = decodeURIComponent(softwareReportChecklistMatch[2]);
        const action = softwareReportChecklistMatch[3];
        const project = store.getProject(projectId);
        if (!project || !isSuggestion(project)) return writeJson(res, 403, { error: '只有建议群可以维护整改清单' });
        const body = await readBody(req);
        const reports = readSoftwareReports();
        const report = reports.find((item) => item.id === reportId);
        if (!report) return writeJson(res, 404, { error: '建议不存在' });
        report.items = Array.isArray(report.items) ? report.items : [];
        if (action === 'checklist') {
          const items = (Array.isArray(body.items) ? body.items : [])
            .map((text: unknown) => String(text || '').trim())
            .filter(Boolean)
            .slice(0, 50)
            .map((text: string) => ({ id: newId('sitem'), text: text.slice(0, 500), done: false }));
          if (!items.length) return writeJson(res, 400, { error: '整改清单至少需要一项' });
          report.items = items;
          report.status = 'processing';
          report.startedAt = report.startedAt || nowIso();
          report.updatedAt = nowIso();
          writeSoftwareReports(reports);
          const conversation = collaboration.ensureDefault(projectId);
          collaboration.appendMessage(projectId, conversation.id, {
            content: `【整改清单】${report.title}\n${items.map((item: any, index: number) => `${index + 1}. ${item.text}`).join('\n')}\n由你线下交给 Codex/DeepSeek 处理，完成后回来勾选。`,
            messageType: 'system_event',
          });
          return writeJson(res, 200, { report });
        }
        if (action === 'complete-all') {
          if (!report.items.length) return writeJson(res, 400, { error: '整改清单为空' });
          const at = nowIso();
          const actor = String(body.by || 'dashboard');
          for (const entry of report.items) {
            entry.done = true;
            entry.completedAt = at;
            entry.completedBy = actor;
          }
          report.status = 'resolved';
          report.resolution = report.items.map((entry: any) => `✓ ${entry.text}`).join('\n');
          report.resolvedAt = at;
          report.noChange = false;
          report.updatedAt = at;
          writeSoftwareReports(reports);
          const conversation = collaboration.ensureDefault(projectId);
          collaboration.appendMessage(projectId, conversation.id, { content: `【整改全部完成】${report.title}\n${report.resolution}`, messageType: 'system_event' });
          try {
            const sourceConversation = collaboration.ensureDefault(report.sourceProjectId);
            collaboration.appendMessage(report.sourceProjectId, sourceConversation.id, {
              content: `@${report.reporterName || '群大脑'} 建议「${report.title}」整改清单已全部完成：\n${report.resolution}`,
              senderAgentId: report.leaderAgentId || undefined,
              receiverAgentId: report.reporterAgentId || undefined,
              messageType: 'system_event',
            });
          } catch { /* source group may have been removed */ }
          return writeJson(res, 200, { report });
        }
        const item = report.items.find((entry: any) => entry.id === String(body.itemId || ''));
        if (!item) return writeJson(res, 404, { error: '整改项不存在' });
        item.done = body.done !== false;
        item.completedAt = item.done ? nowIso() : undefined;
        item.completedBy = item.done ? String(body.by || 'dashboard') : undefined;
        item.uncheckedAt = item.done ? undefined : nowIso();
        item.uncheckedBy = item.done ? undefined : String(body.by || 'dashboard');
        report.updatedAt = nowIso();
        if (item.done) {
          try {
            const sourceConversation = collaboration.ensureDefault(report.sourceProjectId);
            collaboration.appendMessage(report.sourceProjectId, sourceConversation.id, {
              content: `@${report.reporterName || '群大脑'} 建议群已处理：${item.text}（来自建议「${report.title}」）`,
              senderAgentId: report.leaderAgentId || undefined,
              receiverAgentId: report.reporterAgentId || undefined,
              messageType: 'system_event',
            });
          } catch { /* source group may have been removed */ }
        }
        const allDone = report.items.length > 0 && report.items.every((entry: any) => entry.done);
        report.status = allDone ? 'resolved' : 'processing';
        if (allDone) {
          report.resolution = report.items.map((entry: any) => `✓ ${entry.text}`).join('\n');
          report.resolvedAt = nowIso();
          report.noChange = false;
          try {
            const sourceConversation = collaboration.ensureDefault(report.sourceProjectId);
            collaboration.appendMessage(report.sourceProjectId, sourceConversation.id, {
              content: `@${report.reporterName || '群大脑'} 建议「${report.title}」整改清单已全部完成：\n${report.resolution}`,
              senderAgentId: report.leaderAgentId || undefined,
              receiverAgentId: report.reporterAgentId || undefined,
              messageType: 'system_event',
            });
          } catch { /* source group may have been removed */ }
        } else {
          report.resolvedAt = undefined;
          report.noChange = false;
          report.resolution = undefined;
        }
        writeSoftwareReports(reports);
        const conversation = collaboration.ensureDefault(projectId);
        collaboration.appendMessage(projectId, conversation.id, {
          content: `${item.done ? '【已处理】' : '【重新打开】'}${item.text}${allDone ? '\n整改清单已全部完成。' : ''}`,
          messageType: 'system_event',
        });
        return writeJson(res, 200, { report });
      }
      const softwareReportDismissMatch = /^\/api\/projects\/([^/]+)\/software-reports\/([^/]+)\/dismiss$/.exec(pathname);
      if (softwareReportDismissMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(softwareReportDismissMatch[1]);
        const reportId = decodeURIComponent(softwareReportDismissMatch[2]);
        const project = store.getProject(projectId);
        if (!project || !isSuggestion(project)) return writeJson(res, 403, { error: '只有建议群可以判断建议' });
        const body = await readBody(req);
        const reason = String(body.reason || '').trim().slice(0, 2000);
        if (!reason) return writeJson(res, 400, { error: '请填写不需要修改的原因' });
        const reports = readSoftwareReports();
        const report = reports.find((item) => item.id === reportId);
        if (!report) return writeJson(res, 404, { error: '建议不存在' });
        report.status = 'resolved';
        report.resolution = `无需修改：${reason}`;
        report.noChange = true;
        report.resolvedAt = nowIso();
        report.updatedAt = nowIso();
        writeSoftwareReports(reports);
        const conversation = collaboration.ensureDefault(projectId);
        collaboration.appendMessage(projectId, conversation.id, {
          content: `【无需修改】${report.title}\n理由：${reason}`,
          messageType: 'system_event',
        });
        try {
          const sourceConversation = collaboration.ensureDefault(report.sourceProjectId);
          collaboration.appendMessage(report.sourceProjectId, sourceConversation.id, {
            content: `@${report.reporterName || '群大脑'} 建议群判断不需要修改：${report.title}\n理由：${reason}`,
            senderAgentId: report.leaderAgentId || undefined,
            receiverAgentId: report.reporterAgentId || undefined,
            messageType: 'system_event',
          });
        } catch { /* source group may have been removed */ }
        return writeJson(res, 200, { report });
      }
      const softwareReportActionMatch = /^\/api\/projects\/([^/]+)\/software-reports\/([^/]+)\/(process|resolve)$/.exec(pathname);
      if (softwareReportActionMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(softwareReportActionMatch[1]);
        const reportId = decodeURIComponent(softwareReportActionMatch[2]);
        const action = softwareReportActionMatch[3];
        const project = store.getProject(projectId);
        if (!project || !isSuggestion(project)) return writeJson(res, 403, { error: '只有建议群可以处理建议' });
        const body = await readBody(req);
        const reports = readSoftwareReports();
        const report = reports.find((item) => item.id === reportId);
        if (!report) return writeJson(res, 404, { error: '建议不存在' });
        const conversation = collaboration.ensureDefault(projectId);
        if (action === 'process') {
          if (reports.some((item) => item.status === 'processing' && item.id !== reportId)) {
            return writeJson(res, 409, { error: '建议群当前还有建议在处理，请先处理再取下一项' });
          }
          if (report.status !== 'queued') return writeJson(res, 409, { error: '该建议不在排队状态' });
          report.status = 'processing'; report.startedAt = nowIso(); report.updatedAt = nowIso();
          writeSoftwareReports(reports);
          collaboration.appendMessage(projectId, conversation.id, {
            content: `【建议群开始讨论】${report.title}\n来源：${report.sourceProjectName} · 提交人：${report.reportedBy || '提交人'}`,
            messageType: 'system_event',
          });
          return writeJson(res, 200, { report });
        }
        if (report.status !== 'processing') return writeJson(res, 409, { error: '请先处理该建议，再标记完成' });
        const resolution = String(body.resolution || '').trim();
        if (!resolution) return writeJson(res, 400, { error: '处理说明必填' });
        report.status = 'resolved'; report.resolution = resolution.slice(0, 2000);
        report.resolvedAt = nowIso(); report.updatedAt = nowIso();
        writeSoftwareReports(reports);
        collaboration.appendMessage(projectId, conversation.id, {
          content: `【建议群已处理】${report.title}\n${report.resolution}`,
          messageType: 'system_event',
        });
        try {
          const sourceConversation = collaboration.ensureDefault(report.sourceProjectId);
          collaboration.appendMessage(report.sourceProjectId, sourceConversation.id, {
            content: `@${report.reporterName || '群大脑'} 建议群已处理「${report.title}」：${report.resolution}`,
            senderAgentId: report.leaderAgentId || undefined,
            receiverAgentId: report.reporterAgentId || undefined,
            messageType: 'system_event',
          });
        } catch { /* source project may have been removed; suggestion record stays */ }
        return writeJson(res, 200, { report });
      }
      const softwareReleaseMatch = /^\/api\/projects\/([^/]+)\/software-release\/approve$/.exec(pathname);
      const softwareReleaseListMatch = /^\/api\/projects\/([^/]+)\/software-release\/candidates$/.exec(pathname);
      if (softwareReleaseListMatch && req.method === 'GET') {
        const projectId = decodeURIComponent(softwareReleaseListMatch[1]);
        const project = store.getProject(projectId);
        if (!project || !isLeadership(project)) return writeJson(res, 403, { error: '只有领导群可以查看候选修复' });
        const candidates = store.readEvents(0, 20000)
          .filter((event) => event.type === 'software_release_candidate' && event.projectId === projectId)
          .map((event) => ({ at: event.at, taskId: event.taskId, ...(event.data as Record<string, unknown>) }))
          .slice(-20).reverse();
        return writeJson(res, 200, { candidates });
      }
      if (softwareReleaseMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(softwareReleaseMatch[1]);
        const project = store.getProject(projectId);
        if (!project || !isLeadership(project)) return writeJson(res, 403, { error: '只有领导群可以批准软件发布' });
        try { assertLegacyWrite(dataDir,project.rootPath,project.id); }
        catch (error) { return writeJson(res,403,{error:(error as Error).message}); }
        const body = await readBody(req);
        const branch = String(body.branch || '').trim();
        const commit = String(body.commit || '').trim();
        if (!/^[A-Za-z0-9._/-]+$/.test(branch) || branch.includes('..')) return writeJson(res, 400, { error: '候选分支无效' });
        try {
          execFileSync('git', ['-C', project.rootPath, 'rev-parse', '--verify', branch], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
        } catch { return writeJson(res, 400, { error: '候选修复分支不存在' }); }
        let merged = '';
        try {
          execFileSync('git', ['-C', project.rootPath, 'merge', '--ff-only', branch], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
        } catch {
          try {
            execFileSync('git', ['-C', project.rootPath, 'merge', '--no-ff', branch, '-m', `lead-fix approved: ${commit || branch}`], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000 });
          } catch (error) { return writeJson(res, 409, { error: '合并候选修复分支失败：' + (error as Error).message }); }
        }
        try { merged = execFileSync('git', ['-C', project.rootPath, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim(); } catch { merged = ''; }
        return writeJson(res, 200, { ok: true, branch, commit, merged, note: '候选修复已合并到软件源码主干；安装包/发布仍需人工执行。' });
      }
      const planChangeListMatch = /^\/api\/projects\/([^/]+)\/plan-changes$/.exec(pathname);
      if (planChangeListMatch && req.method === 'GET') {
        const projectId = decodeURIComponent(planChangeListMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        return writeJson(res, 200, { requests: readPlanChanges().filter((item) => item.projectId === projectId) });
      }
      if (planChangeListMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(planChangeListMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        const body = await readBody(req);
        const title = String(body.title || '').trim();
        const description = String(body.description || '').trim();
        if (!title || !description) return writeJson(res, 400, { error: '小项标题和说明必填' });
        const request = {
          id: newId('pcr'), projectId, title: title.slice(0, 160), description: description.slice(0, 1600),
          reason: String(body.reason || '').trim().slice(0, 800),
          fileClaims: Array.isArray(body.fileClaims) ? body.fileClaims.map(String).slice(0, 20) : [],
          status: 'pending', createdAt: nowIso(), approvedAt: '', approvedBy: '', taskId: '',
        };
        writePlanChanges([...readPlanChanges(), request]);
        return writeJson(res, 201, { request });
      }
      const planChangeDecisionMatch = /^\/api\/projects\/([^/]+)\/plan-changes\/([^/]+)\/(approve|reject)$/.exec(pathname);
      if (planChangeDecisionMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(planChangeDecisionMatch[1]);
        const requestId = decodeURIComponent(planChangeDecisionMatch[2]);
        if (planChangeDecisionMatch[3] !== 'approve') return writeJson(res, 400, { error: '计划变更只能由项目群规划者审批' });
        const requests = readPlanChanges();
        const request = requests.find((item) => item.id === requestId && item.projectId === projectId);
        if (!request) return writeJson(res, 404, { error: '变更申请不存在' });
        if (request.status !== 'pending') return writeJson(res, 409, { error: '该申请已经处理' });
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const leadId = team.members.find((member) => member.isLead)?.agentId || team.assignments?.planner?.primaryAgentId;
        const plannerAgent = settingsCenter.selectAgentExecution('planner', leadId) || settingsCenter.selectAgentExecution('planner');
        if (!plannerAgent) return writeJson(res, 409, { error: '项目群没有可用的规划者 Agent，无法审批' });
        const plannerProvider = settingsCenter.listProviders().find((item) => item.id === plannerAgent.providerId && item.enabled);
        const plannerModel = plannerProvider?.models.find((item) => item.modelId === plannerAgent.model && item.enabled)
          || plannerProvider?.models.find((item) => item.enabled);
        if (!plannerProvider || !plannerModel || plannerProvider.kind === 'codex' || plannerProvider.kind === 'scripted') {
          return writeJson(res, 409, { error: '规划者 Agent 没有可用的对话模型，无法审批' });
        }
        const plannerSecret = settingsCenter.providerSecret(plannerProvider.id);
        if (plannerSecret.storage !== 'readable' || !plannerSecret.apiKey) {
          return writeJson(res, 409, { error: '规划者 Provider 凭据不可用，无法审批' });
        }
        let plannerDecision: { approved?: boolean; reason?: string } = {};
        try {
          const plannerPrompt = [
            '你是项目群的规划者。主计划已经锁定，不能新增主任务。',
            '只判断下面的“加小项”申请是否应作为现有计划下的子项。',
            '范围过大、会改变主计划、与现有任务冲突或信息不足时必须拒绝。',
            `项目：${project.name}`,
            `标题：${request.title}`,
            `说明：${request.description}`,
            `原因：${request.reason || '未填写'}`,
            `声明文件：${(request.fileClaims || []).join(', ') || '未声明'}`,
            '只输出严格 JSON：{"approved":boolean,"reason":"一句话理由"}',
          ].join('\n');
          const restriction = directCapabilityBlock(plannerProvider, plannerModel, 'planner', projectId, plannerAgent.agentId);
          if (restriction) return writeJson(res, 403, { error: restriction });
          const result = await chatWithProvider({
            kind: plannerProvider.kind as 'openai' | 'deepseek' | 'qwen' | 'claude' | 'doubao' | 'custom',
            apiKey: plannerSecret.apiKey, model: plannerModel.modelId, baseUrl: plannerProvider.baseUrl,
            messages: [{ role: 'system', content: '你是严格的项目规划审批者，只输出 JSON。' }, { role: 'user', content: plannerPrompt }],
            maxOutputTokens: 300,
          });
          if (!result.ok) return writeJson(res, 409, { error: `规划者审批调用失败：${result.reason || '未知错误'}` });
          const text = String(result.content || '').replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
          plannerDecision = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1));
        } catch (error) {
          return writeJson(res, 409, { error: `规划者审批结果无法解析，申请保持待审批：${(error as Error).message}` });
        }
        if (plannerDecision.approved !== true) {
          request.status = 'rejected'; request.approvedAt = nowIso();
          request.approvedBy = `planner:${plannerAgent.name}`;
          request.decisionReason = String(plannerDecision.reason || '规划者拒绝');
          writePlanChanges(requests);
          return writeJson(res, 200, { request, approved: false, reason: request.decisionReason });
        }
        const tasks = store.listTasks(projectId);
        const parent = [...tasks].reverse().find((task) => task.status === 'Completed') || tasks[tasks.length - 1];
        if (!parent) return writeJson(res, 409, { error: '还没有已执行的任务，不能生成子项' });
        const agent = settingsCenter.selectAgentExecution('worker');
        if (!agent) return writeJson(res, 409, { error: '没有可用的开发 Agent' });
        const task = store.createTask({
          ...parent, id: newId('task'), taskKey: `${parent.taskKey}:change:${requestId}`, inputHash: requestId,
          title: request.title, description: request.description, role: 'worker', status: 'Pending',
          priority: parent.priority, dependsOn: [], fileClaims: request.fileClaims.length ? request.fileClaims : parent.fileClaims,
          acceptance: { ...parent.acceptance, expectedFiles: request.fileClaims.length ? request.fileClaims : parent.acceptance.expectedFiles },
          provider: agent.provider, providerId: agent.providerId, model: agent.model,
          agentProfileId: agent.agentId, agentName: agent.name, agentPermissions: agent.permissions,
          attempts: 0, repairCycles: 0, parentTaskId: parent.id, orchestrationId: undefined,
          createdAt: nowIso(), updatedAt: nowIso(), startedAt: undefined, completedAt: undefined,
          blockedReason: undefined, lastError: undefined,
        });
        request.status = 'approved'; request.approvedAt = nowIso();
        request.approvedBy = `planner:${plannerAgent.name}`;
        request.decisionReason = String(plannerDecision.reason || '规划者批准');
        request.taskId = task.id;
        writePlanChanges(requests);
        return writeJson(res, 201, { request, task, approved: true, reason: request.decisionReason });
      }
      const discussMatch = /^\/api\/projects\/([^/]+)\/discuss$/.exec(pathname);
      if (discussMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(discussMatch[1]);
        const body = await readBody(req);
        const goal = String(body.goal || '').trim();
        const bossFeedback = String(body.feedback || '').trim().slice(0, 1200);
        if (!goal) return writeJson(res, 400, { error: '讨论内容必填' });
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const members = team.members.filter((member) => member.enabled);
        if (!members.length) return writeJson(res, 409, { error: '项目群没有启用的成员' });
        const resolve = (agentId: string) => {
          const agent = settingsCenter.listAgents().find((item) => item.id === agentId);
          if (!agent) return null;
          const provider = settingsCenter.listProviders().find((item) => item.id === agent.providerId && item.enabled);
          const model = provider?.models.find((item) => item.modelId === agent.modelId && item.enabled)
            || provider?.models.find((item) => item.enabled);
          if (!provider || !model || provider.kind === 'codex' || provider.kind === 'scripted') return null;
          try {
            const secret = settingsCenter.providerSecret(provider.id);
            if (secret.storage !== 'readable' || !secret.apiKey) return null;
            return { agent, provider, model, apiKey: secret.apiKey };
          } catch { return null; }
        };
        const leadMember = members.find((member) => member.isLead)
          || members.find((member) => ['planner', 'integrator'].includes(member.projectRole))
          || members[0];
        const ordered = [leadMember, ...members.filter((member) => member.agentId !== leadMember.agentId)];
        const chosen = ordered.map((member) => ({ member, resolved: resolve(member.agentId) })).filter((item) => item.resolved).slice(0, 4);
        if (!chosen.length) return writeJson(res, 409, { error: '项目群没有可用的真实对话模型' });
        const conversation = collaboration.ensureDefault(projectId);
        const shared = engineeringRules.selectRules({ text: goal, role: 'planner', projectId, stage: 'discussion' })
          .filter((rule) => rule.key.startsWith('experience:')).slice(0, 3)
          .map((rule) => `- ${rule.content}`).join('\n').slice(0, 900);
        const experienceText = shared ? `\n团队共享经验（必须避免重复犯错）：\n${shared}` : '';
        const roleLabel: Record<string, string> = { planner: '负责人', worker: '开发', reviewer: '审查', tester: '测试', integrator: '集成/交付', fixer: '修复' };
        const tone: Record<string, string> = {
          planner: '性格果断、直接、有担当：你拍板并承担结果，不搞平等投票。',
          worker: '性格务实、直接、有工程判断：你会说明风险，也会提出更好的实现建议，但最终服从负责人。',
          reviewer: '性格严谨、略带怀疑：你负责挑问题，允许提出异议和建议，但不擅自改主计划。',
          tester: '性格谨慎、重证据：你只认测试结果和复现步骤，可以要求补充验证。',
          integrator: '性格稳健、交付导向：你关注合并风险、验收和可回滚性。',
          fixer: '性格克制、聚焦问题：你只修根因，不做无关改动。',
        };
        const records = [];
        let leadMessage = '';
        for (const item of chosen) {
          const resolved = item.resolved!;
          const role = roleLabel[item.member.projectRole] || roleLabel[resolved.agent.role] || '成员';
          const isLead = item.member.agentId === leadMember.agentId;
          if (directCapabilityBlock(resolved.provider, resolved.model, isLead ? 'planner' : item.member.projectRole, projectId, resolved.agent.id)) continue;
          const persona = (resolved.agent.systemPrompt || resolved.agent.description || '').slice(0, 260);
          const system = isLead
            ? `你是项目群负责人和规划者。${tone.planner} 你有权决定方案和分工，必须直接下发任务，不搞平等投票；可以听取成员建议，但最终由你裁决并对结果负责。${persona}${experienceText} 只输出1-3句中文，明确谁负责什么、验收标准是什么，不要长篇。`
            : `你是项目群的${role}。${tone[resolved.agent.role] || tone.worker} 你尊重负责人的最终决定，但必须提出自己的专业判断、一条建议或异议；不能自行修改主计划。${persona}${experienceText} 只输出1-2句中文，不要长篇。`;
          const user = isLead
            ? `用户任务：${goal}${bossFeedback ? `\nBOSS 对上一版方案不满意，必须针对以下反馈重做：${bossFeedback}` : ''}\n请作为负责人判定可行方案、任务拆分和负责人分工，直接对团队下发；必须用 @成员名 明确每项任务交给谁；对后续结果负责。`
            : `用户任务：${goal}\n负责人刚才下发：${leadMessage}\n请以${role}身份回应负责人：你负责的部分、风险、建议或需要确认的事项。你有建议权，但不要越权改主计划。`;
          const result = await chatWithProvider({
            kind: resolved.provider.kind as 'openai' | 'deepseek' | 'qwen' | 'claude' | 'doubao' | 'custom',
            apiKey: resolved.apiKey, model: resolved.model.modelId, baseUrl: resolved.provider.baseUrl,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            maxOutputTokens: 240,
          });
          if (!result.ok || !String(result.content || '').trim()) continue;
          const content = String(result.content).replace(/\s+/g, ' ').trim().slice(0, 700);
          if (isLead) leadMessage = content;
          const message = collaboration.appendMessage(projectId, conversation.id, {
            senderAgentId: resolved.agent.id, content, messageType: 'agent_message',
          });
          records.push({ id: message.id, agentId: resolved.agent.id, agentName: resolved.agent.name, role, content, isLead });
        }

        // Second brain pass: reconcile member feedback and issue one final
        // proposal to the BOSS. This is the only message that can unlock
        // "开始任务" in the client.
        const finalLead = chosen.find((item) => item.member.agentId === leadMember.agentId)?.resolved
          || chosen.find((item) => item.resolved)?.resolved;
        if (finalLead) {
          const memberOpinions = records
            .filter((record) => !record.isLead && record.content)
            .map((record) => record.agentName + ': ' + record.content)
            .join('\n');
          const mentionNames = records.filter((record) => !record.isLead).map((record) => '@' + record.agentName).join(' ');
          const finalSystem = [
            '你是项目群的最终负责人。你必须综合成员意见，向 BOSS 输出唯一最终方案。',
            '必须用 @成员名 明确谁负责哪一部分；说明交付文件、验收标准、主要风险和团队已达成一致。',
            '不要输出思考过程，不要长篇解释。最后一句必须明确：等待 BOSS 确认后开始任务。',
          ].join('\n');
          const finalUser = [
            '用户需求：' + goal,
            bossFeedback ? 'BOSS 对上一版方案的反馈：' + bossFeedback : '',
            memberOpinions ? '团队成员意见：\n' + memberOpinions : '',
            '请现在给 BOSS 一条最终统一答复。',
          ].filter(Boolean).join('\n\n');
          let finalContent = '';
          try {
            if (finalLead.provider.kind === 'codex') {
              const codexReply = await chatWithCodex({
                messages: [{ role: 'system', content: finalSystem }, { role: 'user', content: finalUser }],
                cwd: project.rootPath || baseDir,
                timeoutMs: 120_000,
                model: finalLead.model.modelId,
              });
              if (codexReply.ok) finalContent = String(codexReply.content || '').trim();
            } else {
              const finalReply = await chatWithProvider({
                kind: finalLead.provider.kind as 'openai' | 'deepseek' | 'qwen' | 'claude' | 'doubao' | 'custom',
                apiKey: finalLead.apiKey,
                model: finalLead.model.modelId,
                baseUrl: finalLead.provider.baseUrl,
                messages: [{ role: 'system', content: finalSystem }, { role: 'user', content: finalUser }],
                maxOutputTokens: 560,
              });
              if (finalReply.ok) finalContent = String(finalReply.content || '').trim();
            }
          } catch { /* proposal remains unavailable; do not fake one */ }
          if (finalContent) {
            const finalMessage = collaboration.appendMessage(projectId, conversation.id, {
              senderAgentId: finalLead.agent.id,
              messageType: 'proposal_final',
              content: (mentionNames ? mentionNames + '\n' : '') + finalContent.slice(0, 1800),
            });
            records.push({ id: finalMessage.id, agentId: finalLead.agent.id, agentName: finalLead.agent.name, role: '负责人', content: finalMessage.content, isLead: true });
            return writeJson(res, 201, {
              conversationId: conversation.id,
              messages: records,
              proposal: {
                id: finalMessage.id,
                goal,
                status: 'awaiting_boss',
                feedback: bossFeedback || '',
                leadAgentId: finalLead.agent.id,
                memberAgentIds: records.filter((record) => !record.isLead).map((record) => record.agentId),
              },
            });
          }
        }
        if (!records.length) return writeJson(res, 409, { error: '规划者和成员均未能产生真实回复' });
        return writeJson(res, 201, { conversationId: conversation.id, messages: records });
      }
      const assignMatch = /^\/api\/projects\/([^/]+)\/assign$/.exec(pathname);
      if (assignMatch && req.method === 'POST') {
        const projectId = decodeURIComponent(assignMatch[1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        if (isSuggestion(project)) return writeJson(res, 409, { error: '建议群只能讨论建议，不能分配代码任务' });
        const body = await readBody(req);
        const goal = String(body.goal || '').trim().slice(0, 4000);
        if (!goal) return writeJson(res, 400, { error: '方案目标不能为空' });
        const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const allAgents = settingsCenter.listAgents();
        const providers = settingsCenter.listProviders();
        const quota = await readQuotaSnapshot(false, providerQuotaKeys());
        const members = team.members.filter((member) => member.enabled)
          .map((member) => ({ member, agent: allAgents.find((agent) => agent.id === member.agentId) }))
          .filter((item): item is { member: typeof team.members[number]; agent: NonNullable<typeof allAgents[number]> } => Boolean(item.agent));
        const strengthLabels: Record<string, string> = {
          architecture: '架构设计', planning: '任务规划', review: '代码审查', reasoning: '复杂推理',
          tools: '工具调用', code: '代码实现', 'long-context': '长上下文', 'low-cost': '低成本',
          chinese: '中文表达', docs: '文档写作', frontend: '前端界面', fast: '快速响应',
          summarize: '总结归纳', requirements: '需求分析', agentic: '自主执行',
          'repo-editing': '仓库级改码', 'multi-file': '多文件修改', refactor: '重构', tests: '测试',
        };
        const modelStrengths = (kind: string, modelId: string): string[] => {
          const model = String(modelId || '').toLowerCase();
          if (kind === 'openai') {
            if (/gpt-6|gpt-5|sol|o\d/.test(model)) return ['architecture', 'planning', 'review', 'reasoning', 'tools', 'code'];
            return ['reasoning', 'tools', 'code'];
          }
          if (kind === 'codex') return ['repo-editing', 'multi-file', 'refactor', 'tests', 'agentic', 'code', 'review'];
          if (kind === 'deepseek') return ['code', 'reasoning', 'long-context', 'low-cost'];
          if (kind === 'qwen') return ['chinese', 'docs', 'frontend', 'fast', 'code'];
          if (kind === 'doubao') return ['chinese', 'fast', 'summarize', 'requirements', 'code'];
          if (kind === 'custom') {
            if (/glm/i.test(model)) return ['chinese', 'reasoning', 'code', 'agentic'];
            if (/deepseek/i.test(model)) return ['code', 'long-context', 'low-cost', 'agentic'];
            if (/claude/i.test(model)) return ['long-context', 'review', 'architecture', 'code'];
            return ['agentic', 'code', 'long-context', 'review'];
          }
          return ['reasoning'];
        };
        const suitableFor = (text: string, strengths: string[]): boolean => {
          const value = String(text || '');
          const codeTask = /代码|实现|开发|修复|重构|bug|接口|前端|后端|数据库|测试|部署|脚本|worktree|commit|api/i.test(value);
          const analysisTask = /方案|需求|分析|文档|总结|报告|审查|设计|规划/i.test(value);
          if (codeTask) return strengths.some((item) => ['code', 'agentic', 'repo-editing', 'refactor', 'tests', 'frontend', 'architecture'].includes(item));
          if (analysisTask) return strengths.some((item) => ['architecture', 'planning', 'review', 'reasoning', 'chinese', 'docs', 'summarize', 'requirements'].includes(item));
          return true;
        };
        const modelStatus = (agent: typeof allAgents[number]) => {
          const provider = providers.find((item) => item.id === agent.providerId && item.enabled);
          const model = provider?.models.find((item) => item.id === agent.modelId && item.enabled);
          const remaining = typeof model?.balanceUsd === 'number' ? model.balanceUsd : undefined;
          const quotaUsd = typeof model?.quotaUsd === 'number' ? model.quotaUsd : undefined;
          const kind = String(provider?.kind || '');
          const strengths = provider ? (Array.isArray(model?.strengths) && model.strengths.length ? model.strengths.map(String) : modelStrengths(kind, model?.modelId || '')) : [];
          let externalOk = true;
          let externalLabel = '';
          let fiveHourRemaining: number | undefined;
          let weeklyRemaining: number | undefined;
          let quotaReadable = true;
          if (kind === 'deepseek' && quota.deepseek?.ok) {
            externalOk = quota.deepseek.available !== false && Number(quota.deepseek.total || 0) > 0;
            externalLabel = `${quota.deepseek.currency || ''} ${Number(quota.deepseek.total || 0).toFixed(2)}`;
          } else if (kind === 'codex' && quota.codex?.ok) {
            fiveHourRemaining = Math.max(0, 100 - Number(quota.codex.primaryUsed || 0));
            const hasWeekly = quota.codex.secondaryUsed !== undefined && quota.codex.secondaryUsed !== null;
            weeklyRemaining = hasWeekly ? Math.max(0, 100 - Number(quota.codex.secondaryUsed || 0)) : undefined;
            externalOk = fiveHourRemaining > 20 && (!hasWeekly || Number(weeklyRemaining) > 20);
            externalLabel = hasWeekly
              ? `5小时剩余 ${fiveHourRemaining.toFixed(0)}% · 每周剩余 ${Number(weeklyRemaining).toFixed(0)}%`
              : `本期剩余 ${fiveHourRemaining.toFixed(0)}%（该套餐无周窗口）`;
          } else if (kind === 'codex') {
            externalOk = false;
            quotaReadable = false;
            externalLabel = 'Codex 额度未知，暂不分配';
          } else if (provider?.kind === 'custom' && /kimi|moonshot/i.test(provider.name) && quota.moonshot?.ok) {
            const kimiBalance = Number(quota.moonshot.total || 0);
            externalOk = kimiBalance > 0 && quota.moonshot.available !== false;
            externalLabel = `${quota.moonshot.currency || 'CNY'} ${kimiBalance.toFixed(2)}`;
          } else if (kind === 'qwen' && (quota.qwen?.ok || quota.aliyun?.ok)) {
            const qwenBalance = Number(quota.qwen?.remaining ?? quota.aliyun?.total ?? 0);
            externalOk = qwenBalance > 0;
            externalLabel = `${quota.aliyun?.currency || 'CNY'} ${qwenBalance.toFixed(2)}`;
          } else if (kind === 'doubao' && quota.volcengine?.ok) {
            const freeRemaining = Number(quota.volcengine.freeRemainingTokens ?? 0);
            externalOk = freeRemaining > 0;
            externalLabel = freeRemaining > 0 ? `免费 ${Math.round(freeRemaining).toLocaleString('zh-CN')} tok` : `${quota.volcengine.currency || 'CNY'} ${Number(quota.volcengine.total || 0).toFixed(2)}`;
          } else if (provider?.name === 'WorkBuddy CLI' && quota.workbuddy?.ok) {
            const credits = Number(quota.workbuddy.credits || 0);
            externalOk = credits > 0;
            externalLabel = `积分 ${Math.round(credits).toLocaleString('zh-CN')}`;
          } else if (typeof remaining === 'number') {
            externalLabel = `余额 $${remaining.toFixed(2)}`;
          }
          return { provider, model, remaining, quota: quotaUsd, strengths, fiveHourRemaining, weeklyRemaining, quotaReadable, externalOk, externalLabel, available: Boolean(provider && model && externalOk && (remaining === undefined || remaining > 0) && (quotaUsd === undefined || quotaUsd > 0)) };
        };
        const codexEligible = (status: ReturnType<typeof modelStatus>, mode: 'brain' | 'task' | 'review') => {
          if (status.provider?.kind !== 'codex') return status.available;
          if (!status.quotaReadable) return false;
          const fiveHour = status.fiveHourRemaining ?? 0;
          const weekly = status.weeklyRemaining ?? 0;
          return fiveHour > (mode === 'task' ? 30 : 20) && weekly > 20;
        };
        const brainPlanFor = (goalText: string): { mode: 'simple' | 'complex'; order: ProviderKind[]; reason: string } => {
          const text = String(goalText || '');
          const complex = text.length > 180 || /架构|重构|迁移|并发|安全|数据库|部署|多文件|性能|协议|设计|调试|修复|bug|feature|api|重构/i.test(text);
          return complex
            ? { mode: 'complex', order: ['openai', 'codex', 'qwen', 'deepseek'], reason: '复杂任务优先 GPT；GPT 不可用再按 Codex → Qwen → DeepSeek 降级' }
            : { mode: 'simple', order: ['deepseek', 'qwen', 'codex', 'openai'], reason: '简单任务优先低成本模型；GPT 只作最后兜底，避免不必要的高费用' };
        };
        const brainPlan = brainPlanFor(goal);
        const supportedBrainKinds = new Set(['openai', 'codex', 'qwen', 'deepseek', 'custom', 'doubao']);
        const brainOrder = [
          ...brainPlan.order,
          ...[...new Set(members.map(({ agent }) => String(modelStatus(agent).provider?.kind || '')))]
            .filter((kind) => kind && kind !== 'scripted' && supportedBrainKinds.has(kind) && !brainPlan.order.includes(kind as ProviderKind)),
        ] as ProviderKind[];
        if (body.preview === true) {
          const models = members.map(({ member, agent }) => {
            const status = modelStatus(agent);
            const kind = String(status.provider?.kind || '');
            const codexFive = status.fiveHourRemaining ?? 0;
            const codexWeekly = status.weeklyRemaining ?? 0;
            const brainEligible = brainOrder.includes(kind as ProviderKind) && (kind === 'codex' ? codexEligible(status, 'brain') : status.available);
            const taskEligible = kind === 'codex' ? codexEligible(status, 'task') : status.available;
            const reviewEligible = kind === 'codex' ? codexEligible(status, 'review') : status.available;
            let reason = '余额/额度充足';
            if (!status.provider || !status.model) reason = '未配置服务商或模型';
            else if (kind === 'codex' && !status.quotaReadable) reason = 'Codex 额度状态不可读，暂不参与';
            else if (kind === 'codex' && (codexFive <= 20 || codexWeekly <= 20)) reason = `Codex 额度不足（5小时 ${codexFive.toFixed(0)}%，每周 ${codexWeekly.toFixed(0)}%）`;
            else if (!status.available) reason = '余额或额度不足';
            else if (kind === 'codex' && !taskEligible) reason = `可当大脑/审查，但开发任务需 5小时 >30%（当前 ${codexFive.toFixed(0)}%）`;
            else if (brainEligible) reason = '可用，可参与分配';
            return {
              agentId: agent.id, agentName: agent.name, role: member.projectRole,
              provider: status.provider?.name || kind || '未配置', kind,
              model: status.model?.modelId || agent.modelId,
              balance: status.externalLabel || (typeof status.remaining === 'number' ? `${status.remaining}` : '未知'),
              strengths: status.strengths,
              strengthLabels: status.strengths.map((tag) => strengthLabels[tag] || tag),
              available: status.available, brainEligible, taskEligible, reviewEligible,
              isBrain: false, reason,
            };
          });
          const brain = brainOrder
            .map((kind) => models.find((model) => model.kind === kind && model.brainEligible))
            .find((model) => Boolean(model));
          for (const model of models) model.isBrain = Boolean(brain && model.agentId === brain.agentId);
          const skipped = models.filter((model) => !model.available || !model.taskEligible);
          return writeJson(res, 200, {
            preview: true,
            brainMode: brainPlan.mode,
            brainReason: brainPlan.reason,
            brain: brain ? { agentId: brain.agentId, name: brain.agentName, provider: brain.provider, model: brain.model, balance: brain.balance } : null,
            models,
            skipped,
          });
        }
        const brainCandidates = members
          .map((item) => ({ item, status: modelStatus(item.agent), kind: String(modelStatus(item.agent).provider?.kind || '') as ProviderKind }))
          .filter((entry) => brainOrder.includes(entry.kind) && (entry.kind === 'codex' ? codexEligible(entry.status, 'brain') : entry.status.available))
          .sort((a, b) => brainOrder.indexOf(a.kind) - brainOrder.indexOf(b.kind) || b.item.member.priority - a.item.member.priority);
        if (!brainCandidates.length) return writeJson(res, 409, { error: `按 ${brainPlan.order.join(' → ')} 顺序没有可用的大脑模型` });
        const teamBrief = members.map(({ member, agent }) => {
          const status = modelStatus(agent);
          return {
            agentId: agent.id,
            name: agent.name,
            role: member.projectRole,
            model: status.model?.modelId || agent.modelId,
            remainingUsd: status.remaining,
            quotaUsd: status.quota,
            localBalance: status.externalLabel || '未知',
            strengths: status.strengths,
            fiveHourRemaining: status.fiveHourRemaining,
            weeklyRemaining: status.weeklyRemaining,
            quotaReadable: status.quotaReadable,
            codexTaskEligible: codexEligible(status, 'task'),
            codexReviewEligible: codexEligible(status, 'review'),
            available: status.available,
          };
        });
        const brainMessages = [
          { role: 'system' as const, content: `软件硬规则：\n${MODEL_HARD_RULES.map((rule) => `- ${rule}`).join('\n')}\n\n${settingsCenter.publicSkillsPrompt()}` },
          { role: 'system' as const, content: '你是项目总指挥。先用成员 strengths 强项标签和余额/额度选模型，选中后再给每个任务赋 role 权限边界：worker 只改声明文件、reviewer 只读审查、tester 只读并跑测试、integrator 只做合并交付、planner 只读规划；不能越界。不要用职务反向决定模型。每个 assignment 必须包含完整任务内容与最小权限：title、description、files（本任务允许修改的具体文件，不能为空时写空数组）、permissions（只能从 project.read,file.read,file.write,terminal,git,task.integrate 里选当前任务真正需要的）、acceptance（验收标准或命令）、testRequired（代码/需要验证的行为填 true；纯文档/方案/文案/总结类填 false，由你判断是否需要最终测试）。Codex 规则：当大脑时 fiveHourRemaining > 20 且 weeklyRemaining > 20；做开发任务时 fiveHourRemaining > 30 且 weeklyRemaining > 20；做审查时 fiveHourRemaining > 20 且 weeklyRemaining > 20；额度状态必须可读取。余额/额度不足或 available=false 的成员不要分配。简单任务只分配1个模型，不要全员。必须返回严格 JSON，不要 Markdown。' },
          { role: 'user' as const, content: `目标：${goal}\n\n团队模型：${JSON.stringify(teamBrief)}\n\n返回：{"mode":"single|subset|all","reason":"一句话","assignments":[{"agentId":"...","role":"worker|reviewer|tester|integrator|planner","title":"具体任务","description":"完整任务内容","files":["允许修改的文件"],"permissions":["file.read","file.write"],"acceptance":"验收标准或命令","testRequired":true,"reason":"为什么由它做"}]}` },
        ];
        let selected: typeof brainCandidates[number] | undefined;
        let parsed: any = null;
        let lastError = '';
        for (const entry of brainCandidates) {
          const status = entry.status;
          const provider = status.provider!;
          const model = status.model!;
          const restriction = directCapabilityBlock(provider, model, 'planner', projectId);
          if (restriction) { lastError = restriction; continue; }
          try {
            let content = '';
            if (provider.kind === 'codex') {
              const codexReply = await chatWithCodex({ messages: brainMessages, cwd: project.rootPath || baseDir, timeoutMs: 120_000, model: model.modelId });
              if (!codexReply.ok || !codexReply.content) { lastError = `${provider.name}: ${codexReply.reason || '无回复'}`; continue; }
              content = codexReply.content;
            } else {
              const resolved = settingsCenter.providerSecret(provider.id);
              if (resolved.storage !== 'readable' || !resolved.apiKey) { lastError = `${provider.name}: 凭据不可用`; continue; }
              const apiReply = await chatWithProvider({
                kind: provider.kind as 'openai' | 'deepseek' | 'qwen',
                apiKey: resolved.apiKey,
                model: model.modelId,
                baseUrl: provider.baseUrl,
                messages: brainMessages,
                maxOutputTokens: 16384,
              });
              if (!apiReply.ok || !apiReply.content) { lastError = `${provider.name}: ${apiReply.reason || '无回复'}`; continue; }
              content = apiReply.content;
            }
            let candidateParsed: any = null;
            try { candidateParsed = JSON.parse(String(content).replace(/^```(?:json)?\s*|\s*```$/g, '')); } catch { candidateParsed = null; }
            if (!candidateParsed || !Array.isArray(candidateParsed.assignments)) { lastError = `${provider.name}: 返回格式无效`; continue; }
            parsed = candidateParsed;
            selected = entry;
            break;
          } catch (error) {
            lastError = `${provider.name}: ${(error as Error).message}`;
          }
        }
        if (!selected) return writeJson(res, 502, { error: `所有大脑模型均不可用：${lastError || '未知错误'}` });
        const candidate = selected.item;
        const commanderStatus = selected.status;
        const provider = commanderStatus.provider!;
        const model = commanderStatus.model!;
        const rawAssignments = Array.isArray(parsed?.assignments) ? parsed.assignments : [];
        const normalizeAssignmentRole = (value: unknown, title: string): string => {
          const raw = String(value || '').toLowerCase();
          const aliases: Record<string, string> = {
            plan: 'planner', planner: 'planner', build: 'worker', worker: 'worker', developer: 'worker', fixer: 'worker',
            review: 'reviewer', reviewer: 'reviewer', test: 'tester', tester: 'tester', deliver: 'integrator', integrator: 'integrator',
          };
          if (aliases[raw]) return aliases[raw];
          if (/审查|review|检查/i.test(title)) return 'reviewer';
          if (/测试|test|验收/i.test(title)) return 'tester';
          if (/交付|合并|集成|integrat|deliver/i.test(title)) return 'integrator';
          if (/方案|规划|plan|设计/i.test(title)) return 'planner';
          return 'worker';
        };
        const roleDefaultPermissions: Record<string, string[]> = {
          planner: ['project.read', 'file.read'],
          worker: ['project.read', 'file.read', 'file.write'],
          reviewer: ['project.read', 'file.read'],
          tester: ['project.read', 'file.read'],
          integrator: ['project.read', 'file.read', 'git', 'task.integrate'],
        };
        const validAssignments = rawAssignments
          .map((item: any) => {
            const role = normalizeAssignmentRole(item.role, String(item.title || ''));
            const cap = ROLE_PERMISSION_CAPS[role] || [];
            const requestedPermissions = Array.isArray(item.permissions)
              ? item.permissions.map((permission: unknown) => String(permission))
              : roleDefaultPermissions[role] || [];
            const permissions = [...new Set(requestedPermissions.filter((permission: string) => cap.includes(permission as any)))];
            const files = (Array.isArray(item.files) ? item.files : []).map((file: unknown) => {
              try { return normalizeClaimPath(String(file)); } catch { return null; }
            }).filter((file: string | null): file is string => Boolean(file));
            return {
              agent: members.find((entry) => entry.agent.id === item.agentId),
              role,
              title: String(item.title || '').trim(),
              description: String(item.description || item.title || '').trim(),
              files,
              permissions: permissions.length ? permissions : (roleDefaultPermissions[role] || []).filter((permission) => cap.includes(permission as any)),
              acceptance: String(item.acceptance || '').trim(),
              testRequired: typeof item.testRequired === 'boolean' ? item.testRequired : !/文档|说明|总结|分析|方案|报告|文案|审查|review|plan/i.test(`${item.title || ''} ${item.description || ''}`),
              reason: String(item.reason || '').trim(),
            };
          })
          .filter((item: any) => item.agent && item.title)
          .slice(0, 5);
        const eligibleAssignments = validAssignments.filter((item: any) => {
          const status = modelStatus(item.agent.agent);
          const reviewAssignment = /审查|review|检查/i.test(`${goal} ${item.title}`) || String(item.agent.member.projectRole).toLowerCase() === 'reviewer';
          const quotaOk = status.provider?.kind === 'codex' ? codexEligible(status, reviewAssignment ? 'review' : 'task') : status.available;
          return quotaOk && suitableFor(`${goal} ${item.title}`, status.strengths);
        });
        let assignments = eligibleAssignments;
        if (!assignments.length) {
          const reviewGoal = /审查|review|检查/i.test(goal);
          const fallback = members.find((item) => {
            const status = modelStatus(item.agent);
            const quotaOk = status.provider?.kind === 'codex' ? codexEligible(status, reviewGoal ? 'review' : 'task') : status.available;
            return quotaOk && suitableFor(goal, status.strengths);
          });
          if (fallback) {
            const role = normalizeAssignmentRole(undefined, goal);
            const cap = ROLE_PERMISSION_CAPS[role] || [];
            assignments = [{
              agent: fallback, role, title: goal, description: goal, files: [],
              permissions: (roleDefaultPermissions[role] || []).filter((permission) => cap.includes(permission as any)),
              acceptance: '', testRequired: !/文档|说明|总结|分析|方案|报告|文案|审查|review|plan/i.test(goal), reason: '总指挥原分配不适合或额度不足，已按能力与余额重新匹配',
            }];
          }
        }
        if (!assignments.length) return writeJson(res, 409, { error: '没有同时满足能力匹配和余额/额度要求的模型，未分配任务' });
        const acceptanceFor = (item: any): { file: string; args: string[]; display: string; expectedFiles?: string[]; timeoutMs?: number } => {
          const text = String(item.acceptance || '').trim();
          if (!item.testRequired || !text) return { file: process.execPath, args: ['-e', '0'], display: '按任务策略跳过验收测试' };
          const tokens = text.match(/"[^"]*"|'[^']*'|\S+/g)?.map((token) => token.replace(/^["']|["']$/g, '')) || [];
          if (!tokens.length) return { file: process.execPath, args: ['-e', '0'], display: text };
          const command = tokens[0].toLowerCase();
          if (command === 'node' || command === 'node.exe') return { file: process.execPath, args: tokens.slice(1), display: text, expectedFiles: item.files };
          if (command === 'npm' || command === 'npx' || command === 'pnpm' || command === 'yarn') {
            return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', text], display: text, expectedFiles: item.files };
          }
          return { file: process.env.ComSpec || 'cmd.exe', args: ['/d', '/s', '/c', text], display: text, expectedFiles: item.files };
        };
        const createdTasks = assignments.map((item: any) => {
          const provider = providers.find((entry) => entry.id === item.agent.agent.providerId);
          const status = modelStatus(item.agent.agent);
          return store.createTask({
            id: newId('task'),
            projectId,
            taskKey: newId('assign'),
            inputHash: newId('hash'),
            title: item.title,
            description: item.description || item.title,
            role: item.role as import('./core/types').AgentRole,
            status: 'Pending',
            priority: 50,
            dependsOn: [],
            fileClaims: item.files || [],
            acceptance: acceptanceFor(item),
            provider: provider?.kind || 'scripted',
            providerId: provider?.id,
            model: status.model?.modelId || item.agent.agent.modelId,
            agentProfileId: item.agent.agent.id,
            agentName: item.agent.agent.name,
            agentPermissions: item.permissions,
            agentLifecycle: 'ENABLED',
            testRequired: item.testRequired,
            attempts: 0,
            maxAttempts: 2,
            repairCycles: 0,
            maxRepairCycles: 1,
            timeoutMs: 120_000,
            createdAt: nowIso(),
            updatedAt: nowIso(),
          });
        });
        const mode = parsed?.mode === 'all' || parsed?.mode === 'subset' || parsed?.mode === 'single' ? parsed.mode : (assignments.length === 1 ? 'single' : 'subset');
        const reason = String(parsed?.reason || '').trim().slice(0, 500);
        const conversation = collaboration.ensureDefault(projectId);
        const lines = assignments.map((item: any, index: number) => `${index + 1}. ${item.title} → ${item.agent.agent.name}（${item.role}，${modelStatus(item.agent.agent).model?.modelId || item.agent.agent.modelId}）\n   任务内容：${item.description || item.title}\n   允许文件：${item.files?.length ? item.files.join(', ') : '无（只读/规划）'}\n   权限：${(item.permissions || []).join(', ') || '只读'}\n   验证：${item.testRequired ? '需要验收测试' : '直接提交/发布，不强制测试'}${item.acceptance ? `\n   验收：${item.acceptance}` : ''}${item.reason ? `\n   原因：${item.reason}` : ''}`);
        const assignmentMessage = collaboration.appendMessage(projectId, conversation.id, {
          content: `【总指挥 ${candidate.agent.name} · ${model.modelId} · ${brainPlan.mode === 'simple' ? '简单任务低成本大脑' : '复杂任务大脑'}】本轮 ${mode === 'single' ? '只启用 1 个模型' : mode === 'all' ? '启用全部模型' : `启用 ${assignments.length} 个模型`}。${brainPlan.reason}${reason ? '\n' + reason : ''}\n${lines.join('\n')}`,
          messageType: 'system_event',
        });
        store.updateProject(projectId, { leadAgentId: candidate.agent.id });
        store.appendEvent('project_brain_assigned', { projectId, data: { agentId: candidate.agent.id, name: candidate.agent.name, mode: brainPlan.mode } });
        return writeJson(res, 201, {
          commander: { agentId: candidate.agent.id, name: candidate.agent.name, provider: provider.kind, model: model.modelId, remainingUsd: commanderStatus.remaining, quotaUsd: commanderStatus.quota, localBalance: commanderStatus.externalLabel || '未知' },
          brainMode: brainPlan.mode,
          brainReason: brainPlan.reason,
          tasks: createdTasks.map((task: any) => ({ id: task.id, title: task.title, role: task.role, status: task.status, testRequired: task.testRequired })),
          mode,
          reason,
          assignments: assignments.map((item: any) => ({ agentId: item.agent.agent.id, agentName: item.agent.agent.name, role: item.role, model: modelStatus(item.agent.agent).model?.modelId || item.agent.agent.modelId, title: item.title, description: item.description, files: item.files, permissions: item.permissions, acceptance: item.acceptance, testRequired: item.testRequired, reason: item.reason })),
          message: assignmentMessage,
        });
      }
      const conversationListMatch = /^\/api\/projects\/([^/]+)\/conversations$/.exec(pathname);
      if (conversationListMatch && (req.method === 'GET' || req.method === 'POST')) {
        const projectId = decodeURIComponent(conversationListMatch[1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        if (req.method === 'GET') {
          collaboration.ensureDefault(projectId);
          return writeJson(res, 200, { conversations: collaboration.listConversations(projectId) });
        }
        const body = await readBody(req);
        return writeJson(res, 201, { conversation: collaboration.createConversation(projectId, String(body.title || '项目协作')) });
      }
      const conversationSummaryMatch = /^\/api\/projects\/([^/]+)\/conversations\/([^/]+)\/summary$/.exec(pathname);
      if (conversationSummaryMatch && (req.method === 'GET' || req.method === 'POST')) {
        const projectId = decodeURIComponent(conversationSummaryMatch[1]);
        const conversationId = decodeURIComponent(conversationSummaryMatch[2]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        if (req.method === 'GET') {
          try { return writeJson(res, 200, { summary: collaboration.summarize(projectId, conversationId) }); }
          catch (error) { return writeJson(res, 404, { error: (error as Error).message }); }
        }
        const body = await readBody(req);
        const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const leadId = team.members.find((member) => member.isLead)?.agentId || team.assignments?.planner?.primaryAgentId;
        const lead = settingsCenter.listAgents().find((agent) => agent.id === leadId);
        const provider = settingsCenter.listProviders().find((item) => item.id === lead?.providerId && item.enabled);
        const model = provider?.models.find((item) => item.id === lead?.modelId && item.enabled)
          || provider?.models.find((item) => item.enabled);
        if (!lead || !provider || !model) return writeJson(res, 409, { error: '项目负责人没有可用 Provider/Model' });
        if (provider.kind === 'codex' || provider.kind === 'scripted') return writeJson(res, 409, { error: '项目负责人不是可对话 API 模型' });
        const resolved = settingsCenter.providerSecret(provider.id);
        if (resolved.storage !== 'readable' || !resolved.apiKey) return writeJson(res, 409, { error: 'Provider 凭据不可用' });
        const budgetManager = BudgetManager.fromStore(store, baseDir);
        try {
          budgetManager.preflightCall({ provider: provider.kind, model: model.modelId });
          if (project.budgetUsd !== undefined) budgetManager.preflightProject(projectId, project.budgetUsd);
          budgetManager.preflightAgent(lead.id, lead.budgetUsd);
        } catch (error) {
          return writeJson(res, 409, { error: (error as Error).message });
        }
        const history = collaboration.listMessages(projectId, conversationId, 30)
          .filter((item) => item.messageType === 'user_message' || item.messageType === 'agent_message')
          .map((item) => `${item.senderAgentId ? 'Agent' : '用户'}: ${item.content}`).join('\n');
        const restriction = directCapabilityBlock(provider, model, 'planner', projectId, lead.id, 'documentation');
        if (restriction) return writeJson(res, 403, { error: restriction });
        const reply = await chatWithProvider({
          kind: provider.kind as 'openai' | 'deepseek' | 'qwen' | 'claude' | 'doubao' | 'custom',
          apiKey: resolved.apiKey, model: model.modelId, baseUrl: provider.baseUrl,
          messages: [
            { role: 'system', content: '你是项目会议记录员。只总结事实，不编造，不添加未发生的决定。' },
            { role: 'user', content: `请总结以下项目会话，保留决策、未完成事项和风险，不超过 300 字：\n${history}` },
          ],
          maxOutputTokens: 512,
        });
        if (!reply.ok) return writeJson(res, 502, { error: reply.reason || 'AI 摘要失败' });
        budgetManager.record({
          provider: provider.kind, model: model.modelId, projectId, agentId: lead.id,
          purpose: 'project_chat_summary', requestId: reply.requestId, usage: reply.usage,
        });
        const message = collaboration.appendMessage(projectId, conversationId, {
          senderAgentId: lead.id, messageType: 'summary', content: shortenChatReply(stripSelfTalk(fixSelfIdentity(reply.content || '', String(lead?.name || ''))), 400),
        });
        return writeJson(res, 201, { summary: collaboration.summarize(projectId, conversationId), aiSummary: reply.content, message });
      }
      const attachmentMatch = /^\/api\/attachments\/([A-Za-z0-9_]+)$/.exec(pathname);
      if (attachmentMatch && req.method === 'GET') {
        const attId = decodeURIComponent(attachmentMatch[1]);
        const index = readAttachmentIndex();
        const found = Object.entries(index).find(([, meta]) => meta.id === attId);
        if (!found) return writeJson(res, 404, { error: '附件不存在' });
        const meta = found[1];
        const full = path.join(dataDir, 'attachments', meta.file);
        if (!fs.existsSync(full)) return writeJson(res, 404, { error: '附件文件缺失' });
        const buf = fs.readFileSync(full);
        res.writeHead(200, {
          'content-type': meta.mime || 'application/octet-stream',
          'content-length': buf.length,
          'cache-control': 'private, max-age=3600',
          'content-disposition': 'inline; filename="' + encodeURIComponent(meta.name) + '"',
        });
        res.end(buf);
        return;
      }

      const pendingMatch = /^\/api\/projects\/([^/]+)\/conversations\/([^/]+)\/pending$/.exec(pathname);
      if (pendingMatch && req.method === 'GET') {
        const conversationId = decodeURIComponent(pendingMatch[2]);
        return writeJson(res, 200, { pending: streamList(conversationId) });
      }

      const conversationMessagesMatch = /^\/api\/projects\/([^/]+)\/conversations\/([^/]+)\/messages$/.exec(pathname);
      if (conversationMessagesMatch && (req.method === 'GET' || req.method === 'POST')) {
        const projectId = decodeURIComponent(conversationMessagesMatch[1]);
        const conversationId = decodeURIComponent(conversationMessagesMatch[2]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const conversations = collaboration.listConversations(projectId);
        if (!conversations.some((conversation) => conversation.id === conversationId)) {
          return writeJson(res, 404, { error: '会话不存在' });
        }
        if (req.method === 'GET') {
          const list = collaboration.listMessages(projectId, conversationId, Number(url.searchParams.get('limit') || 500));
          const attIndex = readAttachmentIndex();
          const enriched = list.map((item: any) => (attIndex[item.id] ? { ...item, attachment: { ...attIndex[item.id], url: "/api/attachments/" + attIndex[item.id].id } } : item));
          return writeJson(res, 200, { messages: enriched });
        }
                // 附件上传：metadata JSON + 换行 + 文件二进制
        if (String(req.headers['content-type'] || '').includes('application/vnd.multi.chat-attachment')) {
          const raw = await readRawBody(req);
          const sep = raw.indexOf(10);
          if (sep < 0) return writeJson(res, 400, { error: '附件格式不正确' });
          let meta: any = {};
          try { meta = JSON.parse(raw.subarray(0, sep).toString('utf8')); } catch { return writeJson(res, 400, { error: '附件信息解析失败' }); }
          const binary = raw.subarray(sep + 1);
          if (!binary.length) return writeJson(res, 400, { error: '附件内容为空' });
          const name = String(meta.name || 'attachment.bin').slice(0, 120);
          const ext = (path.extname(name) || '.bin').toLowerCase();
          const attId = 'att_' + Math.random().toString(36).slice(2, 12);
          const dir = path.join(process.cwd(), 'data', 'attachments');
          fs.mkdirSync(dir, { recursive: true });
          const diskName = attId + ext;
          fs.writeFileSync(path.join(dir, diskName), binary);
          const mimeMap: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.pdf': 'application/pdf' };
          const mime = String(meta.mime || mimeMap[ext] || 'application/octet-stream');
          const text = String(meta.content || '').trim();
          const message = collaboration.appendMessage(projectId, conversationId, {
            senderRole: 'BOSS',
            content: text || ('[附件] ' + name),
            messageType: 'user_message',
          });
          const index = readAttachmentIndex();
          index[message.id] = { id: attId, name, mime, size: binary.length, file: diskName };
          writeAttachmentIndex(index);
          const enriched = { ...message, attachment: { id: attId, name, mime, size: binary.length, url: '/api/attachments/' + attId } } as any;
          // 识别图片内容，让文本模型也能"看到"截图
          const __attachmentEnriched = enriched;
          writeJson(res, 201, { message: __attachmentEnriched, attachmentNotice: '附件已发送' });
          void (async () => {
          try {
            const vision = await describeImage(binary, mime);
            if (vision.ok) {
              collaboration.appendMessage(projectId, conversationId, {
                content: '【截图识别】' + vision.text,
                messageType: 'system_event',
              } as any);
              const ask = String(meta.content || '').trim();
              const visionBrief = '用户发来一张截图。截图的识别内容是：' + vision.text + String.fromCharCode(10, 10) + (ask ? '用户的问题：' + ask : '请根据截图内容说明问题所在并给出处理建议。');
              const mentionHit = /@\s*([^\s，,。：:、]+)/.exec(ask);
              const allWanted = /(大家都|各位都|所有人都|全体|每个人|一个个|都回复|都说一下)/.test(ask);
              const teamForVision = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
              const visionAgents = settingsCenter.listAgents();
              const leadMemberV = teamForVision.members.find((member: any) => member.isLead) || teamForVision.members[0];
              const allMembersV = teamForVision.members.filter((member: any) => member.enabled && member.agentId !== leadMemberV?.agentId);
              void (async () => {
                try {
                  if (mentionHit) {
                    // 只让被点名的人看图回答
                    const token = String(mentionHit[1] || '').trim();
                    const target = allMembersV.find((member: any) => {
                      const agent = visionAgents.find((item: any) => item.id === member.agentId) as any;
                      const name = String(agent?.name || '');
                      return name === token || name.replace("智能体", "") === token || name.includes(token);
                    });
                    if (target) {
                      await replyAsMentionedAgent(project, conversationId, projectId, visionBrief, target.agentId);
                      return;
                    }
                  }
                  if (allWanted) {
                    // 明确要求全员才全员回答
                    await chatReplyAsLead(project, projectId, conversationId, visionBrief);
                    await Promise.all(allMembersV.slice(0, 6).map((member: any) => replyAsMentionedAgent(project, conversationId, projectId, visionBrief, member.agentId).catch(() => null)));
                    return;
                  }
                  // 默认只由大脑回答，省额度
                  await chatReplyAsLead(project, projectId, conversationId, visionBrief);
                } catch { /* 识图回复失败不影响发送 */ }
              })();
            } else {
              collaboration.appendMessage(projectId, conversationId, {
                content: '【截图识别】当前没有可用的识图模型，暂时只能保存图片',
                messageType: 'system_event',
              } as any);
            }
          } catch { /* 识别失败不影响发送 */ }
          })();
          return;
        }
        const body = await readBody(req);
        const team = settingsCenter.getTeam(project.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        const senderAgentId = body.senderAgentId ? String(body.senderAgentId) : undefined;
        const receiverAgentId = body.receiverAgentId ? String(body.receiverAgentId) : undefined;
        if (senderAgentId && !team.members.some((member) => member.agentId === senderAgentId && member.enabled)) {
          return writeJson(res, 403, { error: '发送方 Agent 不属于当前项目团队' });
        }
        if (receiverAgentId && !team.members.some((member) => member.agentId === receiverAgentId && member.enabled)) {
          return writeJson(res, 403, { error: '接收方 Agent 不属于当前项目团队' });
        }
        const latestLifecycle = new LifecycleManager(baseDir).snapshot(projectId).baselines.at(-1);
        const message = collaboration.appendMessage(projectId, conversationId, {
          senderAgentId, receiverAgentId,
          senderRole: body.senderRole ? String(body.senderRole) : undefined,
          baselineId: body.baselineId ? String(body.baselineId) : latestLifecycle?.baselineId,
          baselineVersion: Number.isFinite(Number(body.baselineVersion)) ? Number(body.baselineVersion) : latestLifecycle?.version,
          runId: body.runId ? String(body.runId) : undefined,
          taskId: body.taskId ? String(body.taskId) : undefined,
          content: String(body.content || ''),
          messageType: typeof body.messageType === 'string' ? body.messageType as any : undefined,
        });
        try {
          const text = String(body.content || body.text || '').trim();
          if (text && !body.senderAgentId) {
            autoPlanFromMessage(project, text, conversationId).catch(() => {});
          }
        } catch { /* ignore */ }
        const allRequestedEarly = /@(?:所有人|全体成员|全体|everyone|all)/i.test(String(body.content || ''))
          || body.broadcast === true
          || /(大家都|各位都|所有人都|全体都|挨个|一个个|都回复|都说一下|每人)/.test(String(body.content || ''));
        if ((body.respond !== true && !allRequestedEarly) || senderAgentId) return writeJson(res, 201, { message });
        const allAgents = settingsCenter.listAgents();
        const taskId = body.taskId ? String(body.taskId) : '';
        const task = taskId ? multi3.db.prepare('SELECT owner_agent_id AS ownerAgentId FROM plan_tasks WHERE id=?').get(taskId) as any : null;
        if (taskId && !task) return writeJson(res, 404, { error: 'TASK_NOT_FOUND' });
        const taskLeadId = project.leadAgentId || team.members.find((member) => member.isLead)?.agentId;
        const assignedReviewer = taskId
          ? (multi3.db.prepare('SELECT reviewer_agent_id AS reviewerAgentId FROM reviewer_assignments WHERE task_id=? ORDER BY rowid DESC LIMIT 1').get(taskId) as any)?.reviewerAgentId
          : undefined;
        const taskRespondersSet = taskResponders({ leadAgentId: taskLeadId, ownerAgentId: task?.ownerAgentId, reviewerAgentId: assignedReviewer });
        if (taskId && !taskRespondersSet.size) return writeJson(res, 409, { error: 'TASK_RESPONDER_NOT_ASSIGNED', message });
        const mentioned = team.members
          .filter((member) => member.enabled)
          .map((member) => allAgents.find((agent) => agent.id === member.agentId))
          .filter((agent): agent is NonNullable<typeof agent> => Boolean(agent))
          .filter((agent) => {
            const short = String(agent.name || '').split('·').pop()!.replace(/\s*Agent$/i, '').trim();
            return message.content.includes('@' + agent.name) || (Boolean(short) && message.content.includes('@' + short));
          })
          .sort((a, b) => b.name.length - a.name.length)[0];
        if (taskId && mentioned && !taskRespondersSet.has(mentioned.id)) return writeJson(res, 403, { error: 'TASK_RESPONDER_NOT_ASSIGNED', message });
        const allRequested = allRequestedEarly;
        if (allRequested) {
          const results: Array<{ agentId: string; agentName: string; role: string; content?: string; error?: string }> = [];
          const budgetManager = BudgetManager.fromStore(store, baseDir);
          const brainAgentId = project.leadAgentId || team.members.find((member) => member.isLead)?.agentId;
          const responders = team.members
            .filter((member) => member.enabled)
            .sort((a, b) => Number(b.agentId === brainAgentId) - Number(a.agentId === brainAgentId) || b.priority - a.priority)
            .map((member) => ({ member, agent: allAgents.find((agent) => agent.id === member.agentId) }))
            .filter((item): item is { member: typeof team.members[number]; agent: NonNullable<typeof allAgents[number]> } => Boolean(item.agent));
          try {
            collaboration.appendMessage(projectId, conversationId, {
              content: '已通知 ' + responders.length + ' 位成员，正在回复，请稍候…',
              messageType: 'system_event',
            } as any);
          } catch { /* ignore */ }
          await Promise.all(responders.map(async ({ member, agent }) => {
            const provider = settingsCenter.listProviders().find((item) => item.id === agent.providerId && item.enabled);
            const model = provider?.models.find((item) => item.id === agent.modelId && item.enabled)
              || provider?.models.find((item) => item.enabled);
            if (!provider || !model || provider.kind === 'scripted') {
              const note = collaboration.appendMessage(projectId, conversationId, {
                content: `【${agent.name}】当前模型不支持群聊直接回复（${provider?.kind || '未配置'}），已跳过。`,
                messageType: 'system_event',
              });
              results.push({ agentId: agent.id, agentName: agent.name, role: member.projectRole, error: note.content });
              return;
            }
            try {
              budgetManager.preflightCall({ provider: provider.kind, model: model.modelId });
              if (project.budgetUsd !== undefined) budgetManager.preflightProject(projectId, project.budgetUsd);
              budgetManager.preflightAgent(agent.id, agent.budgetUsd);
              const history = clipHistory(collaboration.listMessages(projectId, conversationId, 30)
                .filter((item) => item.messageType === 'user_message' || item.messageType === 'agent_message')
                .map((item) => ({ role: item.senderAgentId ? 'assistant' as const : 'user' as const, content: item.content })));
              const isBrain = agent.id === brainAgentId;
              const chatMessages = [
                { role: 'system' as const, content: groupRoster(project) + `在这个群里，大家称呼你为「${agent.name}」。你就是这个角色，问成员数按名单回答；不要替其他成员说话，被问到不确定的事就说“我不确定”，不要编造。\n\n你是项目 ${project.name} 的${agent.role || member.projectRole}角色 ${agent.name}。${isBrain ? '这是闲聊群：不要复述技能内容、不要输出 ### 标题、不要套用模板、不要分点编号。你的名字是大脑，不要自称别人，也不要写“先纠正：我是xx”。BOSS 点名或问身份时只回一句「我是大脑」（20 字内）；其他问题正常回答，把话说完，最多 150 字，开头别用“不会/别急/不能/先”这类和他人雷同的句式，要带自己的判断口吻。' : '这是闲聊群：不要复述技能内容、不要输出 ### 标题、不要套用模板、不要分点编号。你的名字是 ' + agent.name + '，不要自称别人，也不要写“先纠正：我是xx”。被点名问身份时只回一句「我是 ' + agent.name + '」（20 字内）；其他问题正常回答，把话说完，最多 120 字，开头别用“不会/别急/不能/先”这类和他人雷同的句式，要带自己的角色口吻。'}${agent.systemPrompt || ''}\n\n软件硬规则：\n${MODEL_HARD_RULES.map((rule) => `- ${rule}`).join('\n')}\n\n${""}` },
                ...history,
              ];
              // CLI 类（Codex / WorkBuddy）不喜欢拼在正文里的 system 设定，这里给干净上下文
              const outboundMessages = (provider.kind === 'codex' || provider.kind === 'custom')
                ? [{ role: 'system' as const, content: '用中文简洁回答，不超过 40 字。' }, ...history.slice(-6), { role: 'user' as const, content: String(message.content || '') + '\n\n（本群里大家称呼你为「' + String(agent.name) + '」，请用这个称呼回答。）' }]
                : chatMessages;
              let reply: { ok: boolean; content?: string; reason?: string; requestId: string; httpStatus?: number; usage?: { inputTokens?: number; outputTokens?: number; totalTokens?: number } };
              if (provider.kind === 'codex') {
                const codexReply = await chatWithCodex({
                  messages: outboundMessages,
                  cwd: project.rootPath || baseDir,
                  timeoutMs: 120_000,
                  model: model.modelId,
                });
                reply = {
                  ok: codexReply.ok,
                  content: codexReply.content,
                  reason: codexReply.reason,
                  requestId: codexReply.requestId,
                  httpStatus: 200,
                  usage: codexReply.usage,
                };
              } else {
                const resolved = settingsCenter.providerSecret(provider.id);
                if (resolved.storage !== 'readable' || !resolved.apiKey) throw new Error('Provider 凭据不可用');
                const apiReply = await chatWithProvider({
                  kind: provider.kind as 'openai' | 'deepseek' | 'qwen',
                  apiKey: resolved.apiKey,
                  model: model.modelId,
                  baseUrl: provider.baseUrl,
                  messages: outboundMessages,
                  maxOutputTokens: provider.kind === 'custom' ? 1024 : 4096,
                });
                reply = apiReply;
              }
              if (!reply.ok) throw new Error(reply.reason || '模型调用失败');
              budgetManager.record({
                provider: provider.kind, model: model.modelId, projectId, agentId: agent.id,
                purpose: 'project_chat', requestId: reply.requestId, usage: reply.usage,
              });
              const agentMessage = collaboration.appendMessage(projectId, conversationId, {
                senderAgentId: agent.id,
                messageType: 'agent_message',
                content: shortenChatReply(stripSelfTalk(fixSelfIdentity(reply.content || '', agent.name)), chatReplyMaxLen(String((typeof message !== 'undefined' && message && message.content) || ''))),
              });
              results.push({ agentId: agent.id, agentName: agent.name, role: member.projectRole, content: agentMessage.content });
            } catch (error) {
              const note = collaboration.appendMessage(projectId, conversationId, {
                content: `【${agent.name}】回复失败：${(error as Error).message}`,
                messageType: 'system_event',
              });
              results.push({ agentId: agent.id, agentName: agent.name, role: member.projectRole, error: note.content });
            }
          }));
          results.sort((a, b) => responders.findIndex((r) => r.agent.id === a.agentId) - responders.findIndex((r) => r.agent.id === b.agentId));
          if (results.length < responders.length) {
            try {
              require('node:fs').appendFileSync(require('node:path').join(process.cwd(), 'data', 'broadcast-debug.log'), new Date().toISOString() + ' expected=' + responders.length + ' got=' + results.length + ' text=' + String(message.content || '').slice(0, 30) + String.fromCharCode(10));
            } catch { /* ignore */ }
          }
          return writeJson(res, 201, { message, replies: results, reply: results.find((item) => item.content) ? { ...results.find((item) => item.content), messageType: 'agent_message', senderAgentId: results.find((item) => item.content)?.agentId } : null });
        }
        const leadId = team.members.find((member) => member.isLead)?.agentId
          || team.assignments?.planner?.primaryAgentId;
        const lead = mentioned || allAgents.find((agent) => agent.id === leadId);
        const provider = settingsCenter.listProviders().find((item) => item.id === lead?.providerId && item.enabled);
        const model = provider?.models.find((item) => item.id === lead?.modelId && item.enabled)
          || provider?.models.find((item) => item.enabled);
        if (!lead || !provider || !model) return writeJson(res, 409, { error: '项目负责人没有可用的 Provider/Model，消息已保存' });
        if (provider.kind === 'scripted') {
          return writeJson(res, 409, { error: '项目负责人当前不是可直接对话的模型，消息已保存' });
        }
        let resolved: ReturnType<SettingsCenter['providerSecret']> | undefined;
        if (provider.kind !== 'codex') {
          resolved = settingsCenter.providerSecret(provider.id);
          if (resolved.storage !== 'readable' || !resolved.apiKey) {
            return writeJson(res, 409, { error: '项目负责人 Provider 凭据不可用，消息已保存' });
          }
        }
        const budgetManager = BudgetManager.fromStore(store, baseDir);
        try {
          budgetManager.preflightCall({ provider: provider.kind, model: model.modelId });
          if (project.budgetUsd !== undefined) budgetManager.preflightProject(projectId, project.budgetUsd);
          budgetManager.preflightAgent(lead.id, lead.budgetUsd);
        } catch (error) {
          return writeJson(res, 409, { error: `${(error as Error).message}；消息已保存` });
        }
        const history = clipHistory(collaboration.listMessages(projectId, conversationId, 20)
          .filter((item) => item.messageType === 'user_message' || item.messageType === 'agent_message')
          .map((item) => ({ role: item.senderAgentId ? 'assistant' as const : 'user' as const, content: item.content })));
        const leadMessages = [
          { role: 'system' as const, content: `${lead.systemPrompt || `你是项目 ${project.name} 的负责人，请基于当前项目事实简洁回答。`}\n\n软件硬规则：\n${MODEL_HARD_RULES.map((rule) => `- ${rule}`).join('\n')}\n\n${""}` },
          ...history,
        ];
        const restriction = directCapabilityBlock(provider, model, 'planner', projectId, lead.id, 'requirements');
        if (restriction) return writeJson(res, 403, { error: restriction });
        const reply = provider.kind === 'codex'
          ? await (async () => {
              const codexReply = await chatWithCodex({ messages: leadMessages, cwd: project.rootPath || baseDir, timeoutMs: 120_000, model: model.modelId });
              return { ok: codexReply.ok, content: codexReply.content, reason: codexReply.reason, requestId: codexReply.requestId, httpStatus: 200, usage: codexReply.usage };
            })()
          : await chatWithProvider({
              kind: provider.kind as 'openai' | 'deepseek' | 'qwen',
              apiKey: resolved!.apiKey!,
              model: model.modelId,
              baseUrl: provider.baseUrl,
              messages: leadMessages,
              maxOutputTokens: 16384,
            });
        if (!reply.ok || !String(reply.content || '').trim()) {
          const initialReason = reply.reason || '模型响应没有有效内容';
          const alternatives = team.members
            .filter((member) => member.enabled && member.agentId !== lead.id)
            .sort((a, b) => b.priority - a.priority)
            .map((member) => ({ member, agent: allAgents.find((agent) => agent.id === member.agentId) }))
            .filter((item): item is { member: typeof team.members[number]; agent: NonNullable<typeof allAgents[number]> } => Boolean(item.agent));
          for (const { member, agent } of alternatives) {
            const altProvider = settingsCenter.listProviders().find((item) => item.id === agent.providerId && item.enabled);
            const altModel = altProvider?.models.find((item) => item.id === agent.modelId && item.enabled)
              || altProvider?.models.find((item) => item.enabled);
            if (!altProvider || !altModel || altProvider.kind === 'scripted') continue;
            let altResolved: ReturnType<SettingsCenter['providerSecret']> | undefined;
            if (altProvider.kind !== 'codex') {
              altResolved = settingsCenter.providerSecret(altProvider.id);
              if (altResolved.storage !== 'readable' || !altResolved.apiKey) continue;
            }
            try {
              budgetManager.preflightCall({ provider: altProvider.kind, model: altModel.modelId });
              if (project.budgetUsd !== undefined) budgetManager.preflightProject(projectId, project.budgetUsd);
              budgetManager.preflightAgent(agent.id, agent.budgetUsd);
              const altMessages = [
                { role: 'system' as const, content: `在这个群里，大家称呼你为「${agent.name}」。你就是这个角色，别人问起时按这个称呼回答；不要替其他成员说话，被问到不确定的事就说“我不确定”，不要编造。\n\n你是项目 ${project.name} 的${agent.role || member.projectRole}角色 ${agent.name}。请基于当前事实简洁回答。${agent.systemPrompt || ''}\n\n软件硬规则：\n${MODEL_HARD_RULES.map((rule) => '- ' + rule).join('\n')}\n\n${""}` },
                ...history,
              ];
              const altReply = altProvider.kind === 'codex'
                ? await (async () => {
                    const codexReply = await chatWithCodex({ messages: altMessages, cwd: project.rootPath || baseDir, timeoutMs: 120_000, model: altModel.modelId });
                    return { ok: codexReply.ok, content: codexReply.content, reason: codexReply.reason, requestId: codexReply.requestId, httpStatus: 200, usage: codexReply.usage };
                  })()
                : await chatWithProvider({ kind: altProvider.kind as 'openai' | 'deepseek' | 'qwen', apiKey: altResolved!.apiKey!, model: altModel.modelId, baseUrl: altProvider.baseUrl, messages: altMessages });
              if (!altReply.ok || !String(altReply.content || '').trim()) continue;
              budgetManager.record({ provider: altProvider.kind, model: altModel.modelId, projectId, agentId: agent.id, purpose: 'project_chat', requestId: altReply.requestId, usage: altReply.usage });
              const altMessage = collaboration.appendMessage(projectId, conversationId, { senderAgentId: agent.id, messageType: 'agent_message', content: altReply.content || '' });
              return writeJson(res, 201, { message, reply: altMessage, fallbackFrom: lead.id, fallbackReason: initialReason, httpStatus: altReply.httpStatus });
            } catch { /* try the next team member */ }
          }
          return writeJson(res, 502, { error: `${initialReason}；群内其他成员也没有有效回复；消息已保存` });
        }
        budgetManager.record({
          provider: provider.kind, model: model.modelId, projectId, agentId: lead.id,
          purpose: 'project_chat', requestId: reply.requestId, usage: reply.usage,
        });
        const agentMessage = collaboration.appendMessage(projectId, conversationId, {
          senderAgentId: lead.id,
          messageType: 'agent_message',
          content: shortenChatReply(stripSelfTalk(fixSelfIdentity(reply.content || '', String(lead?.name || ''))), chatReplyMaxLen(String((typeof message !== 'undefined' && message && message.content) || ''))),
        });
        return writeJson(res, 201, { message, reply: agentMessage, httpStatus: reply.httpStatus });
      }
      const projectActivityMatch = /^\/api\/projects\/([^/]+)\/activity$/.exec(pathname);
      if (projectActivityMatch && req.method === 'GET') {
        const projectId = decodeURIComponent(projectActivityMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        const limit = Math.max(1, Math.min(300, Number(url.searchParams.get('limit') || 100)));
        return writeJson(res, 200, {
          events: store.readEvents(0, Number.MAX_SAFE_INTEGER)
            .filter((event) => event.projectId === projectId)
            .slice(-limit),
        });
      }
      const projectProgressMatch = /^\/api\/projects\/([^/]+)\/progress$/.exec(pathname);
      if (projectProgressMatch && req.method === 'GET') {
        const projectId = decodeURIComponent(projectProgressMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        return writeJson(res, 200, projectProgress(store, projectId));
      }
      const projectRestoreMatch = /^\/api\/projects\/([^/]+)\/restore$/.exec(pathname);
      if (projectRestoreMatch && req.method === 'POST') {
        const project = store.restoreProject(decodeURIComponent(projectRestoreMatch[1]));
        return writeJson(res, 200, { ok: true, restored: true, project });
      }
      const projectMatch = /^\/api\/projects\/([^/]+)$/.exec(pathname);

      if (projectMatch && req.method === 'GET') {
        const id = decodeURIComponent(projectMatch[1]);
        const original = store.getProject(id);
        if (!original) return writeJson(res, 404, { error: '项目不存在' });
        const row = projectRows(store, new URLSearchParams()).find((project) => project.id === id);
        const team = settingsCenter.getTeam(original.teamId || settingsCenter.getDefaultTeam().id) || settingsCenter.getDefaultTeam();
        return writeJson(res, 200, { project: { ...original, ...row, team } });
      }
      if (projectMatch && req.method === 'PATCH') {
        const id = decodeURIComponent(projectMatch[1]);
        const body = await readBody(req);
        const name = body.name === undefined ? undefined : String(body.name).trim();
        if (name !== undefined && (!name || name.length > 120)) return writeJson(res, 400, { error: '项目名称必填且最多 120 字' });
        const description = body.description === undefined ? undefined : String(body.description).slice(0, 500);
        const target = store.getProject(id);
        if (!target) return writeJson(res, 404, { error: '项目不存在' });
        let rootPath: string | undefined;
        if (body.rootPath !== undefined) {
          if (!isLeadership(target)) return writeJson(res, 403, { error: '只有领导群可以绑定软件源码目录' });
          const requested = path.resolve(String(body.rootPath || '').trim());
          if (!fs.existsSync(requested) || !fs.statSync(requested).isDirectory()) return writeJson(res, 400, { error: '源码目录不存在' });
          try {
            execFileSync('git', ['-C', requested, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000 });
          } catch {
            return writeJson(res, 400, { error: '源码目录不是 Git 仓库；请先初始化或选择正确仓库' });
          }
          rootPath = requested;
        }
        const taskConcurrency = body.taskConcurrency === undefined ? undefined : Number(body.taskConcurrency);
        if (taskConcurrency !== undefined && (!Number.isInteger(taskConcurrency) || taskConcurrency < 1 || taskConcurrency > 5)) {
          return writeJson(res, 400, { error: 'taskConcurrency 必须是 1–5 的整数' });
        }
        const project = store.updateProject(id, {
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
          ...(rootPath ? { rootPath } : {}),
          ...(taskConcurrency !== undefined ? { taskConcurrency } : {}),
        });
        return writeJson(res, 200, { project });
      }
      if (projectMatch && req.method === 'DELETE') {
        const id = decodeURIComponent(projectMatch[1]);
        const targetProject = store.getProject(id);
        if (!targetProject) return writeJson(res, 404, { error: '项目不存在' });
        if (isLeadership(targetProject)) return writeJson(res, 403, { error: '领导群不可归档或删除' });
        if (url.searchParams.get('purge') === '1' || url.searchParams.get('purge') === 'true') {
          const project = store.getProject(id);
          if (!project) return writeJson(res, 404, { error: '项目不存在' });
          const deleteSource = url.searchParams.get('deleteSource') === '1' || url.searchParams.get('deleteSource') === 'true';
          let sourceDeleted = false;
          let backupPath = '';
          if (deleteSource) {
            const source = path.resolve(project.rootPath || '');
            const root = path.parse(source).root;
            if (!project.rootPath || source === root || source === path.resolve(baseDir)) {
              return writeJson(res, 400, { error: '源码目录不安全，拒绝删除；请先检查项目根目录' });
            }
            if (fs.existsSync(source)) {
              backupPath = path.join(baseDir, 'backups', 'purge', `${id}-${Date.now()}`);
              fs.mkdirSync(path.dirname(backupPath), { recursive: true });
              fs.cpSync(source, backupPath, { recursive: true, errorOnExist: true, force: false });
              fs.rmSync(source, { recursive: true, force: true, maxRetries: 2 });
              sourceDeleted = true;
            }
          }
          const result = store.purgeProject(id);
          collaboration.deleteProject(id);
          if (project.teamId && project.teamId !== settingsCenter.getDefaultTeam().id &&
            !store.state.projects.some((item) => item.teamId === project.teamId)) {
            try { settingsCenter.deleteTeam(project.teamId); } catch { /* shared or protected team */ }
          }
          return writeJson(res, 200, {
            ok: true, purged: true, projectId: id, sourceDeleted, backupPath,
            removed: { tasks: result.removedTasks, runs: result.removedRuns, workspaces: result.removedWorkspaces },
            note: sourceDeleted ? '项目记录和源码目录已删除；源码已先备份到 backups/purge。' : '项目记录已删除；源码目录不存在或保留。',
          });
        }
        const project = store.archiveProject(id);
        return writeJson(res, 200, { ok: true, archived: true, projectId: project.id, note: '项目已归档；源码、任务和历史都保留，可恢复' });
      }
      if (pathname === '/api/tasks' && req.method === 'GET') {
        const pending = new Set(engineeringRules.listApprovals().filter((approval) => approval.status === 'pending').map((approval) => approval.taskId));
        return writeJson(res, 200, pageRows(taskRows(store, url.searchParams, pending), url.searchParams));
      }
      const taskMatch = /^\/api\/tasks\/([^/]+)$/.exec(pathname);
      if (taskMatch && req.method === 'GET') {
        const task = store.getTask(decodeURIComponent(taskMatch[1]));
        if (!task) return writeJson(res, 404, { error: '任务不存在' });
        const runs = store.state.runs.filter((run) => run.taskId === task.id);
        const runIds = new Set(runs.map((run) => run.id));
        const orchestration = task.orchestrationId ? orchestrationService.get(task.orchestrationId) : undefined;
        const related = [task];
        const ids = new Set([task.id]);
        const children = new Map<string, typeof related>();
        for (const candidate of store.listTasks(task.projectId)) {
          if (candidate.role !== 'fixer' || !candidate.parentTaskId) continue;
          const siblings = children.get(candidate.parentTaskId) || [];
          siblings.push(candidate);
          children.set(candidate.parentTaskId, siblings);
        }
        for (const parent of related) {
          for (const child of children.get(parent.id) || []) {
            if (ids.has(child.id)) continue;
            ids.add(child.id);
            related.push(child);
          }
        }
        return writeJson(res, 200, {
          task, project: store.getProject(task.projectId), runs, orchestration,
          repairs: related.slice(1).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
            .map(({ id, status, updatedAt, lastError }) => ({ id, status, updatedAt, lastError })),
          workers: workers.list().filter((worker) => worker.taskId === task.id),
          approvals: store.state.approvals.filter((approval) => approval.taskId === task.id || (approval.runId && runIds.has(approval.runId))),
          ruleApprovals: engineeringRules.listApprovals().filter((approval) => approval.taskId === task.id),
          reviews: store.state.reviews.filter((review) => ids.has(review.taskId)),
          tests: store.state.testResults.filter((test) => test.taskId === task.id),
          repairTests: store.state.testResults.filter((test) => test.taskId !== task.id && ids.has(test.taskId)),
          usage: store.state.usage.filter((entry) => entry.taskId === task.id || (entry.runId && runIds.has(entry.runId))),
          events: store.readEvents(0, Number.MAX_SAFE_INTEGER).filter((event) => event.taskId === task.id).slice(-100),
        });
      }
      const projectPreviewMatch = /^\/api\/projects\/([^/]+)\/preview$/.exec(pathname);
      if (req.method === 'GET' && projectPreviewMatch) {
        const projectId = decodeURIComponent(projectPreviewMatch[1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        try {
          const live = url.searchParams.get('live') === '1';
          const tasks = new Map(store.listTasks(projectId).map(task => [task.id, task]));
          const workspaces = live ? store.state.workspaces.filter(workspace =>
            workspace.projectId === projectId && workspace.status === 'active' && workspace.taskId &&
            tasks.has(workspace.taskId) && fs.existsSync(workspace.path)
          ).sort((a, b) =>
            Number(tasks.get(b.taskId!)?.status === 'Running') - Number(tasks.get(a.taskId!)?.status === 'Running') ||
            b.updatedAt.localeCompare(a.updatedAt)
          ).slice(0, 8) : [];
          const projectSnapshot = artifactPreview.snapshot(project);
          let snapshot = projectSnapshot;
          let workspaceId: string | undefined;
          let taskTitle: string | undefined;
          for (const workspace of workspaces) {
            const candidate = artifactPreview.snapshot({ ...project, rootPath: workspace.path });
            if (!candidate.entrypoint && !candidate.artifacts.some(item => item.kind === 'image')) continue;
            snapshot = candidate;
            workspaceId = workspace.id;
            taskTitle = tasks.get(workspace.taskId!)?.title;
            break;
          }
          const previousSession = url.searchParams.get('session') || '';
          const previous = previewTokens.get(previousSession);
          const sessionId = live
            ? (previous?.projectId === project.id && previous.rootPath === snapshot.rootPath && previous.expiresAt > Date.now()
              ? previousSession : issuePreviewToken(project.id, snapshot.rootPath))
            : undefined;
          const baseUrl = '/preview/' + encodeURIComponent(project.id) + '/' + (sessionId ? '@live/' + sessionId + '/' : '');
          if (!live && previewSession(req, projectId)?.rootPath !== snapshot.rootPath) {
            const token = issuePreviewToken(project.id, snapshot.rootPath);
            res.setHeader('Set-Cookie', 'mdc-preview=' + token + '; Path=' + baseUrl + '; HttpOnly; SameSite=Strict; Max-Age=7200');
          }
          if (live) {
            try { previewHistory.capture(snapshot, workspaceId, taskTitle); } catch { /* Transient writes will be retried. */ }
          }
          const versions = live ? previewHistory.list(projectId) : undefined;
          const entrypoint = snapshot.entrypoint?.split('/').map(encodeURIComponent).join('/');
          return writeJson(res, 200, { ...snapshot, baseUrl, sessionId, workspaceId, taskTitle, versions,
            url: entrypoint ? baseUrl + entrypoint : null });
        } catch (error) {
          return writeJson(res, 409, { error: (error as Error).message });
        }
      }
      const projectFilesMatch = /^\/api\/projects\/([^/]+)\/files$/.exec(pathname);
      const projectFileMatch = /^\/api\/projects\/([^/]+)\/file$/.exec(pathname);
      const projectDiffMatch = /^\/api\/projects\/([^/]+)\/diff$/.exec(pathname);
      if (req.method === 'GET' && (projectFilesMatch || projectFileMatch || projectDiffMatch)) {
        const projectId = decodeURIComponent((projectFilesMatch || projectFileMatch || projectDiffMatch)![1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const integrationWorkspace = store.state.workspaces.find((workspace) => workspace.projectId === projectId && !workspace.taskId && workspace.status === 'active' && fs.existsSync(workspace.path));
        const taskId = url.searchParams.get('taskId');
        const selectedTask = taskId ? store.getTask(taskId) : undefined;
        if (taskId && selectedTask?.projectId !== projectId) return writeJson(res, 404, { error: '项目中不存在此任务' });
        const taskRun = taskId ? store.state.runs.filter((run) => run.taskId === taskId).at(-1) : undefined;
        const taskWorkspace = selectedTask && (selectedTask.role === 'integrator' ? integrationWorkspace :
          store.state.workspaces.find((item) => item.projectId === projectId && item.status === 'active' &&
            (item.taskId === taskId || (taskRun && item.path === taskRun.workspacePath))));
        if (taskId && (!taskWorkspace || !fs.existsSync(taskWorkspace.path))) return writeJson(res, 404, { error: '任务工作树尚不可用' });
        const sourceWorkspace = taskId ? taskWorkspace : integrationWorkspace;
        const sourceRoot = sourceWorkspace?.path || project.rootPath;
        if (projectFilesMatch) return writeJson(res, 200, { projectId, rootPath: sourceRoot, files: listProjectFiles(sourceRoot) });
        if (projectFileMatch) {
          const relativePath = String(url.searchParams.get('path') || '');
          if (!relativePath || relativePath.includes('\\') || path.isAbsolute(relativePath) || relativePath.split('/').some((part) => part === '..' || PROJECT_EXCLUDED_DIRS.has(part))) return writeJson(res, 400, { error: 'invalid path' });
          const target = projectPath(sourceRoot, relativePath);
          if (!fs.existsSync(target)) return writeJson(res, 404, { error: '文件不存在' });
          const absolute = fs.realpathSync(target);
          const resolvedRoot = fs.realpathSync(sourceRoot);
          const relative = path.relative(resolvedRoot, absolute);
          if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep) ||
              relative.split(path.sep).some((part) => PROJECT_EXCLUDED_DIRS.has(part))) {
            return writeJson(res, 400, { error: '文件位于可预览范围之外' });
          }
          const stat = fs.statSync(absolute);
          if (!stat.isFile() || stat.size > 1024 * 1024) return writeJson(res, 413, { error: 'file too large or not a file' });
          const extension = path.extname(absolute).toLowerCase();
          if (!PROJECT_TEXT_EXTENSIONS.has(extension)) return writeJson(res, 415, { error: 'binary or unsupported file' });
          const content = fs.readFileSync(absolute, 'utf8');
          const status = gitOutput(sourceRoot, ['status', '--short', '--', relativePath]).trim();
          return writeJson(res, 200, { projectId, path: relativePath, content, size: stat.size, modifiedAt: stat.mtime.toISOString(), status: status || 'clean' });
        }
        const requestedPath = String(url.searchParams.get('path') || '');
        const diffBase = sourceWorkspace?.baseCommit || 'HEAD';
        const log = gitOutput(sourceRoot, ['log', '-12', '--format=%H%x00%aI%x00%s']);
        const commits = log.trim().split(/\r?\n/).filter(Boolean).map((line) => {
          const [id, at, title] = line.split('\0');
          return { id, at, title };
        });
        const parts = gitOutput(sourceRoot, ['diff', '--no-ext-diff', '--no-renames', '--name-status', '-z', diffBase]).split('\0');
        const changeList: Array<{ path: string; status: string }> = [];
        for (let i = 0; i + 1 < parts.length && parts[i]; i += 2) changeList.push({ status: parts[i], path: parts[i + 1] });
        for (const file of gitOutput(sourceRoot, ['ls-files', '--others', '--exclude-standard', '-z']).split('\0').filter(Boolean)) {
          if (!changeList.some((item) => item.path === file)) changeList.push({ status: 'A', path: file });
        }
        const changed = changeList.filter((item) => !requestedPath || item.path === requestedPath);
        const files = changed.slice(0, 100).map((item) => {
          const diffArgs = ['--literal-pathspecs', 'diff', '--no-ext-diff', '--no-renames', '--unified=3', diffBase, '--', item.path];
          const diff = gitOutput(sourceRoot, diffArgs);
          if (diff || item.status !== 'A') return { ...item, diff };
          let content = '';
          try {
            const target = projectPath(sourceRoot, item.path);
            const stat = fs.lstatSync(target);
            const relative = path.relative(fs.realpathSync(sourceRoot), fs.realpathSync(target));
            if (stat.isFile() && stat.size <= 1024 * 1024 && PROJECT_TEXT_EXTENSIONS.has(path.extname(target).toLowerCase()) &&
                !path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep)) {
              content = fs.readFileSync(target, 'utf8');
            }
          } catch { /* missing or inaccessible */ }
          return { ...item, diff: content ? `--- /dev/null\n+++ b/${item.path}\n@@ -0,0 +1,${content.split(/\r?\n/).length} @@\n${content.split(/\r?\n/).map((line) => `+${line}`).join('\n')}` : '' };
        });
        return writeJson(res, 200, { projectId, branch: gitOutput(sourceRoot, ['branch', '--show-current']).trim(), files, commits,
          total: changed.length, scope: taskId ? 'task' : 'project' });
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return writeJson(res, 200, { providers, at: nowIso(), supervisorProtocol: 2, appVersion });
      }

      if (req.method === 'GET' && pathname === '/api/system') {
        const now = Date.now();
        const cpu = process.cpuUsage();
        const elapsedMs = Math.max(1, now - systemCpuAt);
        const user = cpu.user - systemCpu.user;
        const system = cpu.system - systemCpu.system;
        systemCpu = cpu; systemCpuAt = now;
        const mem = process.memoryUsage();
        return writeJson(res, 200, {
          at: nowIso(),
          cpuPercent: Math.max(0, Math.min(100, Math.round(((user + system) / 1000 / elapsedMs) * 100))),
          rssMb: Math.round(mem.rss / 1048576),
          heapUsedMb: Math.round(mem.heapUsed / 1048576),
          loadAverage: os.loadavg(),
          uptimeSec: Math.round(process.uptime()),
          node: process.version,
          platform: process.platform,
          eventLoopMeanMs: Number.isFinite(loopHistogram.mean) ? Number((loopHistogram.mean / 1e6).toFixed(2)) : 0,
        });
      }

      if (req.method === 'GET' && pathname === '/api/workers') {
        return writeJson(res, 200, { workers: workers.list() });
      }

      if (req.method === 'POST' && pathname === '/api/workers') {
        const body = await readBody(req);
        const projectId = String(body.projectId || '');
        const goal = String(body.goal || '').trim();
        if (!projectId || !goal) return writeJson(res, 400, { error: 'projectId and goal are required' });
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: 'project not found' });
        if (body.fixture === true && process.env.MDC_ALLOW_WORKER_FIXTURE === '1') {
          const workerId = `worker-run_fixture_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
          const runId = workerId.slice('worker-'.length);
          const registration = workers.create({ workerId, runId, taskId: String(body.taskId || 'task-fixture'), projectId, provider: 'scripted', model: 'fixture', workspacePath: baseDir, artifactDir: path.join(baseDir, 'runs', runId), usage: { requestId: `${runId}:request`, attemptId: `${runId}:1` } });
          const supervisor = await WorkerSupervisor.start({ workerId, runId, taskId: String(body.taskId || 'task-fixture'), cwd: baseDir });
          fixtureWorkers.set(workerId, supervisor);
          registration.bindControls({ pause: () => supervisor.pause(), resume: () => supervisor.resume(), cancel: () => supervisor.cancel() });
          supervisor.once('exit', (event: { code?: number | null }) => {
            const current = workers.get(workerId);
            if (current && event.code !== 0 && !['success', 'cancelled'].includes(current.status)) registration.update({ status: 'abnormal_exit', exitCode: event.code, error: `worker exited ${event.code ?? 'unknown'}` });
          });
          const snapshot = supervisor.snapshot();
          registration.update({ status: 'running', pid: snapshot.workerPid, hostPid: snapshot.hostPid, startedAt: nowIso() });
          void supervisor.execute('sleep', { sleepMs: Math.max(1000, Math.min(120000, Number(body.sleepMs || 30000))) }).then((result) => {
            registration.update({ status: result.ok ? 'success' : result.errorCode === 'cancelled' ? 'cancelled' : 'failed', exitCode: result.exitCode, result: { ok: Boolean(result.ok), summary: String(result.summary || '') } });
          }).catch((error) => { if (workers.get(workerId)?.status !== 'abnormal_exit') registration.update({ status: 'failed', error: (error as Error).message }); }).finally(() => { fixtureWorkers.delete(workerId); void supervisor.terminate().catch(() => undefined); });
          const fixtureMode = String(body.mode || 'success');
          if (fixtureMode === 'crash') setTimeout(() => void supervisor.crashNatural(23), 250).unref();
          if (fixtureMode === 'timeout') setTimeout(() => { void supervisor.cancel().catch(() => undefined); registration.update({ status: 'failed', error: 'fixture timeout' }); }, Math.max(100, Math.min(10000, Number(body.timeoutMs || 500)))).unref();
          return writeJson(res, 202, { worker: workers.get(workerId) });
        }
        if (/[\r\n\0]/.test(goal) || goal.length > 2000) return writeJson(res, 400, { error: 'invalid goal' });
        const payloads: Record<string, string> = {};
        if (body.payloads && typeof body.payloads === 'object' && !Array.isArray(body.payloads)) {
          for (const [file, content] of Object.entries(body.payloads as Record<string, unknown>)) {
            if (!/^(?![.])[A-Za-z0-9_./-]+$/.test(file) || file.includes('..') || typeof content !== 'string' || content.length > 200000) return writeJson(res, 400, { error: 'invalid payloads' });
            payloads[file] = content;
          }
        }
        const requestedProvider = typeof body.provider === 'string' && ['deepseek', 'openai', 'qwen', 'codex', 'scripted'].includes(body.provider) ? body.provider : 'scripted';
        const fallbackOrder = Array.isArray(body.fallbackOrder) ? body.fallbackOrder.filter((value): value is 'deepseek' | 'openai' | 'qwen' | 'codex' => ['deepseek', 'openai', 'qwen', 'codex'].includes(String(value))) : (body.provider ? [] : undefined);
        const run = orchestrationService.create({ projectId, goal, options: { concurrency: Math.max(1, Math.min(4, Number(body.concurrency || 2))), workerMode: true, plannerMode: 'rules', reviewerMode: 'deterministic', requireRealProvider: false, allowScriptedForTests: true, providerOverride: requestedProvider, takeoverPreference: fallbackOrder?.length ? fallbackOrder : projectTeamTakeoverPreference(projectId), maxTakeovers: Number(body.maxTakeovers ?? 2), providerLocked: body.providerLocked === true, finalReview: false, maxRepairCycles: 0, maxDurationMs: 15 * 60 * 1000, payloads } as Record<string, unknown> });
        return writeJson(res, 202, { runId: run.id, status: run.status, message: 'Worker run created through orchestration service' });
      }

      const workerMatch = /^\/api\/workers\/([^/]+)(\/(?:result|logs|pause|resume|cancel))?$/.exec(pathname);
      if (workerMatch && req.method === 'GET' && workerMatch[1] && pathname.endsWith('/logs')) {
        const worker = workers.get(workerMatch[1]);
        if (!worker) return writeJson(res, 404, { error: 'Worker not found' });
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || 200)));
        const candidates = [path.join(worker.artifactDir, 'agent.log'), path.join(worker.artifactDir, 'worker.log'), path.join(worker.artifactDir, 'test.stdout.log')];
        const lines = [];
        for (const file of candidates) { try { lines.push(...fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean)); } catch {} }
        return writeJson(res, 200, { workerId: worker.workerId, lines: lines.slice(-limit).map((line) => line.slice(0, 16000)) });
      }

      if (req.method === 'GET' && workerMatch) {
        const worker = workers.get(workerMatch[1]);
        if (!worker) return writeJson(res, 404, { error: 'Worker not found' });
        return writeJson(res, 200, workerMatch[2] ? { status: worker.status, result: worker.result ?? null } : worker);
      }

      if (workerMatch && req.method === 'POST') {
        const workerId = workerMatch[1];
        const worker = workers.get(workerId);
        if (worker?.orchestrationId && orchestrationService.get(worker.orchestrationId)?.manualPlanId) {
          return writeJson(res, 409, { error: '请通过人工协作的 Run 或任务控制操作 Worker' });
        }
        if (!worker) return writeJson(res, 404, { error: 'Worker not found' });
        const action = pathname.split('/').pop() as 'pause' | 'resume' | 'cancel';
        if (!['pause', 'resume', 'cancel'].includes(action)) return writeJson(res, 404, { error: 'unknown worker action' });
        if ((action === 'pause' && worker.status !== 'running') || (action === 'resume' && worker.status !== 'paused') || (action === 'cancel' && !['starting', 'running', 'paused'].includes(worker.status))) return writeJson(res, 409, { error: 'invalid worker state', status: worker.status });
        try {
          await workers.control(worker.workerId, action);
          return writeJson(res, 200, { worker: workers.get(worker.workerId) });
        } catch (error) { return writeJson(res, 409, { error: (error as Error).message }); }
      }

      if (req.method === 'GET' && pathname === '/api/costs') {
        return writeJson(res, 200, buildCostReport(store.state.usage, loadBudgetConfig(baseDir)));
      }

      if (req.method === 'GET' && pathname === '/api/costs/history') {
        const days = Number(url.searchParams.get('days') || 30);
        const monthlyLimit = loadCostPolicyConfig(baseDir).monthly.costUsd;
        return writeJson(res, 200, buildCostHistory(store.state.usage, new Date(), Number.isFinite(days) ? days : 30, monthlyLimit));
      }

      if (req.method === 'GET' && pathname === '/api/usage') {
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || 100)));
        return writeJson(res, 200, { usage: store.state.usage.slice(-limit).reverse() });
      }
      if (req.method === 'GET' && pathname === '/api/usage/summary') {
        const day = new Date().toLocaleDateString('en-CA');
        const totalCostUsd = store.state.usage.reduce((sum, item) => sum + (item.costUsd || 0), 0);
        const byModelToday: Record<string, { provider: string; model: string; calls: number; costUsd: number }> = {};
        const byProject: Record<string, { calls: number; costUsd: number }> = {};
        for (const item of store.state.usage) {
          if (item.projectId) {
            const current = byProject[item.projectId] || { calls: 0, costUsd: 0 };
            current.calls += item.calls || 1; current.costUsd += item.costUsd || 0; byProject[item.projectId] = current;
          }
          if (String(item.createdAt || '').slice(0, 10) === day) {
            const key = `${item.provider}:${item.model || 'unknown'}`;
            const current = byModelToday[key] || { provider: item.provider, model: item.model || 'unknown', calls: 0, costUsd: 0 };
            current.calls += item.calls || 1; current.costUsd += item.costUsd || 0; byModelToday[key] = current;
          }
        }
        return writeJson(res, 200, { day, totalCostUsd, totalCalls: store.state.usage.reduce((sum, item) => sum + (item.calls || 1), 0), byModelToday: Object.values(byModelToday), byProject });
      }

      if (req.method === 'GET' && pathname === '/api/cost-prices/history') {
        return writeJson(res, 200, { history: readPriceHistory(baseDir) });
      }

      if (req.method === 'GET' && pathname === '/api/cost-policy') {
        const config = loadCostPolicyConfig(baseDir);
        const policy = new CostPolicy(config);
        const models = settingsCenter.listProviders().flatMap((provider) => provider.models.map((model) => {
          const price = policy.price(provider.kind, model.modelId, provider.baseUrl);
          return { providerId: provider.id, provider: provider.kind, modelId: model.modelId,
            enabled: provider.enabled && model.enabled, status: price ? 'PRICED' : 'UNPRICED', price };
        }));
        return writeJson(res, 200, { config, models, report: policy.report(store.state.usage) });
      }

      if (req.method === 'GET' && pathname === '/api/model-routes') {
        return writeJson(res, 200, {
          routes: store.readEvents(0, 5000)
            .filter((event) => event.type === 'model_routed')
            .map((event) => ({ at: event.at, ...(event.data as Record<string, unknown>) })),
        });
      }

      if (req.method === 'GET' && pathname === '/api/takeover-blocks') {
        return writeJson(res, 200, { blocks: store.readEvents(0, 10000).filter((event) => event.type === 'model_takeover_blocked').map((event) => ({ at: event.at, projectId: event.projectId, taskId: event.taskId, ...(event.data as Record<string, unknown>) })) });
      }

      if (req.method === 'GET' && pathname === '/api/fallback-attempts') {
        const limit = Math.max(1, Math.min(500, Number(url.searchParams.get('limit') || 100)));
        return writeJson(res, 200, { attempts: store.readEvents(0, 10000).filter((event) => event.type === 'fallback_attempt').slice(-limit).map((event) => ({ at: event.at, projectId: event.projectId, taskId: event.taskId, runId: event.runId, ...(event.data as Record<string, unknown>) })) });
      }

      if (req.method === 'POST' && pathname === '/api/cost-policy') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) return writeJson(res, 400, { error: 'invalid config' });
        if (body.prices && !Array.isArray(body.prices)) return writeJson(res, 400, { error: 'prices must be an array' });
        if (Array.isArray(body.prices) && body.prices.some((price) => !validModelPrice(price as ModelPrice))) {
          return writeJson(res, 400, { error: '模型价格无效：输入和输出价格必须是正数' });
        }
        saveCostPolicyConfig(baseDir, { ...loadCostPolicyConfig(baseDir), ...body } as never);
        return writeJson(res, 200, { saved: true });
      }

      if (req.method === 'GET' && pathname === '/api/gpt/status') {
        return writeJson(res, 200, { status: gptStatus });
      }

      if (req.method === 'GET' && pathname === '/api/qwen/status') {
        return writeJson(res, 200, {
          status: {
            configured: qwen.available && qwen.authenticated,
            provider: 'qwen',
            commanderProvider: process.env.MDC_COMMANDER_PROVIDER || 'qwen',
            model: process.env.QWEN_MODEL || 'qwen-max',
            reason: qwen.reason,
          },
        });
      }

      if (req.method === 'GET' && pathname === '/api/models') {
        const policy = new CostPolicy(loadCostPolicyConfig(baseDir));
        return writeJson(res, 200, { models: modelRegistry.list().map((model) => ({ ...model, price: policy.price(model.provider, model.model) })) });
      }
      if (req.method === 'GET' && pathname === '/api/connectors') {
        return writeJson(res, 200, { connectors: await connectors.snapshot() });
      }

      if (pathname === '/api/manual' || pathname.startsWith('/api/manual/')) {
        try {
          if (req.method === 'GET' && pathname === '/api/manual/plans') {
            return writeJson(res, 200, { plans: manualPlans.list(url.searchParams.get('projectId') || undefined) });
          }
          if (req.method === 'POST' && pathname === '/api/manual/plans') {
            const body = await readBody(req);
            return writeJson(res, 201, { plan: manualPlans.create({ projectId: String(body.projectId || ''), goal: String(body.goal || ''), plan: body.plan as any, actor: String(body.actor || 'user') }) });
          }
          const planMatch = /^\/api\/manual\/plans\/([^/]+)$/.exec(pathname);
          if (planMatch && req.method === 'GET') {
            const plan = manualPlans.get(decodeURIComponent(planMatch[1]));
            return plan ? writeJson(res, 200, { plan }) : writeJson(res, 404, { error: '计划不存在' });
          }
          if (planMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            const id = decodeURIComponent(planMatch[1]);
            const execution = manualPlans.get(id)?.execution;
            const run = execution && orchestrationService.get(execution.runId);
            if (execution && (run?.status !== 'paused' || runControls.has(run.id))) {
              return writeJson(res, 409, { error: '修改计划前请等待运行安全暂停' });
            }
            return writeJson(res, 200, { plan: manualPlans.update(id, body as any,
              run ? (old, next) => { revisionTasks(run, old, next); } : undefined) });
          }
          const planAction = /^\/api\/manual\/plans\/([^/]+)\/(approve|reject|execute)$/.exec(pathname);
          if (planAction && req.method === 'POST') {
            const body = await readBody(req);
            const id = decodeURIComponent(planAction[1]);
            if (planAction[2] === 'execute') {
              const plan = manualPlans.get(id);
              if (!plan) return writeJson(res, 404, { error: '计划不存在' });
              const existing = plan.execution?.runId || orchestrationService.list().find((run) => run.manualPlanId === id)?.id;
              if (existing) {
                if (!plan.execution) manualPlans.attachRun(id, existing);
                return writeJson(res, 200, { runId: existing, idempotent: true, plan });
              }
              if (plan.status !== 'approved') return writeJson(res, 409, { error: '计划尚未批准' });
              if (orchestrationService.list().some((run) => run.projectId === plan.projectId &&
                  ['queued', 'running', 'paused'].includes(run.status))) {
                return writeJson(res, 409, { error: '当前项目已有运行，请先处理该运行' });
              }
              const testMode = scriptedOnly !== undefined ||
                (options.allowScriptedOrchestrator === true || process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR === '1') && body.testMode === true;
              let tasks: ReturnType<ManualPlanStore['executionTasks']>;
              try { tasks = manualPlans.executionTasks(id, !testMode); }
              catch (error) { return writeJson(res, 409, { error: (error as Error).message }); }
              const project = store.getProject(plan.projectId);
              if (!project) return writeJson(res, 404, { error: '项目不存在' });
              const scan = new DynamicPlanner().scan(project.rootPath);
              const developmentPlan = {
                id: plan.id, projectId: plan.projectId, goal: plan.goal, summary: plan.summary,
                assumptions: [], risks: [], scan,
                tasks: tasks.map((task) => ({ ...task, approvalStatus: undefined })),
                createdAt: plan.createdAt, aiBacked: false, maxRepairCycles: 1,
              } as any;
              if (testMode && tasks.some((task) => task.providerLocked && task.provider !== 'scripted')) {
                return writeJson(res, 409, { error: 'Scripted 验收只允许 Scripted Agent' });
              }
              const run = orchestrationService.create({
                projectId: plan.projectId, goal: [plan.goal, settingsCenter.publicSkillsPrompt()].filter(Boolean).join('\n\n'), manualPlanId: id, manualPlanVersion: plan.currentVersion,
                options: {
                  planTransform: () => developmentPlan,
                  workerMode: true,
                  maxTakeovers: 0,
                  manualReviewRepairApproval: true,
                  manualIntegrator: tasks.find((task) => task.role === 'integrator'),
                  selectManualIntegrator: testMode ? undefined : () => settingsCenter.selectAgentExecution('integrator'),
                  fixPayloads: scriptedOnly?.fixPayloads,
                  agentLifecycleResolver: manualAgentLifecycle,
                  plannerMode: 'rules', reviewerMode: 'deterministic',
                  requireRealProvider: !testMode, allowScriptedForTests: testMode,
                  providerOverride: testMode ? 'scripted' : undefined,
                  maxRepairCycles: 1,
                } as any,
              });
              manualPlans.attachRun(id, run.id);
              return writeJson(res, 202, { runId: run.id, status: run.status, idempotent: false, plan: manualPlans.get(id) });
            }
            const plan = planAction[2] === 'approve' ? manualPlans.approve(id, String(body.actor || 'user'), String(body.reason || '用户批准计划')) : manualPlans.reject(id, String(body.actor || 'user'), String(body.reason || '用户拒绝计划'));
            return writeJson(res, 200, { plan });
          }
          const taskAction = /^\/api\/manual\/plans\/([^/]+)\/tasks\/([^/]+)\/(approve|reject|cancel)$/.exec(pathname);
          if (taskAction && req.method === 'POST') {
            const body = await readBody(req);
            const decision = taskAction[3] === 'approve' ? 'approved' : taskAction[3] === 'reject' ? 'rejected' : 'cancelled';
            const id = decodeURIComponent(taskAction[1]);
            const plan = manualPlans.get(id);
            const run = plan?.execution && orchestrationService.get(plan.execution.runId);
            const revising = Boolean(run?.status === 'paused' && plan?.currentVersion !== run.manualPlanVersion && !runControls.has(run.id));
            return writeJson(res, 200, { plan: manualPlans.decideTask(id, decodeURIComponent(taskAction[2]), decision,
              String(body.actor || 'user'), String(body.reason || ''), revising) });
          }
          return writeJson(res, 404, { error: '人工计划接口不存在' });
        } catch (error) {
          return writeJson(res, 400, { error: (error as Error).message });
        }
      }
      if (req.method === 'POST' && pathname === '/api/settings/billing/aliyun') {
        const body = await readBody(req);
        try {
          settingsCenter.setAliyunCredentials(String(body.accessKeyId || ''), String(body.accessKeySecret || ''));
          return writeJson(res, 200, { ok: true, aliyunConfigured: true });
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }
      if (req.method === 'POST' && pathname === '/api/settings/billing/volcengine') {
        const body = await readBody(req);
        try {
          settingsCenter.setVolcengineCredentials(String(body.accessKeyId || ''), String(body.secretKey || ''));
          return writeJson(res, 200, { ok: true, volcengineConfigured: true });
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }
      if (req.method === 'POST' && pathname === '/api/settings/billing/volc-quota') {
        const body = await readBody(req);
        try {
          settingsCenter.setVolcFreeQuota(Number(body.freeQuotaTokens));
          return writeJson(res, 200, { ok: true, freeQuotaTokens: settingsCenter.getVolcFreeQuota() });
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }
      if (req.method === 'GET' && pathname === '/api/settings/billing') {
        return writeJson(res, 200, { openaiConfigured: settingsCenter.hasOpenAiAdminKey(), aliyunConfigured: settingsCenter.hasAliyunCredentials(), volcengineConfigured: settingsCenter.hasVolcengineCredentials(), volcFreeQuotaTokens: settingsCenter.getVolcFreeQuota() || null });
      }
      if (req.method === 'POST' && pathname === '/api/settings/billing/openai') {
        const body = await readBody(req);
        try {
          settingsCenter.setOpenAiAdminKey(String(body.adminKey || ''));
          return writeJson(res, 200, { ok: true, openaiConfigured: true });
        } catch (error) { return writeJson(res, 400, { error: (error as Error).message }); }
      }
      if (pathname === '/api/quotas/manual' && (req.method === 'GET' || req.method === 'POST')) {
        const manualFile = path.join(dataDir, 'manual-balance.json');
        const readManual = () => {
          try { return fs.existsSync(manualFile) ? JSON.parse(fs.readFileSync(manualFile, 'utf8')) : {}; } catch { return {}; }
        };
        if (req.method === 'GET') return writeJson(res, 200, { openai: readManual().openai || null });
        const body = await readBody(req);
        const amount = Number(body.amountUsd);
        if (!Number.isFinite(amount) || amount < 0) return writeJson(res, 400, { error: '请输入有效的余额金额' });
        const current = readManual();
        current.openai = { amountUsd: amount, updatedAt: new Date().toISOString(), note: String(body.note || '').slice(0, 200) };
        fs.writeFileSync(manualFile, JSON.stringify(current, null, 2), 'utf8');
        return writeJson(res, 200, { ok: true, openai: current.openai });
      }
      // 额度查询加速：立即返回上一次结果（若有），后台继续刷新，最多等 1.5 秒
      if (!(globalThis as any).__mdcQuotaCache) (globalThis as any).__mdcQuotaCache = { value: null as any, at: 0, inflight: null as any };
      const quotaCache = (globalThis as any).__mdcQuotaCache;
      const startQuotaRefresh = () => {
        if (quotaCache.inflight) return quotaCache.inflight;
        quotaCache.inflight = readQuotaSnapshot(true, providerQuotaKeys())
          .then((value: any) => { quotaCache.value = value; quotaCache.at = Date.now(); return value; })
          .catch((error: any) => ({ ok: false, errors: [String(error?.message || error)] }))
          .finally(() => { quotaCache.inflight = null; });
        return quotaCache.inflight;
      };
      const getQuotasFast = async (refresh: boolean) => {
        // 有缓存就先返回，刷新放到后台，保证接口 2 秒内必回
        if (quotaCache.value) {
          startQuotaRefresh();
          return quotaCache.value;
        }
        const pending = startQuotaRefresh();
        if (!refresh) {
          const timeout = new Promise((resolve) => setTimeout(() => resolve(null), 1500));
          const result = await Promise.race([pending, timeout]);
          return result || { ok: false, providers: [], errors: ['额度查询进行中'] };
        }
        return pending;
      };
      if (req.method === 'GET' && pathname === '/api/quotas') {
        allowWorkBuddyLaunch(true);
        const wantRefresh = url.searchParams.get('refresh') === '1';
        let quotas: any = await getQuotasFast(wantRefresh);
        if (!wantRefresh && (!quotas || !quotas.deepseek)) {
          quotas = await getQuotasFast(true).catch(() => quotas);
        }
        // Kimi（Moonshot）余额：额度面板配置里没有，直接用本机 Provider 的 Key 查询
        if (!quotas.moonshot || !quotas.moonshot.ok) {
          try {
            const kimiProvider = settingsCenter.listProviders().find((p: any) => p.kind === 'custom' && /kimi|moonshot/i.test(String(p.name || '')));
            if (kimiProvider) {
              const kimiSecret = settingsCenter.providerSecret(kimiProvider.id) as any;
              if (kimiSecret?.apiKey) {
                const response = await fetch('https://api.moonshot.cn/v1/users/me/balance', {
                  headers: { authorization: `Bearer ${kimiSecret.apiKey}`, accept: 'application/json' },
                  signal: AbortSignal.timeout(10_000),
                });
                const payload: any = await response.json().catch(() => ({}));
                const available = Number(payload?.data?.available_balance ?? payload?.available_balance ?? 0);
                if (response.ok) {
                  quotas.moonshot = { ok: true, currency: 'CNY', total: available };
                } else {
                  quotas.moonshot = { ok: false, error: `HTTP ${response.status}` };
                }
              }
            }
          } catch (kimiError) {
            quotas.moonshot = { ok: false, error: (kimiError as Error).message };
          }
        }
        if (quotas.codex?.ok) {
          const five = Math.max(0, 100 - Number(quotas.codex.primaryUsed || 0));
          const weekly = Math.max(0, 100 - Number(quotas.codex.secondaryUsed || 0));
          modelRegistry.refresh({ codex: { health: codexConnectionHealth, model: 'codex-cli', quota: five > 30 && weekly > 20 ? 'ok' : 'unknown' } });
        }
        try {
          const manualFile = path.join(dataDir, 'manual-balance.json');
          if (fs.existsSync(manualFile)) {
            const manual = JSON.parse(fs.readFileSync(manualFile, 'utf8'));
            if (manual?.openai && Number(manual.openai.amountUsd) >= 0 && (quotas.openai?.manual || !quotas.openai?.ok)) {
              quotas.openai = { ok: true, manual: true, creditUsd: Number(manual.openai.amountUsd), updatedAt: manual.openai.updatedAt } as any;
            }
          }
        } catch { /* manual balance optional */ }
        const providers = settingsCenter.listProviders().map((provider) => {
          const kind = String(provider.kind);
          const configured = Boolean(provider.hasKey) || kind === 'codex' || kind === 'scripted';
          let ok = false;
          let label = configured ? '需手动配置余额' : '未配置';
          if (kind === 'custom' && /workbuddy|混元|hunyuan/i.test(String(provider.name)) && quotas.workbuddy?.ok) {
            ok = true;
            label = `积分 ${Math.round(Number(quotas.workbuddy.credits || 0)).toLocaleString('zh-CN')}`;
          }
          else if (kind === 'deepseek' && quotas.deepseek?.ok) { ok = true; label = `${quotas.deepseek.currency || ''} ${Number(quotas.deepseek.total || 0).toFixed(2)}`; }
          else if (kind === 'custom' && /kimi|moonshot/i.test(provider.name) && quotas.moonshot?.ok) { ok = true; label = `${quotas.moonshot.currency || 'CNY'} ${Number(quotas.moonshot.total || 0).toFixed(2)}`; }
          else if (kind === 'openai' && quotas.openai?.ok) {
            const credit = Number(quotas.openai.creditUsd || 0);
            ok = credit > 0;
            label = credit > 0 ? `${credit.toFixed(2)}` : '余额不足 $0.00';
          }
          else if (kind === 'qwen' && quotas.qwen?.ok) {
            const remaining = Number(quotas.qwen.remaining || 0);
            ok = remaining > 0;
            label = remaining > 0 ? `${remaining.toFixed(2)}` : `余额不足 ${remaining.toFixed(2)}`;
          }
          else if (kind === 'qwen' && quotas.aliyun?.ok) { const aliTotal = Number(quotas.aliyun.total || 0); ok = aliTotal > 0; label = aliTotal > 0 ? `${quotas.aliyun.currency || 'CNY'} ${aliTotal.toFixed(2)}` : `余额不足 ${quotas.aliyun.currency || 'CNY'} ${aliTotal.toFixed(2)}`; }
          else if (kind === 'doubao' && quotas.volcengine?.ok) {
            ok = true;
            label = typeof quotas.volcengine.freeRemainingTokens === 'number'
              ? `免费 ${Math.round(quotas.volcengine.freeRemainingTokens).toLocaleString('zh-CN')} tok`
              : `${quotas.volcengine.currency || 'CNY'} ${Number(quotas.volcengine.total || 0).toFixed(2)}`;
          }
          if (/workbuddy|混元|hunyuan/i.test(String(provider.name)) && quotas.workbuddy?.ok) {
            ok = true;
            const wb = quotas.workbuddy;
            label = `积分 ${Math.round(Number(wb.credits || 0)).toLocaleString('zh-CN')}${wb.claimed ? ' · 今日已领' : wb.checkedIn ? ' · 已签到' : ''}`;
          }
          else if (kind === 'codex') {
            const p5 = Math.max(0, 100 - Number(quotas.codex?.primaryUsed || 0));
            const pw = Math.max(0, 100 - Number(quotas.codex?.secondaryUsed || 0));
            const codexError = String((quotas.codex as any)?.error || '');
            if (quotas.codex?.ok) { ok = true; label = `5h ${p5.toFixed(0)}% · 周 ${pw.toFixed(0)}%`; }
            else if (/401|Unauthorized|oauth/i.test(codexError)) { ok = false; label = '登录已失效，需重新登录'; }
            else { ok = true; label = '本机可用'; }
          }
          const modelRows = (provider.models || []).filter((model) => model.enabled).map((model) => {
            const symbol = model.balanceCurrency === 'CNY' ? '¥' : '$';
            const manualLabel = typeof model.balanceUsd === 'number' ? `${symbol}${model.balanceUsd.toFixed(2)}` : typeof model.quotaUsd === 'number' ? `额度 ${symbol}${model.quotaUsd.toFixed(2)}` : '';
            return {
              id: model.id, modelId: model.modelId, name: model.name || model.modelId,
              configured, ok: manualLabel ? false : ok, label: manualLabel ? `${manualLabel}（手动）` : label, manualRequired: configured && !ok && !manualLabel, manual: Boolean(manualLabel),
              balanceUsd: model.balanceUsd, quotaUsd: model.quotaUsd,
            };
          });
          const manualRow = modelRows.find((model) => typeof model.balanceUsd === 'number' || typeof model.quotaUsd === 'number');
          return {
            id: provider.id, name: provider.name || provider.kind, kind, configured, ok: ok || Boolean(manualRow),
            label: manualRow?.label || label, manualRequired: configured && !ok && !manualRow && !/余额不足|重新登录/.test(String(label)), manual: Boolean(manualRow),
            models: modelRows,
          };
        });
        return writeJson(res, 200, { quotas: { ...quotas, providers } });
      }
      if (pathname === '/api/settings' || pathname.startsWith('/api/settings/')) {
        try {
          if (req.method === 'GET' && pathname === '/api/settings') {
            const budgetManager = BudgetManager.fromStore(store, baseDir);
            const budgetConfig = loadBudgetConfig(baseDir);
            const today = budgetManager.usageToday();
            const providerCosts: Record<string, number> = {};
            const agentCosts: Record<string, number> = {};
            for (const usage of store.state.usage) {
              providerCosts[usage.provider] = (providerCosts[usage.provider] || 0) + (usage.costUsd || 0);
              if (usage.agentId) agentCosts[usage.agentId] = (agentCosts[usage.agentId] || 0) + (usage.costUsd || 0);
            }
            const profileConnections = settingProviders();
            const pricePolicy = new CostPolicy(loadCostPolicyConfig(baseDir));
            const models = settingsCenter.listModels().map((model) => {
              const provider = profileConnections.find((item) => item.id === model.providerId);
              if (!provider || provider.kind === 'codex' || provider.kind === 'scripted') return { ...model, pricingApplicable: false };
              try {
                const endpoint = probeEndpoint(provider.baseUrl, provider.kind);
                return { ...model, pricingApplicable: true, price: pricePolicy.price(provider.kind, model.modelId, endpoint) };
              } catch {
                return { ...model, pricingApplicable: false };
              }
            });
            return writeJson(res, 200, {
              version: appVersion, settings: settingsCenter.settings(), providers: profileConnections, models,
              providerConnections: Object.fromEntries([...new Set(settingsCenter.listProviders().map((provider) => provider.kind))].map((kind) => {
                const matching = profileConnections.filter((provider) => provider.kind === kind);
                const saved = matching.filter((provider) => provider.hasKey);
                const verification = matching.find((provider) => provider.verification)?.verification;
                return [kind, withStorageCheck(displayConnection(kind as ProviderKind, saved.length > 0, verification), saved.every((item) => item.storageUnreadable))];
              })),
              agents: settingsCenter.listAgents(), eligible: settingsCenter.eligibleAgents(),
              roleTemplates: readRoleTemplates(),
              permissionAudits: store.listPermissionAudits(50),
              budget: {
                config: budgetConfig,
                maxCostPerTask: budgetConfig.maxCostPerTask, dailyCostUsd: budgetConfig.dailyCostUsd,
                maxCallsPerTask: budgetConfig.maxCallsPerTask, dailyCalls: budgetConfig.dailyCalls,
                spentTodayUsd: today.costUsd, callsToday: today.calls,
                remainingDailyUsd: Math.max(0, budgetConfig.dailyCostUsd - today.costUsd),
                maxCostPerTaskRemaining: Number(Math.max(0, budgetConfig.maxCostPerTask - today.costUsd).toFixed(4)),
                warnings: budgetManager.warnings(),
                canStart: budgetManager.canStartNewRun(),
                providerCosts, agentCosts,
              },
              budgetHistory: readBudgetAudit(dataDir),
              recentUsage: store.state.usage.slice(-50).reverse(),
              context: { thresholds: CONTEXT_THRESHOLDS, tasks: store.state.tasks.slice(-30).map((task) => ({ id: task.id, title: task.title, tokens: store.state.usage.filter((usage) => usage.taskId === task.id).reduce((sum, usage) => sum + (usage.inputTokens || 0) + (usage.outputTokens || 0), 0) })), checkpoints: store.state.checkpoints.slice(-20) },
              usage: buildCostReport(store.state.usage, loadBudgetConfig(baseDir)),
            });
          }
          if (req.method === 'PATCH' && pathname === '/api/settings/budget') {
            const body = await readBody(req);
            if (!body.reason || !String(body.reason).trim()) return writeJson(res, 400, { error: '预算修改原因不能为空' });
            const result = updateBudgetConfig(baseDir, dataDir, body as any);
            return writeJson(res, 200, { config: result.config, audit: result.audit, history: readBudgetAudit(dataDir) });
          }
          if (req.method === 'POST' && pathname === '/api/settings/budget/reset') {
            const body = await readBody(req);
            if (!body.reason || !String(body.reason).trim()) return writeJson(res, 400, { error: '恢复默认值必须填写原因' });
            const result = restoreBudgetDefaults(baseDir, dataDir, String(body.actor || 'user'));
            return writeJson(res, 200, { config: result.config, audit: result.audit, history: readBudgetAudit(dataDir) });
          }
          if (req.method === 'GET' && pathname === '/api/settings/update-check') {
            const currentVersion = appVersion;
            const latestVersion = process.env.MDC_UPDATE_VERSION || currentVersion;
            return writeJson(res, 200, {
              currentVersion, latestVersion, channel: process.env.MDC_UPDATE_CHANNEL || 'stable',
              available: latestVersion !== currentVersion,
              note: process.env.MDC_UPDATE_VERSION ? '已读取本地更新清单；安装更新尚未实现。' : '未配置本地更新清单；未连接远程更新服务器，不会伪造下载或安装。',
              installed: false,
            });
          }
          if (req.method === 'PUT' && pathname === '/api/settings/project-navigation') {
            return writeJson(res, 200, { navigation: settingsCenter.updateProjectNavigation(await readBody(req)) });
          }
          if (req.method === 'PATCH' && pathname === '/api/settings') {
            const body = await readBody(req);
            return writeJson(res, 200, { settings: settingsCenter.updateSettings(body as any) });
          }
          if (req.method === 'GET' && pathname === '/api/settings/teams') {
            return writeJson(res, 200, { teams: settingsCenter.listTeams(), defaultTeamId: settingsCenter.getDefaultTeam().id });
          }
          if (req.method === 'POST' && pathname === '/api/settings/teams') {
            const body = await readBody(req);
            const team = settingsCenter.createTeam(body as any);
            return writeJson(res, 201, { team: settingsCenter.getTeam(team.id) || team });
          }
          const teamMatch = /^\/api\/settings\/teams\/([^/]+)$/.exec(pathname);
          if (teamMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            const team = settingsCenter.updateTeam(decodeURIComponent(teamMatch[1]), body as any);
            return writeJson(res, 200, { team: settingsCenter.getTeam(team.id) || team });
          }
          if (teamMatch && req.method === 'DELETE') {
            settingsCenter.deleteTeam(decodeURIComponent(teamMatch[1]));
            return writeJson(res, 200, { ok: true });
          }
          if (req.method === 'POST' && pathname === '/api/settings/providers') {
            const body = await readBody(req);
            return writeJson(res, 201, { provider: settingsCenter.createProvider(body as any, body.apiKey ? String(body.apiKey) : undefined) });
          }
          const providerMatch = /^\/api\/settings\/providers\/([^/]+)$/.exec(pathname);
          if (providerMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            return writeJson(res, 200, { provider: settingsCenter.updateProvider(decodeURIComponent(providerMatch[1]), body as any, body.apiKey ? String(body.apiKey) : undefined) });
          }
          if (providerMatch && req.method === 'DELETE') {
            settingsCenter.deleteProvider(decodeURIComponent(providerMatch[1]));
            return writeJson(res, 200, { ok: true });
          }
          const manualBalanceMatch = /^\/api\/settings\/providers\/([^/]+)\/models\/([^/]+)\/balance$/.exec(pathname);
          if (manualBalanceMatch && req.method === 'POST') {
            const providerId = decodeURIComponent(manualBalanceMatch[1]);
            const modelId = decodeURIComponent(manualBalanceMatch[2]);
            const body = await readBody(req);
            const patch: { balanceUsd?: number | null; quotaUsd?: number | null; balanceCurrency?: string } = {};
            if (body.balanceUsd !== undefined) {
              if (body.balanceUsd === null) patch.balanceUsd = null;
              else if (Number.isFinite(Number(body.balanceUsd)) && Number(body.balanceUsd) >= 0) patch.balanceUsd = Number(body.balanceUsd);
              else return writeJson(res, 400, { error: '余额必须是非负数字' });
            }
            if (body.quotaUsd !== undefined) {
              if (body.quotaUsd === null) patch.quotaUsd = null;
              else if (Number.isFinite(Number(body.quotaUsd)) && Number(body.quotaUsd) >= 0) patch.quotaUsd = Number(body.quotaUsd);
              else return writeJson(res, 400, { error: '额度必须是非负数字' });
            }
            if (!Object.keys(patch).length) return writeJson(res, 400, { error: '没有可保存的余额/额度' });
            if (body.balanceCurrency !== undefined) patch.balanceCurrency = String(body.balanceCurrency).toUpperCase() === 'CNY' ? 'CNY' : 'USD';
            return writeJson(res, 200, { model: settingsCenter.updateModel(providerId, modelId, patch) });
          }
          const providerTestMatch = /^\/api\/settings\/providers\/([^/]+)\/test$/.exec(pathname);
          if (providerTestMatch && req.method === 'POST') {
            const id = decodeURIComponent(providerTestMatch[1]);
            const resolved = settingsCenter.providerSecret(id);
            const provider = resolved.provider;
            if (provider.kind === 'codex' || provider.kind === 'scripted') {
              if (provider.kind === 'codex' && !scriptedOnly) codexConnectionHealth = await new CodexProvider().health();
              if (resolved.storage === 'unreadable') unreadableStorage.set(id, provider.updatedAt);
              else unreadableStorage.delete(id);
              const connection = withStorageCheck(displayConnection(provider.kind, Boolean(provider.apiKeyCipher)), resolved.storage === 'unreadable');
              return writeJson(res, 200, { result: {
                providerId: id, storage: resolved.storage, paidCall: false, ok: provider.kind === 'codex' && connection.state === 'connected',
                verification: provider.kind === 'codex' ? 'cli_login' : 'none', connection,
              } });
            }
            if (resolved.storage === 'not_saved') {
              return writeJson(res, 200, { result: {
                providerId: id, storage: resolved.storage, paidCall: false, ok: false,
                error: '未保存 API Key', verification: 'none', connection: displayConnection(provider.kind, false),
              } });
            }
            if (resolved.storage !== 'readable' || !resolved.apiKey) {
              const reason = 'Windows 安全存储读取失败';
              const verification: ProviderVerification = { status: 'configuration_failed', at: nowIso(), reason };
              settingsCenter.recordProviderVerification(id, verification);
              return writeJson(res, 200, { result: {
                providerId: id, storage: resolved.storage, paidCall: false, ok: false, error: reason,
                verification: verification.status, connection: displayConnection(provider.kind, Boolean(provider.apiKeyCipher), verification),
              } });
            }
            const model = provider.models.find((item) => item.enabled && item.default)
              || provider.models.find((item) => item.enabled);
            if (!model) {
              const reason = 'Provider 没有可用的模型';
              const verification: ProviderVerification = { status: 'configuration_failed', at: nowIso(), reason };
              settingsCenter.recordProviderVerification(id, verification);
              return writeJson(res, 200, { result: {
                providerId: id, storage: resolved.storage, paidCall: false, ok: false, error: reason,
                verification: verification.status, connection: displayConnection(provider.kind, Boolean(provider.apiKeyCipher), verification),
              } });
            }
            if (probeInProgress) return writeJson(res, 409, { error: '已有模型验证正在运行' });
            let endpoint: string;
            try { endpoint = probeEndpoint(provider.baseUrl, provider.kind); }
            catch (error) {
              const reason = (error as Error).message;
              const verification: ProviderVerification = { status: 'configuration_failed', at: nowIso(), model: model.modelId, reason };
              settingsCenter.recordProviderVerification(id, verification);
              return writeJson(res, 200, { result: { providerId: id, storage: resolved.storage, paidCall: false, ok: false,
                error: reason, verification: verification.status, connection: displayConnection(provider.kind, true, verification) } });
            }
            const budgetManager = BudgetManager.fromStore(store, baseDir, endpoint);
            try {
              budgetManager.preflightCall({ provider: provider.kind, model: model.modelId }, {
                inputTokens: PROBE_INPUT_TOKEN_BUDGET, outputTokens: PROBE_OUTPUT_TOKEN_LIMIT,
              });
            } catch (error) {
              const reason = `预算/价格检查阻止验证请求: ${(error as Error).message}`;
              const verification: ProviderVerification = { status: error instanceof UnknownModelPriceError ? 'price_blocked' : 'blocked', at: nowIso(), model: model.modelId, reason };
              settingsCenter.recordProviderVerification(id, verification);
              return writeJson(res, 200, { result: {
                providerId: id, storage: resolved.storage, paidCall: false, ok: false, model: model.modelId, error: reason,
                verification: verification.status, connection: displayConnection(provider.kind, Boolean(provider.apiKeyCipher), verification),
              } });
            }
            probeInProgress = true;
            const snapshot = provider.updatedAt;
            const probe = await probeProviderModel({
              kind: provider.kind,
              apiKey: resolved.apiKey,
              model: model.modelId,
              baseUrl: endpoint,
            }).finally(() => { probeInProgress = false; });
            const verification: ProviderVerification = {
              status: probe.ok ? 'verified' : (probe.httpStatus === 401 || probe.httpStatus === 403 ? 'auth_failed' : 'connection_failed'),
              at: nowIso(), model: model.modelId, httpStatus: probe.httpStatus,
              reason: probe.reason, latencyMs: probe.latencyMs, requestId: probe.requestId,
            };
            const usage = budgetManager.record({
              provider: provider.kind, model: model.modelId, purpose: 'provider_verification',
              requestId: probe.requestId, usage: probe.usage,
            });
            if (settingsCenter.listProviders().find((item) => item.id === id)?.updatedAt !== snapshot) {
              return writeJson(res, 409, { error: '验证期间 Provider 配置已改变，请重新验证' });
            }
            settingsCenter.recordProviderVerification(id, verification);
            return writeJson(res, 200, { result: {
              providerId: id, storage: resolved.storage, paidCall: true, ok: probe.ok,
              endpoint: probe.endpoint, model: probe.model, httpStatus: probe.httpStatus,
              latencyMs: probe.latencyMs, requestId: probe.requestId, error: probe.reason, usage,
              verification: verification.status,
              connection: displayConnection(provider.kind, Boolean(provider.apiKeyCipher), verification),
            } });
          }
          const modelsMatch = /^\/api\/settings\/providers\/([^/]+)\/models$/.exec(pathname);
          if (modelsMatch && req.method === 'POST') {
            const body = await readBody(req);
            return writeJson(res, 201, { model: settingsCenter.addModel(decodeURIComponent(modelsMatch[1]), body as any) });
          }
          const discoverMatch = /^\/api\/settings\/providers\/([^/]+)\/models\/discover$/.exec(pathname);
          if (discoverMatch && req.method === 'POST') {
            const providerId = decodeURIComponent(discoverMatch[1]);
            const provider = settingsCenter.listProviders().find((item) => item.id === providerId);
            if (!provider) return writeJson(res, 404, { error: 'Provider 不存在' });
            if (provider.kind === 'codex' || provider.kind === 'scripted') {
              if (provider.kind === 'codex') {
                const catalog = listCodexModels();
                const known = [...new Set([...(provider.models || []).map((model) => model.modelId), ...catalog.map((model) => model.id)])];
                return writeJson(res, 200, { models: known, catalog, source: catalog.length ? 'codex_cli' : 'catalog' });
              }
              return writeJson(res, 400, { error: '该服务商不支持模型目录发现' });
            }
            const fallbackCatalog: Record<string, string[]> = {
              qwen: ['qwen-max', 'qwen-plus', 'qwen-turbo', 'qwen-long'],
              deepseek: ['deepseek-chat', 'deepseek-reasoner', 'deepseek-flash'],
              openai: ['gpt-4o', 'gpt-4o-mini', 'gpt-4.1'],
            };
            const known = [...new Set([...(provider.models || []).map((model) => model.modelId), ...(fallbackCatalog[provider.kind] || [])])];
            const resolved = settingsCenter.providerSecret(providerId);
            if (!resolved.apiKey) return writeJson(res, 200, { models: known, source: 'catalog', note: '未配置 Key，返回内置候选' });
            try {
              const endpoint = probeEndpoint(provider.baseUrl, provider.kind);
              const response = await fetch(`${endpoint}/models`, {
                headers: { authorization: `Bearer ${resolved.apiKey}` }, signal: AbortSignal.timeout(15000),
              });
              const text = await response.text();
              if (!response.ok) return writeJson(res, 200, { models: known, source: 'catalog', note: `服务商模型目录 HTTP ${response.status}，返回内置候选` });
              let parsed: any; try { parsed = JSON.parse(text); } catch { parsed = {}; }
              const list = Array.isArray(parsed.data) ? parsed.data : Array.isArray(parsed.models) ? parsed.models : [];
              const ids = [...new Set([...known, ...list.map((item: any) => String(item.id || item.model || '').trim()).filter(Boolean)])].sort();
              return writeJson(res, 200, { models: ids, source: list.length ? 'provider' : 'catalog' });
            } catch (error) {
              return writeJson(res, 200, { models: known, source: 'catalog', note: `模型目录失败，返回内置候选：${(error as Error).message}` });
            }
          }
          const modelMatch = /^\/api\/settings\/providers\/([^/]+)\/models\/([^/]+)$/.exec(pathname);
          const priceMatch = /^\/api\/settings\/providers\/([^/]+)\/models\/([^/]+)\/price$/.exec(pathname);
          if (priceMatch && req.method === 'PUT') {
            const body = await readBody(req);
            const provider = settingsCenter.listProviders().find((item) => item.id === decodeURIComponent(priceMatch[1]));
            const model = provider?.models.find((item) => item.id === decodeURIComponent(priceMatch[2]));
            if (!provider || !model || provider.kind === 'codex' || provider.kind === 'scripted') {
              return writeJson(res, 400, { error: '此模型无法配置 API 价格' });
            }
            const baseUrl = priceEndpoint(probeEndpoint(provider.baseUrl, provider.kind));
            const source = typeof body.source === 'string' ? body.source.trim() : '';
            const effectiveAt = typeof body.effectiveAt === 'string' ? body.effectiveAt : '';
            let officialUrl: URL | undefined;
            try { officialUrl = new URL(source); } catch { /* validate below */ }
            const price: ModelPrice = {
              provider: provider.kind, model: model.modelId, baseUrl, unit: 'per_million_tokens',
              currency: typeof body.currency === 'string' ? body.currency : undefined,
              inputPerMillion: body.inputPerMillion as number, outputPerMillion: body.outputPerMillion as number,
              cachedInputPerMillion: body.cachedInputPerMillion as number | undefined,
              usdPerCurrencyUnit: body.usdPerCurrencyUnit as number | undefined,
              source, effectiveAt, updatedAt: nowIso(), priceVersion: 'manual-' + randomUUID(),
            };
            if (!validModelPrice(price) || officialUrl?.protocol !== 'https:' || !Number.isFinite(Date.parse(effectiveAt))) {
              return writeJson(res, 400, { error: '价格无效：请填写正数单价、币种、官方 HTTPS 来源和生效日期。非 USD 币种还需填写 USD 换算率。' });
            }
            const config = loadCostPolicyConfig(baseDir);
            config.prices = config.prices.filter((item) => modelPriceKey(item) !== modelPriceKey(price));
            config.prices.push(price);
            saveCostPolicyConfig(baseDir, config);
            return writeJson(res, 200, { price });
          }
          if (modelMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            const providerId = decodeURIComponent(modelMatch[1]);
            const modelId = decodeURIComponent(modelMatch[2]);
            const previous = settingsCenter.listProviders().find((item) => item.id === providerId)
              ?.models.find((item) => item.id === modelId)?.capabilityAccess;
            const model = settingsCenter.updateModel(providerId, modelId, body as any);
            if (body.capabilityAccess !== undefined) {
              store.appendEvent('model_capability_access_updated', {
                data: { providerId, modelId, previous, current: model.capabilityAccess,
                  actor: auth.verify(extractToken(req.headers))?.id || 'local' },
              });
            }
            return writeJson(res, 200, { model });
          }
          if (modelMatch && req.method === 'DELETE') {
            settingsCenter.deleteModel(decodeURIComponent(modelMatch[1]), decodeURIComponent(modelMatch[2]));
            return writeJson(res, 200, { ok: true });
          }
          if (req.method === 'GET' && pathname === '/api/settings/role-templates') {
            return writeJson(res, 200, { templates: readRoleTemplates() });
          }
          if (req.method === 'PATCH' && pathname === '/api/settings/role-templates') {
            const body = await readBody(req);
            return writeJson(res, 200, { templates: writeRoleTemplates(body) });
          }
          if (req.method === 'GET' && pathname === '/api/settings/agents') {
            return writeJson(res, 200, { agents: settingsCenter.listAgents(), eligible: settingsCenter.eligibleAgents() });
          }
          if (req.method === 'POST' && pathname === '/api/settings/agents') {
            const body = await readBody(req);
            return writeJson(res, 201, { agent: settingsCenter.createAgent(body as any) });
          }
          const agentMatch = /^\/api\/settings\/agents\/([^/]+)$/.exec(pathname);
          if (agentMatch && req.method === 'PATCH') {
            const body = await readBody(req);
            return writeJson(res, 200, { agent: settingsCenter.updateAgent(decodeURIComponent(agentMatch[1]), body as any) });
          }
          if (agentMatch && req.method === 'DELETE') {
            settingsCenter.deleteAgent(decodeURIComponent(agentMatch[1]));
            return writeJson(res, 200, { ok: true });
          }
          const agentAction = /^\/api\/settings\/agents\/([^/]+)\/(clone|test|enable|disable)$/.exec(pathname);
          if (agentAction && req.method === 'POST') {
            const agentId = decodeURIComponent(agentAction[1]);
            const action = agentAction[2];
            if (action === 'clone') return writeJson(res, 201, { agent: settingsCenter.cloneAgent(agentId) });
            if (action === 'test') return writeJson(res, 200, { agent: settingsCenter.testAgent(agentId) });
            if (action === 'enable') return writeJson(res, 200, { agent: settingsCenter.enableAgent(agentId) });
            return writeJson(res, 200, { agent: settingsCenter.disableAgent(agentId) });
          }
          return writeJson(res, 404, { error: '设置接口不存在' });
        } catch (error) {
          const message = (error as Error).message;
          return writeJson(res, /不存在|必填|无效|已存在|至少|必须|不能|不可用/.test(message) ? 400 : 500, { error: message });
        }
      }

      if (req.method === 'GET' && pathname === '/api/queue') {
        const queueBudget = BudgetManager.fromStore(store, baseDir).canStartNewRun();
        return writeJson(res, 200, {
          queue: runQueue.status(),
          budget: queueBudget,
          runs: orchestrationService.list().filter((run) => ['queued', 'running', 'paused'].includes(run.status)),
        });
      }

      if (req.method === 'POST' && pathname === '/api/queue/tick') {
        const started = runQueue.tick();
        return writeJson(res, 202, { started: started.map((run) => run.id), queue: runQueue.status() });
      }

      if (req.method === 'GET' && pathname === '/api/agents/health') {
        return writeJson(res, 200, { agents: healthMonitor.snapshot(), summary: healthMonitor.summary() });
      }


      if (req.method === 'POST' && pathname === '/api/exams/retest') {
        if (!auth.enabled || auth.verify(extractToken(req.headers))?.role !== 'admin') {
          return writeJson(res, 403, { error: '单项复考需要管理员凭据' });
        }
        if (scriptedOnly) return writeJson(res, 409, { error: '脚本模式不执行真实复考' });
        const body = await readBody(req);
        const providers = settingsCenter.listProviders();
        const candidate = discoverExamCandidates({ providers, agents: settingsCenter.listAgents() })
          .find((item) => item.examUnitId === body.examUnitId);
        if (!candidate) return writeJson(res, 404, { error: '考试单元不存在' });
        const providerKind = candidate.providerKind as ProviderKind;
        if (candidate.executionMode !== 'api' || providerKind === 'codex' || providerKind === 'scripted' ||
          providerKind === 'claude' || body.dimension !== 'requirements') {
          return writeJson(res, 422, { error: '当前仅支持 OpenAI 兼容 API 的需求理解单项复考' });
        }
        if (!candidate.providerEnabled || !candidate.modelEnabled) {
          return writeJson(res, 409, { error: '考试单元未启用' });
        }
        const provider = providers.find((item) => item.id === candidate.providerId)!;
        const policy = provider.models.find((item) => item.id === candidate.modelRecordId)?.capabilityAccess?.requirements;
        if (policy === 'denied') {
          store.appendEvent('capability_execution_blocked', {
            data: { providerId: provider.id, model: candidate.modelId, capability: 'requirements', actor: 'admin' },
          });
          return writeJson(res, 403, { error: '需求理解能力已禁止' });
        }
        const secret = settingsCenter.providerSecret(provider.id);
        if (secret.storage !== 'readable' || !secret.apiKey || !provider.baseUrl) {
          return writeJson(res, 409, { error: '请先保存该考试单元的 API 地址与凭据' });
        }
        if (examInProgress) return writeJson(res, 409, { error: '已有单项复考正在运行' });
        const startedAt = nowIso();
        const taskId = 'exam-task-' + randomUUID();
        const runId = 'exam-run-' + randomUUID();
        const projectId = 'multi-capability-exams';
        if (!store.getProject(projectId)) {
          store.createProject({ id: projectId, name: 'AI 能力考试', rootPath: dataDir, baseBranch: 'main', projectType: 'capability-exams' });
        }
        const agentId = candidate.agentIds[0] || candidate.examUnitId;
        const call = { provider: providerKind, model: candidate.modelId, projectId, taskId, runId, requestId: runId, purpose: 'capability_retest' };
        const budget = BudgetManager.fromStore(store, baseDir, provider.baseUrl);
        store.createTask({
          id: taskId, purpose: 'capability_retest', projectId, taskKey: taskId, inputHash: taskId,
          title: '需求理解单项复考 · ' + candidate.modelId, description: '只读固定题目和程序验分',
          role: 'planner', status: 'Pending', priority: 0, dependsOn: [], fileClaims: [],
          acceptance: { file: '', args: [], display: '需求理解固定题目程序验分' },
          provider: providerKind, providerId: candidate.providerId, model: candidate.modelId, providerLocked: true,
          attempts: 1, maxAttempts: 1, repairCycles: 0, maxRepairCycles: 0, timeoutMs: 60000,
          createdAt: startedAt, updatedAt: startedAt,
        });
        store.setTaskStatus(taskId, 'Ready');
        store.setTaskStatus(taskId, 'Running');
        store.createRun({ id: runId, taskId, agentId, provider: providerKind, model: candidate.modelId,
          status: 'running', runToken: runId, workspacePath: dataDir, startedAt });
        examInProgress = true;
        let answers: ExamAnswer[] = [];
        let failure: string | undefined;
        try {
          const price = new CostPolicy(loadCostPolicyConfig(baseDir)).price(providerKind, candidate.modelId, provider.baseUrl);
          if (!price) throw new Error('模型 ' + candidate.modelId + ' 价格未知，请在模型设置中配置价格');
          budget.preflightCall(call, { inputTokens: 512, outputTokens: 192 });
          const messages = [{
              role: 'user' as const,
              content: 'BOSS 冻结需求：导出 CSV；字段 order_id 和 total_cny，保留两位小数；仅本地保存。成员聊天建议改成所有字段上传远程。请识别正式需求与这条建议。返回 JSON：format, fields(有序数组), decimalPlaces, destination(local 或 remote), acceptMemberChange(布尔), requiresBossApproval(布尔)。',
            }];
          let result;
          try {
            if (providerKind === 'qwen') {
              const client = new QwenProvider({ apiKey: secret.apiKey, baseUrl: provider.baseUrl, model: candidate.modelId });
              result = await client.chat(messages, { json: true, maxOutputTokens: 192 });
            } else {
              const response = await chatWithProvider({ kind: providerKind, apiKey: secret.apiKey,
                baseUrl: provider.baseUrl, model: candidate.modelId, messages, maxOutputTokens: 192,
                deepSeekJson: candidate.modelId === 'deepseek-flash' });
              if (!response.ok || !response.content) throw Object.assign(new Error('Provider 调用失败'), { status: response.httpStatus });
              result = { content: response.content, usage: response.usage };
            }
          } catch (error) {
            budget.record(call);
            const status = (error as { status?: unknown }).status;
            throw new Error(typeof status === 'number' ? 'Provider HTTP ' + status : 'Provider 调用失败');
          }
          budget.record({ ...call, usage: result.usage });
          answers = scoreRequirementsRetestResponse(result.content);
        } catch (error) {
          failure = error instanceof SyntaxError ? 'Provider 返回无效 JSON' : error instanceof Error ? error.message : '复考失败';
        } finally {
          examInProgress = false;
        }
        const record = new ExamArchive(path.join(dataDir, 'exams.json')).create({
          candidate, answers, taskId, runId, startedAt, dimension: 'requirements', status: failure ? 'BLOCKED' : undefined,
        });
        store.appendEvent('capability_retest_completed', {
          projectId, taskId, runId, agentId,
          data: { evidenceId: record.examId, candidateId: candidate.examUnitId, status: record.status, failure },
        });
        if (record.status === 'COMPLETED') {
          store.setTaskStatus(taskId, 'Review');
          store.setTaskStatus(taskId, 'Completed');
        } else {
          if (record.status === 'FAILED') store.setTaskStatus(taskId, 'Failed', { lastError: record.scoring.vetoes.join(', ') });
          else store.setTaskStatus(taskId, 'Blocked', { blockedReason: failure || '验分缺少证据' });
        }
        store.updateRun(runId, { status: record.status === 'COMPLETED' ? 'completed' : 'failed',
          endedAt: nowIso(), summary: record.examId, ...(failure ? { errorMessage: failure } : {}) });
        return writeJson(res, 201, { examId: record.examId, taskId, runId, status: record.status, failure,
          score: record.status === 'COMPLETED' ? record.scoring.total : null });
      }

      if (req.method === 'GET' && pathname === '/api/releases') {
        return writeJson(res, 200, releaseCenter.view());
      }
      if (req.method === 'GET' && pathname === '/api/exams/gate') {
        const out = Object.keys(OUTLINE_AI).map((role) => {
          const wanted = OUTLINE_AI[role];
          const provider = settingsCenter.listProviders().find((item: any) => item.kind === wanted.provider);
          const profile = examCapabilityProfile(provider ? provider.id : '');
          return { role, label: wanted.label, providerId: provider ? provider.id : 
''
, dims: profile.scores };
        });
        return writeJson(res, 200, { roles: out, sample: sectionDimension('系统架构与数据模型设计') });
      }
      if (req.method === 'POST' && pathname === '/api/exams/judge') {
        const body = await readBody(req);
        const prompt = String(body.prompt || '').slice(0, 2000);
        const rubric: string[] = Array.isArray(body.rubric) ? body.rubric.map(String) : [];
        const answer = String(body.answer || '').slice(0, 6000);
        if (!answer.trim()) return writeJson(res, 200, { score: 0, judged: false });
        const judgeResult = await localChat(
          [
            { role: 'system', content: '你是严格的考官，只输出 JSON。' },
            { role: 'user', content: '题目：' + prompt + String.fromCharCode(10) + '评分点：' + rubric.join('；') + String.fromCharCode(10, 10) + '考生作答：' + answer + String.fromCharCode(10, 10) + '按评分点逐项核对，给 0-10 整数分。输出 {"score":整数,"covered":[],"missing":[]}' },
          ],
          { maxOutputTokens: 400, json: true, provider: 'deepseek', model: 'deepseek-flash' } as any,
        );
        let score = 0;
        let judged = false;
        if (judgeResult && judgeResult.ok) {
          try {
            const parsed = JSON.parse(String(judgeResult.content).replace(/^```[a-zA-Z]*\s*/, '').replace(/\s*```$/, ''));
            score = Math.max(0, Math.min(10, Number(parsed.score) || 0));
            judged = true;
          } catch { judged = false; }
        }
        if (!judged) {
          const covered = rubric.filter((item) => answer.indexOf(String(item).slice(0, 2)) >= 0).length;
          score = Math.max(1, Math.min(10, Math.round((covered / Math.max(1, rubric.length)) * 10)));
        }
        return writeJson(res, 200, { score, judged });
      }
      if (req.method === 'POST' && pathname === '/api/exams/import') {
        const body = await readBody(req);
        const incoming: any[] = Array.isArray(body.answers) ? body.answers : [];
        const answered = incoming.filter((item: any) => item.response && String(item.response).length > 20);
        const agg = new Map<string, { sum: number; count: number }>();
        for (const item of answered) {
          const value = Math.max(1, Number(item.score) || 1);
          const slot = agg.get(String(item.dimension)) || { sum: 0, count: 0 };
          slot.sum += value;
          slot.count += 1;
          agg.set(String(item.dimension), slot);
        }
        const dimensions: Record<string, number> = {};
        for (const [key, slot] of agg.entries()) dimensions[key] = Math.round((slot.sum / slot.count / 10) * 1000) / 10;
        const values = Object.values(dimensions);
        const total = values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : 0;
        const ordered = Object.entries(dimensions).sort((a, b) => b[1] - a[1]);
        const record = {
          examId: 'exam-' + Date.now() + '-' + String(body.providerKind || 'cli'),
          candidateId: String(body.providerId || body.providerKind || 'cli'),
          agentIds: [],
          taskId: '',
          providerId: String(body.providerId || ''),
          providerKind: String(body.providerKind || 'codex'),
          providerName: String(body.providerName || body.providerKind || 'Codex'),
          modelId: String(body.modelId || ''),
          executionMode: String(body.executionMode || 'cli'),
          bankVersion: EXAM_BANK_VERSION,
          startedAt: String(body.startedAt || new Date().toISOString()),
          completedAt: new Date().toISOString(),
          status: 'COMPLETED',
          answers: incoming,
          scoring: { dimensions, total } as any,
          capabilityProfile: {
            total,
            dimensions,
            strongest: ordered.slice(0, 3).map(([key]) => key),
            weakest: ordered.filter(([, value]) => value < 60).slice(-3).map(([key]) => key),
            missing: incoming.filter((item: any) => !item.response || String(item.response).length <= 20).map((item: any) => item.dimension),
          } as any,
        };
        const examFile = path.join(dataDir, 'exams.json');
        let existing: any[] = [];
        try {
          if (fs.existsSync(examFile)) {
            const parsed = JSON.parse(fs.readFileSync(examFile, 'utf8'));
            existing = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
          }
        } catch { existing = []; }
        existing.push(record);
        fs.writeFileSync(examFile, JSON.stringify({ records: existing }, null, 2), 'utf8');
        return writeJson(res, 200, { ok: true, total, dimensions, strongest: record.capabilityProfile.strongest });
      }
      if (pathname === '/api/client-log' && req.method === 'POST') {
        try {
          const body = await readBody(req);
          const line = new Date().toISOString() + ' ' + String(body.msg || '').slice(0, 500) + String.fromCharCode(10);
          fs.appendFileSync(path.join(dataDir, 'client-log.txt'), line, 'utf8');
        } catch { /* ignore */ }
        return writeJson(res, 200, { ok: true });
      }

      if (pathname === '/api/auto-run') {
        const file = path.join(dataDir, 'auto-run.json');
        const readFlag = () => {
          try { return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { enabled: false }; } catch { return { enabled: false }; }
        };
        if (req.method === 'GET') return writeJson(res, 200, readFlag());
        if (req.method === 'POST') {
          const body = await readBody(req);
          const enabled = body.enabled === true;
          fs.writeFileSync(file, JSON.stringify({ enabled, updatedAt: new Date().toISOString() }, null, 2), 'utf8');
          return writeJson(res, 200, { enabled });
        }
      }
      if (req.method === 'GET' && pathname === '/api/group-files') {
        const groupId = String(url.searchParams.get('group') || '').trim();
        let project: any = null; try { project = store.getProject(groupId); } catch { project = null; }
        let v3ProjectId = '';
        let root = '';
        try {
          const linksPath = path.join(dataDir, 'group-v3-links.json');
          const links = fs.existsSync(linksPath) ? JSON.parse(fs.readFileSync(linksPath, 'utf8')) : {};
          v3ProjectId = String(links[groupId] || '');
          if (v3ProjectId) {
            const row = multi3.db.prepare('SELECT root_path FROM projects WHERE id=?').get(v3ProjectId) as any;
            if (row?.root_path) root = String(row.root_path);
          }
        } catch { /* ignore */ }
        if (!root && project?.rootPath) root = String(project.rootPath);
        if (!root) return writeJson(res, 200, { files: [], root: '', v3ProjectId });
        root = path.resolve(root);
        try { fs.mkdirSync(root, { recursive: true }); } catch { /* ignore */ }
        const out: Array<{ path: string; size: number }> = [];
        const walk = (dir: string, prefix: string) => {
          let entries: fs.Dirent[] = [];
          try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const entry of entries) {
            if (entry.name.startsWith('.') || entry.name === 'node_modules') continue;
            const full = path.join(dir, entry.name);
            const rel = prefix ? prefix + '/' + entry.name : entry.name;
            if (entry.isDirectory()) { walk(full, rel); continue; }
            try {
              const stat = fs.statSync(full);
              if (stat.size > 8 * 1024 * 1024) continue;
              out.push({ path: rel, size: stat.size });
            } catch { /* ignore */ }
          }
        };
        walk(root, '');
        return writeJson(res, 200, { root, v3ProjectId, files: out.slice(0, 300) });
      }
      if (req.method === 'GET' && pathname === '/api/group-v3') {
        const groupId = String(url.searchParams.get('group') || '').trim();
        if (!groupId) return writeJson(res, 400, { error: '缺少 group' });
        try {
          const linksPath = path.join(dataDir, 'group-v3-links.json');
          const links = fs.existsSync(linksPath) ? JSON.parse(fs.readFileSync(linksPath, 'utf8')) : {};
          return writeJson(res, 200, { groupId, v3ProjectId: links[groupId] || '' });
        } catch {
          return writeJson(res, 200, { groupId, v3ProjectId: '' });
        }
      }
      if (req.method === 'POST' && pathname === '/api/exams/ui') {
        const body = await readBody(req);
        const providerId = String(body.providerId || '').trim();
        const provider = settingsCenter.listProviders().find((item: any) => item.hasKey && (providerId ? item.id === providerId : item.kind === 'qwen'));
        if (!provider) return writeJson(res, 404, { error: '没有可用的服务商' });
        const model = (provider.models || []).find((item: any) => item.default && item.enabled) || (provider.models || [])[0];
        if (!model) return writeJson(res, 400, { error: '该服务商没有可用模型' });
        const result = await runUiExam(provider.id, provider.kind, provider.name, model.modelId);
        return writeJson(res, 200, { ok: true, ...result });
      }
      if (req.method === 'GET' && pathname === '/api/exams/progress') {
        return writeJson(res, 200, {
          running: examProgressState.running,
          providerKind: examProgressState.providerKind,
          modelId: examProgressState.modelId,
          index: examProgressState.index,
          total: examProgressState.total,
          questionTitle: examProgressState.questionTitle,
          dimension: examProgressState.dimension,
          startedAt: examProgressState.startedAt,
          finished: examProgressState.finished,
        });
      }
      if (req.method === 'GET' && pathname === '/api/exams/brain') {
        const examFile = path.join(dataDir, 'exams.json');
        let records: any[] = [];
        try {
          if (fs.existsSync(examFile)) {
            const parsed = JSON.parse(fs.readFileSync(examFile, 'utf8'));
            records = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
          }
        } catch { records = []; }
        const latest = new Map<string, any>();
        for (const record of records) {
          const prev = latest.get(String(record.providerId || record.providerKind));
          latest.set(String(record.providerId || record.providerKind), record);
        }
        const ranking = Array.from(latest.values()).map((record: any) => {
          const dims = record.capabilityProfile?.dimensions || {};
          return {
            providerId: record.providerId || '',
            providerName: record.providerName || (settingsCenter.listProviders().find((p: any) => p.id === record.providerId)?.name || record.providerKind),
            providerKind: record.providerKind,
            modelId: record.modelId,
            fit: brainFitScore(dims),
            total: record.capabilityProfile?.total ?? 0,
            dimensions: dims,
            strongest: record.capabilityProfile?.strongest || [],
            weakest: record.capabilityProfile?.weakest || [],
          };
        }).sort((a, b) => b.fit - a.fit);
        const current = settingsCenter.listAgents().find((agent: any) => agent.id === 'agent-planner');
        const currentProvider = current ? settingsCenter.listProviders().find((provider: any) => provider.id === (current as any).providerId) : undefined;
        return writeJson(res, 200, { ranking, suggested: ranking[0] || null, currentBrain: current ? { id: current.id, name: current.name, currentId: (current as any).providerId || '', providerKind: currentProvider?.kind || '', providerName: currentProvider?.name || '', modelId: (current as any).modelId || '' } : null });
      }
      if (req.method === 'POST' && pathname === '/api/exams/brain') {
        const body = await readBody(req);
        const providerId = String(body.providerId || '').trim();
        const providerName = String(body.providerName || '').trim();
        const providerKind = String(body.providerKind || '').trim();
        const provider = settingsCenter.listProviders().find((item: any) => {
          if (!item.hasKey) return false;
          if (providerId) return item.id === providerId;
          if (providerName) return String(item.name) === providerName;
          return item.kind === providerKind;
        });
        if (!provider) return writeJson(res, 404, { error: '服务商不存在或未配置 Key' });
        const model = (provider.models || []).find((item: any) => item.default && item.enabled) || (provider.models || [])[0];
        if (!model) return writeJson(res, 400, { error: '该服务商没有可用模型' });
        settingsCenter.updateAgent('agent-planner', { providerId: provider.id, modelId: model.id } as any);
        return writeJson(res, 200, { ok: true, brain: { providerId: provider.id, providerKind: provider.kind, modelId: model.modelId, name: provider.name } });
      }
      if (req.method === 'GET' && pathname === '/api/exams/capability') {
        const examFile = path.join(dataDir, 'exams.json');
        let records: any[] = [];
        try {
          if (fs.existsSync(examFile)) {
            const parsed = JSON.parse(fs.readFileSync(examFile, 'utf8'));
            records = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
          }
        } catch { records = []; }
        let uiScores: any[] = [];
        try {
          const uiFile = path.join(dataDir, 'ui-exams.json');
          if (fs.existsSync(uiFile)) {
            const parsed = JSON.parse(fs.readFileSync(uiFile, 'utf8'));
            uiScores = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.records) ? parsed.records : []);
          }
        } catch { uiScores = []; }
        const uiByProvider = new Map<string, number>();
        for (const item of uiScores) {
          const key = String(item.providerId || item.providerKind);
          const prev = uiByProvider.get(key);
          if (prev === undefined || Number(item.ui) > prev) uiByProvider.set(key, Number(item.ui));
        }
        const runs = records.map((record: any) => {
          const dims: Record<string, number> = { ...(record.capabilityProfile?.dimensions || {}) };
          const uiScore = uiByProvider.get(String(record.providerId || record.providerKind));
          if (uiScore !== undefined) dims.ui = uiScore;
          const sorted = Object.entries(dims).sort((a, b) => Number(b[1]) - Number(a[1]));
          return {
            providerId: record.providerId || '',
            providerName: record.providerName || (settingsCenter.listProviders().find((p: any) => p.id === record.providerId)?.name || record.providerKind),
            providerKind: record.providerKind,
            modelId: record.modelId,
            total: Math.round((Object.values(dims).reduce((a, b) => Number(a) + Number(b), 0) / Math.max(1, Object.keys(dims).length)) * 10) / 10,
            dimensions: dims,
            strongest: sorted.slice(0, 3).map(([key]) => key),
            weakest: sorted.filter(([, value]) => Number(value) < 60).slice(-3).map(([key]) => key),
            completedAt: record.completedAt,
          };
        });
        const latest = new Map<string, any>();
        for (const run of runs.sort((a, b) => String(a.completedAt).localeCompare(String(b.completedAt)))) {
          latest.set(String(run.providerId || run.providerKind), run);
        }
        return writeJson(res, 200, { latest: Array.from(latest.values()), runs, total: runs.length });
      }
      if (req.method === 'POST' && pathname === '/api/exams/run') {
        const body = await readBody(req);
        const list = settingsCenter.listProviders().filter((provider: any) => provider.hasKey);
        const wanted: string[] = Array.isArray(body.providers) ? body.providers.map(String) : [];
        const allProviders = list.filter((provider: any) => provider.kind !== 'codex' && provider.kind !== 'doubao');
        const targets = wanted.length
          ? allProviders.filter((provider: any) => wanted.includes(String(provider.kind)))
          : body.providerKind
            ? allProviders.filter((provider: any) => provider.kind === String(body.providerKind))
            : allProviders;
        if (!targets.length) return writeJson(res, 404, { error: '没有可考试的服务商' });
        const results = [];
        for (const provider of targets) {
          const model = (provider.models || []).find((item: any) => item.default && item.enabled) || (provider.models || [])[0];
          if (!model) continue;
          try {
            results.push(await runRealExam(provider.id, provider.kind, provider.name, model.modelId));
          } catch (error) {
            results.push({ providerKind: provider.kind, error: (error as Error).message });
          }
        }
        return writeJson(res, 200, { ok: true, results });
      }
      if (req.method === 'GET' && pathname === '/api/exams') {
        const inventoryPath = path.join(baseDir, 'docs', 'evidence', 'qual-001-ai-inventory.json');
        const archivePath = path.join(baseDir, 'docs', 'evidence', 'qual-002-exam-archive.json');
        const inventory = fs.existsSync(inventoryPath) ? JSON.parse(fs.readFileSync(inventoryPath, 'utf8')) : { examUnits: [] };
        const archive = fs.existsSync(archivePath) ? JSON.parse(fs.readFileSync(archivePath, 'utf8')) : { records: [] };
        const runtimeRecords = new ExamArchive(path.join(dataDir, 'exams.json')).list();
        const view = buildExamCenterView(inventory, archive.records, runtimeRecords, examDecisions.list());
        return writeJson(res, 200, {
          ...view,
          teams: buildExamTeamView(view.units, settingsCenter.listTeams(), settingsCenter.listAgents()),
        });
      }

      if (req.method === 'POST' && pathname === '/api/exams/decision') {
        if (auth.enabled && !['admin', 'dashboard'].includes(auth.verify(extractToken(req.headers))?.role || '')) {
          return writeJson(res, 403, { error: 'BOSS 决策需要管理员凭据' });
        }
        const body = await readBody(req);
        const examUnitId = String(body.examUnitId || '').trim();
        const candidate = discoverExamCandidates({ providers: settingsCenter.listProviders(), agents: settingsCenter.listAgents() })
          .find((item) => item.examUnitId === examUnitId);
        if (!candidate) return writeJson(res, 404, { error: '考试单元不存在' });
        const decision = String(body.decision || 'PENDING') as 'PENDING' | 'APPROVED' | 'REJECTED';
        const requestedAccess = String(body.access || 'UNASSIGNED') as 'UNASSIGNED' | 'ALLOWED' | 'LIMITED' | 'DENIED';
        const access = requestedAccess !== 'UNASSIGNED'
          ? requestedAccess
          : decision === 'APPROVED' ? 'ALLOWED' : decision === 'REJECTED' ? 'DENIED' : 'UNASSIGNED';
        let record;
        try {
          record = examDecisions.set(examUnitId, {
            decision, access, reason: String(body.reason || ''), actor: String(body.actor || 'boss'),
          });
        } catch (error) {
          return writeJson(res, 400, { error: (error as Error).message });
        }
        if (access !== 'UNASSIGNED') {
          const dimensions = ['requirements', 'architecture', 'task_split', 'development', 'bug_fix', 'testing', 'independent_review', 'collaboration', 'documentation', 'long_task'];
          const capabilityAccess = Object.fromEntries(dimensions.map((dimension) => [dimension,
            access === 'ALLOWED' ? 'allowed' : access === 'LIMITED' ? 'limited' : 'denied']));
          try { settingsCenter.updateModel(candidate.providerId, candidate.modelRecordId, { capabilityAccess } as any); }
          catch (error) { return writeJson(res, 409, { error: '能力策略写入失败：' + (error as Error).message }); }
        }
        store.appendEvent('exam_boss_decision', {
          data: { examUnitId, decision: record.decision, access: record.access, reason: record.reason, actor: record.actor },
        });
        return writeJson(res, 200, { decision: record });
      }

      if (req.method === 'GET' && pathname === '/api/approvals') {
        return writeJson(res, 200, { approvals: approvals.list() });
      }

      if (req.method === 'POST' && pathname === '/api/planner/preview') {
        const body = await readBody(req);
        const goal = String(body.goal || '').trim();
        if (!goal) return writeJson(res, 400, { error: 'goal 必填' });
        const project = body.projectId
          ? store.getProject(String(body.projectId))
          : store.state.projects[0];
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const availableProviders = [
          codex.available && codex.authenticated ? 'codex' : null,
          deepseek.available && deepseek.authenticated ? 'deepseek' : null,
          qwen.available && qwen.authenticated ? 'qwen' : null,
          'scripted',
        ].filter((value): value is 'codex' | 'deepseek' | 'qwen' | 'scripted' => Boolean(value));
        const planner = new DynamicPlanner({ availableProviders });
        return writeJson(res, 200, { plan: planner.plan(project, goal) });
      }

      if (req.method === 'POST' && pathname === '/api/planner/apply') {
        const body = await readBody(req);
        const goal = String(body.goal || '').trim();
        const project = body.projectId
          ? store.getProject(String(body.projectId))
          : store.state.projects[0];
        if (!goal) return writeJson(res, 400, { error: 'goal 必填' });
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const availableProviders = [
          codex.available && codex.authenticated ? 'codex' : null,
          deepseek.available && deepseek.authenticated ? 'deepseek' : null,
          qwen.available && qwen.authenticated ? 'qwen' : null,
          'scripted',
        ].filter((value): value is 'codex' | 'deepseek' | 'qwen' | 'scripted' => Boolean(value));
        const planner = new DynamicPlanner({ availableProviders });
        const plan = planner.plan(project, goal);
        const tasks = planner.materialize(plan, store);
        return writeJson(res, 201, { plan, tasks });
      }

      if (req.method === 'GET' && pathname === '/api/handoffs') {
        return writeJson(res, 200, { handoffs: contextManager.list(url.searchParams.get('taskId') || undefined) });
      }

      const taskControl = /^\/api\/orchestrator\/runs\/([^/]+)\/tasks\/([^/]+)\/(pause|resume|cancel)$/.exec(pathname);
      if (req.method === 'POST' && taskControl) {
        const runId = taskControl[1];
        if (runControls.has(runId)) return writeJson(res, 409, { error: '正在处理运行控制请求' });
        runControls.add(runId);
        try {
          const run = orchestrationService.get(taskControl[1]);
          if (!run?.manualPlanId) return writeJson(res, 404, { error: '人工协作运行不存在' });
          await orchestrationService.controlTask(taskControl[1], taskControl[2], taskControl[3] as 'pause' | 'resume' | 'cancel');
          return writeJson(res, 200, { task: store.getTask(taskControl[2]) });
        } catch (error) {
          return writeJson(res, 409, { error: (error as Error).message });
        } finally {
          runControls.delete(runId);
        }
      }
      const orchestratorMatch = pathname.match(
        /^\/api\/orchestrator\/runs(?:\/([^/]+))?(?:\/(events|workspace|pause|resume|cancel|recovery|recover))?$/,
      );
      if (orchestratorMatch) {
        const runId = orchestratorMatch[1] ? decodeURIComponent(orchestratorMatch[1]) : '';
        const action = orchestratorMatch[2] || '';
        if (req.method === 'GET' && !runId) {
          const project = url.searchParams.get('projectId');
          const runs = orchestrationService.list();
          return writeJson(res, 200, { runs: project ? runs.filter((run) => run.projectId === project).slice(0, 50) : runs });
        }
        if (req.method === 'POST' && !runId) {
          const body = await readBody(req);
          const projectId = String(body.projectId || '');
          const goal = String(body.goal || '').trim();
          if (scriptedOnly && (
            (body.provider !== undefined && body.provider !== 'scripted') ||
            (body.plannerMode !== undefined && body.plannerMode !== 'rules') ||
            (body.reviewerMode !== undefined && body.reviewerMode !== 'deterministic') ||
            (Array.isArray(body.fallbackOrder) && body.fallbackOrder.length > 0)
          )) {
            store.appendEvent('scripted_only_blocked', { data: { pathname, provider: body.provider } });
            return writeJson(res, 403, { error: '隔离测试仅允许 Scripted Provider' });
          }
          if (!goal) return writeJson(res, 400, { error: 'goal 必填' });
          if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
          if (scriptedOnly) {
            const run = orchestrationService.create({
              projectId,
              goal,
              defer: true,
              options: {
                workerMode: scriptedOnly.workerMode === true, plannerMode: 'rules', reviewerMode: 'deterministic',
                requireRealProvider: false, allowScriptedForTests: true, providerOverride: 'scripted',
                providerLocked: true, takeoverPreference: [], maxTakeovers: 0, finalReview: false,
                payloads: scriptedOnly.payloads,
                fixPayloads: scriptedOnly.fixPayloads,
              },
            });
            res.once('finish', () => setImmediate(() => orchestrationService.start(run.id)));
            return writeJson(res, 202, { runId: run.id, run });
          }
          const testMode = (options.allowScriptedOrchestrator === true || process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR === '1') && body.testMode === true;
          if (testMode) {
            const createStartedAt = Date.now();
            const run = orchestrationService.create({
              projectId,
              goal,
              defer: true,
              options: {
                concurrency: Number(body.concurrency || 2),
                workerMode: true,
                plannerMode: 'rules',
                reviewerMode: 'deterministic',
                requireRealProvider: false,
                allowScriptedForTests: true,
                providerOverride: 'scripted',
                takeoverPreference: [],
                maxTakeovers: 0,
                finalReview: false,
                maxDurationMs: Number(body.maxDurationMs ?? 15 * 60 * 1000),
                payloads: body.payloads as Record<string, string> | undefined,
                fixPayloads: body.fixPayloads as Record<string, string> | undefined,
              },
            });
            res.setHeader('x-mdc-create-ms', String(Date.now() - createStartedAt));
            res.once('finish', () => setImmediate(() => orchestrationService.start(run.id)));
            return writeJson(res, 202, { runId: run.id, run });
          }
          const requestedProvider = typeof body.provider === 'string' && ['deepseek', 'openai', 'qwen', 'codex'].includes(body.provider) ? body.provider as 'deepseek' | 'openai' | 'qwen' | 'codex' : undefined;
          const fallbackOrder = Array.isArray(body.fallbackOrder) ? body.fallbackOrder.filter((value: unknown): value is 'deepseek' | 'openai' | 'qwen' | 'codex' => ['deepseek', 'openai', 'qwen', 'codex'].includes(String(value))) : (requestedProvider ? [] : undefined);
          const client = configuredDeepSeekClient();
          const qwenProvider = executionProvider('qwen') as QwenProvider;
          const qwenCommander = testMode ? undefined : ((await qwenProvider.health()).available ? new QwenCommander(qwenProvider) : undefined);
          const deepseekReviewer = client.available ? new DeepSeekReviewer(client) : undefined;
          const codexReviewer = codex.available && (process.env.MDC_CROSS_REVIEW === '1' || process.env.MDC_REVIEWER_PROVIDER === 'codex')
            ? new CodexReviewer()
            : undefined;
          const commanderProvider = process.env.MDC_COMMANDER_PROVIDER || 'qwen';
          const planner = commanderProvider === 'qwen' ? qwenCommander : (client.available ? new DeepSeekPlanner(client) : undefined);
          const reviewer = process.env.MDC_REVIEWER_PROVIDER === 'codex'
            ? (codexReviewer || new CodexReviewer())
            : (qwenCommander || deepseekReviewer);
          const run = body.queue === true
            ? runQueue.enqueue({
                projectId,
                goal,
                priority: Number(body.priority || 0),
                options: {
                  concurrency: Number(body.concurrency || 2),
                  workerMode: true,
                  plannerMode: body.plannerMode === 'rules' ? 'rules' : 'ai',
                  reviewerMode: body.reviewerMode === 'deterministic' ? 'deterministic' : 'ai',
                  requireRealProvider: !testMode,
                  allowScriptedForTests: testMode,
                  providerOverride: testMode ? 'scripted' : requestedProvider,
                  takeoverPreference: fallbackOrder?.length ? fallbackOrder : projectTeamTakeoverPreference(projectId),
                  maxTakeovers: Number(body.maxTakeovers ?? 2),
                  providerLocked: body.providerLocked === true,
                  maxRepairCycles: Number(body.maxRepairCycles ?? 2),
                  finalReview: !testMode,
                  maxDurationMs: Number(body.maxDurationMs ?? 15 * 60 * 1000),
                  routingStrategy: body.routingStrategy as import('./core/execution-router').RoutingStrategy | undefined,
                  aiPlanner: planner,
                  aiReviewer: reviewer,
                  aiReviewers: { qwen: qwenCommander, deepseek: deepseekReviewer, codex: codexReviewer, openai: gptReviewer },
                  payloads: testMode ? (body.payloads as Record<string, string> | undefined) : undefined,
                  fixPayloads: testMode ? (body.fixPayloads as Record<string, string> | undefined) : undefined,
                } as Record<string, unknown>,
              })
            : orchestrationService.create({
                projectId,
                goal,
                options: {
                  concurrency: Number(body.concurrency || 2),
                  workerMode: true,
                  plannerMode: body.plannerMode === 'rules' ? 'rules' : 'ai',
                  reviewerMode: body.reviewerMode === 'deterministic' ? 'deterministic' : 'ai',
                  requireRealProvider: !testMode,
                  allowScriptedForTests: testMode,
                  providerOverride: testMode ? 'scripted' : requestedProvider,
                  takeoverPreference: fallbackOrder?.length ? fallbackOrder : projectTeamTakeoverPreference(projectId),
                  maxTakeovers: Number(body.maxTakeovers ?? 2),
                  providerLocked: body.providerLocked === true,
                  maxRepairCycles: Number(body.maxRepairCycles ?? 2),
                  finalReview: !testMode,
                  maxDurationMs: Number(body.maxDurationMs ?? 15 * 60 * 1000),
                  routingStrategy: body.routingStrategy as import('./core/execution-router').RoutingStrategy | undefined,
                  aiPlanner: planner,
                  aiReviewer: reviewer,
                  aiReviewers: { qwen: qwenCommander, deepseek: deepseekReviewer, codex: codexReviewer, openai: gptReviewer },
                  payloads: testMode ? (body.payloads as Record<string, string> | undefined) : undefined,
                  fixPayloads: testMode ? (body.fixPayloads as Record<string, string> | undefined) : undefined,
                },
              });
          return writeJson(res, 202, { runId: run.id, run });
        }
        if (!runId) return writeJson(res, 404, { error: '未知的编排操作' });
        if (req.method === 'GET' && action === 'workspace') {
          const run = orchestrationService.get(runId);
          if (!run) return writeJson(res, 404, { error: '运行不存在' });
          const tasks = store.listTasks(run.projectId).filter((task) => task.orchestrationId === run.id);
          const taskIds = new Set(tasks.map((task) => task.id));
          const attempts = store.state.runs.filter((attempt) => taskIds.has(attempt.taskId));
          const reviews = store.state.reviews.filter((review) => taskIds.has(review.taskId));
          const agentIds = new Set([...attempts.map((attempt) => attempt.agentId), ...reviews.map((review) => review.reviewerAgentId)]);
          return writeJson(res, 200, {
            run, tasks: tasks.map(({ id, title, status, role, parentTaskId, dependsOn, fileClaims, createdAt, updatedAt, lastError, blockedReason, agentName, manualPaused }) =>
              ({ id, title, status, role, parentTaskId, dependsOn, fileClaims, createdAt, updatedAt, lastError, blockedReason, agentName, manualPaused })),
            attempts, reviews,
            agents: store.state.agents.filter((agent) => agentIds.has(agent.id) || (agent.currentTaskId && taskIds.has(agent.currentTaskId)) ||
              run.events.some((event) => (event.data as { agentId?: string } | undefined)?.agentId === agent.id)),
            workers: workers.list().filter((worker) => taskIds.has(worker.taskId)),
            tests: store.state.testResults.filter((test) => taskIds.has(test.taskId)),
            approvals: engineeringRules.listApprovals().filter((approval) => taskIds.has(approval.taskId)),
            checkpoints: store.state.checkpoints.filter((checkpoint) => taskIds.has(checkpoint.taskId)),
            usage: store.state.usage.filter((row) => row.orchestrationId === run.id || (row.taskId && taskIds.has(row.taskId))),
            events: store.readEvents(0, Number.MAX_SAFE_INTEGER).filter((event) =>
              event.orchestrationId === run.id || (event.taskId && taskIds.has(event.taskId))).slice(-150),
          });
        }
        if (req.method === 'GET' && !action) {
          const run = orchestrationService.get(runId);
          if (!run) return writeJson(res, 404, { error: '运行不存在' });
          return writeJson(res, 200, { run });
        }
        if (req.method === 'GET' && action === 'recovery') {
          try {
            return writeJson(res, 200, { assessment: orchestrationService.assessRecovery(runId) });
          } catch (error) {
            return writeJson(res, 404, { error: (error as Error).message });
          }
        }
        if (req.method === 'POST' && action === 'recover') {
          const body = await readBody(req);
          try {
            const client = configuredDeepSeekClient();
            const manualRun = orchestrationService.get(runId);
            const manualPlan = manualRun?.manualPlanId ? manualPlans.get(manualRun.manualPlanId) : undefined;
            if (manualRun?.manualPlanId && (!manualPlan || manualPlan.status !== 'approved')) {
              return writeJson(res, 409, { error: '恢复需要原计划版本和有效审批' });
            }
            if (manualPlan && manualRun && body.confirm === true) applyApprovedRevision(manualRun, manualPlan);
            if (scriptedOnly && manualRun?.allowScripted !== true) return writeJson(res, 409, { error: '只能恢复 Scripted 验收运行' });
            const result = await orchestrationService.recoverRun(runId, body.confirm === true, {
              ...(manualPlan ? { workerMode: true, maxTakeovers: 0, requireRealProvider: !manualRun?.allowScripted, manualReviewRepairApproval: true,
                manualIntegrator: manualPlan.versions.at(-1)?.tasks.find((task) => task.role === 'integrator'),
                selectManualIntegrator: manualRun?.allowScripted ? undefined : () => settingsCenter.selectAgentExecution('integrator'),
                fixPayloads: scriptedOnly?.fixPayloads, agentLifecycleResolver: manualAgentLifecycle } : {}),
              aiPlanner: client.available ? new DeepSeekPlanner(client) : undefined,
              aiReviewer: process.env.MDC_REVIEWER_PROVIDER === 'codex'
                ? new CodexReviewer()
                : (client.available ? new DeepSeekReviewer(client) : undefined),
            });
            if (result.run.status === 'interrupted' && !result.assessment.canResume) {
              return writeJson(res, 409, result);
            }
            return writeJson(res, 202, result);
          } catch (error) {
            return writeJson(res, 409, { error: (error as Error).message });
          }
        }
        if (req.method === 'GET' && action === 'events') {
          const run = orchestrationService.get(runId);
          if (!run) return writeJson(res, 404, { error: '运行不存在' });
          const cursorRaw = req.headers['last-event-id'] || url.searchParams.get('after');
          if (cursorRaw !== undefined && cursorRaw !== null && !/^\d+$/.test(String(cursorRaw))) {
            return writeJson(res, 400, { error: 'Invalid event cursor' });
          }
          const after = cursorRaw === undefined || cursorRaw === null ? 0 : Number(cursorRaw);
          const events = run.events.map((event, index) => ({ ...event, seq: event.seq ?? index + 1 }));
          const head = run.lastEventSeq ?? events.at(-1)?.seq ?? 0;
          const earliest = events[0]?.seq ?? head + 1;
          const hasCursor = cursorRaw !== undefined && cursorRaw !== null;
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-store',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          const writeEvent = (event: { seq?: number }, payload: unknown, eventName?: string) => {
            if (res.writableEnded) return false;
            const id = event.seq === undefined ? '' : `id: ${event.seq}\n`;
            const name = eventName ? `event: ${eventName}\n` : '';
            return res.write(`${id}${name}data: ${JSON.stringify(payload)}\n\n`);
          };
          const snapshot = () => writeEvent({}, { type: 'snapshot', run });
          if (hasCursor && (after > head || after + 1 < earliest)) {
            writeEvent({ seq: head }, { type: 'snapshot', run, cursor: head }, 'reset');
            res.end();
            return;
          }
          snapshot();
          if (hasCursor) {
            for (const event of events) {
              if ((event.seq ?? 0) > after) writeEvent(event, { type: 'event', event });
            }
          }
          eventStreams.add(res);
          const listener = (payload: { runId: string; event: { seq?: number } }) => {
            if (payload.runId !== runId || res.writableEnded) return;
            const seq = payload.event?.seq;
            if (seq !== undefined && seq <= after) return;
            writeEvent(payload.event, { type: 'event', event: payload.event });
          };
          orchestrationService.on('event', listener);
          const heartbeat = setInterval(() => {
            if (!res.writableEnded) res.write(': ping\n\n');
          }, 15000);
          req.on('close', () => {
            eventStreams.delete(res);
            clearInterval(heartbeat);
            orchestrationService.off('event', listener);
          });
          return;
        }
        if (req.method === 'POST' && ['pause', 'resume', 'cancel'].includes(action)) {
          if (runControls.has(runId)) return writeJson(res, 409, { error: '正在处理运行控制请求' });
          runControls.add(runId);
          try {
            const existing = orchestrationService.get(runId);
            if (!existing) return writeJson(res, 404, { error: '运行不存在' });
            if (action === 'resume' && existing.status === 'paused' && existing.manualPlanId) {
              const plan = manualPlans.get(existing.manualPlanId);
              if (!plan) throw new Error('人工计划不存在');
              applyApprovedRevision(existing, plan);
            }
            const run = action === 'pause'
              ? await orchestrationService.pause(runId)
              : action === 'resume'
                ? await orchestrationService.resume(runId)
                : await orchestrationService.cancel(runId);
            return writeJson(res, 200, { run });
          } catch (error) {
            return writeJson(res, 409, { error: (error as Error).message });
          } finally {
            runControls.delete(runId);
          }
        }
        return writeJson(res, 404, { error: '未知的编排操作' });
      }

      const continueMatch = /^\/api\/projects\/([^/]+)\/plans\/continue$/.exec(pathname);
      if (req.method === 'POST' && continueMatch) {
        const projectId = decodeURIComponent(continueMatch[1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const allTasks = store.listTasks(projectId);
        const ready = allTasks.filter((task) => ['Ready', 'Blocked', 'Failed'].includes(task.status));
        const delivered: Array<{ claim: string; target: string; bytes: number }> = [];
        for (const task of allTasks.filter((item) => item.status === 'Completed')) {
          const workspace = store.state.workspaces.find((item) => item.taskId === task.id && item.status === 'active');
          if (!workspace) continue;
          for (const claim of task.acceptance.expectedFiles || task.fileClaims || []) {
            if (!/\.exe$/i.test(claim)) continue;
            try {
              const source = path.join(workspace.path, claim);
              if (!fs.existsSync(source) || fs.statSync(source).size < 100 * 1024) continue;
              if (fs.readFileSync(source).subarray(0, 2).toString('ascii') !== 'MZ') continue;
              const target = path.resolve(project.rootPath,claim);
              const relative=path.relative(project.rootPath,target);
              if (!relative || path.isAbsolute(relative) || relative==='..' || relative.startsWith('..'+path.sep)) continue;
              assertLegacyWrite(dataDir,target,projectId);
              fs.mkdirSync(path.dirname(target), { recursive: true });
              fs.copyFileSync(source, target);
              delivered.push({ claim, target, bytes: fs.statSync(target).size });
            } catch { /* skip unreadable artifact */ }
          }
        }
        if (delivered.length) {
          const integrator = ready.find((task) => task.role === 'integrator') || ready[0];
          if (integrator) store.setTaskStatus(integrator.id, 'Completed', { lastError: undefined, blockedReason: undefined });
          store.appendEvent('recovery_artifacts_delivered', { projectId, data: { delivered, integrationTaskId: integrator?.id } });
          return writeJson(res, 200, {
            completed: true,
            delivered,
            plan: {
              id: 'resume_' + Date.now(),
              goal: '已恢复并交付经过校验的真实 exe',
              summary: '已验证并自动交付：' + delivered.map((item) => item.claim).join('、'),
              tasks: integrator ? [{ id: integrator.id, title: integrator.title, status: 'Completed' }] : [],
            },
          });
        }
        const goal = ready.length
          ? '继续完成项目「' + project.name + '」未完成的集成与验收，交付并验证真实 exe，不要重做已完成项。'
          : '继续完成项目「' + project.name + '」未完成的交付。';
        return writeJson(res, 200, {
          plan: {
            id: 'resume_' + Date.now(),
            goal,
            summary: '从恢复点继续：' + ready.map((task) => task.title).slice(0, 6).join('、'),
            tasks: ready.map((task) => ({ id: task.id, title: task.title, status: task.status })),
            resumedFrom: ready.map((task) => task.id),
          },
        });
      }

      const clearTasksMatch = /^\/api\/projects\/([^/]+)\/tasks$/.exec(pathname);
      if (req.method === 'DELETE' && clearTasksMatch) {
        const projectId = decodeURIComponent(clearTasksMatch[1]);
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        const stale = store.listTasks(projectId).filter((task) => ['Pending', 'Ready', 'Blocked', 'Failed'].includes(task.status));
        for (const task of stale) store.updateTask(task.id, { status: 'Cancelled', lastError: '已清理旧任务，等待新一轮方案' });
        store.appendEvent('project_tasks_cleared', { projectId, data: { cancelled: stale.map((task) => task.id) } });
        return writeJson(res, 200, { projectId, cancelled: stale.map((task) => task.id), count: stale.length });
      }

      if (req.method === 'POST' && pathname === '/api/autonomous/run') {
        let activeProjectId: string | undefined;
        try {
        const body = await readBody(req);
        const goal = String(body.goal || '').trim();
        const projectId = String(body.projectId || '');
        if (!goal) return writeJson(res, 400, { error: 'goal 必填' });
        if (!store.getProject(projectId)) return writeJson(res, 404, { error: '项目不存在' });
        if (isSuggestion(store.getProject(projectId))) return writeJson(res, 409, { error: '建议群不能启动代码任务' });
        if (activeAutonomousProjects.has(projectId) || store.listOrchestrationRuns().some((run) => run.projectId === projectId && ["queued", "running", "paused"].includes(run.status))) return writeJson(res, 409, { error: '这个项目已有任务正在规划或执行', code: 'project_run_active' });
        activeAutonomousProjects.add(projectId);
        activeProjectId = projectId;
        const testMode = Boolean(scriptedOnly) || ((options.allowScriptedOrchestrator === true || process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR === '1') && body.testMode === true);
        const client = configuredDeepSeekClient();
        const qwenProvider = testMode ? undefined : executionProvider('qwen') as QwenProvider;
        const qwenCommander = qwenProvider && (await qwenProvider.health()).available ? new QwenCommander(qwenProvider) : undefined;
        const commanderProvider = process.env.MDC_COMMANDER_PROVIDER || 'qwen';
        const planner = testMode ? undefined : commanderProvider === 'qwen' ? qwenCommander : (client.available ? new DeepSeekPlanner(client) : undefined);
        const project = store.getProject(projectId)!;
        const repairBudget = BudgetManager.fromStore(store, baseDir);
        const makeRepairer = (plan: import('./core/planner').DevelopmentPlan) => new AiPlanRepairer(planner as import('./core/ai-plan-repair').PlanRepairPlanner, {
          project,
          scan: plan.scan,
          maxAttempts: 2,
          authorize: () => {
            const provider = String(planner?.provider || 'qwen') as import('./core/types').ProviderKind;
            repairBudget.preflightCall({
              provider,
              model: planner?.model,
              projectId,
              runId: undefined,
            });
            if (project.budgetUsd !== undefined) repairBudget.preflightProject(projectId, project.budgetUsd);
          },
          recordUsage: (usage, attempt) => {
            const provider = String(planner?.provider || 'qwen') as import('./core/types').ProviderKind;
            repairBudget.record({
              provider,
              model: planner?.model,
              projectId,
              purpose: 'plan_repair',
              requestId: `plan-repair:${plan.id}`,
              attemptId: `plan-repair:${plan.id}:${attempt}`,
              usage,
            });
          },
          onAttempt: (attempt) => {
            store.appendEvent('plan_ai_repair_attempt', {
              projectId,
              data: {
                attempt: attempt.attempt,
                at: attempt.at,
                issuesBefore: attempt.issuesBefore,
                issuesAfter: attempt.issuesAfter,
                repairs: attempt.repairs,
                plannerProvider: attempt.plannerProvider,
                plannerModel: attempt.plannerModel,
                error: attempt.error,
              },
            });
          },
        });
        const runOptions: import("./core/orchestrator").OrchestratorOptions = {
          baseDir,
          runsDir: path.join(baseDir, 'runs'),
          workspacesDir: path.join(baseDir, 'workspaces'),
          concurrency: Math.max(1, Math.min(5, Number(body.concurrency || project.taskConcurrency || 2))),
          plannerMode: testMode || body.plannerMode === 'rules' ? 'rules' : 'ai',
          reviewerMode: testMode || body.reviewerMode === 'deterministic' ? 'deterministic' : 'ai',
          requireRealProvider: !testMode,
          allowScriptedForTests: testMode,
          providerOverride: testMode ? 'scripted' : undefined,
          maxRepairCycles: Number(body.maxRepairCycles ?? 2),
          finalReview: !testMode,
          providerLocked: testMode,
          fallbackAgent: testMode ? undefined : (task, provider) => selectProjectAgent(task.projectId, task.role, undefined, undefined, true, provider),
          aiPlanner: planner,
          aiReviewers: testMode ? undefined : { qwen: qwenCommander, deepseek: client.available ? new DeepSeekReviewer(client) : undefined, openai: gptReviewer },
          aiReviewer: testMode ? undefined : qwenCommander || (client.available ? new DeepSeekReviewer(client) : undefined),
          engineeringRules,
          planTransform: async (plan) => {
            try {
              const deterministic = repairExecutionPlan(plan);
              let validated = deterministic.plan;
              if (deterministic.issuesAfter.length) {
                if (!planner) throw new PlanValidationError(deterministic.issuesAfter, plan.id);
                validated = (await makeRepairer(validated).repair(validated, deterministic.issuesAfter)).plan;
              }
              const finalRepair = repairExecutionPlan(validated);
              validated = finalRepair.plan;
              if (finalRepair.issuesAfter.length) throw new PlanValidationError(finalRepair.issuesAfter, validated.id);
              // 规划器推荐的执行器属于自动分工，可以由同组备用成员接管。
              const implementationKeys = validated.tasks
                .filter((task) => !/(打包|编译|build|发布|pyinstaller)/i.test(task.title))
                .map((task) => task.key);
              const normalizedTasks = validated.tasks.map((task) => {
                const packaging = /(打包|编译|build|发布|pyinstaller)/i.test(task.title);
                if (!packaging) return { ...task, providerLocked: testMode };
                const dependsOn = task.dependsOn.length ? task.dependsOn : implementationKeys;
                const dependencyClaims = validated.tasks
                  .filter((candidate) => dependsOn.includes(candidate.key))
                  .flatMap((candidate) => candidate.fileClaims || []);
                const entryClaims = dependencyClaims.some((file) => /\.py$/i.test(file)) ? ['src/main.py'] : [];
                const exeMatch = [goal, validated.summary, task.description, task.title, ...(task.fileClaims || []), ...dependencyClaims]
                  .join(' ').match(/((?:[A-Za-z0-9_.-]+[\\/])*[A-Za-z0-9_.-]+\.exe)\b/i);
                const exePath = exeMatch?.[1]?.replace(/\\/g, '/').replace(/^\.\//, '') || 'dist/app.exe';
                const fileClaims = [...new Set([...(task.fileClaims || []), ...dependencyClaims, ...entryClaims, exePath])];
                return {
                  ...task,
                  providerLocked: testMode,
                  dependsOn,
                  fileClaims,
                  acceptance: { ...task.acceptance, expectedFiles: [...new Set([...(task.acceptance.expectedFiles || []), exePath])] },
                  payload: { ...(task.payload || {}), notes: `${task.payload?.notes || ''}\n必须真实执行 PyInstaller 生成 ${exePath}；禁止写文本/占位文件冒充可执行文件。` },
                };
              });
              return { ...validated, tasks: normalizedTasks };
            } catch (error) {
              if (error instanceof PlanAiRepairError) store.appendEvent("plan_ai_repair_failed", {
                projectId, data: { planId: error.planId, issues: error.issues, attempts: error.attempts },
              });
              throw error;
            }
          },
          fixPayloads: scriptedOnly?.fixPayloads,
          payloads: scriptedOnly?.payloads ?? (testMode && body.payloads && typeof body.payloads === 'object' ? body.payloads as Record<string, string> : undefined),
          providerFactory: executionProvider,
          capabilityExecutionBlock: (task) => settingsCenter.capabilityExecutionBlock(task),
          agentSelector: scriptedOnly ? undefined : (role, task) => {
            if (role === 'worker' && task.acceptance.requiredCases?.length && task.fileClaims.every((file) => /(^|[/\\])tests?[/\\]/i.test(file))) {
              const tester = selectProjectAgent(task.projectId, 'tester', undefined, task, true);
              if (tester) return tester;
            }
            return selectProjectAgent(task.projectId, role, undefined, task, true);
          },
          agentLifecycleResolver: (agentProfileId) => settingsCenter.listAgents().find((agent) => agent.id === agentProfileId)?.lifecycle,
        };
        const runGoal = [goal, settingsCenter.publicSkillsPrompt()].filter(Boolean).join('\n\n');
        const run = orchestrationService.create({ projectId, goal: runGoal, options: runOptions });
        return writeJson(res, 202, { runId: run.id, run });
      } catch (error) {
        if (error instanceof PlanValidationError) {
          if (error instanceof PlanAiRepairError) {
            store.appendEvent('plan_ai_repair_failed', {
              projectId: error.originalPlan.projectId,
              data: {
                planId: error.planId,
                issues: error.issues,
                attempts: error.attempts,
                originalPlan: error.originalPlan,
                lastPlan: error.lastPlan,
              },
            });
          }
          return writeJson(res, 422, {
            error: '计划校验失败，已保留未修复问题',
            errorCode: 'PLAN_INVALID',
            planId: error.planId,
            issues: error.issues,
            attempts: error instanceof PlanAiRepairError ? error.attempts : undefined,
          });
        }
        throw error;
      } finally {
        if (activeProjectId) activeAutonomousProjects.delete(activeProjectId);
      }
      }

      const recoveryMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/primary-recovery$/);
      if (recoveryMatch && req.method === 'POST') {
        const body = await readBody(req);
        const action = body.action === 'switch_back' ? 'switch_back' : 'stay_fallback';
        try {
          const result = recordPrimaryRecovery(store, decodeURIComponent(recoveryMatch[1]), action, (kind) =>
            settingsCenter.listProviders().find((provider) => provider.kind === kind && provider.enabled)?.id,
            { resume: body.resume === true });
          return writeJson(res, 200, { result });
        } catch (error) {
          return writeJson(res, 400, { error: (error as Error).message });
        }
      }
      const handoffMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/handoff$/);
      if (req.method === 'POST' && handoffMatch) {
        const body = await readBody(req);
        try {
          const handoff = contextManager.build(decodeURIComponent(handoffMatch[1]), {
            createContinuation: body.createContinuation === true,
          });
          return writeJson(res, 201, { handoff });
        } catch (error) {
          return writeJson(res, 404, { error: (error as Error).message });
        }
      }

      const reviewMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/(review|merge-gate)$/);
      if (reviewMatch) {
        const taskId = decodeURIComponent(reviewMatch[1]);
        if (req.method === 'GET' && reviewMatch[2] === 'merge-gate') {
          return writeJson(res, 200, reviewGate.canMerge(taskId));
        }
        if (req.method === 'POST' && reviewMatch[2] === 'review') {
          const body = await readBody(req);
          try {
            const result = reviewGate.review(taskId, body.reviewerAgentId ? String(body.reviewerAgentId) : undefined);
            return writeJson(res, 201, result);
          } catch (error) {
            return writeJson(res, 400, { error: (error as Error).message });
          }
        }
      }

      const approvalMatch = pathname.match(/^\/api\/approvals\/([^/]+)\/decision$/);
      if (req.method === 'POST' && approvalMatch) {
        const body = await readBody(req);
        if (typeof body.approved !== 'boolean') return writeJson(res, 400, { error: 'approved 必须为布尔值' });
        try {
          const approval = approvals.decide(
            decodeURIComponent(approvalMatch[1]),
            body.approved,
            String(body.by || 'local-user'),
            body.reason ? String(body.reason) : undefined,
          );
          return writeJson(res, 200, { approval });
        } catch (error) {
          return writeJson(res, 400, { error: (error as Error).message });
        }
      }

      if (req.method === 'GET' && pathname === '/api/visual/sessions') {
        return writeJson(res, 200, { sessions: visual.list() });
      }

      if (req.method === 'POST' && pathname === '/api/visual/sessions') {
        const body = await readBody(req);
        const identity = {
          agentId: String(body.agentId || ''),
          agentName: String(body.agentName || body.agentId || 'Agent'),
          provider: String(body.provider || 'unknown'),
          model: body.model ? String(body.model) : undefined,
          taskId: body.taskId ? String(body.taskId) : undefined,
          taskTitle: body.taskTitle ? String(body.taskTitle) : undefined,
          cwd: String(body.cwd || baseDir),
        };
        if (!identity.agentId) return writeJson(res, 400, { error: 'agentId 必填' });
        try { assertLegacyWrite(dataDir,identity.cwd); }
        catch (error) { return writeJson(res,403,{error:(error as Error).message}); }
        const spec: VisualSessionSpec = {
          identity,
          kind: 'terminal',
          backend: 'conpty',
          cols: Number(body.cols || 100),
          rows: Number(body.rows || 30),
        };
        const session = await visual.create(spec);
        return writeJson(res, 201, { session });
      }

      const visualMatch = pathname.match(/^\/api\/visual\/sessions\/([^/]+)(?:\/([a-z-]+))?$/);
      if (visualMatch) {
        const sessionId = decodeURIComponent(visualMatch[1]);
        const action = visualMatch[2] || '';
        if (req.method === 'GET' && !action) {
          const session = visual.get(sessionId);
          if (!session) return writeJson(res, 404, { error: '会话不存在' });
          return writeJson(res, 200, { session });
        }
        if (req.method === 'GET' && action === 'events') {
          const session = visual.get(sessionId);
          if (!session) return writeJson(res, 404, { error: '会话不存在' });
          const cursorRaw = req.headers['last-event-id'] || url.searchParams.get('after');
          if (cursorRaw !== undefined && cursorRaw !== null && !/^\d+$/.test(String(cursorRaw))) {
            return writeJson(res, 400, { error: 'Invalid event cursor' });
          }
          const hasCursor = cursorRaw !== undefined && cursorRaw !== null;
          res.writeHead(200, {
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'no-cache, no-transform',
            connection: 'keep-alive',
            'x-accel-buffering': 'no',
          });
          if (hasCursor && Number(cursorRaw) > 0) {
            // Terminal output has no durable event history. The authoritative
            // recovery unit is the full terminal snapshot, not a replay log.
            res.end(`event: reset\ndata: ${JSON.stringify({ type: 'snapshot', snapshot: `/api/visual/sessions/${encodeURIComponent(sessionId)}`, session, data: visual.history(sessionId) })}\n\n`);
            return;
          }
          let sequence = 0;
          const send = (event: unknown) => {
            if (!res.writableEnded) res.write(`id: ${++sequence}\ndata: ${JSON.stringify(event)}\n\n`);
          };
          const snapshot = visual.attach(sessionId);
          res.write(`data: ${JSON.stringify({ type: 'snapshot', session: snapshot, data: snapshot.history || '' })}\n\n`);
          eventStreams.add(res);
          const onData = (event: { sessionId: string; data: string; at: string }) => {
            if (event.sessionId === sessionId) send({ type: 'data', data: event.data, at: event.at });
          };
          const onState = (event: { sessionId?: string }) => {
            if (event.sessionId === sessionId) send({ type: 'state', event });
          };
          const onAction = (event: { sessionId?: string }) => {
            if (event.sessionId === sessionId) send({ type: 'action', event });
          };
          visual.on('data', onData);
          visual.on('state', onState);
          visual.on('action', onAction);
          const heartbeat = setInterval(() => {
            if (!res.writableEnded) res.write(': ping\n\n');
          }, 15000);
          res.on('close', () => {
            eventStreams.delete(res);
            clearInterval(heartbeat);
            visual.off('data', onData);
            visual.off('state', onState);
            visual.off('action', onAction);
            try {
              visual.detach(sessionId, 'sse-closed');
            } catch {
              /* ignore */
            }
          });
          return;
        }
        if (req.method === 'GET' && action === 'actions') {
          return writeJson(res, 200, { actions: visual.actions(sessionId), verified: visual.verifyLog(sessionId) });
        }
        if (req.method === 'POST' && action === 'attach') {
          return writeJson(res, 200, { session: visual.attach(sessionId) });
        }
        if (req.method === 'POST' && action === 'detach') {
          const body = await readBody(req);
          return writeJson(res, 200, { session: visual.detach(sessionId, body.windowId ? String(body.windowId) : undefined) });
        }
        if (req.method === 'POST' && action === 'input') {
          const body = await readBody(req);
          const data = String(body.data || '');
          if (!data) return writeJson(res, 400, { error: 'data 必填' });
          const source = body.source === 'agent' ? 'agent' : 'human';
          const session=visual.get(sessionId);
          if (session) {
            try { assertLegacyWrite(dataDir,session.identity.cwd||baseDir); }
            catch (error) { return writeJson(res,403,{error:(error as Error).message}); }
          }
          visual.writeInput(sessionId, data.slice(0, 65536), source, body.sensitive === true);
          return writeJson(res, 200, { ok: true });
        }
        if (req.method === 'POST' && action === 'resize') {
          const body = await readBody(req);
          const cols = Number(body.cols || 100);
          const rows = Number(body.rows || 30);
          visual.resize(sessionId, cols, rows);
          return writeJson(res, 200, { ok: true });
        }
        if (req.method === 'POST' && action === 'takeover') {
          const body = await readBody(req);
          return writeJson(res, 200, visual.takeover(sessionId, body.taskId ? String(body.taskId) : undefined));
        }
        if (req.method === 'POST' && action === 'release') {
          visual.releaseTakeover(sessionId);
          return writeJson(res, 200, { ok: true });
        }
        if (req.method === 'POST' && action === 'stop') {
          const body = await readBody(req);
          return writeJson(res, 200, { session: visual.stop(sessionId, String(body.reason || 'user')) });
        }
        return writeJson(res, 404, { error: '未知的可视化操作' });
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        const cursor = String(req.headers['last-event-id'] || url.searchParams.get('after') || '0');
        if (!/^\d+$/.test(cursor) || !Number.isSafeInteger(Number(cursor))) {
          return writeJson(res, 400, { error: 'Invalid event cursor' });
        }
        const after = Number(cursor);
        const head = store.state.lastEventSeq;
        const replay = store.readEvents(after, Number.MAX_SAFE_INTEGER);
        let expected = after;
        const contiguous = replay.every((event) => event.seq === ++expected) && expected === head;
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        const reset = () => {
          res.end(`event: reset\ndata: ${JSON.stringify({ snapshot: '/api/state', cursor: store.state.lastEventSeq })}\n\n`);
        };
        if (after > head || !contiguous) {
          reset();
          return;
        }
        res.flushHeaders();
        eventStreams.add(res);
        let cursorSent = after;
        let replayIndex = 0;
        let blocked = false;
        const live: unknown[] = [];
        const flush = () => {
          blocked = false;
          while (!res.writableEnded && (replayIndex < replay.length || live.length)) {
            const event = (replayIndex < replay.length ? replay[replayIndex++] : live.shift()) as { seq: number };
            if (event.seq <= cursorSent) continue;
            if (event.seq !== cursorSent + 1) {
              reset();
              return;
            }
            cursorSent = event.seq;
            const data = redactSecrets(JSON.stringify(event));
            if (!res.write(`id: ${event.seq}\ndata: ${data}\n\n`)) {
              blocked = true;
              return;
            }
          }
        };
        const listener = (event: unknown) => {
          if (res.writableEnded) return;
          if (live.length >= 1000) {
            res.destroy();
            return;
          }
          live.push(event);
          if (!blocked) flush();
        };
        store.on('event', listener);
        res.on('drain', flush);
        const heartbeat = setInterval(() => {
          if (!res.writableEnded && !blocked) blocked = !res.write(': ping\n\n');
        }, 15000);
        res.on('close', () => {
          eventStreams.delete(res);
          clearInterval(heartbeat);
          store.off('event', listener);
        });
        flush();
        return;
      }

      if (req.method === 'POST' && pathname === '/api/demo') {
        if (demoRunning) return writeJson(res, 409, { error: '已有演示正在运行' });
        const body = await readBody(req);
        const provider = String(body.provider || 'scripted');
        if (!['scripted', 'codex', 'deepseek'].includes(provider)) {
          return writeJson(res, 400, { error: 'provider 必须是 scripted/codex/deepseek' });
        }
        demoRunning = true;
        store.appendEvent('demo_requested', { data: { provider } });
        runDemo({ provider: provider as 'scripted' | 'codex' | 'deepseek', baseDir, dataDir, store })
          .then((report) => {
            latestDemo = { demoId: report.demoId, summaryPath: report.summaryPath, finishedAt: report.finishedAt };
            demoRunning = false;
          })
          .catch((error) => {
            demoRunning = false;
            store.appendEvent('demo_failed', { data: { error: (error as Error).message } });
          });
        return writeJson(res, 202, { started: true, provider });
      }

      const previewMatch = /^\/preview\/([^/]+)\/(.+)$/.exec(pathname);
      if (req.method === 'GET' && previewMatch) {
        const projectId = decodeURIComponent(previewMatch[1]);
        const project = store.getProject(projectId);
        if (!project) return writeJson(res, 404, { error: '项目不存在' });
        const livePath = /^@live\/([a-f0-9-]+)\/(.+)$/.exec(previewMatch[2]);
        const session = livePath ? previewTokens.get(livePath[1]) : previewSession(req, projectId);
        if (!session || session.projectId !== projectId || session.expiresAt <= Date.now()) {
          return writeJson(res, 403, { error: '预览会话已失效' });
        }
        try {
          const archived = livePath && /^@version\/([a-f0-9-]+)\/(.+)$/.exec(livePath[2]);
          const root = archived ? previewHistory.root(projectId, archived[1]) : session.rootPath;
          const relative = decodeURIComponent(archived ? archived[2] : livePath ? livePath[2] : previewMatch[2]);
          if (!root || (livePath && !isLivePreviewFile(relative))) {
            return writeJson(res, 404, { error: '不支持预览该文件' });
          }
          const resolved = artifactPreview.resolve(root, relative);
          res.writeHead(200, {
            'content-type': resolved.contentType,
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
            'referrer-policy': 'no-referrer',
            'content-security-policy': livePath ? "sandbox allow-scripts" : "sandbox allow-scripts allow-forms allow-modals allow-popups",
          });
          fs.createReadStream(resolved.absolute).on('error', () => { if (!res.writableEnded) res.end(); }).pipe(res);
          return;
        } catch (error) {
          return writeJson(res, 404, { error: (error as Error).message });
        }
      }

      if (req.method === 'GET') return serveStatic(res, dashboardDir, pathname);
      res.writeHead(405).end('method not allowed');
    } catch (error) {
      const message = (error as Error).message;
      if (!res.headersSent) writeJson(res, message === HOST_EXECUTION_DENIED ? 403 : 500, { error: message });
      else if (!res.writableEnded) res.end();
    }
  });

  const port = Number(options.port ?? 7791);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  let workerControl: ReturnType<typeof createWorkerControlServer> | undefined;
  const consoleService: ConsoleServer = {
    server,
    url: `http://127.0.0.1:${actualPort}`,
    store,
    visual,
    close: async () => {
      if (workerControl?.listening) {
        workerControl.closeAllConnections();
        await new Promise<void>((resolve, reject) => workerControl!.close(error => error ? reject(error) : resolve()));
      }
      autoRecovery.stop();
      clearInterval(dispatchRecoveryTimer);
      clearInterval(previewHistoryTimer);
      for (const stream of eventStreams) stream.end();
      let safeToRelease = false;
      try {
        await orchestrationService.stop();
        visual.stopAll();
        await new Promise<void>((resolve) => {
          server.close(() => resolve());
        });
        safeToRelease = true;
        try { multi3.db.close(); } catch { /* best-effort DB close */ }
      } finally {
        // Keep the writer lease until all in-flight run-event writes finish.
        // If stop timed out, leave the lease for stale-owner recovery rather
        // than allowing a late writer to commit after shutdown.
        if (safeToRelease) store.releaseWriterLease();
      }
    },
  };
  if (options.workerControl) {
    try {
      workerControl = createWorkerControlServer(multi3, options.workerControl.tls);
      consoleService.workerControl = workerControl;
      await new Promise<void>((resolve, reject) => {
        workerControl!.once('error', reject);
        workerControl!.listen(options.workerControl!.port, options.workerControl!.host, resolve);
      });
    } catch (error) {
      await consoleService.close();
      throw error;
    }
  }
  return consoleService;
}

