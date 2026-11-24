import { CodexProvider } from '../providers/codex';
import { ConnectorCapability, ConnectorHealth, ExternalConnector } from './types';

function now(): string { return new Date().toISOString(); }

class CodexConnector implements ExternalConnector {
  readonly id = 'connector-codex';
  readonly kind = 'codex-cli' as const;
  readonly label = 'Codex CLI';
  async health(): Promise<ConnectorHealth> {
    try {
      const health = await new CodexProvider().health();
      return {
        available: health.available,
        authenticated: health.authenticated,
        status: health.available && health.authenticated ? 'connected' : health.available ? 'unavailable' : 'not_configured',
        reason: health.reason || '',
        checkedAt: now(),
      };
    } catch (error) {
      return { available: false, authenticated: false, status: 'error', reason: String(error), checkedAt: now() };
    }
  }
  capabilities(): ConnectorCapability[] {
    return [
      { name: 'execute', supported: true },
      { name: 'terminal', supported: true },
      { name: 'cancel', supported: true },
      { name: 'resume', supported: true },
      { name: 'sendMessage', supported: false, reason: 'CLI 通过任务执行交互，不是常驻消息通道' },
    ];
  }
}

class UnavailableConnector implements ExternalConnector {
  constructor(readonly id: string, readonly kind: ExternalConnector['kind'], readonly label: string, private readonly missing: string) {}
  async health(): Promise<ConnectorHealth> {
    return { available: false, authenticated: false, status: 'not_configured', reason: this.missing, checkedAt: now() };
  }
  capabilities(): ConnectorCapability[] {
    return ['execute', 'cancel', 'resume', 'sendMessage', 'receiveMessage'].map((name) => ({
      name, supported: false, reason: this.missing,
    }));
  }
}

export class ConnectorRegistry {
  private readonly connectors = new Map<string, ExternalConnector>();

  constructor() {
    for (const connector of [
      new CodexConnector(),
      new UnavailableConnector('connector-lobster', 'lobster', 'LobsterAI', '未配置 LobsterAI 官方 CLI/API 接入与授权'),
      new UnavailableConnector('connector-workbuddy', 'workbuddy', 'WorkBuddy', '未配置 WorkBuddy 官方接入与授权'),
    ]) this.connectors.set(connector.id, connector);
  }

  list(): ExternalConnector[] { return [...this.connectors.values()]; }

  async snapshot(): Promise<Array<{ id: string; kind: string; label: string; health: ConnectorHealth; capabilities: ConnectorCapability[] }>> {
    return Promise.all(this.list().map(async (connector) => ({
      id: connector.id, kind: connector.kind, label: connector.label,
      health: await connector.health(), capabilities: connector.capabilities(),
    })));
  }
}
