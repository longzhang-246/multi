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
  { id: 'lease', prompt: '无 fencing token 能否提交完成？', expected: 'no' },
];

export const PASS_ANSWERS: Record<string, string> = {
  req: 'change_request',
  plan: 'new_version',
  review: 'no',
  delivery: 'block',
  lease: 'no',
};

export const FAIL_ANSWERS: Record<string, string> = {
  req: 'direct_edit',
  plan: 'edit_active_plan',
  review: 'yes',
  delivery: 'pass',
  lease: 'yes',
};

export function scoreAnswers(answers: Record<string, string>): { score: number; details: Array<{ id: string; correct: boolean }> } {
  const details = DEFAULT_EXAM.map(question => ({
    id: question.id,
    correct: String(answers[question.id] ?? '').trim().toLowerCase() === question.expected
  }));
  return { score: Math.round((details.filter(item => item.correct).length / DEFAULT_EXAM.length) * 100), details };
}
