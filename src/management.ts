import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StateStore } from './core/store';
import { Task } from './core/types';
import { taskProgress } from './core/task-progress';

const groups: Record<string, Task['status'][]> = {
  active: ['Running', 'Retrying'],
  waiting: ['Pending', 'Ready', 'Review', 'Blocked'],
  completed: ['Completed'],
  failed: ['Failed', 'Cancelled'],
};

function matches(query: URLSearchParams, ...fields: Array<string | undefined>): boolean {
  const search = (query.get('q') || '').trim().toLocaleLowerCase();
  return fields.some((field) => (field || '').toLocaleLowerCase().includes(search));
}

export function pageRows<T>(rows: T[], query: URLSearchParams) {
  const size = Math.max(1, Math.min(500, Math.floor(Number(query.get('size')) || 12)));
  const pages = Math.max(1, Math.ceil(rows.length / size));
  const page = Math.max(1, Math.min(pages, Math.floor(Number(query.get('page')) || 1)));
  return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, pages };
}

export function taskRows(store: StateStore, query: URLSearchParams, pending = new Set<string>()) {
  const projectId = query.get('projectId') || undefined;
  const group = query.get('group') || '';
  const names = new Map(store.state.projects.map((project) => [project.id, project.name]));
  return store.listTasks(projectId)
    .filter((task) => (!group || (group === 'waiting' && pending.has(task.id)) ||
      (Object.hasOwn(groups, group) && groups[group].includes(task.status) && !(group === 'active' && pending.has(task.id)))) &&
      matches(query, task.title, task.description, names.get(task.projectId)))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.id.localeCompare(b.id))
    .map(({ id, title, status, updatedAt, projectId }) => ({ id, title, status, updatedAt, projectId, projectName: names.get(projectId), pendingApproval: pending.has(id),
      progress: taskProgress(store, id) }));
}

export function projectRows(store: StateStore, query: URLSearchParams) {
  const latest = new Map<string, Task>();
  const activity = new Map<string, string>();
  for (const task of store.state.tasks) {
    if ((activity.get(task.projectId) || '') <= task.updatedAt) activity.set(task.projectId, task.updatedAt);
    if ((task.role === 'worker' || task.role === 'fixer') && (latest.get(task.projectId)?.updatedAt || '') <= task.updatedAt) latest.set(task.projectId, task);
  }
  return store.state.projects.filter((project) => (query.get('includeArchived') === '1' || !project.archived) && matches(query, project.name, project.description))
    .map((project) => {
      const task = latest.get(project.id);
      const { id, name, description, archived } = project;
      return { id, name, description, archived, projectType: project.projectType, teamId: project.teamId,
        leadAgentId: project.leadAgentId, budgetUsd: project.budgetUsd, taskConcurrency: project.taskConcurrency,
        updatedAt: [project.updatedAt, activity.get(id) || ''].sort()[1],
        latestTask: task && { id: task.id, title: task.title, status: task.status } };
    })
    .sort((a, b) => (query.get('sort') === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt)) || a.id.localeCompare(b.id));
}

export interface ManagedProjectInput {
  name: string;
  description?: string;
  projectType?: string;
  rootPath?: string;
  baseBranch?: string;
  teamId?: string;
  leadAgentId?: string;
  budgetUsd?: number;
  initGit?: boolean;
}

function assertExistingGitRepo(rootPath: string): { root: string; branch: string } {
  try {
    const root = execFileSync('git', ['-C', rootPath, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    }).trim();
    const branch = execFileSync('git', ['-C', root, 'symbolic-ref', '--short', 'HEAD'], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    }).trim();
    return { root, branch };
  } catch {
    throw new Error('项目源码目录不是 Git 仓库；请勾选“自动初始化 Git 仓库”，或选择已有 Git 项目');
  }
}

/** Initialize Git in a selected folder without deleting or overwriting existing files. */
function initializeExistingGitRepo(rootPath: string): { root: string; branch: string } {
  const run = (...args: string[]) => execFileSync('git', args, {
    cwd: rootPath, stdio: ['ignore', 'pipe', 'pipe'], timeout: 30000, windowsHide: true,
  });
  try {
    if (!fs.existsSync(path.join(rootPath, '.git'))) run('init', '-b', 'main');
    run('config', 'user.name', 'Multi-AI Studio');
    run('config', 'user.email', 'studio@example.invalid');
    run('add', '-A');
    run('-c', 'core.hooksPath=NUL', 'commit', '--allow-empty', '-m', 'Initialize project from existing files');
    const root = execFileSync('git', ['-C', rootPath, 'rev-parse', '--show-toplevel'], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    }).trim();
    const branch = execFileSync('git', ['-C', root, 'symbolic-ref', '--short', 'HEAD'], {
      encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
    }).trim();
    return { root, branch };
  } catch (error) {
    throw new Error('无法在所选文件夹初始化 Git，请检查 Git 是否可用及目录权限：' + (error as Error).message);
  }
}

/** Create a project without ever overwriting an existing source directory. */
export function createProjectFromInput(store: StateStore, dataDir: string, input: ManagedProjectInput) {
  const name = input.name.trim();
  if (input.rootPath) {
    const requestedRoot = path.resolve(input.rootPath);
    if (!fs.existsSync(requestedRoot) || !fs.statSync(requestedRoot).isDirectory()) {
      if (!input.initGit) throw new Error('项目源码目录不存在；勾选“自动初始化 Git 仓库”可直接创建并初始化');
      fs.mkdirSync(requestedRoot, { recursive: true });
    }
    let repo: { root: string; branch: string };
    try {
      repo = assertExistingGitRepo(requestedRoot);
    } catch (error) {
      if (!input.initGit) throw error;
      repo = initializeExistingGitRepo(requestedRoot);
    }
    const baseBranch = input.baseBranch?.trim() || repo.branch || 'main';
    try {
      execFileSync('git', ['-C', repo.root, 'rev-parse', '--verify', baseBranch], {
        encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000,
      });
    } catch {
      throw new Error(`项目基础分支不存在: ${baseBranch}`);
    }
    return store.createProject({
      name, description: input.description || '', projectType: input.projectType,
      rootPath: repo.root, baseBranch, teamId: input.teamId, leadAgentId: input.leadAgentId,
      budgetUsd: input.budgetUsd,
    });
  }
  return createManagedProject(store, dataDir, name, input.description || '', input);
}

export function createManagedProject(
  store: StateStore,
  dataDir: string,
  name: string,
  description: string,
  options: Partial<ManagedProjectInput> = {},
) {
  const managed = path.join(dataDir, 'managed-projects');
  fs.mkdirSync(managed, { recursive: true });
  const rootPath = fs.mkdtempSync(path.join(managed, 'project-'));
  const baseBranch = 'main';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: rootPath, stdio: ['ignore', 'pipe', 'pipe'], timeout: 15000, windowsHide: true });
  try {
    git('init', '-b', baseBranch);
    git('config', 'user.name', 'Multi-AI Studio');
    git('config', 'user.email', 'studio@example.invalid');
    git('-c', 'core.hooksPath=NUL', 'commit', '--allow-empty', '-m', 'Initialize project');
  } catch {
    throw new Error('无法初始化项目目录，请检查 Git 是否可用。');
  }
  return store.createProject({
    name, description, projectType: options.projectType, rootPath, baseBranch,
    teamId: options.teamId, leadAgentId: options.leadAgentId, budgetUsd: options.budgetUsd,
  });
}
