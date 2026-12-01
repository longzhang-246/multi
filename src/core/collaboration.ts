import fs from 'node:fs';
import path from 'node:path';
import { redactSecrets } from './security';
import { AgentMessage, AgentMessageType, Conversation } from './types';

const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;

function assertId(value: string, label: string): void {
  if (!value || !SAFE_ID.test(value)) throw new Error(`${label} 非法`);
}

function nowIso(): string {
  return new Date().toISOString();
}

function newId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Append-only project conversation store. Conversations are isolated by projectId
 * and never stored in the global settings file. Message content is redacted before
 * it is written so an accidental credential paste cannot enter chat history.
 */
export class CollaborationStore {
  constructor(private readonly baseDir: string) {}

  private projectDir(projectId: string): string {
    assertId(projectId, 'projectId');
    return path.join(this.baseDir, 'runs', 'projects', projectId, 'collaboration');
  }

  private indexFile(projectId: string): string {
    return path.join(this.projectDir(projectId), 'conversations.json');
  }

  private messagesFile(projectId: string, conversationId: string): string {
    assertId(conversationId, 'conversationId');
    return path.join(this.projectDir(projectId), `${conversationId}.jsonl`);
  }

  private readIndex(projectId: string): Conversation[] {
    const file = this.indexFile(projectId);
    if (!fs.existsSync(file)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      return Array.isArray(parsed) ? parsed as Conversation[] : [];
    } catch {
      return [];
    }
  }

  private writeIndex(projectId: string, conversations: Conversation[]): void {
    const dir = this.projectDir(projectId);
    fs.mkdirSync(dir, { recursive: true });
    const file = this.indexFile(projectId);
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(conversations, null, 2), 'utf8');
    fs.renameSync(tmp, file);
  }

  ensureDefault(projectId: string): Conversation {
    const existing = this.listConversations(projectId);
    if (existing.length) return existing[0];
    return this.createConversation(projectId, '项目协作');
  }

  listConversations(projectId: string): Conversation[] {
    return this.readIndex(projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }

  createConversation(projectId: string, title = '项目协作'): Conversation {
    const conversations = this.readIndex(projectId);
    const at = nowIso();
    const conversation: Conversation = {
      id: newId('conv'), projectId, title: redactSecrets(String(title || '项目协作')).slice(0, 120),
      createdAt: at, updatedAt: at,
    };
    conversations.push(conversation);
    this.writeIndex(projectId, conversations);
    fs.mkdirSync(this.projectDir(projectId), { recursive: true });
    fs.appendFileSync(this.messagesFile(projectId, conversation.id), '', 'utf8');
    return conversation;
  }

  appendMessage(projectId: string, conversationId: string, input: {
    senderAgentId?: string;
    receiverAgentId?: string;
    senderRole?: string;
    baselineId?: string;
    baselineVersion?: number;
    runId?: string;
    taskId?: string;
    messageType?: AgentMessageType;
    content: string;
  }): AgentMessage {
    const conversation = this.listConversations(projectId).find((item) => item.id === conversationId);
    if (!conversation) throw new Error('会话不存在');
    const content = redactSecrets(String(input.content || '').trim()).slice(0, 20000);
    if (!content) throw new Error('消息内容不能为空');
    if (input.messageType === 'requirement_update' && (!input.baselineId || !input.baselineVersion)) {
      throw new Error('需求变更消息必须绑定 baselineId 与 baselineVersion');
    }
    const message: AgentMessage = {
      id: newId('msg'), projectId, conversationId,
      runId: input.runId, taskId: input.taskId,
      senderAgentId: input.senderAgentId, receiverAgentId: input.receiverAgentId,
      senderRole: input.senderRole, baselineId: input.baselineId, baselineVersion: input.baselineVersion,
      messageType: input.messageType || (input.senderAgentId ? 'agent_message' : 'user_message'),
      content, createdAt: nowIso(),
    };
    fs.appendFileSync(this.messagesFile(projectId, conversationId), `${JSON.stringify(message)}\n`, 'utf8');
    conversation.updatedAt = message.createdAt;
    this.writeIndex(projectId, this.readIndex(projectId).map((item) => item.id === conversation.id ? conversation : item));
    return message;
  }

  listMessages(projectId: string, conversationId: string, limit = 500): AgentMessage[] {
    const file = this.messagesFile(projectId, conversationId);
    if (!fs.existsSync(file)) return [];
    const messages: AgentMessage[] = [];
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { messages.push(JSON.parse(line) as AgentMessage); } catch { /* ignore malformed line */ }
    }
    return messages.slice(-Math.max(1, Math.min(2000, limit)));
  }

  /** Deterministic summary for long-chat context; never invents an AI-authored summary. */
  summarize(projectId: string, conversationId: string): {
    conversationId: string;
    messageCount: number;
    participants: string[];
    lastUserMessage?: string;
    lastAgentMessage?: string;
    updatedAt: string;
  } {
    const conversation = this.listConversations(projectId).find((item) => item.id === conversationId);
    if (!conversation) throw new Error('会话不存在');
    const messages = this.listMessages(projectId, conversationId, 2000);
    const participants = [...new Set(messages.map((message) => message.senderAgentId || 'user'))];
    const lastUser = [...messages].reverse().find((message) => !message.senderAgentId);
    const lastAgent = [...messages].reverse().find((message) => Boolean(message.senderAgentId));
    return {
      conversationId,
      messageCount: messages.length,
      participants,
      lastUserMessage: lastUser?.content.slice(0, 500),
      lastAgentMessage: lastAgent?.content.slice(0, 500),
      updatedAt: conversation.updatedAt,
    };
  }

  /** Remove project chat files as part of an explicit permanent project purge. */
  deleteProject(projectId: string): void {
    assertId(projectId, 'projectId');
    fs.rmSync(this.projectDir(projectId), { recursive: true, force: true });
  }
}
