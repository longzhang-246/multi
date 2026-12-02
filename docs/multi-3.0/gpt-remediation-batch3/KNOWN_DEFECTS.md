# 第三批已知缺陷

日期：2026-12-02

1. **P0** claim 仍可在没有 `agent_profiles` 时回退 `agents.permissions_json`；档案不是强制。
2. **P0** 换 Provider/Model/Version 不自动要求重考。
3. **P0** 六对象业务表仍直接 UPDATE，未通过统一状态机。
4. **P0** `state_registry` 与业务表可能不一致。
5. **P0** 旧 API/Worker/自动恢复仍存在绕过路径。
6. **P1** 凭证不是一次性消费；规则为可重复验证 + 强绑定。
7. **P1** 没有外部不可伪造考试执行环境。
8. **P1** 项目隔离 API/SSE/文件边界未测。
9. **P2** 旧全量回归有 1 次多 Worker 时序失败，单项复现通过。
10. **P2** 无截图/浏览器 E2E。
