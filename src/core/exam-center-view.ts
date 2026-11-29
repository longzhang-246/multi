export interface ExamCenterAttempt {
  examId: string | null;
  dimension?: string;
  taskId: string | null;
  runId?: string;
  completedAt: string | null;
  status: string;
  score: number | null;
  dimensions: Record<string, number>;
}

export interface ExamCenterUnit {
  examUnitId: string;
  providerId: string;
  providerKind: string;
  modelId: string;
  executionMode: string;
  agentIds: string[];
  status: string;
  score: number | null;
  strongest: string[];
  weakest: string[];
  dimensions: Record<string, number>;
  historyCount: number;
  scoreTrend: number | null;
  history: ExamCenterAttempt[];
  latestTaskId: string | null;
  latestExamId: string | null;
  bossDecision: 'PENDING' | 'APPROVED' | 'REJECTED';
  access: 'UNASSIGNED' | 'ALLOWED' | 'LIMITED' | 'DENIED';
  decisionReason?: string;
  decisionAt?: string;
  decisionBy?: string;
}

export interface ExamCenterView {
  generatedAt: string;
  summary: {
    total: number;
    completed: number;
    failed: number;
    blocked: number;
    notExamined: number;
    pendingBoss: number;
  };
  units: ExamCenterUnit[];
}

export function buildExamCenterView(inventory: any, records: any[], runtimeRecords: any[] = [], decisions: Record<string, { decision: string; access: string; reason?: string; at?: string; actor?: string }> = {}): ExamCenterView {
  const units = Array.isArray(inventory?.examUnits) ? inventory.examUnits : [];
  const history = Array.isArray(records) ? [...records] : [];
  const seenExamIds = new Set(history.map((record) => record.examId).filter(Boolean));
  for (const record of runtimeRecords) {
    if (!record.examId || seenExamIds.has(record.examId)) continue;
    seenExamIds.add(record.examId);
    history.push(record);
  }
  const view: ExamCenterUnit[] = units.map((unit: any) => {
    const attempts = history.filter((record) => record.candidateId === unit.examUnitId);
    const fullExams = attempts.filter((attempt) => attempt.dimension === undefined);
    const latest = fullExams[fullExams.length - 1];
    const latestProfile = latest?.status === 'BLOCKED' ? null : latest?.capabilityProfile;
    const completed = fullExams.filter((attempt) => attempt.status === 'COMPLETED' &&
      Number.isFinite(attempt.scoring?.total));
    const [previous, current] = completed.slice(-2);
    const comparable = previous && current && previous.bankVersion === current.bankVersion;
    const scoreTrend = comparable
      ? Math.round((current.scoring.total - previous.scoring.total) * 100) / 100
      : null;
    return {
      examUnitId: unit.examUnitId,
      providerId: unit.providerId,
      providerKind: unit.providerKind,
      modelId: unit.modelId,
      executionMode: unit.executionMode,
      agentIds: unit.agentIds || [],
      status: latest?.status || 'NOT_EXAMINED',
      score: latest?.status === 'BLOCKED' ? null : latest?.scoring?.total ?? null,
      strongest: latestProfile?.strongest || [],
      weakest: latestProfile?.weakest || [],
      dimensions: latestProfile?.dimensions || {},
      historyCount: attempts.length,
      scoreTrend,
      history: attempts.map((attempt) => ({
        examId: attempt.examId || null,
        ...(attempt.dimension === undefined ? {} : { dimension: attempt.dimension }),
        taskId: attempt.taskId || null,
        ...(attempt.runId ? { runId: attempt.runId } : {}),
        completedAt: attempt.completedAt || null,
        status: attempt.status,
        score: attempt.status === 'BLOCKED' ? null : attempt.scoring?.total ?? null,
        dimensions: attempt.status === 'BLOCKED' ? {} : attempt.capabilityProfile?.dimensions || {},
      })),
      latestTaskId: latest?.taskId || null,
      latestExamId: latest?.examId || null,
      bossDecision: (decisions[unit.examUnitId]?.decision as any) || 'PENDING',
      access: (decisions[unit.examUnitId]?.access as any) || 'UNASSIGNED',
      ...(decisions[unit.examUnitId]?.reason ? { decisionReason: decisions[unit.examUnitId].reason } : {}),
      ...(decisions[unit.examUnitId]?.at ? { decisionAt: decisions[unit.examUnitId].at } : {}),
      ...(decisions[unit.examUnitId]?.actor ? { decisionBy: decisions[unit.examUnitId].actor } : {}),
    };
  });
  return {
    generatedAt: new Date().toISOString(),
    summary: {
      total: view.length,
      completed: view.filter((unit) => unit.status === 'COMPLETED').length,
      failed: view.filter((unit) => unit.status === 'FAILED').length,
      blocked: view.filter((unit) => unit.status === 'BLOCKED').length,
      notExamined: view.filter((unit) => unit.status === 'NOT_EXAMINED').length,
      pendingBoss: view.filter((unit) => unit.bossDecision === 'PENDING').length,
    },
    units: view,
  };
}

export interface ExamTeamView {
  teamId: string;
  name: string;
  memberAgentIds: string[];
  examUnits: number;
  completedUnits: number;
  blockedUnits: number;
  averageScore: number | null;
  coverage: number;
}

/** Team ability is an aggregate of member execution units, never a second exam. */
export function buildExamTeamView(units: ExamCenterUnit[], teams: any[], agents: any[]): ExamTeamView[] {
  const agentMap = new Map((agents || []).map((agent: any) => [String(agent.id), agent]));
  return (teams || []).map((team: any) => {
    const memberAgentIds = (team.members || []).filter((member: any) => member.enabled !== false)
      .map((member: any) => String(member.agentId)).filter((id: string) => agentMap.has(id));
    const memberSet = new Set(memberAgentIds);
    const matched = units.filter((unit) => unit.agentIds.some((agentId) => memberSet.has(agentId)));
    const scores = matched.map((unit) => unit.score).filter((score): score is number => typeof score === 'number');
    const completedUnits = matched.filter((unit) => unit.status === 'COMPLETED').length;
    return {
      teamId: String(team.id),
      name: String(team.name || team.id),
      memberAgentIds,
      examUnits: matched.length,
      completedUnits,
      blockedUnits: matched.filter((unit) => unit.status === 'BLOCKED').length,
      averageScore: scores.length ? Math.round((scores.reduce((sum, score) => sum + score, 0) / scores.length) * 100) / 100 : null,
      coverage: matched.length ? Math.round((completedUnits / matched.length) * 10000) / 100 : 0,
    };
  });
}
