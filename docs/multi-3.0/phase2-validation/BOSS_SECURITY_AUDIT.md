# T05 BOSS 审批与权限专项验证

日期：2026-12-02  
结论：**BOSS 审批链通过隔离测试；真实 HTTP dashboard 绕过测试未完整覆盖**

## 代码

```text
src/core/multi3/approvals.ts
src/core/multi3/plans.ts
src/core/multi3/requirements.ts
src/core/multi3/api.ts
src/server.ts /api/v3 分支
```

## 数据库

```text
boss_identities
boss_sessions
boss_approvals
plan_approvals
audit_events
outbox
```

## 测试

```text
node dist/tests/multi3/core.test.js          PASS
node dist/tests/multi3/approval_exam.test.js PASS
node dist/tests/multi3/api.test.js           PASS
node dist/tests/multi3/http.test.js          PASS
```

日志：`logs/multi3/*.log`。

## 已验证

- BOSS 公钥来自数据库注册表，不使用签名包自带公钥。
- 审批签名覆盖：bossId、sessionId、targetType、targetId、targetHash、purpose、decision、nonce、issuedAt、expiresAt。
- 会话撤销后审批失败。
- nonce 重放失败。
- 审批对象 hash 不匹配失败。
- 审批消费后再次消费失败。
- `/api/v3` 无 token → 401。
- 非 BOSS 调 approve → 403。
- 审批消费、Plan 状态、Outbox 同事务。

## 未验证

1. 真实 dashboard token 调 `/api/v3/plans/:id/approve` 的 HTTP 测试未单独做；纯 API actor 测试是 403。
2. 审批撤销的完整产品流程未做；只有 session 撤销。
3. 证书/密钥轮换 UI 未做。
4. 真实 BOSS 设备签名未接，测试使用临时 Ed25519 密钥。

## 重点问题回答

**Dashboard 凭据能不能绕过 BOSS？**

3.0 API 层：不能，只有 actor.role=BOSS（admin 映射）才可审批。  
真实 dashboard HTTP 审批未单独复现，标记 PARTIAL。

**改审批内容能否复用签名？**

不能；签名绑定完整 payload 和 target hash，测试通过。

**重复审批会不会重复执行？**

不能；审批一次性消费，重复返回 `APPROVAL_CONSUMED`。
