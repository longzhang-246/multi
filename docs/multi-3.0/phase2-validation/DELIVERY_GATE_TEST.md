# T08 交付门禁专项验证

日期：2026-12-02  
结论：**真实文件/SHA/空清单/签收通过；Waiver 与完整真实 Run 未验证**

## 代码

```text
src/core/multi3/delivery.ts
src/core/multi3/approvals.ts
src/core/multi3/e2e.test.ts
```

## 数据库

```text
expected_artifacts
deliveries
actual_artifacts
delivery_waivers
```

## 测试

```text
node dist/tests/multi3/delivery.test.js PASS
node dist/tests/multi3/e2e.test.js      PASS
```

日志：`logs/multi3/delivery.test.log`、`e2e.test.log`。

## 已验证

- Plan 声明 expected artifact。
- 真实文件存在、大小、SHA-256 被扫描。
- 空预期清单 → BLOCKED。
- 文件缺失 → BLOCKED。
- 路径 `..`、绝对路径、reparse 逃逸拒绝。
- actual artifacts 由扫描结果写库。
- 交付必须 PASSED 才能 BOSS 签收。
- 签收审批绑定 deliveryId + manifest hash。
- E2E：真实写 `dist/app.exe`，扫描、签收、DELIVERED。

## 未验证

1. `delivery_waivers` 表存在，但 3.0 没有测试“签名 Waiver”完整流程。
2. 没有替换文件后复用旧交付哈希的真实测试。
3. 没有“任务完成但最终审查失败”的完整交付阻断 E2E。
4. E2E 使用 Scripted/FileWritingRuntime，不是真实 AI。
5. 没有真实 MSI 产物作为交付 artifact。

## 重点问题回答

**没有交付文件能否通过？**

不能；空预期/缺失文件均 BLOCKED。

**文件替换后旧哈希能否通过？**

当前扫描每次重新计算 SHA；没有缓存复用路径。但没有专门的替换回归测试，标记未验证。

**任务完成但审查失败能否交付？**

服务层要求交付 PASSED + BOSS 审批；完整审查失败链未在 E2E 组合，标记 PARTIAL。
