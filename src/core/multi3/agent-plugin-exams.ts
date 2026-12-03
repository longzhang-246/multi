import crypto from 'node:crypto';
import { canonicalJson, Multi3Db, now } from './db';
import { ExamService } from './governance';
import { PluginExamService } from './plugin-exams';

export interface JointExamCheck { name: string; passed: boolean; critical?: boolean; weight?: number; }
export interface JointExamInput {
  agentId: string;
  provider: string;
  model: string;
  modelVersion: string;
  credentialId: string;
  pluginId: string;
  entryPath: string;
  checks: JointExamCheck[];
}

export class AgentPluginExamService {
  static readonly RULES_VERSION = 'agent-plugin-exam-v1';
  constructor(private readonly db: Multi3Db) {}

  private secret(): string {
    const row = this.db.prepare("SELECT value FROM m3_meta WHERE key='agent_plugin_exam_secret'").get() as any;
    if (row?.value) return row.value;
    const value = crypto.randomBytes(32).toString('hex');
    this.db.prepare("INSERT OR IGNORE INTO m3_meta(key,value) VALUES('agent_plugin_exam_secret',?)").run(value);
    return (this.db.prepare("SELECT value FROM m3_meta WHERE key='agent_plugin_exam_secret'").get() as any).value;
  }

  run(input: JointExamInput): { examId: string; passed: boolean; score: number; scripted: boolean } {
    const exams = new ExamService(this.db, { append: () => {} } as any);
    exams.verify(input.credentialId, { agentId: input.agentId, provider: input.provider, model: input.model, modelVersion: input.modelVersion });
    new PluginExamService(this.db).assertQualified(input.pluginId, input.entryPath);
    if (!input.checks.length) throw new Error('JOINT_EXAM_CHECKS_REQUIRED');
    const criticalFailed = input.checks.some(c => c.critical !== false && !c.passed);
    const total = input.checks.reduce((sum, c) => sum + Math.max(1, c.weight ?? 1), 0);
    const earned = input.checks.reduce((sum, c) => sum + (c.passed ? Math.max(1, c.weight ?? 1) : 0), 0);
    const score = Number(((earned / total) * 100).toFixed(2));
    const passed = !criticalFailed && score >= 80;
    const plugin = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(input.pluginId) as any;
    const pluginExam = new PluginExamService(this.db).current(input.pluginId, input.entryPath);
    const permissions = JSON.parse(pluginExam.permissions_json);
    const examId = crypto.randomUUID();
    const scripted = input.provider === 'scripted';
    const payload = { examId, agentId: input.agentId, provider: input.provider, model: input.model, modelVersion: input.modelVersion, pluginId: input.pluginId, pluginVersion: plugin.version, pluginHash: pluginExam.file_hash, permissions, rulesVersion: AgentPluginExamService.RULES_VERSION, score, passed, scripted };
    const credential = crypto.createHmac('sha256', this.secret()).update(canonicalJson(payload)).digest('hex');
    this.db.prepare('INSERT INTO agent_plugin_exams (id,agent_id,provider,model,model_version,credential_id,plugin_id,plugin_version,plugin_hash,permissions_json,rules_version,score,passed,evidence_json,credential,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
      .run(examId, input.agentId, input.provider, input.model, input.modelVersion, input.credentialId, input.pluginId, plugin.version, pluginExam.file_hash, JSON.stringify(permissions), AgentPluginExamService.RULES_VERSION, score, passed ? 1 : 0, JSON.stringify({ checks: input.checks, scripted }), credential, now());
    return { examId, passed, score, scripted };
  }

  current(input: Omit<JointExamInput, 'checks'>): any | undefined {
    const pluginExam = new PluginExamService(this.db);
    const plugin = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(input.pluginId) as any;
    if (!plugin) return undefined;
    const row = this.db.prepare('SELECT * FROM agent_plugin_exams WHERE agent_id=? AND provider=? AND model=? AND model_version=? AND plugin_id=? ORDER BY created_at DESC LIMIT 1')
      .get(input.agentId, input.provider, input.model, input.modelVersion, input.pluginId) as any;
    if (!row) return undefined;
    const pluginState = pluginExam.current(input.pluginId, input.entryPath);
    let credentialValid = true;
    try { new ExamService(this.db, { append: () => {} } as any).verify(input.credentialId, { agentId: input.agentId, provider: input.provider, model: input.model, modelVersion: input.modelVersion }); } catch { credentialValid = false; }
    const valid = Boolean(row.passed) && credentialValid && Boolean(pluginState?.valid) && row.plugin_hash === pluginState?.file_hash && row.rules_version === AgentPluginExamService.RULES_VERSION;
    return { ...row, valid, reason: valid ? '' : !credentialValid ? 'AGENT_CREDENTIAL_INVALID' : !pluginState?.valid ? 'PLUGIN_EXAM_INVALID' : 'JOINT_RE_EXAM_REQUIRED' };
  }

  assertQualified(input: Omit<JointExamInput, 'checks'>): void {
    const exam = this.current(input);
    if (!exam) throw new Error('JOINT_EXAM_REQUIRED');
    if (!exam.valid) throw new Error(exam.reason || 'JOINT_EXAM_INVALID');
  }
}
