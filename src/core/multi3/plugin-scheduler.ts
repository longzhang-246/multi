import { Multi3Db } from './db';
import { AgentPluginExamService } from './agent-plugin-exams';
import { catalog } from './plugin-catalog';
import { PluginExamService } from './plugin-exams';

export interface PluginCandidateInput {
  agentId: string;
  provider: string;
  model: string;
  modelVersion: string;
  credentialId: string;
  taskType: 'code' | 'analysis' | 'test' | 'git' | 'file';
}

export class PluginScheduler {
  constructor(private readonly db: Multi3Db) {}

  candidates(input: PluginCandidateInput): Array<{ pluginId: string; version: string; score: number; reason: string }> {
    const map: Record<PluginCandidateInput['taskType'], string[]> = {
      code: ['file-tool', 'git-tool', 'test-runner'],
      analysis: ['file-tool', 'git-tool'],
      test: ['test-runner'],
      git: ['git-tool'],
      file: ['file-tool'],
    };
    return map[input.taskType].map(pluginId => {
      const plugin = this.db.prepare('SELECT * FROM plugins WHERE id=?').get(pluginId) as any;
      if (!plugin?.enabled) return null;
      const entry = catalog(pluginId as any).entry;
      const pluginExam = new PluginExamService(this.db).current(pluginId, entry);
      if (!pluginExam?.valid) return null;
      const joint = this.db.prepare('SELECT score,passed,plugin_hash,rules_version FROM agent_plugin_exams WHERE agent_id=? AND provider=? AND model=? AND model_version=? AND credential_id=? AND plugin_id=? ORDER BY created_at DESC LIMIT 1').get(input.agentId, input.provider, input.model, input.modelVersion, input.credentialId, pluginId) as any;
      if (!joint?.passed || joint.plugin_hash !== pluginExam.file_hash || joint.rules_version !== AgentPluginExamService.RULES_VERSION) return null;
      return { pluginId, version: plugin.version, score: Number(joint.score || 0), reason: 'EXAM_AND_JOINT_EXAM_VALID' };
    }).filter(Boolean).sort((a: any, b: any) => b.score - a.score || a.pluginId.localeCompare(b.pluginId)) as any[];
  }
}
