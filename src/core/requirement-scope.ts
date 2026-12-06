import { createHash } from 'node:crypto';

export interface RequirementFingerprint {
  requirementId: string;
  projectId: string;
  version: number;
  coreFunctions: string[];
  allowedFiles: string[];
  hash: string;
}

export interface ScopeViolationInput {
  goal: string;
  coreFunctions: string[];
  changedFiles: string[];
  allowedFiles: string[];
  diffText: string;
}


const BUSINESS_GROUPS = [
  ['温度', '摄氏度', '华氏度', '开尔文', '温度转换', 'converter', 'temperature'],
  ['天气', 'weather'],
  ['计算器', 'calculator'],
];
function termAllowedByGoal(goal: string, term: string): boolean {
  const lowerGoal = String(goal || '').toLowerCase();
  const lowerTerm = String(term || '').toLowerCase();
  if (lowerGoal.includes(lowerTerm)) return true;
  return BUSINESS_GROUPS.some((group) => group.some((item) => lowerGoal.includes(item.toLowerCase())) && group.some((item) => lowerTerm.includes(item.toLowerCase()) || item.toLowerCase().includes(lowerTerm)));
}

const BUSINESS_TERMS = /(温度|摄氏度|华氏度|开尔文|温度转换|converter|temperature|天气|weather|计算器|calculator)/gi;

/**
 * Keep the generic engineering lesson from a historical experience rule,
 * but remove the other project's business scenario. This is deliberately
 * conservative: the lesson after 解决/建议 is retained, the task-specific
 * failure details are dropped.
 */
export function sanitizeRuleContext(context: string): string {
  return String(context || '')
    .split(/\r?\n/)
    .map((line) => {
      if (!/经验[:：]/.test(line)) return line;
      const header = line.match(/^(\[[^\]]+\])/)?.[1] || '[experience]';
      const lesson = line.match(/(?:解决|建议|结论)[:：]\s*(.+)$/)?.[1]?.trim();
      return `${header} 通用工程经验：${lesson || '先读取失败日志和检查点，缩小改动范围，补充测试后重试；不要重复已完成工作。'}`;
    })
    .filter((line) => line.trim().length > 0)
    .join('\n');
}

export function createRequirementFingerprint(input: {
  goal: string;
  projectId: string;
  coreFunctions: string[];
  allowedFiles: string[];
  version?: number;
}): RequirementFingerprint {
  const coreFunctions = [...new Set((input.coreFunctions || []).map((item) => String(item).trim()).filter(Boolean))];
  const allowedFiles = [...new Set((input.allowedFiles || []).map((item) => String(item).trim()).filter(Boolean))];
  const version = input.version || 1;
  const requirementId = `req_${createHash('sha256').update(`${input.projectId}\n${input.goal}`).digest('hex').slice(0, 16)}`;
  const hash = createHash('sha256')
    .update(JSON.stringify({ requirementId, projectId: input.projectId, version, coreFunctions }))
    .digest('hex');
  return { requirementId, projectId: input.projectId, version, coreFunctions, allowedFiles, hash };
}

export function validateFingerprint(task: {
  projectId: string;
  requirementFingerprint?: RequirementFingerprint;
}): string[] {
  const fingerprint = task.requirementFingerprint;
  if (!fingerprint) return [];
  const issues: string[] = [];
  if (fingerprint.projectId !== task.projectId) issues.push('需求指纹所属项目与当前任务不一致');
  if (fingerprint.version < 1) issues.push('需求版本无效');
  // The ID is project+goal-derived; recomputing from core functions cannot
  // reproduce it without the goal. Validate the stable payload hash instead.
  const payloadHash = createHash('sha256')
    .update(JSON.stringify({
      requirementId: fingerprint.requirementId,
      projectId: fingerprint.projectId,
      version: fingerprint.version,
      coreFunctions: fingerprint.coreFunctions,
    }))
    .digest('hex');
  if (payloadHash !== fingerprint.hash) issues.push('需求指纹内容被修改，版本校验失败');
  return issues;
}

export function scopeViolations(input: ScopeViolationInput): string[] {
  const issues: string[] = [];
  const goal = String(input.goal || '');
  const core = (input.coreFunctions || []).join('\n');
  const frozen = `${goal}\n${core}`;
  const changed = (input.changedFiles || []).map((file) => file.replace(/\\/g, '/'));
  const allowed = (input.allowedFiles || []).map((file) => file.replace(/\\/g, '/'));
  for (const file of changed) {
    if (allowed.length && !allowed.some((pattern) => file === pattern || file.startsWith(pattern.replace(/\/$/, '') + '/'))) {
      issues.push(`修改了允许范围之外的文件: ${file}`);
    }
  }
  const diff = String(input.diffText || '');
  for (const match of diff.matchAll(BUSINESS_TERMS)) {
    const term = match[0];
    if (!termAllowedByGoal(frozen, term)) {
      issues.push(`交付内容出现当前需求未包含的业务模块: ${term}`);
      break;
    }
  }

  if (/modbus/i.test(goal)) {
    if (!/modbus/i.test(diff)) issues.push('目标要求 Modbus，但交付内容未出现 Modbus');
    if (!/(crc16|crc-16|crc)/i.test(diff)) issues.push('目标要求 CRC16，但交付内容未发现 CRC 校验实现');
    if (/(任务控制台|任务配置|Multi-AI Dev Console|task control)/i.test(diff)) issues.push('交付内容出现通用任务控制台模板，不是 Modbus 工具');
  }
  if (/时钟|clock/i.test(goal) && !/(clock|时间|Date|setInterval|setTimeout|时钟)/i.test(diff)) {
    issues.push('目标要求时钟，但交付内容没有时钟实现');
  }
  return issues;
}

export function planScopeIssues(goal: string, plannedText: string): string[] {
  const frozen = String(goal || '');
  const text = String(plannedText || '');
  const forbidden = /(温度|摄氏度|华氏度|开尔文|温度转换|converter|temperature|天气|weather|计算器|calculator)/gi;
  for (const match of text.matchAll(forbidden)) {
    if (!termAllowedByGoal(frozen, match[0])) {
      return [`Planner 计划混入当前需求未包含的业务模块: ${match[0]}`];
    }
  }
  return [];
}
