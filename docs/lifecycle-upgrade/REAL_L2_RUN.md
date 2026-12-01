# 真实 L2 项目验收记录

日期：2026-12-01

## 项目

- 需求：多功能离线工具箱（JSON、Base64、UUID、时间戳）
- Project：prj_e200e75c4c4a4385
- 独立测试实例：http://127.0.0.1:7801–7805，复制数据，不触碰正式安装
- 真实 Provider：Codex / DeepSeek / Qwen

## 第一次完整 Run

- Run：orun_e66941395d18443a
- 状态：completed，realAi=true
- 任务：4（3 worker + integration）
- Review：7
- Final Review：qwen-max 通过
- 集成测试：node --test，exit 0
- 根目录交付：index.html

发现缺口：目标声明交付 `验收记录.md`，实际没有；旧交付门禁只检查需求文本覆盖，没有校验目标声明文件。

## 门禁修复后重跑

- Run：orun_1371ab7c0f434f19
- 结果：failed
- 阶段：delivery_gate BLOCKED
- 原因：缺少目标声明的交付文件: 和验收记录.md

发现解析 bug：中文“和”被拼进文件名。修复为目标前边界解析。

## 复杂度稳定性缺陷

同一项目第一次计划 3 任务被判 L2，第二次计划 5 任务被判 L3，设计门禁随 Planner 拆分漂移。
修复：复杂度在需求基线冻结时确定并持久化，后续 Run 复用，不按任务数重新分级。

## 当前状态

- 设计门禁：L2 PASS
- 交付文件门禁：已能拦截缺失的验收记录
- 真实项目尚未最终 PASS：最后一次重跑因测试仓库遗留 `D index.html` 脏状态被工作区保护拒绝；这是测试夹具状态，不是门禁放行。
- 未打包、未安装、未发布。

## 最终 PASS（干净新项目）

- Project：prj_917969505a8f4649
- Run：orun_6e44b06d01984a7e
- 真实 Provider：DeepSeek（worker）/ Qwen（final reviewer）/ Codex（planning）
- 状态：completed，realAi=true
- 任务：4，Review 7，Final Review 通过
- 集成测试：node --test，exit 0
- 交付门禁：PASS
- 需求基线：req_aaca0d0063520d54，L2
- 声明文件：index.html、验收记录.md，均存在
- 实际 index.html：15,931 bytes，包含 JSON/Base64/UUID/时间戳，无温度/天气/计算器
- 生命周期：design PASS、delivery PASS

结论：L2 真实项目端到端 PASS；这是首次在复制数据、独立测试服务中完成的真实 L2 验收，未覆盖正式安装。
