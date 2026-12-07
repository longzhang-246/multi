# 第二批整改已知缺陷

日期：2026-12-02

1. **P0** `AgentProfileService.save` 仍可直接写 PASSED/角色权限，未绑定考试凭证。
2. **P0** A-04 重考未接 claim：Provider/Model/Version 变更不会自动失效。
3. **P0** P1-01 六对象写路径未接管统一状态机；`state_registry` 与业务表可能不一致。
4. **P0** 旧 API/旧服务仍可绕项目授权和状态机。
5. **P1** `ExamService.record` 本身是服务端可信入口，但没有不可伪造的外部考试执行环境。
6. **P1** 凭证重复消费未定义。
7. **P1** 自动恢复不自动起 Worker。
8. **P1** 项目隔离 API/SSE/文件边界未测。
9. **P2** 首次全量 UI05 临时 Git 时序失败仍在（隔离后通过）。
10. **P2** 无截图/浏览器 E2E。

## 结论

不能把本批标为 COMPLETED。
