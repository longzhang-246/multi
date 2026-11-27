"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MODEL_HARD_RULES = void 0;
exports.modelRules = modelRules;
const token_budget_1 = require("./token-budget");
/** Every model and reviewer receives the same non-negotiable software contract. */
exports.MODEL_HARD_RULES = Object.freeze([
    '只允许修改当前任务声明的文件；未声明文件一律不得写入。',
    '不得修改、删除或绕过验收测试。',
    '不得访问任务工作区之外的路径或私网地址。',
    '不得虚报完成；必须基于真实文件内容和真实测试结果汇报。',
    '不得越权使用终端、Git 或网络；没有授予的权限一律视为禁止。',
    '只读取完成任务所需的最少文件，禁止把整个仓库或无关历史塞进上下文。',
    '不得故意浪费额度：禁止无意义重复调用、重复重试、重复读同一文件、无必要长上下文/长输出、无必要模型切换；能合并的调用合并，能一次完成不拆多轮。',
    '不得故意找茬：审查和测试只针对真实风险、验收标准和阻塞问题；不得为了刷存在感、延长任务或消耗额度而挑无关细节、重复否定、反复要求重做。',
    '审查必须区分阻塞与非阻塞：只有正确性、安全、数据损坏、验收失败等真实问题才能阻塞交付；风格偏好必须标为非阻塞建议。',
    '额度不足或预算将超限时必须停止并说明，不得为了继续消耗额度而硬跑、拆分任务或反复调用。',
    '同一问题不得让成员反复互评空转；证据足够时必须收敛并给出结论。',
]);
function modelRules(task) {
    const lines = ['软件硬规则（违反会被控制平面阻断）：', ...exports.MODEL_HARD_RULES.map((rule) => `- ${rule}`)];
    if (task.fileClaims?.length)
        lines.push(`- 本任务文件声明：${task.fileClaims.join(', ')}`);
    if (task.testRequired === false)
        lines.push('- 本任务按策略不强制验收测试，但仍须提交真实文件改动，不得伪造结果。');
    if (task.ruleContext)
        lines.push('- 以下 ACTIVE 工程规则优先级更高：', (0, token_budget_1.clipText)(task.ruleContext, token_budget_1.TOKEN_BUDGET.ruleContextChars));
    return lines;
}
