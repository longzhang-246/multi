import { ReviewFinding } from './types';

export interface SecurityRule {
  ruleId: string;
  name: string;
  severity: ReviewFinding['severity'];
  matches: (content: string) => boolean;
  explanation: string;
}

export const SECURITY_RULES: SecurityRule[] = [
  {
    ruleId: 'SEC-EVAL-DYNAMIC', name: '动态字符串执行', severity: 'Critical',
    matches: (content) => /\beval\s*\(\s*(?!(['"])(?:\\.|(?!\1).)*\1\s*\))[^)]/s.test(content) || /\beval\s*\(\s*`[^`]*\$\{/.test(content) || /\bnew\s+Function\s*\(/.test(content),
    explanation: '动态字符串执行可能将输入解释为代码',
  },
  {
    ruleId: 'SEC-EVAL-LITERAL', name: '字面量 eval', severity: 'Medium',
    matches: (content) => /\beval\s*\(\s*(['"])(?:\\.|(?!\1).)*\1\s*\)/s.test(content),
    explanation: '使用 eval 执行固定字符串，仍引入不必要的动态执行限制',
  },
  {
    ruleId: 'SEC-HARDCODED-PASSWORD', name: '硬编码密码', severity: 'Critical',
    matches: (content) => /\bpassword\s*=\s*['"][^'"]+/i.test(content),
    explanation: '源码中存在硬编码密码',
  },
  {
    ruleId: 'SEC-HARDCODED-SECRET', name: '硬编码密钥', severity: 'Critical',
    matches: (content) => /\b(api[_-]?key|secret)\s*=\s*['"][^'"]+/i.test(content),
    explanation: '源码中存在硬编码密钥',
  },
  {
    ruleId: 'SEC-TODO', name: '安全待办标记', severity: 'High',
    matches: (content) => /TODO_SECURITY/.test(content),
    explanation: '源码包含未解决的安全待办标记',
  },
];

export function evaluateSecurityRules(file: string, content: string): ReviewFinding[] {
  const evidenceIndex = content.search(/eval|new\s+Function|password|api[_-]?key|secret|TODO_SECURITY/i);
  const line = Math.max(1, content.slice(0, evidenceIndex < 0 ? 0 : evidenceIndex).split(/\r?\n/).length);
  return SECURITY_RULES.filter((rule) => rule.matches(content)).map((rule) => ({
    severity: rule.severity, file, line, issueType: 'security', explanation: rule.explanation,
    suggestedFix: rule.severity === 'Critical' ? '移除危险实现或凭据，然后重新运行测试和独立 Review' : '修复安全问题并重新 Review',
    ruleId: rule.ruleId, ruleName: rule.name, evidence: `${file}: matched ${rule.ruleId}`, source: 'rule',
  }));
}
