import crypto from 'node:crypto';
import { canonicalJson, Multi3Db, now, sha256, transaction } from './db';
import { ExamService } from './governance';
import { PluginExamService } from './plugin-exams';
import { catalog, descriptor } from './plugin-catalog';

export interface JointBinding {
  agentId: string; provider: string; model: string; modelVersion: string;
  credentialId: string; pluginId: string; entryPath: string;
}
const tasks: Record<string, { prompt: string; op: string }[]> = {
  'file-tool': [{ prompt:'Return the SHA-256 of the named file', op:'hash' },{ prompt:'Read the named file as text', op:'read' }],
  'git-tool': [{ prompt:'List the repository branches', op:'branch-list' },{prompt:'Inspect working tree status',op:'status'}],
  'test-runner': [{ prompt:'Run only unit tests', op:'unit' },{ prompt:'Compile the TypeScript project',op:'compile' }],
};
export class AgentPluginExamService {
  static readonly RULES_VERSION = 'agent-plugin-exam-v2';
  constructor(private readonly db: Multi3Db) {}
  private signature(payload: object) {
    this.db.prepare("INSERT OR IGNORE INTO m3_meta VALUES('agent_plugin_exam_secret',?)").run(crypto.randomBytes(32).toString('hex'));
    const key=this.db.prepare("SELECT value FROM m3_meta WHERE key='agent_plugin_exam_secret'").get().value;
    return crypto.createHmac('sha256',key).update(canonicalJson(payload)).digest('hex');
  }
  private qualification(b: JointBinding) {
    new ExamService(this.db, {} as any).verify(b.credentialId,{agentId:b.agentId,provider:b.provider,model:b.model,modelVersion:b.modelVersion});
    const exam=new PluginExamService(this.db).current(b.pluginId,b.entryPath);
    if(!exam?.valid) throw new Error('PLUGIN_EXAM_INVALID');
    return exam;
  }
  issue(b: JointBinding, sessionHash: string) {
    const exam=this.qualification(b), id=crypto.randomUUID(), choices=tasks[b.pluginId];
    const choice=choices[crypto.randomInt(choices.length)];
    const scenario={ ...choice, path: b.pluginId==='file-tool' ? crypto.randomUUID()+'.txt' : undefined };
    this.db.prepare('INSERT INTO plugin_challenges VALUES(?,?,?,?,?,?,NULL)').run(id,sessionHash,b.pluginId,exam.id,JSON.stringify(scenario),now()+120000);
    return {id,prompt:choice.prompt,path:scenario.path,operations:descriptor(b.pluginId,catalog(b.pluginId).entry).operations};
  }
  answer(b: JointBinding,sessionHash:string,id:string,request:Record<string,any>) {
    return transaction(this.db,()=>{
      const exam=this.qualification(b);
      const ch=this.db.prepare('SELECT * FROM plugin_challenges WHERE id=? AND session_hash=? AND plugin_id=? AND exam_id=? AND used_at IS NULL AND expires_at>?').get(id,sessionHash,b.pluginId,exam.id,now());
      if(!ch) throw new Error('JOINT_CHALLENGE_INVALID');
      this.db.prepare('UPDATE plugin_challenges SET used_at=? WHERE id=?').run(now(),id);
      const scenario=JSON.parse(ch.scenario);
      const expected=scenario.path?{op:scenario.op,path:scenario.path}:{op:scenario.op};
      let passed=false;
      try { passed=descriptor(b.pluginId,b.entryPath).run(request,op=>canonicalJson(op)===canonicalJson(expected)); } catch { /* incorrect answer */ }
      const examId=crypto.randomUUID(), score=passed?100:0;
      const evidence={pluginExamId:exam.id,challengeId:id,responseHash:sha256(canonicalJson(request)),scripted:b.provider==='scripted'};
      const payload={...b,examId,score,passed,evidence,hash:exam.file_hash,version:exam.plugin_version,permissions:exam.permissions_json};
      this.db.prepare('INSERT INTO agent_plugin_exams VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(examId,b.agentId,b.provider,b.model,b.modelVersion,b.credentialId,b.pluginId,exam.plugin_version,exam.file_hash,exam.permissions_json,AgentPluginExamService.RULES_VERSION,score,+passed,JSON.stringify(evidence),this.signature(payload),now());
      return {examId,score,passed,scripted:evidence.scripted};
    });
  }
  run(_old: unknown): never { throw new Error('CALLER_EXAM_RESULT_DENIED'); }
  current(b: JointBinding) {
    const exam=this.qualification(b);
    const row=this.db.prepare('SELECT * FROM agent_plugin_exams WHERE agent_id=? AND plugin_id=? ORDER BY rowid DESC LIMIT 1').get(b.agentId,b.pluginId);
    if(!row) return undefined;
    const evidence=JSON.parse(row.evidence_json);
    const payload={...b,examId:row.id,score:row.score,passed:!!row.passed,evidence,hash:exam.file_hash,version:exam.plugin_version,permissions:exam.permissions_json};
    const valid=!!row.passed && row.rules_version===AgentPluginExamService.RULES_VERSION && row.credential_id===b.credentialId &&
      evidence.pluginExamId===exam.id && row.credential===this.signature(payload);
    return {...row,valid};
  }
  assertQualified(b: JointBinding) {
    if(!this.current(b)?.valid) throw new Error('JOINT_EXAM_REQUIRED');
  }
}
