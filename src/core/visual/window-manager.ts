import { VisualSessionManager } from './session-manager';
import { VisualWindowHost, VisualWindowInfo } from './types';

/**
 * 窗口只负责观察/控制，不拥有 Agent 生命周期。
 * closeWindow/attach 永远不调用 session.stop()。
 */
export class VisualWindowManager {
  private readonly windows = new Map<string, { sessionId: string; title: string }>();

  constructor(
    private readonly host: VisualWindowHost,
    private readonly sessions: VisualSessionManager,
    private readonly urlForSession: (sessionId: string) => string,
  ) {}

  async attach(sessionId: string): Promise<string> {
    const existing = [...this.windows.entries()].find(([, value]) => value.sessionId === sessionId);
    if (existing) {
      await this.host.focus(existing[0]);
      return existing[0];
    }
    const session = this.sessions.attach(sessionId);
    const title = `${session.identity.agentName} · ${session.identity.provider}${session.identity.model ? ` / ${session.identity.model}` : ''}`;
    const windowId = await this.host.open(session, title, this.urlForSession(sessionId));
    this.windows.set(windowId, { sessionId, title });
    this.sessions.setWindow(sessionId, windowId);
    return windowId;
  }

  async closeWindow(windowId: string): Promise<void> {
    const entry = this.windows.get(windowId);
    this.windows.delete(windowId);
    try {
      await this.host.close(windowId);
    } finally {
      if (entry) this.sessions.detach(entry.sessionId, windowId);
    }
  }

  async handleWindowClosed(windowId: string): Promise<void> {
    const entry = this.windows.get(windowId);
    if (!entry) return;
    this.windows.delete(windowId);
    this.sessions.detach(entry.sessionId, windowId);
  }

  async focus(windowId: string): Promise<void> {
    await this.host.focus(windowId);
  }

  list(): VisualWindowInfo[] {
    return [...this.windows.entries()].map(([windowId, value]) => ({
      windowId,
      sessionId: value.sessionId,
      title: value.title,
      state: this.sessions.get(value.sessionId)?.state || 'failed',
    }));
  }

  windowForSession(sessionId: string): string | undefined {
    return [...this.windows.entries()].find(([, value]) => value.sessionId === sessionId)?.[0];
  }
}
