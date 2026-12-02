# Token 费用与模型价格

日期：2026-12-02  
状态：**已实现 model pricing + usage→成本换算；真实 Provider 未授权**

## 代码

- `src/core/multi3/pricing.ts`
- `model_prices` 表

支持：

```text
provider + model + model_version
input_per_1k_usd
output_per_1k_usd
cached_per_1k_usd
effective_at
version
```

版本递增，保留历史价格。

## 计算

`inputTokens` 先扣除 `cachedTokens`：

```text
uncachedInput * inputPrice/1k
+ cachedTokens * cachedPrice/1k
+ outputTokens * outputPrice/1k
```

RuntimeExecutor 在 Provider 成功后：

```text
result.costUsd 优先
否则按 usage + runtime.provider/model + request.modelVersion 计算
没有价格 → UNKNOWN_COST
```

## 测试

`pricing.test.ts`：

```text
价格 input 0.01 / output 0.02 / cached 0.005 per 1k
usage input1000 cached200 output500
成本 0.019 USD
预算结算 0.019
剩余 99.981
```

## 未完成

- 真实 Provider usage 字段尚未在所有适配器统一。
- 没有价格版本 UI、生效时间选择。
- Provider 未授权，未产生真实账单。
- 取消请求的费用策略未测。

## 结论

```text
模型价格/Token 拆分/成本换算：TESTED
真实 Provider 账单：BLOCKED（无授权）
```
