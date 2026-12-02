import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';

export interface MigrationReport {
  batchId: string;
  dryRun: boolean;
  status: 'DRY_RUN' | 'MIGRATED' | 'FAILED';
  sourceHash: string;
  counts: Record<string, number>;
  issues: string[];
  backupPath?: string;
}

interface LegacyState {
  projects?: any[];
  agents?: any[];
  tasks?: any[];
  dependencies?: any[];
  [key: string]: any;
}

export class LegacyMigrator {
  constructor(private readonly db: Multi3Db, private readonly dbPath: string) {}

  inspect(statePath: string): { sourceHash: string; counts: Record<string, number>; state: LegacyState } {
    const raw = fs.readFileSync(statePath);
    const state = JSON.parse(raw.toString('utf8')) as LegacyState;
    return {
      sourceHash: sha256(raw),
      state,
      counts: { projects: state.projects?.length || 0, agents: state.agents?.length || 0, tasks: state.tasks?.length || 0, dependencies: state.dependencies?.length || 0 },
    };
  }

  dryRun(statePath: string): MigrationReport {
    const inspected = this.inspect(statePath);
    const batchId = crypto.randomUUID();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO migration_batches (id,source_path,source_hash,status,dry_run,counts_json,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(batchId, path.resolve(statePath), inspected.sourceHash, 'DRY_RUN', 1, JSON.stringify(inspected.counts), now(), now());
      for (const [type, rows] of [['project', inspected.state.projects || []], ['agent', inspected.state.agents || []], ['task', inspected.state.tasks || []]] as Array<[string, any[]]>) {
        for (const row of rows) {
          const hash = sha256(canonicalJson(row));
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,NULL)').run(batchId, type, String(row.id), hash);
        }
      }
    });
    return { batchId, dryRun: true, status: 'DRY_RUN', sourceHash: inspected.sourceHash, counts: inspected.counts, issues: [] };
  }

  migrate(statePath: string, backupPath?: string): MigrationReport {
    const inspected = this.inspect(statePath);
    const backup = backupPath || `${this.dbPath}.pre-migration-${Date.now()}.bak`;
    fs.copyFileSync(this.dbPath, backup);
    const batchId = crypto.randomUUID();
    const issues: string[] = [];
    try {
      transaction(this.db, () => {
        this.db.prepare('INSERT INTO migration_batches (id,source_path,source_hash,status,dry_run,counts_json,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?)')
          .run(batchId, path.resolve(statePath), inspected.sourceHash, 'MIGRATED', 0, JSON.stringify(inspected.counts), now(), now());
        for (const project of inspected.state.projects || []) {
          this.db.prepare('INSERT OR IGNORE INTO projects (id,name,root_path,created_at) VALUES (?,?,?,?)').run(project.id, project.name || project.id, project.rootPath || '', now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'project', project.id, sha256(canonicalJson(project)), project.id);
        }
        for (const agent of inspected.state.agents || []) {
          this.db.prepare('INSERT OR IGNORE INTO agents (id,name,role,exam_status,permissions_json) VALUES (?,?,?,?,?)').run(agent.id, agent.name || agent.id, agent.role === 'reviewer' ? 'reviewer' : 'developer', 'PENDING', JSON.stringify(['file.read']));
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'agent', agent.id, sha256(canonicalJson(agent)), agent.id);
        }
        const projectIds = new Set((inspected.state.projects || []).map(p => p.id));
        const tasks = inspected.state.tasks || [];
        const byProject = new Map<string, any[]>();
        for (const task of tasks) {
          const projectId = String(task.projectId || 'legacy-unscoped');
          if (!projectIds.has(projectId)) {
            this.db.prepare('INSERT OR IGNORE INTO projects (id,name,root_path,created_at) VALUES (?,?,?,?)').run(projectId, projectId, '', now());
            projectIds.add(projectId);
          }
          if (!byProject.has(projectId)) byProject.set(projectId, []);
          byProject.get(projectId)!.push(task);
        }
        for (const [projectId, projectTasks] of byProject) {
          const planId = `legacy-plan:${projectId}`;
          const versionId = `${planId}:v1`;
          this.db.prepare('INSERT OR IGNORE INTO plans (id,project_id,requirement_version_id,created_at) VALUES (?,?,?,?)').run(planId, projectId, this.ensureLegacyRequirement(projectId), now());
          const snapshot = { legacy: true, projectId, tasks: projectTasks.map(t => t.id), warning: 'LEGACY_UNVERIFIED' };
          this.db.prepare('INSERT OR IGNORE INTO plan_versions (id,plan_id,version,content_hash,snapshot_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
            .run(versionId, planId, 1, sha256(canonicalJson(snapshot)), canonicalJson(snapshot), 'DRAFT', now());
          for (const task of projectTasks) {
            const projectAgent = task.agentId || task.ownerAgentId || '';
            if (projectAgent && this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(projectAgent)) {
              this.db.prepare('INSERT OR IGNORE INTO project_agents (project_id,agent_id) VALUES (?,?)').run(projectId, projectAgent);
            }
            const owner = projectAgent || (this.db.prepare('SELECT id FROM agents LIMIT 1').get() as any)?.id;
            if (!owner) { issues.push(`NO_AGENT:${task.id}`); continue; }
            const taskId = `${versionId}:${task.id}`;
            const acceptance = JSON.stringify(task.acceptance ? [task.acceptance] : ['LEGACY_UNVERIFIED']);
            const artifacts = JSON.stringify(task.fileClaims || []);
            this.db.prepare('INSERT OR IGNORE INTO plan_tasks (id,plan_version_id,task_key,title,owner_agent_id,acceptance_json,output_artifacts_json,status) VALUES (?,?,?,?,?,?,?,?)')
              .run(taskId, versionId, task.taskKey || task.id, task.title || task.id, owner, acceptance, artifacts, 'PENDING');
            for (const file of task.fileClaims || []) {
              this.db.prepare('INSERT OR IGNORE INTO expected_artifacts (id,plan_version_id,path,required,min_size) VALUES (?,?,?,?,?)').run(`${versionId}:${file}`, versionId, file, 0, 1);
            }
            this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'task', task.id, sha256(canonicalJson(task)), taskId);
          }
        }
        for (const dep of inspected.state.dependencies || []) {
          const task = tasks.find(t => t.id === dep.taskId);
          const parent = tasks.find(t => t.id === dep.dependsOnId);
          if (!task || !parent || task.projectId !== parent.projectId) { issues.push(`SKIPPED_DEP:${dep.taskId}->${dep.dependsOnId}`); continue; }
          const versionId = `legacy-plan:${task.projectId}:v1`;
          this.db.prepare('INSERT OR IGNORE INTO task_dependencies (task_id,depends_on_task_id) VALUES (?,?)').run(`${versionId}:${task.id}`, `${versionId}:${parent.id}`);
        }
      });
      return { batchId, dryRun: false, status: 'MIGRATED', sourceHash: inspected.sourceHash, counts: inspected.counts, issues, backupPath: backup };
    } catch (error) {
      return { batchId, dryRun: false, status: 'FAILED', sourceHash: inspected.sourceHash, counts: inspected.counts, issues: [...issues, (error as Error).message], backupPath: backup };
    }
  }

  private ensureLegacyRequirement(projectId: string): string {
    const requirementId = `legacy-requirement:${projectId}`;
    const versionId = `${requirementId}:v1`;
    this.db.prepare('INSERT OR IGNORE INTO requirements (id,project_id,original_text,created_at) VALUES (?,?,?,?)').run(requirementId, projectId, 'LEGACY_UNVERIFIED original requirement unavailable', now());
    this.db.prepare('INSERT OR IGNORE INTO requirement_versions (id,requirement_id,version,content_hash,content_json,status,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(versionId, requirementId, 1, sha256('LEGACY_UNVERIFIED'), '{"legacy":true}', 'FROZEN', now());
    return versionId;
  }
}
