import { Provider, ProviderKind, ProviderRunContext } from '../types';
import { createProvider } from '../providers';
import { AgentRuntime, RuntimeRequest, RuntimeResult } from './runtime';

export interface ProviderContextFactory {
  (request: RuntimeRequest, signal: AbortSignal): ProviderRunContext;
}

export class ProviderAgentRuntime implements AgentRuntime {
  readonly id: string;
  readonly provider: string;
  readonly model: string;

  readonly modelVersion?: string;
  constructor(private readonly backend: Provider, private readonly contextFactory: ProviderContextFactory, model: string, modelVersion: string) {
    this.id = `provider:${backend.kind}`;
    this.provider = backend.kind;
    this.model = model;
    this.modelVersion = modelVersion;
  }

  async run(request: RuntimeRequest, signal: AbortSignal): Promise<RuntimeResult> {
    const health = await this.backend.health();
    if (!health.available || !health.authenticated) throw new Error(`PROVIDER_UNAVAILABLE:${health.reason || health.kind}`);
    const context = this.contextFactory(request, signal);
    const result = await this.backend.run(context);
    if (!result.ok) throw new Error(`PROVIDER_FAILED:${result.errorCode || result.summary}`);
    return {
      text: result.summary,
      files: [],
      usage: result.usage ? {
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
      } : undefined,
    };
  }
}

export function createProviderRuntime(kind: ProviderKind, contextFactory: ProviderContextFactory, model: string, modelVersion: string): ProviderAgentRuntime {
  return new ProviderAgentRuntime(createProvider(kind), contextFactory, model, modelVersion);
}
