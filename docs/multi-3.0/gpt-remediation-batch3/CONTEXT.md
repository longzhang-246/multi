# 上下文阈值接入 ContextManager

日期：2026-12-02  
状态：**启动时接线；动态热更新未实现**

## 代码

`src/server.ts` 启动 ContextManager 时读取 `multi3.settings3.get().contextThreshold`。

映射：

```text
contextPercent = round(contextThreshold * 100)
warning = contextPercent - 10
continuation = contextPercent
hardStop = contextPercent + 5
```

例如 settings3 阈值 0.8：

```text
warning 70
continuation 80
hardStop 85
```

ContextManager 已有真实 usage、检查点、Handoff、续接任务逻辑；本次把设置值接入其阈值。

## 未完成

- 修改 settings3 后不热更新 ContextManager；需要重启服务。
- 没有新增针对该接线的测试；依赖现有 context-thresholds/context-continuation 测试。
- 没有端到端证明“达到阈值→自动续接→继续开发”；现有测试只覆盖 ContextManager 本身。
- 原始需求/Plan 冻结保护依赖上层任务模型，尚未与新的 settings 接线联合测试。

## 测试

```text
Multi3：52/52 PASS
旧系统：436/436 PASS
```

## 结论

```text
阈值接线：已实现
动态更新：未实现
自动续接真实连续性：未完成
```
