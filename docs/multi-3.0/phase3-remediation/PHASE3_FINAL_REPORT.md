# Multi 3.0 第三阶段整改报告（进行中）

日期：2026-12-02  
分支：`feature/multi-3.0`  
状态：**IN_PROGRESS，不是最终完成**

## 任务书数量差异

任务书称 35 项，但 A–F 实际列出 33 项：

```text
A 10 + B 8 + C 5 + D 3 + E 3 + F 4 = 33
```

没有擅自补造两项，账本保留 33 项并注明差异。

## 账本状态

```text
TESTED：3（CORE-01、CORE-03、CORE-04）
IMPLEMENTED：1（WIN-01）
IN_PROGRESS：1（UI-01）
NOT_STARTED：28
COMPLETED：0
```

## 本轮实际修改

### UI-01

- `dashboard/ui/shell.js` 主菜单改为六项：
  - 工作台
  - 我的项目
  - AI 群聊
  - AI 团队
  - 我的成果
  - 设置
- 六项链接到现有真实页面。
- UI 测试拉取真实 shell.js 校验六个标签。

仍未完成：六个页面本身的功能接入。

### CORE-01

`src/core/multi3/tasks.ts` 新增：

- pause
- resume
- retry

测试：PAUSED→READY、FAILED→READY。

仍未完成：自动退避、超时取消真实 Worker。

### CORE-03

`src/core/multi3/outbox-relay.ts`：

- 成功 publish
- 失败 attempt
- 达到上限 dead letter
- 已发布/死信不重复

测试通过。

### CORE-04

`src/core/multi3/handoff.ts`：

- BOSS 审批消费
- content hash 绑定
- PROPOSED Plan 更新 owner
- 已批准 Plan 拒绝直接交接

测试通过。

### WIN-01

`windows-install-test.ps1` 检查 msiexec 安装/卸载退出码，非 0 抛错。

未执行真实安装，仍 BLOCKED。

## 测试

```text
phase3-core.test PASS
ui.test PASS
```

日志在 `TEST_LOGS/`。

## 未完成

- UI-02～UI-10 页面功能
- CORE-02/05/06/07/08 收口
- AI-01～AI-05 真实 AI
- MIG-01～MIG-03 完整迁移
- WIN-02/03 真实安装
- TEST-01～TEST-04 真实项目

## 结论

```text
第三阶段：已启动，完成少量核心整改
60 项旧账本：保留
35/33 项新账本：0 COMPLETED
正式发布：禁止
```

本报告不是最终交付，仍需继续整改与独立验收。
