# P3-14-04-C-R26-3D 预算日期缺陷修复

## 问题

`BudgetGuard.todayKey()` 使用本地日期，而 `ProviderUsage.createdAt` 来自 `nowIso()` 的 UTC 日期。跨本地午夜但 UTC 仍是前一日时，当天 usage 被错误过滤。

## 修复

保留本地日语义：

- `localDateKey(date)` 统一生成 `YYYY-MM-DD` 本地日期；
- `usageDateKey(createdAt)` 将 ISO 时间转成本地日期键；
- `BudgetGuard` 支持注入时钟 `clock`，默认 `new Date()`；
- `BudgetManager` 将时钟传给父类；
- 无效日期不计数，不再使用 `slice(0,10)` 直接比较 UTC 字符串。

## 兼容性

历史 usage 的 `createdAt` 仍是 ISO UTC 时间，读取时转换为本地日期，不需要迁移数据。

## 测试

新增：

- 本地午夜后/前；
- UTC 日期与本地日期不同；
- 无效日期不计数；
- 重启后读取历史记录。

结果：

```text
budget-manager.test.js
# tests 5
# pass 5
# fail 0
```

串行全量：

```text
# tests 177
# pass 177
# fail 0
```

## 文件

- `src/core/budget.ts`
- `src/core/budget-manager.ts`
- `tests/budget-manager.test.ts`
- `docs/evidence/budget-date-fix/budget-tests.txt`
- `docs/evidence/budget-date-fix/serial-full.txt`

## 未涉及

未修改 Store 持久化、AuditContext、测试阈值或默认并行配置。
