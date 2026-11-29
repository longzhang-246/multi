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
  latestTaskId: string | null;
  latestExamId: string | null;
  bossDecision: 'PENDING';
  access: 'UNASSIGNED';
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

export function buildExamCenterView(inventory: any, records: any[]): ExamCenterView {
  const units = Array.isArray(inventory?.examUnits) ? inventory.examUnits : [];
  const history = Array.isArray(records) ? records : [];
  const view: ExamCenterUnit[] = units.map((unit: any) => {
    const attempts = history.filter((record) => record.candidateId === unit.examUnitId);
    const latest = attempts[attempts.length - 1];
    const dimensions = latest?.capabilityProfile?.dimensions || {};
    return {
      examUnitId: unit.examUnitId,
      providerId: unit.providerId,
      providerKind: unit.providerKind,
      modelId: unit.modelId,
      executionMode: unit.executionMode,
      agentIds: unit.agentIds || [],
      status: latest?.status || 'NOT_EXAMINED',
      score: latest?.scoring?.total ?? null,
      strongest: latest?.capabilityProfile?.strongest || [],
      weakest: latest?.capabilityProfile?.weakest || [],
      dimensions,
      historyCount: attempts.length,
      latestTaskId: latest?.taskId || null,
      latestExamId: latest?.examId || null,
      bossDecision: 'PENDING',
      access: 'UNASSIGNED',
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
      pendingBoss: view.length,
    },
    units: view,
  };
}
