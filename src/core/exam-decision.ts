import fs from 'node:fs';
import path from 'node:path';

export type BossExamDecision = 'PENDING' | 'APPROVED' | 'REJECTED';
export type BossExamAccess = 'UNASSIGNED' | 'ALLOWED' | 'LIMITED' | 'DENIED';

export interface ExamDecisionRecord {
  examUnitId: string;
  decision: BossExamDecision;
  access: BossExamAccess;
  reason?: string;
  actor: string;
  at: string;
}

interface DecisionFile {
  schemaVersion: 1;
  decisions: Record<string, ExamDecisionRecord>;
}

/**
 * BOSS decisions are deliberately separate from exam scores. A score can create
 * a candidate, but only this record can make a BOSS decision/access visible.
 */
export class ExamDecisionStore {
  private readonly file: string;

  constructor(private readonly dataDir: string) {
    this.file = path.join(dataDir, 'exam-decisions.json');
  }

  list(): Record<string, ExamDecisionRecord> {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, 'utf8')) as DecisionFile;
      return parsed && parsed.decisions && typeof parsed.decisions === 'object' ? parsed.decisions : {};
    } catch {
      return {};
    }
  }

  get(examUnitId: string): ExamDecisionRecord | undefined {
    return this.list()[examUnitId];
  }

  set(examUnitId: string, input: { decision: BossExamDecision; access: BossExamAccess; reason?: string; actor: string }): ExamDecisionRecord {
    if (!examUnitId || examUnitId.length > 300) throw new Error('考试单元无效');
    if (!['PENDING', 'APPROVED', 'REJECTED'].includes(input.decision)) throw new Error('BOSS 决策无效');
    if (!['UNASSIGNED', 'ALLOWED', 'LIMITED', 'DENIED'].includes(input.access)) throw new Error('能力访问状态无效');
    const decisions = this.list();
    const record: ExamDecisionRecord = {
      examUnitId,
      decision: input.decision,
      access: input.access,
      reason: String(input.reason || '').slice(0, 500),
      actor: String(input.actor || 'boss').slice(0, 80),
      at: new Date().toISOString(),
    };
    decisions[examUnitId] = record;
    fs.mkdirSync(this.dataDir, { recursive: true });
    const temporary = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(temporary, JSON.stringify({ schemaVersion: 1, decisions }, null, 2) + '\n');
    fs.renameSync(temporary, this.file);
    return record;
  }
}
