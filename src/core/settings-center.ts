import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProviderKind, Team, TeamMember, TeamRoleAssignment } from './types';
import { modelFor } from './model-config';
import { EXAM_DIMENSIONS, ExamDimension } from './ai-exam';
import { defaultPublicSkills, PublicSkill } from './public-skills';
import { ROLE_CATALOG, ROLE_IDS } from './role-catalog';

export type CapabilityAccess = 'allowed' | 'limited' | 'denied';
const roleCapability: Record<string, ExamDimension> = Object.fromEntries(
  ROLE_CATALOG.map((role) => [role.id, role.examDimensions[0] as ExamDimension]),
);

export type AgentLifecycle = 'DRAFT' | 'VALIDATING' | 'READY' | 'ENABLED' | 'DISABLED';
export type AgentPermission = 'project.read' | 'file.read' | 'file.write' | 'git' | 'terminal' | 'network' | 'task.create' | 'task.integrate';

export interface ModelConfig {
  id: string;
  name: string;
  modelId: string;
  roles: string[];
  enabled: boolean;
  default: boolean;
  contextLimit: number;
  /** Model strengths used by the brain for capability matching; editable per model. */
  strengths?: string[];
  capabilityAccess?: Partial<Record<ExamDimension, CapabilityAccess>>;
  /** Manual or provider-reported remaining balance. Unknown is intentionally undefined. */
  balanceUsd?: number | null;
  balanceCurrency?: string;
  balanceUpdatedAt?: string;
  /** Optional per-model budget for this application; distinct from provider account balance. */
  quotaUsd?: number | null;
}

export type ProviderVerificationStatus = 'verified' | 'auth_failed' | 'connection_failed' | 'blocked' | 'price_blocked' | 'configuration_failed';

/** Non-secret result of a real Provider model probe. Never store an API Key here. */
export interface ProviderVerification {
  status: ProviderVerificationStatus;
  at: string;
  model?: string;
  httpStatus?: number;
  reason?: string;
  latencyMs?: number;
  requestId?: string;
}

export interface ProviderConfig {
  id: string;
  kind: ProviderKind;
  name: string;
  baseUrl?: string;
  enabled: boolean;
  apiKeyCipher?: string;
  keyHint?: string;
  models: ModelConfig[];
  /** Last real model-call verification. Optional for backward compatibility. */
  verification?: ProviderVerification;
  createdAt: string;
  updatedAt: string;
}

export interface AgentTest {
  passed: boolean;
  testedAt: string;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  message: string;
}

export interface AgentProfile {
  id: string;
  name: string;
  role: string;
  description: string;
  providerId: string;
  modelId: string;
  capabilities: string[];
  permissions: AgentPermission[];
  tools: string[];
  systemPrompt: string;
  inputFormat: string;
  outputFormat: string;
  budgetUsd: number;
  timeoutMs: number;
  concurrency: number;
  autoJoin: boolean;
  lifecycle: AgentLifecycle;
  version: number;
  test?: AgentTest;
  createdAt: string;
  updatedAt: string;
}

export interface OnboardingState {
  status: 'not_started' | 'in_progress' | 'completed' | 'skipped';
  step: number;
  completedSteps: number[];
  updatedAt?: string;
}

export interface ProjectNavigation {
  categories: Array<{ id: string; name: string; parentId: string | null }>;
  assignments: Record<string, string>;
  sidebarHidden: boolean;
}

export interface AppSettings {
  projectNavigation?: ProjectNavigation;
  schemaVersion: number;
  providers: ProviderConfig[];
  agents: AgentProfile[];
  teams: Team[];
  defaultTeamId: string;
  theme: 'system' | 'light' | 'dark';
  language: 'zh-CN' | 'en';
  defaultProjectDir: string;
  defaultMode: 'auto' | 'manual';
  manualAgentId?: string;
  launchAtStartup: boolean;
  logDir: string;
  onboarding: OnboardingState;
  publicSkills: PublicSkill[];
  updatedAt: string;
}

const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
const roles = [...ROLE_IDS];
const permissionSet = new Set<AgentPermission>(['project.read', 'file.read', 'file.write', 'git', 'terminal', 'network', 'task.create', 'task.integrate']);

/** Windows DPAPI-backed secret storage. The plaintext never leaves this process or enters settings.json. */
function dpapi(script: string, input: string): string {
  if (process.platform !== 'win32') throw new Error('API Key 安全存储仅支持 Windows DPAPI；未写入明文');
  try {
    const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
    const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const output = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script],
      { input, encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
    if (!output) throw new Error('Empty DPAPI result');
    return output;
  } catch {
    throw new Error('无法访问 Windows 安全存储');
  }
}
function protectSecret(secret: string): string {
  const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$b=[Text.Encoding]::UTF8.GetBytes($s);$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Convert]::ToBase64String($p)";
  return dpapi(script, secret);
}
function unprotectSecret(cipher: string): string {
  const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$p=[Convert]::FromBase64String($s);$b=[Security.Cryptography.ProtectedData]::Unprotect($p,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Text.Encoding]::UTF8.GetString($b)";
  return dpapi(script, cipher);
}

export class SettingsCenter {
  readonly file: string;
  private readonly billingFile: string;
  private data: AppSettings;

  constructor(private readonly dataDir: string) {
    this.file = path.join(dataDir, 'settings.json');
    this.billingFile = path.join(dataDir, 'billing-credentials.json');
    this.data = this.load();
  }

  private readBillingFile(): any {
    try { return JSON.parse(fs.readFileSync(this.billingFile, 'utf8')); } catch { return {}; }
  }

  private writeBillingFile(value: any): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.writeFileSync(this.billingFile, JSON.stringify({ ...value, updatedAt: now() }, null, 2), 'utf8');
  }

  hasOpenAiAdminKey(): boolean {
    return Boolean(this.readBillingFile().openaiAdminKeyCipher);
  }

  setOpenAiAdminKey(adminKey: string): void {
    const key = String(adminKey || '').trim();
    if (key.length < 20) throw new Error('OpenAI Admin Key 格式无效');
    const data = this.readBillingFile();
    data.openaiAdminKeyCipher = protectSecret(key);
    this.writeBillingFile(data);
  }

  getOpenAiAdminKey(): string | undefined {
    try {
      const cipher = this.readBillingFile().openaiAdminKeyCipher;
      return cipher ? unprotectSecret(cipher) : undefined;
    } catch { return undefined; }
  }

  hasAliyunCredentials(): boolean {
    const data = this.readBillingFile();
    return Boolean(data.aliyunAccessKeyId && data.aliyunAccessKeySecretCipher);
  }

  setAliyunCredentials(accessKeyId: string, accessKeySecret: string): void {
    const id = String(accessKeyId || '').trim();
    const secret = String(accessKeySecret || '').trim();
    if (!/^LTAI[A-Za-z0-9]+$/.test(id)) throw new Error('AccessKey ID 格式无效（通常以 LTAI 开头）');
    if (secret.length < 16) throw new Error('AccessKey Secret 格式无效');
    const data = this.readBillingFile();
    data.aliyunAccessKeyId = id;
    data.aliyunAccessKeySecretCipher = protectSecret(secret);
    this.writeBillingFile(data);
  }

  getAliyunCredentials(): { accessKeyId: string; accessKeySecret: string } | undefined {
    try {
      const data = this.readBillingFile();
      if (!data.aliyunAccessKeyId || !data.aliyunAccessKeySecretCipher) return undefined;
      return { accessKeyId: String(data.aliyunAccessKeyId), accessKeySecret: unprotectSecret(data.aliyunAccessKeySecretCipher) };
    } catch { return undefined; }
  }

  hasVolcengineCredentials(): boolean {
    const data = this.readBillingFile();
    return Boolean(data.volcAccessKeyId && data.volcSecretKeyCipher);
  }

  setVolcengineCredentials(accessKeyId: string, secretKey: string): void {
    const id = String(accessKeyId || '').trim();
    const secret = String(secretKey || '').trim();
    if (id.length < 16) throw new Error('火山 AccessKey ID 格式无效');
    if (secret.length < 16) throw new Error('火山 Secret Access Key 格式无效');
    const data = this.readBillingFile();
    data.volcAccessKeyId = id;
    data.volcSecretKeyCipher = protectSecret(secret);
    this.writeBillingFile(data);
  }

  getVolcengineCredentials(): { accessKeyId: string; secretKey: string } | undefined {
    try {
      const data = this.readBillingFile();
      if (!data.volcAccessKeyId || !data.volcSecretKeyCipher) return undefined;
      return { accessKeyId: String(data.volcAccessKeyId), secretKey: unprotectSecret(data.volcSecretKeyCipher) };
    } catch { return undefined; }
  }

  setVolcFreeQuota(totalTokens: number): void {
    const total = Number(totalTokens);
    if (!Number.isFinite(total) || total <= 0) throw new Error('免费额度总量必须是正数');
    const data = this.readBillingFile();
    data.volcFreeQuotaTokens = total;
    this.writeBillingFile(data);
  }

  getVolcFreeQuota(): number | undefined {
    const value = Number(this.readBillingFile().volcFreeQuotaTokens);
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }

  private defaults(): AppSettings {
    const at = now();
    const providers: ProviderConfig[] = [
      { id: 'provider-deepseek', kind: 'deepseek', name: 'DeepSeek', enabled: true, models: [], createdAt: at, updatedAt: at },
      { id: 'provider-openai', kind: 'openai', name: 'OpenAI / GPT', enabled: true, models: [], createdAt: at, updatedAt: at },
      { id: 'provider-qwen', kind: 'qwen', name: 'Qwen', enabled: true, models: [], createdAt: at, updatedAt: at },
      { id: 'provider-codex', kind: 'codex', name: 'Codex CLI', enabled: true, models: [], createdAt: at, updatedAt: at },
    ];
    for (const provider of providers) provider.models = this.defaultModels(provider.kind, provider.id, at);
    const agents = this.defaultAgents(at);
    const defaultTeam = this.defaultTeamFor(agents, at);
    return {
      schemaVersion: 2,
      providers,
      agents,
      teams: [defaultTeam],
      defaultTeamId: defaultTeam.id,
      theme: 'system', language: 'zh-CN', defaultProjectDir: '', defaultMode: 'auto', manualAgentId: '', launchAtStartup: false, logDir: '', onboarding: { status: 'not_started', step: 0, completedSteps: [] }, publicSkills: defaultPublicSkills(at), updatedAt: at,
    };
  }

  private defaultTeamFor(agents: AgentProfile[], at: string): Team {
    const members: TeamMember[] = agents.map((agent, index) => ({
      agentId: agent.id,
      projectRole: agent.role,
      isLead: agent.role === 'planner' || index === 0,
      enabled: true,
      priority: Math.max(1, 100 - index),
    }));
    if (!members.some((member) => member.isLead) && members.length) members[0].isLead = true;
    return {
      id: 'team-default', name: '默认团队', description: '新项目预填的默认 AI 团队',
      members, assignments: this.buildRoleAssignments(members), createdAt: at, updatedAt: at,
    };
  }

  private buildRoleAssignments(members: TeamMember[]): Record<string, TeamRoleAssignment> {
    const roles = [...new Set(members.filter((member) => member.enabled).map((member) => member.projectRole))];
    const result: Record<string, TeamRoleAssignment> = {};
    for (const role of roles) {
      const candidates = members
        .filter((member) => member.enabled && member.projectRole === role)
        .sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority);
      if (!candidates.length) continue;
      result[role] = { primaryAgentId: candidates[0].agentId, fallbackAgentIds: candidates.slice(1).map((member) => member.agentId) };
    }
    return result;
  }

  private defaultModels(kind: ProviderKind, providerId: string, at: string): ModelConfig[] {
    const idBase = kind === 'openai' ? 'gpt' : kind;
    return [{ id: `${idBase}-default`, name: modelFor(kind), modelId: modelFor(kind), roles, enabled: true, default: true, contextLimit: kind === 'codex' ? 200_000 : 64_000 }];
  }

  private defaultAgents(at: string): AgentProfile[] {
    const common = { capabilities: ['software-development'], permissions: ['project.read', 'file.read', 'file.write', 'git'] as AgentPermission[], tools: ['readFile', 'writeFile'], systemPrompt: '遵守工程规则、预算、ReviewGate 与最小权限。', inputFormat: 'text', outputFormat: 'files+summary', budgetUsd: 2, timeoutMs: 120_000, concurrency: 2, autoJoin: true, version: 1, createdAt: at, updatedAt: at };
    return [
      { ...common, id: 'agent-planner', name: '规划智能体', role: 'planner', description: '拆解需求并生成计划', providerId: 'provider-deepseek', modelId: 'deepseek-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
      { ...common, id: 'agent-developer', name: '开发智能体', role: 'worker', description: '实现代码与测试', providerId: 'provider-deepseek', modelId: 'deepseek-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
      { ...common, id: 'agent-reviewer', name: '审查智能体', role: 'reviewer', description: '独立审查与拒绝不合格变更', providerId: 'provider-openai', modelId: 'gpt-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
      { ...common, id: 'agent-integrator', name: '集成智能体', role: 'integrator', description: '独立执行合并、集成测试与交付确认', providerId: 'provider-deepseek', modelId: 'deepseek-default', permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'] as AgentPermission[], lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置集成 Agent' }], message: '内置 Agent 已通过基线校验' } },
    ];
  }

  private normalizePublicSkills(value: unknown, fallback: PublicSkill[]): PublicSkill[] {
    if (!Array.isArray(value)) return fallback;
    const seen = new Set<string>();
    return value.slice(0, 50).flatMap((raw) => {
      if (!raw || typeof raw !== 'object') return [];
      const item = raw as Partial<PublicSkill>;
      const name = String(item.name || '').trim().slice(0, 120);
      const content = String(item.content || '').trim().slice(0, 20_000);
      if (!name || !content) return [];
      const id = String(item.id || '').trim().slice(0, 120) || `skill_${Math.random().toString(36).slice(2, 10)}`;
      if (seen.has(id)) return [];
      seen.add(id);
      return [{
        id,
        name,
        category: String(item.category || '通用').slice(0, 40),
        description: String(item.description || '').slice(0, 400),
        content,
        enabled: item.enabled !== false,
        createdAt: String(item.createdAt || now()),
        updatedAt: String(item.updatedAt || now()),
      }];
    });
  }

  chatSkillsPrompt(): string {
    const enabled = this.data.publicSkills.filter((skill) => skill.enabled !== false && skill.content.trim());
    const chat = enabled.filter((skill) => /通用|群聊|闲聊|沟通|格式/.test(String(skill.category || '') + String(skill.name || '')));
    const picked = (chat.length ? chat : enabled).slice(0, 4);
    if (!picked.length) return '';
    const body = picked.map((skill) => `### ${skill.name}\n${skill.content.trim()}`).join(String.fromCharCode(10, 10));
    return '【群聊技能（必须遵守，优先于你自己的习惯）】' + String.fromCharCode(10, 10) + body.slice(0, 1500);
  }
  publicSkillsPrompt(): string {
    const enabled = this.data.publicSkills.filter((skill) => skill.enabled !== false && skill.content.trim());
    if (!enabled.length) return '';
    const body = enabled.map((skill) => `### ${skill.name}（${skill.category}）\n${skill.content.trim()}`).join('\n\n');
    return `【公共技能（所有 Agent 默认继承，只读；不授予额外权限）】\n\n${body}`;
  }

  private load(): AppSettings {
    try {
      if (!fs.existsSync(this.file)) return this.defaults();
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<AppSettings>;
      const base = this.defaults();
      const agents = Array.isArray(parsed.agents) ? parsed.agents : base.agents;
      const teams = Array.isArray(parsed.teams) && parsed.teams.length
        ? parsed.teams
        : [this.defaultTeamFor(agents, now())];
      const defaultTeamId = parsed.defaultTeamId || teams[0].id;
      return {
        ...base, ...parsed,
        schemaVersion: 2,
        providers: Array.isArray(parsed.providers) ? parsed.providers : base.providers,
        agents,
        teams,
        defaultTeamId,
        onboarding: { ...base.onboarding, ...(parsed.onboarding || {}) },
        publicSkills: this.normalizePublicSkills(parsed.publicSkills, base.publicSkills),
      };
    } catch { return this.defaults(); }
  }

  private save(): void {
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.data.updatedAt = now();
    const temp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
    fs.renameSync(temp, this.file);
  }

  private sanitize(provider: ProviderConfig) {
    return { ...provider, apiKeyCipher: undefined, hasKey: Boolean(provider.apiKeyCipher) };
  }

  listProviders() {
    return this.data.providers.map((provider) => ({
      ...provider,
      apiKeyCipher: undefined,
      hasKey: Boolean(provider.apiKeyCipher),
      models: provider.models,
    }));
  }

  listModels() {
    return this.data.providers.flatMap((provider) => provider.models.map((model) => ({
      ...model, providerId: provider.id, providerKind: provider.kind, providerName: provider.name,
    })));
  }

  listAgents() { return this.data.agents; }
  settings() { return { ...this.data, providers: this.data.providers.map((p) => ({ ...p, apiKeyCipher: undefined, hasKey: Boolean(p.apiKeyCipher) })) }; }

  listTeams(): Team[] { return this.data.teams.map((team) => ({ ...team, members: team.members.map((member) => ({ ...member })) })); }

  getTeam(teamId: string): Team | undefined {
    return this.data.teams.find((team) => team.id === teamId);
  }

  getDefaultTeam(): Team {
    return this.getTeam(this.data.defaultTeamId) || this.data.teams[0];
  }

  createTeam(input: { name?: string; description?: string; members?: TeamMember[]; assignments?: Record<string, TeamRoleAssignment>; defaultTeamId?: string }): Team {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('团队名称必填');
    if (name.length > 80) throw new Error('团队名称最多 80 字');
    if (this.data.teams.some((team) => team.name === name)) throw new Error('团队名称已存在');
    const at = now();
    const members = this.normalizeTeamMembers(input.members || []);
    const team: Team = { id: id('team'), name, description: String(input.description || '').trim().slice(0, 500), members,
      assignments: input.assignments || this.buildRoleAssignments(members), createdAt: at, updatedAt: at };
    this.data.teams.push(team);
    if (!this.data.defaultTeamId) this.data.defaultTeamId = team.id;
    this.save();
    return team;
  }

  updateTeam(teamId: string, patch: { name?: string; description?: string; members?: TeamMember[]; assignments?: Record<string, TeamRoleAssignment>; makeDefault?: boolean }): Team {
    const team = this.data.teams.find((item) => item.id === teamId);
    if (!team) throw new Error('团队不存在');
    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name || name.length > 80) throw new Error('团队名称必填且最多 80 字');
      if (this.data.teams.some((item) => item.id !== teamId && item.name === name)) throw new Error('团队名称已存在');
      team.name = name;
    }
    if (patch.description !== undefined) team.description = String(patch.description).trim().slice(0, 500);
    if (patch.members !== undefined) {
      team.members = this.normalizeTeamMembers(patch.members);
      team.assignments = this.buildRoleAssignments(team.members);
    }
    if (patch.assignments !== undefined) team.assignments = patch.assignments;
    if (patch.makeDefault) this.data.defaultTeamId = team.id;
    team.updatedAt = now(); this.save();
    return team;
  }

  deleteTeam(teamId: string): void {
    if (teamId === this.data.defaultTeamId) throw new Error('默认团队不能删除');
    if (this.data.teams.length <= 1) throw new Error('至少保留一个团队');
    this.data.teams = this.data.teams.filter((team) => team.id !== teamId);
    this.save();
  }

  private normalizeTeamMembers(members: TeamMember[]): TeamMember[] {
    const seen = new Set<string>();
    const normalized: TeamMember[] = [];
    for (const input of members) {
      const agentId = String(input?.agentId || '').trim();
      if (!agentId || seen.has(agentId)) continue;
      const agent = this.data.agents.find((item) => item.id === agentId);
      if (!agent) throw new Error(`团队包含不存在的 Agent: ${agentId}`);
      seen.add(agentId);
      normalized.push({
        agentId,
        projectRole: String(input.projectRole || agent.role || 'worker'),
        isLead: Boolean(input.isLead),
        enabled: input.enabled !== false,
        priority: Number.isFinite(input.priority) ? Number(input.priority) : 50,
      });
    }
    if (!normalized.length) throw new Error('团队至少需要一个 Agent');
    if (!normalized.some((member) => member.isLead)) normalized[0].isLead = true;
    return normalized;
  }

  createProvider(input: Partial<ProviderConfig> & Pick<ProviderConfig, 'kind' | 'name'>, apiKey?: string) {
    if (!input.name?.trim()) throw new Error('Provider 名称必填');
    if (!['deepseek', 'openai', 'qwen', 'claude', 'doubao', 'custom', 'codex', 'scripted'].includes(input.kind)) throw new Error('不支持的 Provider 类型');
    if (this.data.providers.some((p) => p.name === input.name.trim())) throw new Error('Provider 名称已存在');
    const at = now();
    const provider: ProviderConfig = { id: id('provider'), kind: input.kind, name: input.name.trim(), baseUrl: input.baseUrl, enabled: input.enabled !== false, models: input.models || this.defaultModels(input.kind, id('provider'), at), createdAt: at, updatedAt: at };
    if (apiKey && provider.kind !== 'codex' && provider.kind !== 'scripted') { provider.apiKeyCipher = protectSecret(apiKey); provider.keyHint = `••••${apiKey.slice(-4)}`; }
    this.data.providers.push(provider); this.save(); return this.sanitize(provider);
  }

  updateProvider(providerId: string, patch: Partial<ProviderConfig>, apiKey?: string) {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    const cipher = apiKey && provider.kind !== 'codex' && provider.kind !== 'scripted' ? protectSecret(apiKey) : undefined;
    const allowed = ['name', 'baseUrl', 'enabled', 'models'] as const;
    for (const key of allowed) if (patch[key] !== undefined) (provider as any)[key] = patch[key];
    if (apiKey && cipher) { provider.apiKeyCipher = cipher; provider.keyHint = `••••${apiKey.slice(-4)}`; }
    if (apiKey || patch.models !== undefined) provider.verification = undefined;
    provider.updatedAt = now(); this.save(); return this.sanitize(provider);
  }

  deleteProvider(providerId: string) {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    if (this.data.agents.some((agent) => agent.providerId === providerId && agent.lifecycle === 'ENABLED')) throw new Error('仍有启用中的 Agent 使用此 Provider');
    this.data.providers = this.data.providers.filter((p) => p.id !== providerId); this.save();
  }

  addModel(providerId: string, input: Partial<ModelConfig>) {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    if (!input.modelId?.trim()) throw new Error('Model ID 必填');
    const model: ModelConfig = { id: id('model'), name: input.name?.trim() || input.modelId, modelId: input.modelId.trim(), roles: input.roles?.length ? input.roles : roles, enabled: input.enabled !== false, default: Boolean(input.default), contextLimit: Number(input.contextLimit || 64000), ...(input.strengths?.length ? { strengths: input.strengths.map(String).slice(0, 20) } : {}) };
    const usableDefault = provider.models.some((item) => item.default && item.modelId !== String(provider.kind));
    if (!usableDefault) {
      provider.models.forEach((item) => { item.default = false; });
      model.default = true;
    }
    if (model.default) provider.models.forEach((item) => { item.default = false; });
    else if (!provider.models.some((item) => item.default)) model.default = true;
    provider.models.push(model); provider.updatedAt = now(); this.save(); return model;
  }

  updateModel(providerId: string, modelId: string, patch: Partial<ModelConfig>) {
    const provider = this.data.providers.find((p) => p.id === providerId);
    const model = provider?.models.find((m) => m.id === modelId);
    if (!model) throw new Error('Model 不存在');
    if (patch.capabilityAccess !== undefined) {
      const access = patch.capabilityAccess;
      if (!access || typeof access !== 'object' || Array.isArray(access) ||
        Object.entries(access).some(([key, value]) =>
          !EXAM_DIMENSIONS.includes(key as ExamDimension) ||
          !['allowed', 'limited', 'denied'].includes(value))) {
        throw new Error('能力设置无效');
      }
      patch = { ...patch, capabilityAccess: { ...access } };
    }
    if (patch.default) provider!.models.forEach((item) => { item.default = false; });
    Object.assign(model, patch, { default: patch.default ?? model.default });
    const connectionFields = ['modelId', 'name', 'enabled', 'default', 'roles', 'contextLimit'];
    if (Object.keys(patch).some((key) => connectionFields.includes(key))) provider!.verification = undefined;
    provider!.updatedAt = now(); this.save(); return model;
  }

  deleteModel(providerId: string, modelId: string) {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    if (provider.models.length <= 1) throw new Error('每个 Provider 至少保留一个 Model');
    provider.models = provider.models.filter((m) => m.id !== modelId);
    if (!provider.models.some((m) => m.default)) provider.models[0].default = true;
    provider.verification = undefined;
    provider.updatedAt = now(); this.save();
  }

  /**
   * Resolve the DPAPI-protected credential for a real backend probe.
   * This method is intentionally server-only; the API must never serialize apiKey.
   */
  providerSecret(providerId: string): { provider: ProviderConfig; apiKey?: string; storage: 'not_saved' | 'readable' | 'unreadable' | 'not_applicable' } {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    if (provider.kind === 'codex' || provider.kind === 'scripted') {
      return { provider, storage: 'not_applicable' };
    }
    const cipher = provider.apiKeyCipher;
    if (!cipher) return { provider, storage: 'not_saved' };
    try {
      const persisted = JSON.parse(fs.readFileSync(this.file, 'utf8')) as AppSettings;
      const stored = persisted.providers.find((item) => item.id === providerId)?.apiKeyCipher;
      if (stored !== cipher) return { provider, storage: 'unreadable' };
      return { provider, apiKey: unprotectSecret(stored), storage: 'readable' };
    } catch {
      return { provider, storage: 'unreadable' };
    }
  }

  recordProviderVerification(providerId: string, verification: ProviderVerification): ProviderConfig {
    const provider = this.data.providers.find((p) => p.id === providerId);
    if (!provider) throw new Error('Provider 不存在');
    provider.verification = verification;
    provider.updatedAt = now();
    this.save();
    return this.sanitize(provider) as ProviderConfig;
  }

  testProvider(providerId: string) {
    const resolved = this.providerSecret(providerId);
    const check = (storage: 'not_saved' | 'readable' | 'unreadable' | 'not_applicable') =>
      ({ providerId, storage, testedAt: now(), paidCall: false as const });
    if (resolved.storage === 'not_applicable') return check('not_applicable');
    return check(resolved.storage);
  }

  createAgent(input: Partial<AgentProfile>) {
    const agent = this.validateAgentInput(input, true);
    this.data.agents.push(agent); this.save(); return agent;
  }

  updateAgent(agentId: string, patch: Partial<AgentProfile>) {
    const current = this.data.agents.find((agent) => agent.id === agentId);
    if (!current) throw new Error('Agent 不存在');
    if (patch.lifecycle && patch.lifecycle !== current.lifecycle) throw new Error('生命周期请使用 test/enable/disable 接口');
    const merged = this.validateAgentInput({ ...current, ...patch, id: current.id, lifecycle: current.lifecycle, version: current.version + 1 }, false);
    Object.assign(current, merged, { createdAt: current.createdAt, updatedAt: now() }); this.save(); return current;
  }

  cloneAgent(agentId: string) {
    const current = this.data.agents.find((agent) => agent.id === agentId);
    if (!current) throw new Error('Agent 不存在');
    const copy: AgentProfile = { ...current, id: id('agent'), name: `${current.name} 副本`, lifecycle: 'DRAFT', test: undefined, version: 1, createdAt: now(), updatedAt: now() };
    this.data.agents.push(copy); this.save(); return copy;
  }

  /**
   * Give every team its own Agent profile before a group changes a model.
   * Shared profiles would let one group's brain/model switch leak into other groups.
   */
  isolateSharedTeamAgents(): number {
    const ownerCount = new Map<string, number>();
    for (const team of this.data.teams) {
      for (const member of team.members) ownerCount.set(member.agentId, (ownerCount.get(member.agentId) || 0) + 1);
    }
    let cloned = 0;
    for (const team of this.data.teams) {
      for (const member of team.members) {
        if ((ownerCount.get(member.agentId) || 0) <= 1) continue;
        const original = this.data.agents.find((agent) => agent.id === member.agentId);
        if (!original) continue;
        const at = now();
        const suffix = team.name.replace(/\s*·\s*群团队\s*$/, '').trim();
        const copy: AgentProfile = {
          ...original,
          id: id('agent'),
          name: `${original.name}${suffix ? ' · ' + suffix : ''}`.slice(0, 120),
          lifecycle: 'ENABLED',
          version: 1,
          test: original.test?.passed ? original.test : {
            passed: true,
            testedAt: at,
            checks: [{ name: '项目群隔离', passed: true, detail: '为当前项目群创建独立 Agent 副本' }],
            message: '项目群隔离副本已启用',
          },
          createdAt: at,
          updatedAt: at,
        };
        this.data.agents.push(copy);
        const oldId = member.agentId;
        member.agentId = copy.id;
        for (const assignment of Object.values(team.assignments || {})) {
          if (assignment.primaryAgentId === oldId) assignment.primaryAgentId = copy.id;
          assignment.fallbackAgentIds = (assignment.fallbackAgentIds || []).map((agentId) => agentId === oldId ? copy.id : agentId);
        }
        cloned += 1;
      }
    }
    if (cloned) this.save();
    return cloned;
  }

  deleteAgent(agentId: string) {
    const agent = this.data.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent 不存在');
    if (agent.lifecycle === 'ENABLED') throw new Error('请先停用 Agent');
    this.data.agents = this.data.agents.filter((a) => a.id !== agentId); this.save();
  }

  testAgent(agentId: string) {
    const agent = this.data.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent 不存在');
    agent.lifecycle = 'VALIDATING'; agent.updatedAt = now(); this.save();
    const checks: AgentTest['checks'] = [];
    const provider = this.data.providers.find((p) => p.id === agent.providerId && p.enabled);
    checks.push({ name: 'Provider 可用', passed: Boolean(provider), detail: provider ? provider.name : 'Provider 未启用或不存在' });
    const model = provider?.models.find((m) => m.id === agent.modelId && m.enabled);
    checks.push({ name: 'Model 配置有效', passed: Boolean(model), detail: model ? `${model.name} (${model.modelId})` : 'Model 未启用' });
    checks.push({ name: '能力标签有效', passed: agent.capabilities.length > 0 && agent.capabilities.every((c) => typeof c === 'string' && c.length <= 40), detail: agent.capabilities.join(', ') });
    const permissionSafety = !(agent.permissions.includes('file.write') && !agent.permissions.includes('file.read')) && !(agent.permissions.includes('terminal') && !agent.permissions.includes('file.read')) && !(agent.permissions.includes('network') && !agent.permissions.includes('project.read'));
    checks.push({ name: '权限符合最小安全规则', passed: permissionSafety, detail: permissionSafety ? '通过' : '写/终端/网络权限缺少前置读取权限' });
    checks.push({ name: '预算配置有效', passed: Number.isFinite(agent.budgetUsd) && agent.budgetUsd > 0 && agent.budgetUsd <= 100, detail: `$${agent.budgetUsd}` });
    checks.push({ name: '超时与并发有效', passed: agent.timeoutMs >= 1000 && agent.timeoutMs <= 3_600_000 && agent.concurrency >= 1 && agent.concurrency <= 8, detail: `${agent.timeoutMs}ms / ${agent.concurrency}` });
    checks.push({ name: 'Scripted 测试任务', passed: Boolean(provider && model), detail: '仅验证配置链路，不调用真实付费 API' });
    const passed = checks.every((check) => check.passed);
    agent.test = { passed, testedAt: now(), checks, message: passed ? '全部检查通过，可启用' : '存在未通过检查，禁止启用' };
    agent.lifecycle = passed ? 'READY' : 'DRAFT'; agent.updatedAt = now(); this.save(); return agent;
  }

  enableAgent(agentId: string) {
    const agent = this.data.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent 不存在');
    if (agent.lifecycle !== 'READY' && agent.lifecycle !== 'DISABLED') throw new Error('Agent 必须先通过测试并处于 READY');
    if (!agent.test?.passed) throw new Error('未通过测试的 Agent 不能启用');
    const provider = this.data.providers.find((p) => p.id === agent.providerId && p.enabled);
    const model = provider?.models.find((m) => m.id === agent.modelId && m.enabled);
    if (!provider || !model) throw new Error('Provider 或 Model 不可用，不能启用');
    agent.lifecycle = 'ENABLED'; agent.updatedAt = now(); this.save(); return agent;
  }

  disableAgent(agentId: string) {
    const agent = this.data.agents.find((a) => a.id === agentId);
    if (!agent) throw new Error('Agent 不存在');
    agent.lifecycle = 'DISABLED'; agent.updatedAt = now(); this.save(); return agent;
  }

  updateProjectNavigation(value: unknown): ProjectNavigation {
    const input = value as ProjectNavigation;
    const invalid = () => new Error('项目分类设置无效');
    if (!input || !Array.isArray(input.categories) || input.categories.length > 200 ||
        !input.assignments || typeof input.assignments !== 'object' || Array.isArray(input.assignments) ||
        typeof input.sidebarHidden !== 'boolean') throw invalid();
    const categories = input.categories.map(category => {
      if (!category || typeof category.id !== 'string' || !/^[a-z0-9-]{1,60}$/.test(category.id) ||
          typeof category.name !== 'string' || !category.name.trim() || category.name.trim().length > 40 ||
          (category.parentId !== null && typeof category.parentId !== 'string')) throw invalid();
      return { id: category.id, name: category.name.trim(), parentId: category.parentId };
    });
    const ids = new Set(categories.map(category => category.id));
    const roots = new Set(categories.filter(category => category.parentId === null).map(category => category.id));
    if (ids.size !== categories.length || categories.some(category => category.parentId !== null && !roots.has(category.parentId))) throw invalid();
    const names = new Set(categories.map(category => JSON.stringify([category.parentId, category.name.toLowerCase()])));
    if (names.size !== categories.length) throw new Error('同一级已有同名分类');
    const entries = Object.entries(input.assignments);
    if (entries.length > 10000 || entries.some(([project, category]) => !project || project.length > 200 || !ids.has(category))) throw invalid();
    const next = { categories, assignments: Object.fromEntries(entries), sidebarHidden: input.sidebarHidden };
    this.data.projectNavigation = next;
    this.save();
    return next;
  }

  updateSettings(patch: Partial<Pick<AppSettings, 'theme' | 'language' | 'defaultProjectDir' | 'defaultMode' | 'manualAgentId' | 'launchAtStartup' | 'logDir' | 'onboarding' | 'publicSkills'>>) {
    const allowed = ['theme', 'language', 'defaultProjectDir', 'defaultMode', 'manualAgentId', 'launchAtStartup', 'logDir', 'onboarding', 'publicSkills'] as const;
    for (const key of allowed) if (patch[key] !== undefined) (this.data as any)[key] = patch[key];
    if (patch.publicSkills !== undefined) this.data.publicSkills = this.normalizePublicSkills(patch.publicSkills, []);
    this.save(); return this.settings();
  }

  eligibleAgents(role?: string) {
    return this.data.agents.filter((agent) => agent.lifecycle === 'ENABLED' && agent.test?.passed && agent.autoJoin &&
      (!role || agent.role === role) &&
      this.data.providers.some((p) => p.id === agent.providerId && p.enabled && p.models.some((m) => m.id === agent.modelId && m.enabled)));
  }

  selectAgent(role: string) {
    return this.eligibleAgents(role)[0];
  }

  capabilityExecutionBlock(input: {
    role: string; dimension?: ExamDimension; provider: ProviderKind; providerId?: string; model?: string; agentProfileId?: string;
  }): string | undefined {
    const capability = input.dimension || roleCapability[input.role];
    if (!capability || input.provider === 'scripted') return undefined;
    const providers = this.data.providers.filter((item) => item.enabled && item.kind === input.provider &&
      (!input.providerId || item.id === input.providerId));
    const agent = this.data.agents.find((item) => item.id === input.agentProfileId && item.lifecycle === 'ENABLED');
    for (const provider of providers) {
      const model = input.model
        ? provider.models.find((item) => item.enabled && item.modelId === input.model)
        : provider.models.find((item) => item.enabled && item.default) || provider.models.find((item) => item.enabled);
      const access = model?.capabilityAccess?.[capability];
      if (access === 'denied') return '模型能力已禁止：' + capability;
      if (access === 'limited' && !(agent?.providerId === provider.id && agent.modelId === model?.id)) {
        return '模型能力要求明确指派：' + capability;
      }
    }
    return undefined;
  }

  selectAgentExecution(role: string, preferredId?: string) {
    const eligible = this.eligibleAgents();
    const preferred = eligible.find((item) => item.id === preferredId);
    const candidates = eligible.filter((item) => item.role === role && item !== preferred);
    if (preferred) candidates.unshift(preferred);
    for (const agent of candidates) {
      const provider = this.data.providers.find((item) => item.id === agent.providerId && item.enabled);
      const model = provider?.models.find((item) => item.id === agent.modelId && item.enabled);
      if (!provider || !model) continue;
      const capability = roleCapability[role];
      const access = capability && model.capabilityAccess?.[capability];
      if (access === 'denied' || (access === 'limited' && agent !== preferred)) continue;
      return { name: agent.name, provider: provider.kind, providerId: provider.id, model: model.modelId, agentId: agent.id, permissions: [...agent.permissions], lifecycle: agent.lifecycle };
    }
    return undefined;
  }

  private validateAgentInput(input: Partial<AgentProfile>, creating: boolean): AgentProfile {
    const name = String(input.name || '').trim();
    if (!name) throw new Error('Agent 名称必填');
    const role = String(input.role || 'worker');
    if (!roles.includes(role)) throw new Error('Agent 角色无效');
    const permissions = (input.permissions || []) as AgentPermission[];
    if (!permissions.length) throw new Error('至少配置一个权限');
    if (permissions.some((permission) => !permissionSet.has(permission))) throw new Error('存在未知权限');
    if (permissions.includes('file.write') && !permissions.includes('file.read')) throw new Error('文件修改权限必须同时具备文件读取权限');
    if (permissions.includes('terminal') && !permissions.includes('file.read')) throw new Error('终端权限必须同时具备文件读取权限');
    if (permissions.includes('network') && !permissions.includes('project.read')) throw new Error('外网权限必须同时具备项目读取权限');
    if (this.data.agents.some((agent) => agent.name === name && agent.id !== input.id)) throw new Error('Agent 名称已存在');
    const provider = this.data.providers.find((p) => p.id === input.providerId);
    if (!provider) throw new Error('Provider 不存在');
    const model = provider.models.find((m) => m.id === input.modelId);
    if (!model) throw new Error('Model 不存在');
    const at = now();
    return {
      id: creating ? (String(input.id || '').trim() || id('agent')) : String(input.id),
      name, role, description: String(input.description || ''), providerId: provider.id, modelId: model.id,
      capabilities: Array.isArray(input.capabilities) ? input.capabilities.map(String) : [],
      permissions, tools: Array.isArray(input.tools) ? input.tools.map(String) : [],
      systemPrompt: String(input.systemPrompt || ''), inputFormat: String(input.inputFormat || 'text'), outputFormat: String(input.outputFormat || 'text'),
      budgetUsd: Number(input.budgetUsd ?? 2), timeoutMs: Number(input.timeoutMs ?? 120_000), concurrency: Number(input.concurrency ?? 1),
      autoJoin: input.autoJoin !== false, lifecycle: creating ? 'DRAFT' : (input.lifecycle as AgentLifecycle || 'DRAFT'), version: Number(input.version || 1),
      test: input.test, createdAt: input.createdAt || at, updatedAt: at,
    };
  }
}
