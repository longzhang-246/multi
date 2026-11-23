import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { StateStore } from './core/store';
import { Task } from './core/types';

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
  const size = Math.max(1, Math.min(50, Math.floor(Number(query.get('size')) || 12)));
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
    .map(({ id, title, status, updatedAt, projectId }) => ({ id, title, status, updatedAt, projectId, projectName: names.get(projectId), pendingApproval: pending.has(id) }));
}

export function projectRows(store: StateStore, query: URLSearchParams) {
  const latest = new Map<string, Task>();
  const activity = new Map<string, string>();
  for (const task of store.state.tasks) {
    if ((activity.get(task.projectId) || '') <= task.updatedAt) activity.set(task.projectId, task.updatedAt);
    if ((task.role === 'worker' || task.role === 'fixer') && (latest.get(task.projectId)?.updatedAt || '') <= task.updatedAt) latest.set(task.projectId, task);
  }
  return store.state.projects.filter((project) => matches(query, project.name, project.description))
    .map((project) => {
      const task = latest.get(project.id);
      const { id, name, description, archived } = project;
      return { id, name, description, archived, updatedAt: [project.updatedAt, activity.get(id) || ''].sort()[1],
        latestTask: task && { id: task.id, title: task.title, status: task.status } };
    })
    .sort((a, b) => (query.get('sort') === 'name' ? a.name.localeCompare(b.name, 'zh-CN') : b.updatedAt.localeCompare(a.updatedAt)) || a.id.localeCompare(b.id));
}

export function createManagedProject(store: StateStore, dataDir: string, name: string, description: string) {
  const managed = path.join(dataDir, 'managed-projects');
  fs.mkdirSync(managed, { recursive: true });
  const rootPath = fs.mkdtempSync(path.join(managed, 'project-'));
  const baseBranch = 'main';
  const git = (...args: string[]) => execFileSync('git', args, { cwd: rootPath, stdio: 'pipe', timeout: 15000 });
  try {
    git('init', '-b', baseBranch);
    git('config', 'user.name', 'Multi-AI Studio');
    git('config', 'user.email', 'studio@example.invalid');
    git('-c', 'core.hooksPath=NUL', 'commit', '--allow-empty', '-m', 'Initialize project');
  } catch {
    throw new Error('无法初始化项目目录，请检查 Git 是否可用。');
  }
  return store.createProject({ name, description, rootPath, baseBranch });
}
