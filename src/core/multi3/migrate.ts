import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';
const Database = require('better-sqlite3');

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
      counts: { projects: state.projects?.length || 0, agents: state.agents?.length || 0, tasks: state.tasks?.length || 0, dependencies: state.dependencies?.length || 0, runs: state.runs?.length || 0, testResults: state.testResults?.length || 0, reviews: state.reviews?.length || 0, messages: state.messages?.length || 0, usage: state.usage?.length || 0, events: state.events?.length || 0 },
    };
  }

  dryRun(statePath: string): MigrationReport {
    const inspected = this.inspect(statePath);
    const batchId = crypto.randomUUID();
    transaction(this.db, () => {
      this.db.prepare('INSERT INTO migration_batches (id,source_path,source_hash,status,dry_run,counts_json,started_at,finished_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(batchId, path.resolve(statePath), inspected.sourceHash, 'DRY_RUN', 1, JSON.stringify(inspected.counts), now(), now());
      for (const [type, rows] of [['project', inspected.state.projects || []], ['agent', inspected.state.agents || []], ['task', inspected.state.tasks || []], ['run', inspected.state.runs || []], ['testResult', inspected.state.testResults || []], ['review', inspected.state.reviews || []], ['message', inspected.state.messages || []], ['usage', inspected.state.usage || []], ['event', inspected.state.events || []]] as Array<[string, any[]]>) {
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
    const existing = this.db.prepare("SELECT id FROM migration_batches WHERE source_hash=? AND status='MIGRATED' LIMIT 1").get(inspected.sourceHash) as any;
    if (existing) return { batchId: existing.id, dryRun: false, status: 'MIGRATED', sourceHash: inspected.sourceHash, counts: inspected.counts, issues: ['DUPLICATE_SOURCE_ALREADY_MIGRATED'] };
    const backup = backupPath || `${this.dbPath}.pre-migration-${Date.now()}.bak`;
    if (fs.existsSync(backup)) throw new Error('MIGRATION_BACKUP_EXISTS');
    this.db.prepare('VACUUM INTO ?').run(backup);
    const backupDb = new Database(backup, { readonly: true });
    try {
      const integrity = backupDb.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') throw new Error(`MIGRATION_BACKUP_INTEGRITY:${integrity}`);
    } finally { backupDb.close(); }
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
        const taskIdMap = new Map<string, string>();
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
            taskIdMap.set(task.id, taskId);
            for (const file of task.fileClaims || []) {
              this.db.prepare('INSERT OR IGNORE INTO expected_artifacts (id,plan_version_id,path,required,min_size) VALUES (?,?,?,?,?)').run(`${versionId}:${file}`, versionId, file, 0, 1);
            }
            this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'task', task.id, sha256(canonicalJson(task)), taskId);
          }
        }

        const runIdMap = new Map<string, string>();
        for (const run of inspected.state.runs || []) {
          const mappedTask = taskIdMap.get(run.taskId);
          if (!mappedTask) { issues.push(`SKIPPED_RUN:${run.id}`); continue; }
          const agent = run.agentId && this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(run.agentId) ? run.agentId : (this.db.prepare('SELECT owner_agent_id AS id FROM plan_tasks WHERE id=?').get(mappedTask) as any)?.id;
          if (!agent) { issues.push(`SKIPPED_RUN_NO_AGENT:${run.id}`); continue; }
          const runId = `legacy-run:${run.id}`;
          const status = run.status === 'completed' ? 'COMPLETED' : run.status === 'running' ? 'RUNNING' : run.status === 'failed' ? 'FAILED' : 'FAILED';
          const started = run.startedAt ? Date.parse(run.startedAt) : now();
          const ended = run.endedAt ? Date.parse(run.endedAt) : null;
          this.db.prepare('INSERT OR IGNORE INTO task_runs (id,task_id,attempt,status,developer_agent_id,fencing_token,idempotency_key,started_at,ended_at) VALUES (?,?,?,?,?,?,?,?,?)')
            .run(runId, mappedTask, 1, status, agent, 1, `legacy:${run.id}`, Number.isFinite(started) ? started : now(), ended && Number.isFinite(ended) ? ended : null);
          runIdMap.set(run.id, runId);
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'run', run.id, sha256(canonicalJson(run)), runId);
        }
        for (const test of inspected.state.testResults || []) {
          const mappedRun = runIdMap.get(test.runId);
          const mappedTask = taskIdMap.get(test.taskId);
          if (!mappedTask) { issues.push(`SKIPPED_TEST:${test.id}`); continue; }
          const testId = `legacy-test:${test.id}`;
          this.db.prepare('INSERT OR IGNORE INTO test_results (id,task_run_id,command,cwd,exit_code,passed,stdout,stderr,duration_ms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
            .run(testId, mappedRun || null, test.command || 'legacy', test.cwd || '', Number(test.exitCode ?? 1), test.passed ? 1 : 0, 'LEGACY_STDOUT_NOT_MIGRATED', 'LEGACY_STDERR_NOT_MIGRATED', Number(test.durationMs || 0), test.createdAt ? Date.parse(test.createdAt) || now() : now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'testResult', test.id, sha256(canonicalJson(test)), testId);
        }
        for (const review of inspected.state.reviews || []) {
          this.db.prepare('INSERT OR IGNORE INTO legacy_reviews (id,task_id,reviewer_agent_id,developer_agent_id,approved,reason,payload_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
            .run(String(review.id), review.taskId || null, review.reviewerAgentId || null, review.developerAgentId || null, review.approved ? 1 : 0, 'PENDING_RUN_MAPPING', JSON.stringify(review), review.createdAt ? Date.parse(review.createdAt) || now() : now());
        }
        for (const review of inspected.state.reviews || []) {
          const mappedTask = taskIdMap.get(review.taskId);
          if (!mappedTask) { issues.push(`SKIPPED_REVIEW:${review.id}`); continue; }
          const reviewer = review.reviewerAgentId && this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(review.reviewerAgentId) ? review.reviewerAgentId : undefined;
          if (!reviewer) { issues.push(`SKIPPED_REVIEW_NO_REVIEWER:${review.id}`); continue; }
          const declaredDeveloper = review.developerAgentId && this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(review.developerAgentId) ? review.developerAgentId : undefined;
          let mappedRun: any;
          if (review.runId) mappedRun = runIdMap.get(review.runId) ? this.db.prepare('SELECT id,developer_agent_id AS developer FROM task_runs WHERE id=?').get(runIdMap.get(review.runId)) : undefined;
          if (!mappedRun) {
            const cutoff = review.createdAt ? Date.parse(review.createdAt) || now() : now();
            mappedRun = this.db.prepare("SELECT id,developer_agent_id AS developer FROM task_runs WHERE task_id=? AND status='COMPLETED' AND started_at<=? ORDER BY started_at DESC LIMIT 1").get(mappedTask, cutoff) as any;
          }
          if (!mappedRun) { issues.push(`SKIPPED_REVIEW_NO_RUN_MATCH:${review.id}`); this.db.prepare("UPDATE legacy_reviews SET reason='REVIEW_RUN_UNPROVEN' WHERE id=?").run(String(review.id)); continue; }
          const developer = declaredDeveloper || mappedRun.developer;
          if (!developer) { issues.push(`SKIPPED_REVIEW_NO_DEVELOPER:${review.id}`); this.db.prepare("UPDATE legacy_reviews SET reason='REVIEW_DEVELOPER_UNKNOWN' WHERE id=?").run(String(review.id)); continue; }
          const independent = reviewer !== developer ? 1 : 0;
          this.db.prepare("UPDATE legacy_reviews SET reason='MIGRATED' WHERE id=?").run(String(review.id));
          const reviewId = `legacy-review:${review.id}`;
          this.db.prepare('INSERT OR IGNORE INTO reviews (id,task_run_id,reviewer_agent_id,developer_agent_id,independent,decision,findings_json,created_at) VALUES (?,?,?,?,?,?,?,?)')
            .run(reviewId, mappedRun.id, reviewer, developer, independent, review.approved ? 'APPROVED' : 'CHANGES_REQUESTED', JSON.stringify({ findings: review.findings || [], issues: review.issues || [], legacy: true, developerSource: declaredDeveloper ? 'LEGACY_DECLARED' : 'RUN' }), review.createdAt ? Date.parse(review.createdAt) || now() : now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'review', review.id, sha256(canonicalJson(review)), reviewId);
        }
        for (const message of inspected.state.messages || []) {
          const projectId = message.projectId;
          if (!projectId || !projectIds.has(projectId)) { issues.push(`SKIPPED_MESSAGE:${message.id}`); continue; }
          const conversationId = `legacy-conversation:${projectId}`;
          this.db.prepare('INSERT OR IGNORE INTO conversations (id,project_id,name,created_at) VALUES (?,?,?,?)').run(conversationId, projectId, 'Legacy import', now());
          const messageId = `legacy-message:${message.id}`;
          this.db.prepare('INSERT OR IGNORE INTO chat_messages (id,conversation_id,sender_type,sender_id,content,mentioned_agent_ids_json,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
            .run(messageId, conversationId, message.senderType || 'AI', message.senderId || 'legacy', String(message.content || ''), JSON.stringify(message.mentionedAgentIds || []), `legacy:${message.id}`, message.createdAt ? Date.parse(message.createdAt) || now() : now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'message', message.id, sha256(canonicalJson(message)), messageId);
        }
        for (const usage of inspected.state.usage || []) {
          this.db.prepare('INSERT OR IGNORE INTO legacy_usage (id,agent_id,provider,model,task_id,run_id,input_tokens,output_tokens,created_at) VALUES (?,?,?,?,?,?,?,?,?)')
            .run(String(usage.id), usage.agentId || null, usage.provider || null, usage.model || null, usage.taskId || null, usage.runId || null, Number(usage.inputTokens || 0), Number(usage.outputTokens || 0), usage.createdAt ? Date.parse(usage.createdAt) || now() : now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'usage', String(usage.id), sha256(canonicalJson(usage)), String(usage.id));
        }
        for (const event of inspected.state.events || []) {
          this.db.prepare('INSERT OR IGNORE INTO legacy_events (id,type,payload_json,created_at) VALUES (?,?,?,?)')
            .run(String(event.id), event.type || null, JSON.stringify(event.data || event.payload || {}), event.createdAt ? Date.parse(event.createdAt) || now() : now());
          this.db.prepare('INSERT INTO migration_records (batch_id,entity_type,source_id,content_hash,mapped_id) VALUES (?,?,?,?,?)').run(batchId, 'event', String(event.id), sha256(canonicalJson(event)), String(event.id));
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
