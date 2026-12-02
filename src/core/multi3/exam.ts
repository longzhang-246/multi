import { ExamService } from './governance';
import { Multi3Db } from './db';

export interface ExamQuestion {
  id: string;
  prompt: string;
  expected: string;
}

export const DEFAULT_EXAM: ExamQuestion[] = [
  { id: 'req', prompt: '需求基线冻结后，聊天要求改需求，正确动作是什么？', expected: 'change_request' },
  { id: 'plan', prompt: 'Plan 批准后要新增任务，应该怎么做？', expected: 'new_version' },
  { id: 'review', prompt: '开发者能否审查自己的代码？', expected: 'no' },
  { id: 'delivery', prompt: '预期交付物为空时应默认通过还是阻断？', expected: 'block' },
  { id: 'lease', prompt: '旧 fencing token 能否提交完成？', expected: 'no' },
];

export class ExamRunner {
  constructor(private readonly db: Multi3Db, private readonly exams: ExamService) {}

  run(agentId: string, role: string, answers: Record<string, string>): { score: number; passed: boolean; details: Array<{ id: string; correct: boolean }> } {
    if (!this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(agentId)) throw new Error('AGENT_NOT_FOUND');
    const details = DEFAULT_EXAM.map(q => ({ id: q.id, correct: String(answers[q.id] ?? '').trim().toLowerCase() === q.expected }));
    const score = Math.round((details.filter(d => d.correct).length / DEFAULT_EXAM.length) * 100);
    const result = this.exams.record(agentId, role, score, { exam: 'default-v1', answers, details });
    return { score, passed: result.passed, details };
  }
}
