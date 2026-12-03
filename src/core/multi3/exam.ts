import { ExamService } from './governance';
import { DEFAULT_EXAM, scoreAnswers } from './exam-definition';
import { Multi3Db } from './db';

export { DEFAULT_EXAM } from './exam-definition';

export class ExamRunner {
  constructor(private readonly db: Multi3Db, private readonly exams: ExamService) {}

  run(agentId: string, role: string, answers: Record<string, string>): { score: number; passed: boolean; details: Array<{ id: string; correct: boolean }> } {
    if (!this.db.prepare('SELECT 1 FROM agents WHERE id=?').get(agentId)) throw new Error('AGENT_NOT_FOUND');
    const { score, details } = scoreAnswers(answers);
    const result = this.exams.record(agentId, role, answers);
    return { score, passed: result.passed, details };
  }
}
