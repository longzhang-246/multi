"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.SettingsCenter = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const model_config_1 = require("./model-config");
const now = () => new Date().toISOString();
const id = (prefix) => `${prefix}_${Math.random().toString(36).slice(2, 10)}${Date.now().toString(36)}`;
const roles = ['planner', 'worker', 'reviewer', 'fixer', 'tester', 'integrator'];
const permissionSet = new Set(['project.read', 'file.read', 'file.write', 'git', 'terminal', 'network', 'task.create', 'task.integrate']);
/** Windows DPAPI-backed secret storage. The plaintext never leaves this process or enters settings.json. */
function dpapi(script, input) {
    if (process.platform !== 'win32')
        throw new Error('API Key 安全存储仅支持 Windows DPAPI；未写入明文');
    try {
        const output = (0, node_child_process_1.execFileSync)('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script], { input, encoding: 'utf8', windowsHide: true, timeout: 10000 }).trim();
        if (!output)
            throw new Error('Empty DPAPI result');
        return output;
    }
    catch {
        throw new Error('无法访问 Windows 安全存储');
    }
}
function protectSecret(secret) {
    const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$b=[Text.Encoding]::UTF8.GetBytes($s);$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Convert]::ToBase64String($p)";
    return dpapi(script, secret);
}
function unprotectSecret(cipher) {
    const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$p=[Convert]::FromBase64String($s);$b=[Security.Cryptography.ProtectedData]::Unprotect($p,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Text.Encoding]::UTF8.GetString($b)";
    return dpapi(script, cipher);
}
class SettingsCenter {
    dataDir;
    file;
    billingFile;
    data;
    constructor(dataDir) {
        this.dataDir = dataDir;
        this.file = node_path_1.default.join(dataDir, 'settings.json');
        this.billingFile = node_path_1.default.join(dataDir, 'billing-credentials.json');
        this.data = this.load();
    }
    readBillingFile() {
        try {
            return JSON.parse(node_fs_1.default.readFileSync(this.billingFile, 'utf8'));
        }
        catch {
            return {};
        }
    }
    writeBillingFile(value) {
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        node_fs_1.default.writeFileSync(this.billingFile, JSON.stringify({ ...value, updatedAt: now() }, null, 2), 'utf8');
    }
    hasOpenAiAdminKey() {
        return Boolean(this.readBillingFile().openaiAdminKeyCipher);
    }
    setOpenAiAdminKey(adminKey) {
        const key = String(adminKey || '').trim();
        if (key.length < 20)
            throw new Error('OpenAI Admin Key 格式无效');
        const data = this.readBillingFile();
        data.openaiAdminKeyCipher = protectSecret(key);
        this.writeBillingFile(data);
    }
    getOpenAiAdminKey() {
        try {
            const cipher = this.readBillingFile().openaiAdminKeyCipher;
            return cipher ? unprotectSecret(cipher) : undefined;
        }
        catch {
            return undefined;
        }
    }
    hasAliyunCredentials() {
        const data = this.readBillingFile();
        return Boolean(data.aliyunAccessKeyId && data.aliyunAccessKeySecretCipher);
    }
    setAliyunCredentials(accessKeyId, accessKeySecret) {
        const id = String(accessKeyId || '').trim();
        const secret = String(accessKeySecret || '').trim();
        if (!/^LTAI[A-Za-z0-9]+$/.test(id))
            throw new Error('AccessKey ID 格式无效（通常以 LTAI 开头）');
        if (secret.length < 16)
            throw new Error('AccessKey Secret 格式无效');
        const data = this.readBillingFile();
        data.aliyunAccessKeyId = id;
        data.aliyunAccessKeySecretCipher = protectSecret(secret);
        this.writeBillingFile(data);
    }
    getAliyunCredentials() {
        try {
            const data = this.readBillingFile();
            if (!data.aliyunAccessKeyId || !data.aliyunAccessKeySecretCipher)
                return undefined;
            return { accessKeyId: String(data.aliyunAccessKeyId), accessKeySecret: unprotectSecret(data.aliyunAccessKeySecretCipher) };
        }
        catch {
            return undefined;
        }
    }
    hasVolcengineCredentials() {
        const data = this.readBillingFile();
        return Boolean(data.volcAccessKeyId && data.volcSecretKeyCipher);
    }
    setVolcengineCredentials(accessKeyId, secretKey) {
        const id = String(accessKeyId || '').trim();
        const secret = String(secretKey || '').trim();
        if (id.length < 16)
            throw new Error('火山 AccessKey ID 格式无效');
        if (secret.length < 16)
            throw new Error('火山 Secret Access Key 格式无效');
        const data = this.readBillingFile();
        data.volcAccessKeyId = id;
        data.volcSecretKeyCipher = protectSecret(secret);
        this.writeBillingFile(data);
    }
    getVolcengineCredentials() {
        try {
            const data = this.readBillingFile();
            if (!data.volcAccessKeyId || !data.volcSecretKeyCipher)
                return undefined;
            return { accessKeyId: String(data.volcAccessKeyId), secretKey: unprotectSecret(data.volcSecretKeyCipher) };
        }
        catch {
            return undefined;
        }
    }
    setVolcFreeQuota(totalTokens) {
        const total = Number(totalTokens);
        if (!Number.isFinite(total) || total <= 0)
            throw new Error('免费额度总量必须是正数');
        const data = this.readBillingFile();
        data.volcFreeQuotaTokens = total;
        this.writeBillingFile(data);
    }
    getVolcFreeQuota() {
        const value = Number(this.readBillingFile().volcFreeQuotaTokens);
        return Number.isFinite(value) && value > 0 ? value : undefined;
    }
    defaults() {
        const at = now();
        const providers = [
            { id: 'provider-deepseek', kind: 'deepseek', name: 'DeepSeek', enabled: true, models: [], createdAt: at, updatedAt: at },
            { id: 'provider-openai', kind: 'openai', name: 'OpenAI / GPT', enabled: true, models: [], createdAt: at, updatedAt: at },
            { id: 'provider-qwen', kind: 'qwen', name: 'Qwen', enabled: true, models: [], createdAt: at, updatedAt: at },
            { id: 'provider-codex', kind: 'codex', name: 'Codex CLI', enabled: true, models: [], createdAt: at, updatedAt: at },
        ];
        for (const provider of providers)
            provider.models = this.defaultModels(provider.kind, provider.id, at);
        const agents = this.defaultAgents(at);
        const defaultTeam = this.defaultTeamFor(agents, at);
        return {
            schemaVersion: 2,
            providers,
            agents,
            teams: [defaultTeam],
            defaultTeamId: defaultTeam.id,
            theme: 'system', language: 'zh-CN', defaultProjectDir: '', defaultMode: 'auto', manualAgentId: '', launchAtStartup: false, logDir: '', onboarding: { status: 'not_started', step: 0, completedSteps: [] }, updatedAt: at,
        };
    }
    defaultTeamFor(agents, at) {
        const members = agents.map((agent, index) => ({
            agentId: agent.id,
            projectRole: agent.role,
            isLead: agent.role === 'planner' || index === 0,
            enabled: true,
            priority: Math.max(1, 100 - index),
        }));
        if (!members.some((member) => member.isLead) && members.length)
            members[0].isLead = true;
        return {
            id: 'team-default', name: '默认团队', description: '新项目预填的默认 AI 团队',
            members, assignments: this.buildRoleAssignments(members), createdAt: at, updatedAt: at,
        };
    }
    buildRoleAssignments(members) {
        const roles = [...new Set(members.filter((member) => member.enabled).map((member) => member.projectRole))];
        const result = {};
        for (const role of roles) {
            const candidates = members
                .filter((member) => member.enabled && member.projectRole === role)
                .sort((a, b) => Number(b.isLead) - Number(a.isLead) || b.priority - a.priority);
            if (!candidates.length)
                continue;
            result[role] = { primaryAgentId: candidates[0].agentId, fallbackAgentIds: candidates.slice(1).map((member) => member.agentId) };
        }
        return result;
    }
    defaultModels(kind, providerId, at) {
        const idBase = kind === 'openai' ? 'gpt' : kind;
        return [{ id: `${idBase}-default`, name: (0, model_config_1.modelFor)(kind), modelId: (0, model_config_1.modelFor)(kind), roles, enabled: true, default: true, contextLimit: kind === 'codex' ? 200_000 : 64_000 }];
    }
    defaultAgents(at) {
        const common = { capabilities: ['software-development'], permissions: ['project.read', 'file.read', 'file.write', 'git'], tools: ['readFile', 'writeFile'], systemPrompt: '遵守工程规则、预算、ReviewGate 与最小权限。', inputFormat: 'text', outputFormat: 'files+summary', budgetUsd: 2, timeoutMs: 120_000, concurrency: 2, autoJoin: true, version: 1, createdAt: at, updatedAt: at };
        return [
            { ...common, id: 'agent-planner', name: '规划智能体', role: 'planner', description: '拆解需求并生成计划', providerId: 'provider-deepseek', modelId: 'deepseek-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
            { ...common, id: 'agent-developer', name: '开发智能体', role: 'worker', description: '实现代码与测试', providerId: 'provider-deepseek', modelId: 'deepseek-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
            { ...common, id: 'agent-reviewer', name: '审查智能体', role: 'reviewer', description: '独立审查与拒绝不合格变更', providerId: 'provider-openai', modelId: 'gpt-default', lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置默认 Agent' }], message: '内置 Agent 已通过基线校验' } },
            { ...common, id: 'agent-integrator', name: '集成智能体', role: 'integrator', description: '独立执行合并、集成测试与交付确认', providerId: 'provider-deepseek', modelId: 'deepseek-default', permissions: ['project.read', 'file.read', 'file.write', 'git', 'terminal', 'task.integrate'], lifecycle: 'ENABLED', test: { passed: true, testedAt: at, checks: [{ name: '内置模板', passed: true, detail: '内置集成 Agent' }], message: '内置 Agent 已通过基线校验' } },
        ];
    }
    load() {
        try {
            if (!node_fs_1.default.existsSync(this.file))
                return this.defaults();
            const parsed = JSON.parse(node_fs_1.default.readFileSync(this.file, 'utf8'));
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
            };
        }
        catch {
            return this.defaults();
        }
    }
    save() {
        node_fs_1.default.mkdirSync(this.dataDir, { recursive: true });
        this.data.updatedAt = now();
        const temp = `${this.file}.${process.pid}.tmp`;
        node_fs_1.default.writeFileSync(temp, JSON.stringify(this.data, null, 2), { mode: 0o600 });
        node_fs_1.default.renameSync(temp, this.file);
    }
    sanitize(provider) {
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
    listTeams() { return this.data.teams.map((team) => ({ ...team, members: team.members.map((member) => ({ ...member })) })); }
    getTeam(teamId) {
        return this.data.teams.find((team) => team.id === teamId);
    }
    getDefaultTeam() {
        return this.getTeam(this.data.defaultTeamId) || this.data.teams[0];
    }
    createTeam(input) {
        const name = String(input.name || '').trim();
        if (!name)
            throw new Error('团队名称必填');
        if (name.length > 80)
            throw new Error('团队名称最多 80 字');
        if (this.data.teams.some((team) => team.name === name))
            throw new Error('团队名称已存在');
        const at = now();
        const members = this.normalizeTeamMembers(input.members || []);
        const team = { id: id('team'), name, description: String(input.description || '').trim().slice(0, 500), members,
            assignments: input.assignments || this.buildRoleAssignments(members), createdAt: at, updatedAt: at };
        this.data.teams.push(team);
        if (!this.data.defaultTeamId)
            this.data.defaultTeamId = team.id;
        this.save();
        return team;
    }
    updateTeam(teamId, patch) {
        const team = this.data.teams.find((item) => item.id === teamId);
        if (!team)
            throw new Error('团队不存在');
        if (patch.name !== undefined) {
            const name = String(patch.name).trim();
            if (!name || name.length > 80)
                throw new Error('团队名称必填且最多 80 字');
            if (this.data.teams.some((item) => item.id !== teamId && item.name === name))
                throw new Error('团队名称已存在');
            team.name = name;
        }
        if (patch.description !== undefined)
            team.description = String(patch.description).trim().slice(0, 500);
        if (patch.members !== undefined) {
            team.members = this.normalizeTeamMembers(patch.members);
            team.assignments = this.buildRoleAssignments(team.members);
        }
        if (patch.assignments !== undefined)
            team.assignments = patch.assignments;
        if (patch.makeDefault)
            this.data.defaultTeamId = team.id;
        team.updatedAt = now();
        this.save();
        return team;
    }
    deleteTeam(teamId) {
        if (teamId === this.data.defaultTeamId)
            throw new Error('默认团队不能删除');
        if (this.data.teams.length <= 1)
            throw new Error('至少保留一个团队');
        this.data.teams = this.data.teams.filter((team) => team.id !== teamId);
        this.save();
    }
    normalizeTeamMembers(members) {
        const seen = new Set();
        const normalized = [];
        for (const input of members) {
            const agentId = String(input?.agentId || '').trim();
            if (!agentId || seen.has(agentId))
                continue;
            const agent = this.data.agents.find((item) => item.id === agentId);
            if (!agent)
                throw new Error(`团队包含不存在的 Agent: ${agentId}`);
            seen.add(agentId);
            normalized.push({
                agentId,
                projectRole: String(input.projectRole || agent.role || 'worker'),
                isLead: Boolean(input.isLead),
                enabled: input.enabled !== false,
                priority: Number.isFinite(input.priority) ? Number(input.priority) : 50,
            });
        }
        if (!normalized.length)
            throw new Error('团队至少需要一个 Agent');
        if (!normalized.some((member) => member.isLead))
            normalized[0].isLead = true;
        return normalized;
    }
    createProvider(input, apiKey) {
        if (!input.name?.trim())
            throw new Error('Provider 名称必填');
        if (!['deepseek', 'openai', 'qwen', 'claude', 'doubao', 'custom', 'codex', 'scripted'].includes(input.kind))
            throw new Error('不支持的 Provider 类型');
        if (this.data.providers.some((p) => p.name === input.name.trim()))
            throw new Error('Provider 名称已存在');
        const at = now();
        const provider = { id: id('provider'), kind: input.kind, name: input.name.trim(), baseUrl: input.baseUrl, enabled: input.enabled !== false, models: input.models || this.defaultModels(input.kind, id('provider'), at), createdAt: at, updatedAt: at };
        if (apiKey && provider.kind !== 'codex' && provider.kind !== 'scripted') {
            provider.apiKeyCipher = protectSecret(apiKey);
            provider.keyHint = `••••${apiKey.slice(-4)}`;
        }
        this.data.providers.push(provider);
        this.save();
        return this.sanitize(provider);
    }
    updateProvider(providerId, patch, apiKey) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        const cipher = apiKey && provider.kind !== 'codex' && provider.kind !== 'scripted' ? protectSecret(apiKey) : undefined;
        const allowed = ['name', 'baseUrl', 'enabled', 'models'];
        for (const key of allowed)
            if (patch[key] !== undefined)
                provider[key] = patch[key];
        if (apiKey && cipher) {
            provider.apiKeyCipher = cipher;
            provider.keyHint = `••••${apiKey.slice(-4)}`;
        }
        if (apiKey || patch.models !== undefined)
            provider.verification = undefined;
        provider.updatedAt = now();
        this.save();
        return this.sanitize(provider);
    }
    deleteProvider(providerId) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        if (this.data.agents.some((agent) => agent.providerId === providerId && agent.lifecycle === 'ENABLED'))
            throw new Error('仍有启用中的 Agent 使用此 Provider');
        this.data.providers = this.data.providers.filter((p) => p.id !== providerId);
        this.save();
    }
    addModel(providerId, input) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        if (!input.modelId?.trim())
            throw new Error('Model ID 必填');
        const model = { id: id('model'), name: input.name?.trim() || input.modelId, modelId: input.modelId.trim(), roles: input.roles?.length ? input.roles : roles, enabled: input.enabled !== false, default: Boolean(input.default), contextLimit: Number(input.contextLimit || 64000), ...(input.strengths?.length ? { strengths: input.strengths.map(String).slice(0, 20) } : {}) };
        const usableDefault = provider.models.some((item) => item.default && item.modelId !== String(provider.kind));
        if (!usableDefault) {
            provider.models.forEach((item) => { item.default = false; });
            model.default = true;
        }
        if (model.default)
            provider.models.forEach((item) => { item.default = false; });
        else if (!provider.models.some((item) => item.default))
            model.default = true;
        provider.models.push(model);
        provider.updatedAt = now();
        this.save();
        return model;
    }
    updateModel(providerId, modelId, patch) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        const model = provider?.models.find((m) => m.id === modelId);
        if (!model)
            throw new Error('Model 不存在');
        if (patch.default)
            provider.models.forEach((item) => { item.default = false; });
        Object.assign(model, patch, { default: patch.default ?? model.default });
        const connectionFields = ['modelId', 'name', 'enabled', 'default', 'roles', 'contextLimit'];
        if (Object.keys(patch).some((key) => connectionFields.includes(key)))
            provider.verification = undefined;
        provider.updatedAt = now();
        this.save();
        return model;
    }
    deleteModel(providerId, modelId) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        if (provider.models.length <= 1)
            throw new Error('每个 Provider 至少保留一个 Model');
        provider.models = provider.models.filter((m) => m.id !== modelId);
        if (!provider.models.some((m) => m.default))
            provider.models[0].default = true;
        provider.verification = undefined;
        provider.updatedAt = now();
        this.save();
    }
    /**
     * Resolve the DPAPI-protected credential for a real backend probe.
     * This method is intentionally server-only; the API must never serialize apiKey.
     */
    providerSecret(providerId) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        if (provider.kind === 'codex' || provider.kind === 'scripted') {
            return { provider, storage: 'not_applicable' };
        }
        const cipher = provider.apiKeyCipher;
        if (!cipher)
            return { provider, storage: 'not_saved' };
        try {
            const persisted = JSON.parse(node_fs_1.default.readFileSync(this.file, 'utf8'));
            const stored = persisted.providers.find((item) => item.id === providerId)?.apiKeyCipher;
            if (stored !== cipher)
                return { provider, storage: 'unreadable' };
            return { provider, apiKey: unprotectSecret(stored), storage: 'readable' };
        }
        catch {
            return { provider, storage: 'unreadable' };
        }
    }
    recordProviderVerification(providerId, verification) {
        const provider = this.data.providers.find((p) => p.id === providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        provider.verification = verification;
        provider.updatedAt = now();
        this.save();
        return this.sanitize(provider);
    }
    testProvider(providerId) {
        const resolved = this.providerSecret(providerId);
        const check = (storage) => ({ providerId, storage, testedAt: now(), paidCall: false });
        if (resolved.storage === 'not_applicable')
            return check('not_applicable');
        return check(resolved.storage);
    }
    createAgent(input) {
        const agent = this.validateAgentInput(input, true);
        this.data.agents.push(agent);
        this.save();
        return agent;
    }
    updateAgent(agentId, patch) {
        const current = this.data.agents.find((agent) => agent.id === agentId);
        if (!current)
            throw new Error('Agent 不存在');
        if (patch.lifecycle && patch.lifecycle !== current.lifecycle)
            throw new Error('生命周期请使用 test/enable/disable 接口');
        const merged = this.validateAgentInput({ ...current, ...patch, id: current.id, lifecycle: current.lifecycle, version: current.version + 1 }, false);
        Object.assign(current, merged, { createdAt: current.createdAt, updatedAt: now() });
        this.save();
        return current;
    }
    cloneAgent(agentId) {
        const current = this.data.agents.find((agent) => agent.id === agentId);
        if (!current)
            throw new Error('Agent 不存在');
        const copy = { ...current, id: id('agent'), name: `${current.name} 副本`, lifecycle: 'DRAFT', test: undefined, version: 1, createdAt: now(), updatedAt: now() };
        this.data.agents.push(copy);
        this.save();
        return copy;
    }
    deleteAgent(agentId) {
        const agent = this.data.agents.find((a) => a.id === agentId);
        if (!agent)
            throw new Error('Agent 不存在');
        if (agent.lifecycle === 'ENABLED')
            throw new Error('请先停用 Agent');
        this.data.agents = this.data.agents.filter((a) => a.id !== agentId);
        this.save();
    }
    testAgent(agentId) {
        const agent = this.data.agents.find((a) => a.id === agentId);
        if (!agent)
            throw new Error('Agent 不存在');
        agent.lifecycle = 'VALIDATING';
        agent.updatedAt = now();
        this.save();
        const checks = [];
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
        agent.lifecycle = passed ? 'READY' : 'DRAFT';
        agent.updatedAt = now();
        this.save();
        return agent;
    }
    enableAgent(agentId) {
        const agent = this.data.agents.find((a) => a.id === agentId);
        if (!agent)
            throw new Error('Agent 不存在');
        if (agent.lifecycle !== 'READY' && agent.lifecycle !== 'DISABLED')
            throw new Error('Agent 必须先通过测试并处于 READY');
        if (!agent.test?.passed)
            throw new Error('未通过测试的 Agent 不能启用');
        const provider = this.data.providers.find((p) => p.id === agent.providerId && p.enabled);
        const model = provider?.models.find((m) => m.id === agent.modelId && m.enabled);
        if (!provider || !model)
            throw new Error('Provider 或 Model 不可用，不能启用');
        agent.lifecycle = 'ENABLED';
        agent.updatedAt = now();
        this.save();
        return agent;
    }
    disableAgent(agentId) {
        const agent = this.data.agents.find((a) => a.id === agentId);
        if (!agent)
            throw new Error('Agent 不存在');
        agent.lifecycle = 'DISABLED';
        agent.updatedAt = now();
        this.save();
        return agent;
    }
    updateSettings(patch) {
        const allowed = ['theme', 'language', 'defaultProjectDir', 'defaultMode', 'manualAgentId', 'launchAtStartup', 'logDir', 'onboarding', 'publicSkills', 'research', 'executorPreference'];
        for (const key of allowed)
            if (patch[key] !== undefined)
                this.data[key] = key === 'publicSkills' ? this.normalizePublicSkills(patch[key])
                    : key === 'research' ? this.normalizeResearch(patch[key]) : patch[key];
        this.save();
        return this.settings();
    }
    normalizeResearch(input) {
        const source = input && typeof input === 'object' ? input : {};
        return {
            enabled: source.enabled !== false,
            provider: 'bing',
            maxResults: Math.max(1, Math.min(8, Number(source.maxResults || 5))),
            fetchPages: Math.max(0, Math.min(5, Number(source.fetchPages ?? 3))),
            updatedAt: new Date().toISOString(),
        };
    }
    normalizePublicSkills(input) {
        if (!Array.isArray(input))
            return [];
        const seen = new Set();
        return input.slice(0, 50).map((item, index) => {
            const name = String(item?.name || '').trim().slice(0, 80);
            const content = String(item?.content || '').trim().slice(0, 12000);
            if (!name || !content)
                return null;
            let id = String(item?.id || '').trim() || `skill_${Date.now()}_${index}`;
            if (seen.has(id))
                id = `${id}_${index}`;
            seen.add(id);
            return {
                id,
                name,
                category: String(item?.category || '通用').trim().slice(0, 20) || '通用',
                description: String(item?.description || '').trim().slice(0, 300),
                content,
                enabled: item?.enabled !== false,
                createdAt: String(item?.createdAt || new Date().toISOString()),
                updatedAt: new Date().toISOString(),
            };
        }).filter(Boolean);
    }
    publicSkillsPrompt() {
        const skills = (this.data.publicSkills || []).filter((skill) => skill.enabled !== false && skill.name && skill.content);
        if (!skills.length)
            return '';
        return `【公共技能（所有 Agent 默认继承，只读，不可修改）】\n${skills.map((skill, index) => `${index + 1}. ${skill.name}${skill.description ? `：${skill.description}` : ''}\n${skill.content}`).join('\n\n')}`;
    }
    projectRecoveryPrompt() {
        const skill = (this.data.publicSkills || []).find(item => item.id === 'skill_project_recovery_workflow' && item.enabled !== false);
        return skill?.content ? '【' + skill.name + '】\n' + skill.content : '';
    }
    automationSkillPrompt(topic, capacity = 2400) {
        const topics = [
            ['controls', /PLC|DDC|传感|变频|控制柜|PID|仪表|I\/O/i],
            ['modbus', /485|modbus|串口|寄存器/i],
            ['networks', /KNX|BACnet|DALI|OPC\s*UA|MQTT|PROFINET|EtherCAT/i],
            ['weak', /弱电|布线|门禁|监控|PoE|广播/i],
            ['matter', /Matter|Thread|智能家居/i],
            ['zigbee', /Zigbee|涂鸦|Tuya|小米|米家|MIoT|Home Assistant/i],
            ['factory', /工厂|产线|MES|OEE|智能制造|OT\b/i],
            ['ahu', /空调机组|新风|AHU|FAU|DOAS|VAV|FCU|VRF/i],
            ['vent', /通风|排风|补风|防排烟|洁净房|风机/i],
            ['chiller', /冷机|冷站|热站|热泵|锅炉|冷冻水|水泵|板换/i],
            ['tower', /冷却塔|冷却水塔|湿球|冷却水|冷凝水/i],
            ['air', /空压|压缩空气|露点|干燥机/i],
            ['utilities', /给排水|污水|真空|蒸汽|配电|水处理|热回收/i],
            ['hmi', /SCADA|HMI|X2View|组态|告警|报警|点表|楼控|EMS/i],
        ];
        const matched = topics.filter(([, pattern]) => pattern.test(topic)).map(([key]) => key);
        if (!matched.length && !/自动化控制|楼宇自控|控制逻辑|设备联动/.test(topic)) return '';
        const skills = (this.data.publicSkills || []).filter((item) => item.enabled !== false);
        let context = '【相关自动化公共技能】';
        for (const key of [...matched, 'workflow']) {
            const skill = skills.find((item) => item.id === 'skill_automation_' + key);
            if (!skill) continue;
            const entry = '\n' + skill.name + '\n' + skill.content;
            if (context.length + entry.length <= capacity) context += entry;
        }
        return context.includes('\n') ? context : '';
    }
    executorPreference() {
        const value = String(this.data.executorPreference || 'deepseek');
        return ['deepseek', 'codex', 'auto'].includes(value) ? value : 'deepseek';
    }
    eligibleAgents(role) {
        return this.data.agents.filter((agent) => agent.lifecycle === 'ENABLED' && agent.test?.passed && agent.autoJoin &&
            (!role || agent.role === role) &&
            this.data.providers.some((p) => p.id === agent.providerId && p.enabled && p.models.some((m) => m.id === agent.modelId && m.enabled)));
    }
    selectAgent(role) {
        return this.eligibleAgents(role)[0];
    }
    selectAgentExecution(role, preferredId) {
        const agent = (preferredId ? this.eligibleAgents().find((item) => item.id === preferredId) : undefined) || this.selectAgent(role);
        if (!agent)
            return undefined;
        const provider = this.data.providers.find((item) => item.id === agent.providerId && item.enabled);
        const model = provider?.models.find((item) => item.id === agent.modelId && item.enabled);
        if (!provider || !model)
            return undefined;
        return { name: agent.name, provider: provider.kind, providerId: provider.id, model: model.modelId, agentId: agent.id, permissions: [...agent.permissions], lifecycle: agent.lifecycle };
    }
    validateAgentInput(input, creating) {
        const name = String(input.name || '').trim();
        if (!name)
            throw new Error('Agent 名称必填');
        const role = String(input.role || 'worker');
        if (!roles.includes(role))
            throw new Error('Agent 角色无效');
        const permissions = (input.permissions || []);
        if (!permissions.length)
            throw new Error('至少配置一个权限');
        if (permissions.some((permission) => !permissionSet.has(permission)))
            throw new Error('存在未知权限');
        if (permissions.includes('file.write') && !permissions.includes('file.read'))
            throw new Error('文件修改权限必须同时具备文件读取权限');
        if (permissions.includes('terminal') && !permissions.includes('file.read'))
            throw new Error('终端权限必须同时具备文件读取权限');
        if (permissions.includes('network') && !permissions.includes('project.read'))
            throw new Error('外网权限必须同时具备项目读取权限');
        if (this.data.agents.some((agent) => agent.name === name && agent.id !== input.id))
            throw new Error('Agent 名称已存在');
        const provider = this.data.providers.find((p) => p.id === input.providerId);
        if (!provider)
            throw new Error('Provider 不存在');
        const model = provider.models.find((m) => m.id === input.modelId);
        if (!model)
            throw new Error('Model 不存在');
        const at = now();
        return {
            id: creating ? (String(input.id || '').trim() || id('agent')) : String(input.id),
            name, role, description: String(input.description || ''), providerId: provider.id, modelId: model.id,
            avatar: String(input.avatar || '').slice(0, 200), bio: String(input.bio || '').slice(0, 500),
            capabilities: Array.isArray(input.capabilities) ? input.capabilities.map(String) : [],
            permissions, tools: Array.isArray(input.tools) ? input.tools.map(String) : [],
            systemPrompt: String(input.systemPrompt || ''), inputFormat: String(input.inputFormat || 'text'), outputFormat: String(input.outputFormat || 'text'),
            budgetUsd: Number(input.budgetUsd ?? 2), timeoutMs: Number(input.timeoutMs ?? 120_000), concurrency: Number(input.concurrency ?? 1),
            autoJoin: input.autoJoin !== false, lifecycle: creating ? 'DRAFT' : (input.lifecycle || 'DRAFT'), version: Number(input.version || 1),
            test: input.test, createdAt: input.createdAt || at, updatedAt: at,
        };
    }
}
exports.SettingsCenter = SettingsCenter;
