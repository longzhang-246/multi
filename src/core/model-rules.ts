import { clipText, TOKEN_BUDGET } from './token-budget';
import { Task } from './types';

/** Every model and reviewer receives the same non-negotiable software contract. */
export const MODEL_HARD_RULES = Object.freeze([
  '只允许修改当前任务声明的文件；未声明文件一律不得写入。',
  '不得修改、删除或绕过验收测试。',
  '不得访问任务工作区之外的路径或私网地址。',
  '不得虚报完成；必须基于真实文件内容和真实测试结果汇报。',
  '不得越权使用终端、Git 或网络；没有授予的权限一律视为禁止。',
  '只读取完成任务所需的最少文件，禁止把整个仓库或无关历史塞进上下文。',
]);

export function modelRules(task: Task): string[] {
  const lines = ['软件硬规则（违反会被控制平面阻断）：', ...MODEL_HARD_RULES.map((rule) => `- ${rule}`)];
  if (task.fileClaims?.length) lines.push(`- 本任务文件声明：${task.fileClaims.join(', ')}`);
  if (task.testRequired === false) lines.push('- 本任务按策略不强制验收测试，但仍须提交真实文件改动，不得伪造结果。');
  if (task.ruleContext) lines.push('- 以下 ACTIVE 工程规则优先级更高：', clipText(task.ruleContext, TOKEN_BUDGET.ruleContextChars));
  return lines;
}
