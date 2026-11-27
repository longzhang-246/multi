"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.WorkspaceManager = exports.WorkspaceError = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const node_child_process_1 = require("node:child_process");
const store_1 = require("./store");
const security_1 = require("./security");
const source_protection_1 = require("./source-protection");
class WorkspaceError extends Error {
    constructor(message) {
        super(message);
        this.name = 'WorkspaceError';
    }
}
exports.WorkspaceError = WorkspaceError;
function git(projectRoot, args) {
    try {
        return (0, node_child_process_1.execFileSync)('git', ['-C', projectRoot, ...args], {
            encoding: 'utf8',
            windowsHide: true,
            stdio: ['ignore', 'pipe', 'pipe'],
            timeout: 30000,
        }).trim();
    }
    catch (error) {
        const err = error;
        const stderr = err.stderr ? String(err.stderr) : '';
        throw new WorkspaceError(`git ${args.join(' ')} 失败: ${stderr || err.message || 'unknown'}`);
    }
}
class WorkspaceManager {
    workspacesDir;
    constructor(workspacesDir) {
        this.workspacesDir = node_path_1.default.resolve(workspacesDir);
        node_fs_1.default.mkdirSync(this.workspacesDir, { recursive: true });
    }
    assertGitRepo(projectRoot) {
        const root = node_path_1.default.resolve(projectRoot);
        if (!node_fs_1.default.existsSync(root))
            throw new WorkspaceError(`项目目录不存在: ${root}`);
        git(root, ['rev-parse', '--show-toplevel']);
    }
    baseCommit(projectRoot, baseBranch) {
        return git(projectRoot, ['rev-parse', baseBranch]);
    }
    branchExists(projectRoot, branch) {
        try {
            git(projectRoot, ['rev-parse', '--verify', branch]);
            return true;
        }
        catch {
            return false;
        }
    }
    /**
     * 为一个任务创建独立 worktree。重复调用会复用已有的 active 工作区。
     */
    taskBranchName(task) {
        const key = String(task.taskKey || task.id)
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 48) || 'task';
        return `task/${key}-${task.id.slice(-6)}`;
    }
    createTaskWorktree(project, task) {
        (0, source_protection_1.assertSafeProjectRoot)(project.rootPath);
        this.assertGitRepo(project.rootPath);
        const taskWorkspaceDir = node_path_1.default.join(this.workspacesDir, project.id);
        node_fs_1.default.mkdirSync(taskWorkspaceDir, { recursive: true });
        const workspacePath = node_path_1.default.join(taskWorkspaceDir, task.id);
        const legacyBranch = `agent/${task.id}`;
        const branch = this.branchExists(project.rootPath, legacyBranch) ? legacyBranch : this.taskBranchName(task);
        const baseCommit = this.baseCommit(project.rootPath, project.baseBranch);
        const existing = this.readExistingWorkspace(project, task, workspacePath, branch, baseCommit);
        if (existing)
            return existing;
        if (node_fs_1.default.existsSync(workspacePath)) {
            // 目录存在但不是有效 worktree：保留现场，避免误删
            throw new WorkspaceError(`工作区目录已存在但不是有效 worktree: ${workspacePath}`);
        }
        const dirty = git(project.rootPath, ['status', '--porcelain']);
        if (dirty) {
            throw new WorkspaceError(`项目有未提交修改，已拒绝自动创建任务工作区；请先保护/提交用户修改:\n${dirty}`);
        }
        const args = this.branchExists(project.rootPath, branch)
            ? ['worktree', 'add', workspacePath, branch]
            : ['worktree', 'add', '-b', branch, workspacePath, project.baseBranch];
        git(project.rootPath, args);
        return {
            id: (0, store_1.newId)('ws'),
            projectId: project.id,
            taskId: task.id,
            path: workspacePath,
            branch,
            baseBranch: project.baseBranch,
            baseCommit,
            status: 'active',
            fileClaims: task.fileClaims.map(security_1.normalizeClaimPath),
            createdAt: (0, store_1.nowIso)(),
            updatedAt: (0, store_1.nowIso)(),
        };
    }
    readExistingWorkspace(project, task, workspacePath, branch, baseCommit) {
        if (!node_fs_1.default.existsSync(node_path_1.default.join(workspacePath, '.git')))
            return null;
        const head = git(workspacePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
        if (head !== branch) {
            throw new WorkspaceError(`已存在工作区分支不匹配: ${workspacePath} (${head} != ${branch})`);
        }
        return {
            id: (0, store_1.newId)('ws'),
            projectId: project.id,
            taskId: task.id,
            path: workspacePath,
            branch,
            baseBranch: project.baseBranch,
            baseCommit,
            status: 'active',
            fileClaims: task.fileClaims.map(security_1.normalizeClaimPath),
            createdAt: (0, store_1.nowIso)(),
            updatedAt: (0, store_1.nowIso)(),
        };
    }
    createIntegrationWorktree(project, integrationBranch = 'integration') {
        (0, source_protection_1.assertSafeProjectRoot)(project.rootPath);
        const workspacePath = node_path_1.default.join(this.workspacesDir, project.id, integrationBranch);
        if (node_fs_1.default.existsSync(workspacePath)) {
            throw new WorkspaceError(`集成工作区已存在: ${workspacePath}`);
        }
        const args = this.branchExists(project.rootPath, integrationBranch)
            ? ['worktree', 'add', workspacePath, integrationBranch]
            : ['worktree', 'add', '-b', integrationBranch, workspacePath, project.baseBranch];
        git(project.rootPath, args);
        return {
            id: (0, store_1.newId)('ws'),
            projectId: project.id,
            path: workspacePath,
            branch: integrationBranch,
            baseBranch: project.baseBranch,
            baseCommit: this.baseCommit(project.rootPath, project.baseBranch),
            status: 'active',
            fileClaims: [],
            createdAt: (0, store_1.nowIso)(),
            updatedAt: (0, store_1.nowIso)(),
        };
    }
    merge(workspace, branches) {
        if (!branches.length)
            return;
        const status = git(workspace.path, ['status', '--porcelain']);
        if (status)
            throw new WorkspaceError(`集成工作区不干净，拒绝合并:\n${status}`);
        git(workspace.path, ['merge', '--no-ff', ...branches, '-m', `merge: ${branches.join(', ')}`]);
    }
    mergeTaskDependencies(workspace, commits) {
        for (const commit of commits) {
            if (!/^[a-f0-9]{40}$/i.test(commit))
                throw new WorkspaceError('前置任务提交编号无效');
            if (git(workspace.path, ['status', '--porcelain']))
                throw new WorkspaceError('实施工作区存在未提交修改，无法接入前置任务成果');
            try {
                git(workspace.path, ['merge', '--no-edit', commit]);
            }
            catch (error) {
                try { git(workspace.path, ['merge', '--abort']); } catch { /* merge may not have started */ }
                throw new WorkspaceError('前置任务成果合并失败: ' + error.message);
            }
        }
        workspace.baseCommit = this.head(workspace.path);
    }
    changedFiles(workspacePath) {
        const output = (0, node_child_process_1.execFileSync)('git', ['status', '--porcelain', '-z', '-uall'], {
            cwd: workspacePath, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
        });
        const entries = output.split('\0');
        const files = [];
        for (let index = 0; index < entries.length && entries[index]; index++) {
            const status = entries[index].slice(0, 2);
            files.push(entries[index].slice(3));
            if (/[RC]/.test(status)) {
                files.push(entries[++index]);
            }
        }
        return files;
    }
    /** 已提交的改动（Review 在 AgentRuntime commit 之后运行）。 */
    changedFilesSince(workspacePath, baseCommit) {
        if (!baseCommit)
            return this.changedFiles(workspacePath);
        const output = git(workspacePath, ['diff', '--name-only', '-z', `${baseCommit}..HEAD`]);
        const committed = output.split('\0').filter(Boolean);
        const uncommitted = this.changedFiles(workspacePath);
        return [...new Set([...committed, ...uncommitted])];
    }
    diffSince(workspacePath, baseCommit) {
        if (!baseCommit)
            return '';
        return git(workspacePath, ['diff', `${baseCommit}..HEAD`]);
    }
    /** 未提交改动；用于接管前保存现场，不覆盖工作区。 */
    uncommittedDiff(workspacePath) {
        const unstaged = git(workspacePath, ['diff']);
        const staged = git(workspacePath, ['diff', '--cached']);
        return [unstaged, staged].filter(Boolean).join('\n');
    }
    commit(workspace, message) {
        git(workspace.path, ['add', '-A']);
        const status = git(workspace.path, ['status', '--porcelain']);
        if (status) {
            git(workspace.path, ['commit', '-m', message]);
        }
        return git(workspace.path, ['rev-parse', 'HEAD']);
    }
    head(workspacePath) {
        return git(workspacePath, ['rev-parse', 'HEAD']);
    }
    remove(workspace, projectRoot) {
        try {
            git(projectRoot, ['worktree', 'remove', '--force', workspace.path]);
        }
        catch {
            /* best effort */
        }
    }
    /** 写入被任务声明的文件；未声明/越界直接拒绝。 */
    writeClaimedFile(workspace, relativePath, content) {
        const normalized = (0, security_1.normalizeClaimPath)(relativePath);
        if (!workspace.fileClaims.includes(normalized)) {
            throw new WorkspaceError(`文件未在任务声明中: ${normalized}`);
        }
        const target = (0, security_1.resolveInside)(workspace.path, normalized);
        node_fs_1.default.mkdirSync(node_path_1.default.dirname(target), { recursive: true });
        node_fs_1.default.writeFileSync(target, content, 'utf8');
        return target;
    }
    readWorkspaceFile(workspace, relativePath) {
        const target = (0, security_1.resolveInside)(workspace.path, relativePath);
        return node_fs_1.default.readFileSync(target, 'utf8');
    }
    listWorkspaceFiles(workspace, relativeDir) {
        const dir = (0, security_1.resolveInside)(workspace.path, relativeDir);
        if (!node_fs_1.default.existsSync(dir))
            return [];
        const result = [];
        const walk = (current, prefix) => {
            for (const entry of node_fs_1.default.readdirSync(current, { withFileTypes: true })) {
                if (entry.name === '.git' || entry.name === 'node_modules')
                    continue;
                const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
                if (entry.isDirectory())
                    walk(node_path_1.default.join(current, entry.name), rel);
                else
                    result.push(rel);
            }
        };
        walk(dir, '');
        return result;
    }
}
exports.WorkspaceManager = WorkspaceManager;
