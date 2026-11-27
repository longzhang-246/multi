"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.DynamicPlanner = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const node_crypto_1 = require("node:crypto");
const store_1 = require("./store");
function walkFiles(root, limit) {
    const files = [];
    const skip = new Set(['.git', 'node_modules', 'dist', 'runs', 'workspaces', 'data', '.cache']);
    const visit = (dir, prefix) => {
        if (files.length >= limit)
            return;
        let entries;
        try {
            entries = node_fs_1.default.readdirSync(dir, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (files.length >= limit)
                return;
            if (skip.has(entry.name))
                continue;
            const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
            if (entry.isDirectory())
                visit(node_path_1.default.join(dir, entry.name), relative);
            else
                files.push(relative);
        }
    };
    visit(root, '');
    return files;
}
function git(root, args) {
    try {
        return (0, node_child_process_1.execFileSync)('git', ['-C', root, ...args], {
            encoding: 'utf8',
            windowsHide: true,
            timeout: 5000,
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    }
    catch {
        return null;
    }
}
function pythonTestCommand(files) {
    const test = files.find(file => /^(?:tests?|__tests__)\/test[^/]*\.py$/i.test(file));
    if (!test) return undefined;
    const dir = test.split('/')[0];
    const launcher = process.platform === 'win32' && process.env.LOCALAPPDATA
        ? node_path_1.default.join(process.env.LOCALAPPDATA, 'Programs', 'Python', 'Launcher', 'py.exe') : '';
    let executable = 'python';
    if (launcher && node_fs_1.default.existsSync(launcher)) {
        try {
            const detected = (0, node_child_process_1.execFileSync)(launcher, ['-3','-c','import sys; print(sys.executable)'], {
                timeout: 3000, encoding: 'utf8', windowsHide: true, stdio: ['ignore','pipe','ignore'],
            }).trim();
            if (node_path_1.default.isAbsolute(detected) && node_fs_1.default.existsSync(detected)) executable = detected;
        } catch { /* execution will report a missing Python installation */ }
    }
    return { file: executable, args: ['-m', 'unittest', 'discover', '-s', dir],
        display: 'python -m unittest discover -s ' + dir, timeoutMs: 120000 };
}
exports.pythonTestCommand = pythonTestCommand;
class DynamicPlanner {
    options;
    constructor(options = {}) {
        this.options = options;
    }
    scan(rootPath) {
        const root = node_path_1.default.resolve(rootPath);
        const files = walkFiles(root, this.options.maxFiles ?? 800);
        const languages = [...new Set(files.map((file) => node_path_1.default.extname(file)).filter(Boolean))].sort();
        let packageScripts = {};
        try {
            const pkg = JSON.parse(node_fs_1.default.readFileSync(node_path_1.default.join(root, 'package.json'), 'utf8'));
            packageScripts = pkg.scripts || {};
        }
        catch {
            /* no package.json */
        }
        const testFiles = files.filter((file) => /(^|\/)(test|tests|__tests__)\//i.test(file) || /\.(test|spec)\.(js|cjs|mjs|ts)$/i.test(file));
        const nodeTests = testFiles.filter(file => /.(?:js|cjs|mjs)$/i.test(file));
        let testCommand;
        if (packageScripts.test) {
            testCommand = {
                file: process.platform === 'win32' ? 'npm.cmd' : 'npm',
                args: ['test'],
                display: 'npm test',
                timeoutMs: 120000,
            };
        }
        else if (nodeTests.length) {
            testCommand = {
                file: process.execPath,
                args: ['--test', ...nodeTests.slice(0, 30)],
                display: `node --test ${nodeTests.slice(0, 3).join(' ')}${nodeTests.length > 3 ? ' …' : ''}`,
                timeoutMs: 120000,
            };
        }
        testCommand ||= pythonTestCommand(testFiles);
        return {
            rootPath: root,
            branch: git(root, ['rev-parse', '--abbrev-ref', 'HEAD']) || 'unknown',
            files,
            languages,
            packageScripts,
            testCommand,
            hasTests: Boolean(testCommand && testFiles.length > 0),
        };
    }
    splitGoal(goal) {
        const items = goal
            .split(/\r?\n|[;；]+/)
            .map((line) => line.replace(/^\s*(?:[-*]|\d+[.)])\s*/, '').trim())
            .filter((line) => line.length >= 2);
        return items.length ? items : [goal.trim()].filter(Boolean);
    }
    chooseProvider() {
        const available = this.options.availableProviders || [];
        const selected = this.options.provider
            || available.find((provider) => provider === 'codex')
            || available.find((provider) => provider === 'deepseek')
            || 'scripted';
        return {
            provider: selected,
            aiBacked: selected !== 'scripted',
            note: selected === 'scripted'
                ? '未发现可用的真实 AI Provider；计划使用 scripted 仅验证调度，不是 AI 拆解。'
                : `使用 ${selected} 执行；调用前仍受预算/审批限制。`,
        };
    }
    plan(project, goal) {
        const scan = this.scan(project.rootPath);
        const provider = this.chooseProvider();
        const items = this.splitGoal(goal);
        const acceptance = scan.testCommand || {
            file: process.execPath,
            args: ['--test'],
            display: 'node --test（未发现测试）',
            timeoutMs: 120000,
        };
        const tasks = [];
        const pathPattern = /([A-Za-z0-9_.-]+(?:[\\/][A-Za-z0-9_.-]+)*\.(?:ts|tsx|js|cjs|mjs|py|md|json|css|html))/g;
        items.forEach((item, index) => {
            const claims = [...new Set([...item.matchAll(pathPattern)].map((match) => match[1].replace(/\\/g, '/')))]
                .filter((entry) => !entry.startsWith('/') && !entry.includes('..'));
            const fileClaims = claims.length ? claims : [`src/planned-${index + 1}.js`];
            const taskAcceptance = scan.testCommand || {
                file: process.execPath,
                args: ['-e', `const fs=require('node:fs');for(const f of ${JSON.stringify(fileClaims)}){if(!fs.existsSync(f))process.exit(1)}`],
                display: `node -e verify ${fileClaims.join(', ')}`,
                timeoutMs: 120000,
            };
            tasks.push({
                key: `work-${index + 1}`,
                title: item.length > 80 ? `${item.slice(0, 77)}…` : item,
                description: `${item}\n\n验收命令：${taskAcceptance.display}\n修改文件：${fileClaims.join(', ')}`,
                role: 'worker',
                provider: provider.provider,
                dependsOn: [],
                fileClaims,
                acceptance: { ...taskAcceptance, expectedFiles: fileClaims },
            });
        });
        const integration = {
            key: 'integration',
            title: '集成与验收',
            description: '合并各任务结果，运行完整测试；Review 与 Test 都通过后才允许集成。',
            role: 'integrator',
            provider: provider.provider,
            dependsOn: tasks.map((task) => task.key),
            fileClaims: [],
            acceptance: { ...acceptance },
        };
        tasks.push(integration);
        return {
            id: (0, store_1.newId)('plan'),
            projectId: project.id,
            goal,
            summary: `扫描 ${scan.files.length} 个文件，拆分为 ${tasks.length - 1} 个开发任务 + 1 个集成任务。`,
            assumptions: [
                '任务按用户目标的自然语言条目拆分；不把猜测当事实。',
                provider.note,
                scan.hasTests ? `发现测试命令：${scan.testCommand?.display}` : '未发现可执行测试，验收将显式标记为不足。',
            ],
            risks: [
                '文件声明由目标文本提取；未写文件路径时使用 planned-*.js 占位，需要人工确认。',
                '真实 AI 不可用时不会伪装成 AI 计划。',
            ],
            scan,
            tasks,
            createdAt: (0, store_1.nowIso)(),
            aiBacked: provider.aiBacked,
            maxRepairCycles: this.options.maxRepairCycles ?? 3,
        };
    }
    materialize(plan, store, orchestrationId) {
        const project = store.getProject(plan.projectId);
        if (!project)
            throw new Error(`项目不存在: ${plan.projectId}`);
        const ids = new Map();
        for (const draft of plan.tasks)
            ids.set(draft.key, (0, store_1.newId)('task'));
        const created = [];
        for (const draft of plan.tasks) {
            const id = ids.get(draft.key);
            const acceptance = {
                ...draft.acceptance,
                expectedFiles: draft.acceptance.expectedFiles || draft.fileClaims,
            };
            const base = {
                id,
                projectId: plan.projectId,
                orchestrationId,
                taskKey: `${plan.id}:${draft.key}`,
                inputHash: (0, node_crypto_1.createHash)('sha256')
                    .update(JSON.stringify({ title: draft.title, claims: draft.fileClaims, acceptance }))
                    .digest('hex'),
                title: draft.title,
                description: draft.description,
                role: draft.role,
                status: 'Pending',
                dependsOn: draft.dependsOn.map((key) => ids.get(key)).filter((value) => Boolean(value)),
                fileClaims: draft.fileClaims,
                acceptance,
                provider: draft.provider,
                providerId: draft.providerId,
                providerLocked: draft.providerLocked || Boolean(draft.agentProfileId),
                model: draft.model,
                agentProfileId: draft.agentProfileId,
                agentName: draft.agentName,
                agentPermissions: draft.agentPermissions,
                agentLifecycle: draft.agentLifecycle,
                payload: draft.payload,
                priority: draft.priority ?? (draft.role === 'integrator' ? 1 : 10),
                attempts: 0,
                maxAttempts: 2,
                repairCycles: 0,
                maxRepairCycles: plan.maxRepairCycles,
                timeoutMs: Number(draft.timeoutMs) > 0 ? Number(draft.timeoutMs) : (draft.provider === 'doubao' && plan.id?.startsWith('plan_') ? 240000 : 120000),
                createdAt: (0, store_1.nowIso)(),
                updatedAt: (0, store_1.nowIso)(),
            };
            created.push(store.createTask(base));
        }
        return created;
    }
    revise(plan, failedTaskKey, reason) {
        const failed = plan.tasks.find((task) => task.key === failedTaskKey);
        if (!failed)
            throw new Error(`计划任务不存在: ${failedTaskKey}`);
        const existing = plan.tasks.find((task) => task.repairOf === failedTaskKey);
        if (existing)
            return plan;
        const fixKey = `fix-${failedTaskKey}`;
        const fix = {
            key: fixKey,
            title: `修复：${failed.title}`,
            description: `修复失败任务 ${failedTaskKey}：${reason}\n修复后必须重新 Review + Test。`,
            role: 'fixer',
            provider: failed.provider,
            dependsOn: [failedTaskKey],
            fileClaims: failed.fileClaims,
            acceptance: { ...failed.acceptance },
            repairOf: failedTaskKey,
        };
        const integration = plan.tasks.find((task) => task.key === 'integration');
        if (integration && !integration.dependsOn.includes(fixKey))
            integration.dependsOn.push(fixKey);
        return {
            ...plan,
            tasks: [...plan.tasks, fix],
            summary: `${plan.summary} 新增修复任务 ${fixKey}。`,
            risks: [...plan.risks, `修复轮次：${reason}`],
        };
    }
}
exports.DynamicPlanner = DynamicPlanner;
