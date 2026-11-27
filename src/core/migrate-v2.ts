import fs from 'node:fs';
import path from 'node:path';
import { SettingsCenter } from './settings-center';
import { StateStore } from './store';
import { StoreData } from './types';

export interface MigrationReport {
  fromVersion: number;
  toVersion: number;
  backupDir: string;
  migratedAt: string;
  projects: number;
  tasks: number;
  usage: number;
  changedProjects: number;
  changedTasks: number;
  dryRun: boolean;
}

function stamp(): string {
  return new Date().toISOString().replace(/[:.]/g, '-');
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
}

function atomicWrite(file: string, value: unknown): void {
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function restoreFile(root: string, backup: string, name: string): void {
  const original = path.join(backup, name);
  const target = path.join(root, name);
  if (fs.existsSync(original)) fs.copyFileSync(original, target);
  else fs.rmSync(target, { force: true });
}

function validateStateEvents(root: string): void {
  const state = readJson<StoreData>(path.join(root, 'state.json'));
  if (state.version !== 2) throw new Error(`迁移后 state 版本不是 2: ${state.version}`);
  if (!Number.isSafeInteger(state.lastEventSeq) || state.lastEventSeq < 0) throw new Error('迁移后 lastEventSeq 非法');
  const eventsPath = path.join(root, 'events.jsonl');
  if (!fs.existsSync(eventsPath)) return;
  let maxSeq = 0;
  for (const line of fs.readFileSync(eventsPath, 'utf8').split('\n').filter(Boolean)) {
    let event: { seq?: unknown };
    try {
      event = JSON.parse(line) as { seq?: unknown };
    } catch {
      throw new Error('迁移后事件日志包含损坏行');
    }
    if (!Number.isSafeInteger(event.seq) || Number(event.seq) <= 0) throw new Error('迁移后事件 seq 非法');
    maxSeq = Math.max(maxSeq, Number(event.seq));
  }
  if (maxSeq > state.lastEventSeq) throw new Error(`迁移后事件日志超前于快照: ${maxSeq} > ${state.lastEventSeq}`);
}

/**
 * Migrate a copy or a user-approved data directory from state v1 to v2.
 * The caller is responsible for backing up / obtaining approval before running
 * this against real user data. Historical usage/tasks/runs are never rewritten.
 */
export function migrateStateV2(dataDir: string, options: { dryRun?: boolean } = {}): MigrationReport {
  const root = path.resolve(dataDir);
  if (!fs.existsSync(path.join(root, 'state.json'))) throw new Error('state.json 不存在');
  const lease = new StateStore(root, { writerLease: true });
  lease.load();
  try {
    return migrateStateV2Unlocked(root, options);
  } finally {
    lease.releaseWriterLease();
  }
}

function migrateStateV2Unlocked(dataDir: string, options: { dryRun?: boolean } = {}): MigrationReport {
  const root = path.resolve(dataDir);
  const statePath = path.join(root, 'state.json');
  if (!fs.existsSync(statePath)) throw new Error('state.json 不存在');
  const state = readJson<StoreData>(statePath);
  if (state.version === 2) {
    return { fromVersion: 2, toVersion: 2, backupDir: '', migratedAt: new Date().toISOString(), projects: state.projects.length,
      tasks: state.tasks.length, usage: state.usage.length, changedProjects: 0, changedTasks: 0, dryRun: Boolean(options.dryRun) };
  }
  if (state.version !== 1) throw new Error(`不支持的 state 版本: ${state.version}`);

  const backupPrefix = path.join(path.dirname(root), `${path.basename(root)}.v1-backup-${stamp()}-`);
  const backupDir = options.dryRun ? backupPrefix : fs.mkdtempSync(backupPrefix);
  if (!options.dryRun) {
    const ephemeral = new Set(['state.owner.json', 'state.lock', 'event.pending.json']);
    fs.cpSync(root, backupDir, {
      recursive: true,
      filter: (source) => !ephemeral.has(path.basename(source)),
    });
  }

  const settings = new SettingsCenter(root);
  const team = settings.getDefaultTeam();
  const providers = settings.listProviders();
  const providerForKind = new Map(providers.map((provider) => [provider.kind, provider.id]));
  let changedProjects = 0;
  let changedTasks = 0;
  const projects = state.projects.map((project) => {
    const next = { ...project };
    if (!next.teamId) { next.teamId = team.id; changedProjects += 1; }
    if (!next.leadAgentId) {
      const lead = team.members.find((member) => member.isLead)?.agentId;
      if (lead) { next.leadAgentId = lead; changedProjects += 1; }
    }
    return next;
  });
  const tasks = state.tasks.map((task) => {
    if (task.providerId) return task;
    const providerId = providerForKind.get(task.provider);
    if (!providerId) return task;
    changedTasks += 1;
    return { ...task, providerId };
  });
  const migrated: StoreData = { ...state, version: 2, projects, tasks };

  if (!options.dryRun) {
    const reportName = `migration-v2-${stamp()}.json`;
    try {
      settings.updateSettings({});
      atomicWrite(statePath, migrated);
      atomicWrite(path.join(root, reportName), {
        fromVersion: 1, toVersion: 2, backupDir, migratedAt: new Date().toISOString(),
        projects: projects.length, tasks: tasks.length, usage: state.usage.length, changedProjects, changedTasks,
      });
      validateStateEvents(root);
    } catch (error) {
      try {
        for (const name of ['state.json', 'settings.json', `settings.json.${process.pid}.tmp`, reportName]) {
          restoreFile(root, backupDir, name);
        }
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], `迁移失败且自动回滚未完成，备份：${backupDir}`);
      }
      throw error;
    }
  }
  return { fromVersion: 1, toVersion: 2, backupDir, migratedAt: new Date().toISOString(),
    projects: projects.length, tasks: tasks.length, usage: state.usage.length, changedProjects, changedTasks,
    dryRun: Boolean(options.dryRun) };
}

/** Restore a previously created migration backup over the data directory. */
export function rollbackStateV2(dataDir: string, backupDir: string): void {
  const root = path.resolve(dataDir);
  const lease = new StateStore(root, { writerLease: true });
  lease.load();
  try {
    rollbackStateV2Unlocked(root, backupDir);
  } finally {
    lease.releaseWriterLease();
  }
}

function rollbackStateV2Unlocked(dataDir: string, backupDir: string): void {
  const root = path.resolve(dataDir);
  const backup = path.resolve(backupDir);
  if (!fs.existsSync(backup)) throw new Error('迁移备份不存在');
  const state = readJson<StoreData>(path.join(backup, 'state.json'));
  if (state.version !== 1) throw new Error('备份不是 v1 state，拒绝回滚');
  const reports = fs.readdirSync(root, { withFileTypes: true }).filter((entry) => {
    if (!entry.isFile() || !/^migration-v2-.*\.json$/.test(entry.name)) return false;
    if (fs.existsSync(path.join(backup, entry.name))) return false;
    try {
      return readJson<MigrationReport>(path.join(root, entry.name)).backupDir === backup;
    } catch {
      return false;
    }
  });
  fs.cpSync(backup, root, { recursive: true, force: true });
  if (reports.length) {
    restoreFile(root, backup, 'settings.json');
    for (const report of reports) fs.rmSync(path.join(root, report.name));
  }
}
