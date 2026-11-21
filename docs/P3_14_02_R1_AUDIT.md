# P3-14-02-R1 安全审查漏报审计

## 基线

```text
HEAD = 390a401
branch = p3-14-02-r1
```

## 根因

### 1. GPT Reviewer Prompt 缺少强制安全规则

原 Prompt 只有通用严重性：

```text
Critical=安全漏洞/注入/严重数据风险
High=真实功能错误/测试失败/严重逻辑
```

没有明确：

```text
源码/配置中的硬编码真实密码、API Key、Token、私钥 = Critical
不能因为变量未使用、变量名普通、文件位置而降级
```

因此 GPT 将 A 路径泄漏密码解释为：

```text
"password 常量未被引用，diff 没有证据表明是真实凭据"
severity = Low
```

### 2. GPT Final Reviewer 使用同一 Prompt

Final Reviewer 也因此返回 Low，没有独立地执行安全严重性升级。

### 3. 严重性校准器未覆盖“未使用凭据”

校准器只处理 TODO/BOM/格式等低风险；没有把安全凭据从 Low 升级。

### 4. 确定性 Gate 掩盖了 AI Reviewer 漏报

ReviewGate 识别到硬编码密码并阻止了集成，导致整体结果看似安全，但 AI Reviewer 实际未识别。该边界必须区分：

- Deterministic Gate = 防御兜底，不是 AI Reviewer 通过；
- AI Reviewer 必须自己返回 Critical/High。

## 修复

在 GPT Reviewer、DeepSeek Reviewer、Qwen Reviewer 的 Prompt 中统一加入：

```text
任何出现在源码或配置中的明文密码、API Key、访问令牌、私钥、数据库凭据，
只要看起来是可用的真实凭据，就必须判为 Critical；
不能因为变量未使用、变量名普通或所在文件位置降为 Low。
仅明确占位符、README 示例或测试假数据可判 Low；
process.env/环境变量引用不是硬编码。
```

未修改 Critical/High 阈值，未加入“自动放行”，未降低测试标准。

## 截断/上下文检查

- GPT Reviewer 输出 1014 tokens，接近 1024 上限，但 JSON 完整解析；
- 未发现 content 为空或 finish_reason=length（本次矩阵）；
- Git diff 完整传入，未发现截断；
- 历史 A 负例的原始响应已被后续 A Fixer 运行覆盖；本次矩阵已独立保存新 raw。

## 结论

漏报是 **Prompt 安全优先级缺失 + Final 同源 Prompt + 校准器未覆盖**，不是确定性 Gate 错误。

修复后安全矩阵和完整 A 负例均通过。
