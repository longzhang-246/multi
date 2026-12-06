export type ConnectorKind = 'codex-cli' | 'lobster' | 'workbuddy' | 'custom-cli';

export interface ConnectorHealth {
  available: boolean;
  authenticated: boolean;
  status: 'connected' | 'unavailable' | 'not_configured' | 'error';
  reason: string;
  checkedAt: string;
}

export interface ConnectorCapability {
  name: string;
  supported: boolean;
  reason?: string;
}

export interface ExternalConnector {
  id: string;
  kind: ConnectorKind;
  label: string;
  health(): Promise<ConnectorHealth>;
  capabilities(): ConnectorCapability[];
}
