import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { newId, nowIso } from './store';
import { normalizeClaimPath, resolveInside } from './security';
import { assertSafeProjectRoot } from './source-protection';
import { assertLegacyWrite } from './legacy-write-guard';
import { Project, Task, Workspace } from './types';

export class WorkspaceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

function git(projectRoot: string, args: string[]): string {
  try {
    return execFileSync('git', ['-C', projectRoot, ...args], {
      encoding: 'utf8',
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30000,
    }).trim();
  } catch (error) {
    const err = error as { stderr?: Buffer | string; message?: string };
    const stderr = err.stderr ? String(err.stderr) : '';
    throw new WorkspaceError(`git ${args.join(' ')} 失败: ${stderr || err.message || 'unknown'}`);
  }
}

export class WorkspaceManager {
  readonly workspacesDir: string;

  constructor(workspacesDir: string, private readonly dataDir = path.join(path.dirname(workspacesDir),'data')) {
    this.workspacesDir = path.resolve(workspacesDir);
    fs.mkdirSync(this.workspacesDir, { recursive: true });
  }

  assertGitRepo(projectRoot: string): void {
    const root = path.resolve(projectRoot);
    if (!fs.existsSync(root)) throw new WorkspaceError(`项目目录不存在: ${root}`);
    git(root, ['rev-parse', '--show-toplevel']);
  }

  baseCommit(projectRoot: string, baseBranch: string): string {
    return git(projectRoot, ['rev-parse', baseBranch]);
  }

  branchExists(projectRoot: string, branch: string): boolean {
    try {
      git(projectRoot, ['rev-parse', '--verify', branch]);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * 为一个任务创建独立 worktree。重复调用会复用已有的 active 工作区。
   */
  private taskBranchName(task: Task): string {
    const key = String(task.taskKey || task.id)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'task';
    return `task/${key}-${task.id.slice(-6)}`;
  }

  createTaskWorktree(project: Project, task: Task): Workspace {
    assertLegacyWrite(this.dataDir,project.rootPath,project.id);
    assertSafeProjectRoot(project.rootPath);
    this.assertGitRepo(project.rootPath);
    const taskWorkspaceDir = path.join(this.workspacesDir, project.id);
    fs.mkdirSync(taskWorkspaceDir, { recursive: true });
    const workspacePath = path.join(taskWorkspaceDir, task.id);
    const legacyBranch = `agent/${task.id}`;
    const branch = this.branchExists(project.rootPath, legacyBranch) ? legacyBranch : this.taskBranchName(task);
    const baseCommit = this.baseCommit(project.rootPath, project.baseBranch);

    const existing = this.readExistingWorkspace(project, task, workspacePath, branch, baseCommit);
    if (existing) return existing;

    if (fs.existsSync(workspacePath)) {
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
      id: newId('ws'),
      projectId: project.id,
      taskId: task.id,
      path: workspacePath,
      branch,
      baseBranch: project.baseBranch,
      baseCommit,
      status: 'active',
      fileClaims: task.fileClaims.map(normalizeClaimPath),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  }

  private readExistingWorkspace(
    project: Project,
    task: Task,
    workspacePath: string,
    branch: string,
    baseCommit: string,
  ): Workspace | null {
    if (!fs.existsSync(path.join(workspacePath, '.git'))) return null;
    const head = git(workspacePath, ['rev-parse', '--abbrev-ref', 'HEAD']);
    if (head !== branch) {
      throw new WorkspaceError(`已存在工作区分支不匹配: ${workspacePath} (${head} != ${branch})`);
    }
    return {
      id: newId('ws'),
      projectId: project.id,
      taskId: task.id,
      path: workspacePath,
      branch,
      baseBranch: project.baseBranch,
      baseCommit,
      status: 'active',
      fileClaims: task.fileClaims.map(normalizeClaimPath),
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  }

  createIntegrationWorktree(project: Project, integrationBranch = 'integration'): Workspace {
    assertLegacyWrite(this.dataDir,project.rootPath,project.id);
    assertSafeProjectRoot(project.rootPath);
    const projectWorkspaces = path.join(this.workspacesDir, project.id);
    fs.mkdirSync(projectWorkspaces, { recursive: true });
    const workspacePath = resolveInside(projectWorkspaces, integrationBranch);
    if (fs.existsSync(workspacePath)) {
      throw new WorkspaceError(`集成工作区已存在: ${workspacePath}`);
    }
    const args = this.branchExists(project.rootPath, integrationBranch)
      ? ['worktree', 'add', workspacePath, integrationBranch]
      : ['worktree', 'add', '-b', integrationBranch, workspacePath, project.baseBranch];
    git(project.rootPath, args);
    return {
      id: newId('ws'),
      projectId: project.id,
      path: workspacePath,
      branch: integrationBranch,
      baseBranch: project.baseBranch,
      baseCommit: this.baseCommit(project.rootPath, project.baseBranch),
      status: 'active',
      fileClaims: [],
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
  }

  merge(workspace: Workspace, branches: string[]): void {
    assertLegacyWrite(this.dataDir,workspace.path,workspace.projectId);
    if (!branches.length) return;
    const status = git(workspace.path, ['status', '--porcelain']);
    if (status) throw new WorkspaceError(`集成工作区不干净，拒绝合并:\n${status}`);
    git(workspace.path, ['merge', '--no-ff', ...branches, '-m', `merge: ${branches.join(', ')}`]);
  }

  changedFiles(workspacePath: string): string[] {
    const output = execFileSync('git', ['status', '--porcelain', '-z', '-uall'], {
      cwd: workspacePath, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024,
    });
    const entries = output.split('\0');
    const files: string[] = [];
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
  changedFilesSince(workspacePath: string, baseCommit?: string): string[] {
    if (!baseCommit) return this.changedFiles(workspacePath);
    const output = git(workspacePath, ['diff', '--name-only', '-z', `${baseCommit}..HEAD`]);
    const committed = output.split('\0').filter(Boolean);
    const uncommitted = this.changedFiles(workspacePath);
    return [...new Set([...committed, ...uncommitted])];
  }

  diffSince(workspacePath: string, baseCommit?: string): string {
    if (!baseCommit) return '';
    return git(workspacePath, ['diff', `${baseCommit}..HEAD`]);
  }

  /** 未提交改动；用于接管前保存现场，不覆盖工作区。 */
  uncommittedDiff(workspacePath: string): string {
    const unstaged = git(workspacePath, ['diff']);
    const staged = git(workspacePath, ['diff', '--cached']);
    return [unstaged, staged].filter(Boolean).join('\n');
  }

  commit(workspace: Workspace, message: string): string {
    assertLegacyWrite(this.dataDir,workspace.path,workspace.projectId);
    git(workspace.path, ['add', '-A']);
    const status = git(workspace.path, ['status', '--porcelain']);
    if (status) {
      git(workspace.path, ['commit', '-m', message]);
    }
    return git(workspace.path, ['rev-parse', 'HEAD']);
  }

  isTrackedAtHead(workspacePath: string, file: string): boolean {
    return Boolean(git(workspacePath, ['--literal-pathspecs', 'ls-tree', 'HEAD', '--', file]));
  }

  head(workspacePath: string): string {
    return git(workspacePath, ['rev-parse', 'HEAD']);
  }

  remove(workspace: Workspace, projectRoot: string): void {
    assertLegacyWrite(this.dataDir,projectRoot,workspace.projectId);
    assertLegacyWrite(this.dataDir,workspace.path,workspace.projectId);
    try {
      git(projectRoot, ['worktree', 'remove', '--force', workspace.path]);
    } catch {
      /* best effort */
    }
  }

  /** 写入被任务声明的文件；未声明/越界直接拒绝。 */
  writeClaimedFile(workspace: Workspace, relativePath: string, content: string): string {
    assertLegacyWrite(this.dataDir,workspace.path,workspace.projectId);
    const normalized = normalizeClaimPath(relativePath);
    if (!workspace.fileClaims.includes(normalized)) {
      throw new WorkspaceError(`文件未在任务声明中: ${normalized}`);
    }
    const target = resolveInside(workspace.path, normalized);
    assertLegacyWrite(this.dataDir,target,workspace.projectId);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content, 'utf8');
    return target;
  }

  readWorkspaceFile(workspace: Workspace, relativePath: string): string {
    const target = resolveInside(workspace.path, relativePath);
    return fs.readFileSync(target, 'utf8');
  }

  listWorkspaceFiles(workspace: Workspace, relativeDir: string): string[] {
    const dir = resolveInside(workspace.path, relativeDir);
    if (!fs.existsSync(dir)) return [];
    const result: string[] = [];
    const walk = (current: string, prefix: string) => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === 'node_modules') continue;
        const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
        if (entry.isDirectory()) walk(path.join(current, entry.name), rel);
        else result.push(rel);
      }
    };
    walk(dir, '');
    return result;
  }
}
