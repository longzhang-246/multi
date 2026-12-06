import { ExecutionOutcome, ProviderKind } from './types';
import { ModelRecord, ModelRegistry, ModelRole } from './model-registry';

export type FailureType =
  | 'timeout'
  | 'quota_exhausted'
  | 'authentication_failed'
  | 'provider_unavailable'
  | 'rate_limited'
  | 'process_exit'
  | 'context_limit'
  | 'heartbeat_timeout'
  | 'file_validation'
  | 'test_failed'
  | 'budget_exhausted'
  | 'unknown';

export interface FailureClassification {
  type: FailureType;
  retryable: boolean;
  /** true 表示必须换 Provider；false 表示可同 Provider 重试。 */
  crossModelRequired: boolean;
  sameProviderRetryAllowed: boolean;
  reason: string;
}

export interface FailureInput {
  errorCode?: ExecutionOutcome['errorCode'];
  message?: string;
  blocked?: boolean;
  occurredAt?: string;
}

export interface FailureFallback {
  provider: ProviderKind;
  mode: 'cross_model' | 'same_model_retry';
  record: ModelRecord;
  reason: string;
}

/**
 * Provider 故障分类。
 * 额度/认证失败绝不能靠普通重试解决，也不能把同 Provider 重试标成跨模型接管。
 */
export class ProviderFailureHandler {
  classify(input: FailureInput): FailureClassification {
    const code = input.errorCode || '';
    const text = `${code} ${input.message || ''}`.toLowerCase();
    if (/test_failed/.test(code)) {
      return { type: 'test_failed', retryable: false, crossModelRequired: false, sameProviderRetryAllowed: false, reason: '测试失败由 Fixer/Review 处理，不触发 Provider 接管' };
    }
    if (/budget/.test(code) || /预算|budget/.test(text)) {
      return { type: 'budget_exhausted', retryable: false, crossModelRequired: false, sameProviderRetryAllowed: false, reason: '预算阻止，无付费调用' };
    }
    if (/quota|usage limit|额度|余额不足|积分不足|insufficient|402|payment required|credit/i.test(text) || code === 'quota') {
      return { type: 'quota_exhausted', retryable: false, crossModelRequired: true, sameProviderRetryAllowed: false, reason: '额度耗尽，禁止同 Provider 无限重试' };
    }
    if (/auth|401|403|认证|login|invalid api key|未配置/.test(text) || code === 'auth') {
      return { type: 'authentication_failed', retryable: false, crossModelRequired: true, sameProviderRetryAllowed: false, reason: '认证失败，禁止重复付费请求' };
    }
    if (/rate.?limit|429|too many requests/.test(text)) {
      return { type: 'rate_limited', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: 'Rate limit，可短重试或切换模型' };
    }
    if (/context|token limit|maximum context|too many tokens|上下文/.test(text)) {
      return { type: 'context_limit', retryable: false, crossModelRequired: true, sameProviderRetryAllowed: false, reason: '上下文超限，需要 Handoff 切换模型或续接' };
    }
    if (/heartbeat|no heartbeat|心跳/.test(text)) {
      return { type: 'heartbeat_timeout', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: 'Agent 心跳超时，可重试或切换' };
    }
    if (/exit|crash|killed|process.*(died|exit)|进程/.test(text)) {
      return { type: 'process_exit', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: 'Agent 进程异常退出' };
    }
    if (/file_validation/.test(code)) {
      return { type: 'file_validation', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: '生成代码未通过文件校验，由原成员按错误修正' };
    }
    if (/timeout|timed out|etimedout|abort/.test(text) || code === 'timeout') {
      return { type: 'timeout', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: 'API/执行超时' };
    }
    if (/network|econn|503|502|504|unavailable|服务不可用/.test(text) || code === 'network' || code === 'provider_error') {
      return { type: 'provider_unavailable', retryable: true, crossModelRequired: false, sameProviderRetryAllowed: true, reason: 'Provider 网络/服务异常' };
    }
    return { type: 'unknown', retryable: false, crossModelRequired: false, sameProviderRetryAllowed: false, reason: `未知失败: ${text.slice(0, 200)}` };
  }

  chooseFallback(
    registry: ModelRegistry,
    failedProvider: ProviderKind,
    role: ModelRole,
    classification: FailureClassification,
    preferred?: ProviderKind[],
    excluded: ReadonlySet<ProviderKind> = new Set(),
  ): FailureFallback | undefined {
    const candidates = registry.candidates(role).filter((record) => record.provider !== failedProvider && !excluded.has(record.provider) && (preferred === undefined || preferred.includes(record.provider)));
    if (candidates.length) {
      const preferredList = preferred ?? [];
      const rank = (provider: ProviderKind) => {
        const index = preferredList.indexOf(provider);
        return index >= 0 ? index : preferredList.length;
      };
      const record = candidates.sort((a, b) =>
        rank(a.provider) - rank(b.provider) || b.metrics.successRate - a.metrics.successRate,
      )[0];
      return {
        provider: record.provider,
        mode: 'cross_model',
        record,
        reason: `cross_model: ${failedProvider} → ${record.provider}; ${classification.reason}`,
      };
    }
    if (classification.sameProviderRetryAllowed && !excluded.has(failedProvider)) {
      const record = registry.get(failedProvider);
      if (record?.status === 'Online' && record.quota === 'ok') {
        return {
          provider: failedProvider,
          mode: 'same_model_retry',
          record,
          reason: `same_model_retry: ${failedProvider}; ${classification.reason}`,
        };
      }
    }
    return undefined;
  }
}
