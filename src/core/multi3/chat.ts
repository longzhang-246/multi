import crypto from 'node:crypto';
import { AuditLog } from './audit';
import { Multi3Db, now, transaction } from './db';

export interface SendMessageInput {
  conversationId: string;
  senderType: 'USER' | 'AI' | 'SYSTEM';
  senderId?: string;
  content: string;
  mentionedAgentIds: string[];
  requestId: string;
}

export class ChatService {
  constructor(private readonly db: Multi3Db, private readonly audit: AuditLog) {}

  createConversation(projectId: string, name: string): string {
    const id = crypto.randomUUID();
    this.db.prepare('INSERT INTO conversations (id,project_id,name,created_at) VALUES (?,?,?,?)').run(id, projectId, name, now());
    return id;
  }

  conversations(projectId: string): any[] {
    return this.db.prepare('SELECT id,project_id,name,created_at FROM conversations WHERE project_id=? ORDER BY created_at DESC').all(projectId);
  }

  send(input: SendMessageInput): { messageId: string; dispatchIds: string[]; duplicate: boolean } {
    return transaction(this.db, () => {
      const existing = this.db.prepare('SELECT id FROM chat_messages WHERE request_id=?').get(input.requestId) as any;
      if (existing) {
        const dispatches = this.db.prepare('SELECT id FROM chat_dispatches WHERE message_id=?').all(existing.id) as any[];
        return { messageId: existing.id, dispatchIds: dispatches.map(d => d.id), duplicate: true };
      }
      const conversation = this.db.prepare('SELECT * FROM conversations WHERE id=?').get(input.conversationId) as any;
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      const mentions = [...new Set(input.mentionedAgentIds)];
      for (const agentId of mentions) {
        const member = this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(conversation.project_id, agentId);
        if (!member) throw new Error(`AGENT_NOT_IN_PROJECT:${agentId}`);
      }
      const messageId = crypto.randomUUID();
      this.db.prepare('INSERT INTO chat_messages (id,conversation_id,sender_type,sender_id,content,mentioned_agent_ids_json,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(messageId, input.conversationId, input.senderType, input.senderId ?? null, input.content, JSON.stringify(mentions), input.requestId, now());
      const dispatchIds: string[] = [];
      for (const agentId of mentions) {
        const dispatchId = crypto.randomUUID();
        this.db.prepare('INSERT INTO chat_dispatches (id,message_id,requested_agent_id,status,created_at) VALUES (?,?,?,?,?)')
          .run(dispatchId, messageId, agentId, 'PENDING', now());
        dispatchIds.push(dispatchId);
      }
      this.audit.append({ projectId: conversation.project_id, correlationId: crypto.randomUUID(), actorType: input.senderType === 'USER' ? 'BOSS' : input.senderType === 'AI' ? 'AI' : 'SYSTEM', actorId: input.senderId, action: 'CHAT_MESSAGE_SENT', targetType: 'CHAT_MESSAGE', targetId: messageId, result: 'OK' });
      return { messageId, dispatchIds, duplicate: false };
    });
  }

  dispatchPlan(projectId: string, conversationId: string, planVersionId: string): { dispatchIds: string[]; duplicate: boolean } {
    return transaction(this.db, () => {
      const conversation = this.db.prepare('SELECT * FROM conversations WHERE id=? AND project_id=?').get(conversationId, projectId) as any;
      if (!conversation) throw new Error('CONVERSATION_NOT_FOUND');
      const plan = this.db.prepare('SELECT v.id,v.status,v.plan_id,p.project_id FROM plan_versions v JOIN plans p ON p.id=v.plan_id WHERE v.id=?').get(planVersionId) as any;
      if (!plan) throw new Error('PLAN_NOT_FOUND');
      if (plan.project_id !== projectId) throw new Error('DISPATCH_PROJECT_MISMATCH');
      if (plan.status !== 'ACTIVE') throw new Error('PLAN_NOT_ACTIVE');
      const tasks = this.db.prepare('SELECT * FROM plan_tasks WHERE plan_version_id=? ORDER BY task_key').all(planVersionId) as any[];
      if (!tasks.length) throw new Error('PLAN_HAS_NO_TASKS');
      const existing = this.db.prepare('SELECT id FROM chat_dispatches WHERE plan_version_id=? AND plan_task_id IS NOT NULL').all(planVersionId) as any[];
      if (existing.length === tasks.length) return { dispatchIds: existing.map(d => d.id), duplicate: true };
      const messageId = crypto.randomUUID();
      this.db.prepare('INSERT INTO chat_messages (id,conversation_id,sender_type,sender_id,content,mentioned_agent_ids_json,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(messageId, conversationId, 'SYSTEM', 'boss', `BOSS 已批准 Plan ${planVersionId}，正式派发`, '[]', `plan-dispatch:${conversationId}:${planVersionId}`, now());
      const dispatchIds: string[] = [];
      for (const task of tasks) {
        const dup = this.db.prepare('SELECT id FROM chat_dispatches WHERE plan_task_id=?').get(task.id) as any;
        if (dup) { dispatchIds.push(dup.id); continue; }
        if (!this.db.prepare('SELECT 1 FROM project_agents WHERE project_id=? AND agent_id=?').get(projectId, task.owner_agent_id)) throw new Error(`DISPATCH_OWNER_NOT_IN_PROJECT:${task.owner_agent_id}`);
        const dispatchId = crypto.randomUUID();
        this.db.prepare('INSERT INTO chat_dispatches (id,message_id,requested_agent_id,status,created_at,plan_version_id,plan_task_id) VALUES (?,?,?,?,?,?,?)')
          .run(dispatchId, messageId, task.owner_agent_id, 'PENDING', now(), planVersionId, task.id);
        dispatchIds.push(dispatchId);
      }
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'PLAN_DISPATCHED', targetType: 'PLAN_VERSION', targetId: planVersionId, result: 'OK' });
      return { dispatchIds, duplicate: false };
    });
  }

  bindToTask(dispatchId: string, planVersionId: string, taskId: string, projectId: string): void {
    transaction(this.db, () => {
      const dispatch = this.db.prepare('SELECT * FROM chat_dispatches WHERE id=?').get(dispatchId) as any;
      if (!dispatch) throw new Error('DISPATCH_NOT_FOUND');
      if (dispatch.plan_task_id) throw new Error('DISPATCH_ALREADY_BOUND');
      const task = this.db.prepare(`SELECT t.id,t.plan_version_id,t.owner_agent_id,p.project_id,v.status
        FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id JOIN plans p ON p.id=v.plan_id
        WHERE t.id=? AND t.plan_version_id=?`).get(taskId, planVersionId) as any;
      if (!task) throw new Error('PLAN_TASK_NOT_FOUND');
      if (task.project_id !== projectId) throw new Error('DISPATCH_PROJECT_MISMATCH');
      if (task.status !== 'ACTIVE') throw new Error('PLAN_NOT_ACTIVE');
      if (task.owner_agent_id !== dispatch.requested_agent_id) throw new Error('DISPATCH_OWNER_MISMATCH');
      this.db.prepare('UPDATE chat_dispatches SET plan_version_id=?,plan_task_id=? WHERE id=?').run(planVersionId, taskId, dispatchId);
      this.audit.append({ projectId, correlationId: crypto.randomUUID(), actorType: 'BOSS', action: 'DISPATCH_BOUND_TO_TASK', targetType: 'DISPATCH', targetId: dispatchId, afterHash: taskId, result: 'OK' });
    });
  }

  complete(dispatchId: string, actualAgentId: string, provider: string, model: string, content: string): { replyId: string } {
    return transaction(this.db, () => {
      const dispatch = this.db.prepare('SELECT * FROM chat_dispatches WHERE id=?').get(dispatchId) as any;
      if (!dispatch) throw new Error('DISPATCH_NOT_FOUND');
      if (dispatch.status !== 'PENDING') throw new Error('DISPATCH_NOT_PENDING');
      if (actualAgentId !== dispatch.requested_agent_id) throw new Error('SILENT_FALLBACK_FORBIDDEN');
      if (dispatch.plan_task_id) {
        const task = this.db.prepare(`SELECT t.status,v.status AS planStatus,t.owner_agent_id FROM plan_tasks t JOIN plan_versions v ON v.id=t.plan_version_id WHERE t.id=?`).get(dispatch.plan_task_id) as any;
        if (!task || task.planStatus !== 'ACTIVE' || task.owner_agent_id !== dispatch.requested_agent_id) throw new Error('DISPATCH_BINDING_INVALID');
      }
      const message = this.db.prepare('SELECT * FROM chat_messages WHERE id=?').get(dispatch.message_id) as any;
      const replyId = crypto.randomUUID();
      this.db.prepare('INSERT INTO chat_messages (id,conversation_id,sender_type,sender_id,content,mentioned_agent_ids_json,request_id,created_at) VALUES (?,?,?,?,?,?,?,?)')
        .run(replyId, message.conversation_id, 'AI', actualAgentId, content, '[]', `reply:${dispatchId}`, now());
      this.db.prepare("UPDATE chat_dispatches SET actual_agent_id=?,provider=?,model=?,status='COMPLETED' WHERE id=?").run(actualAgentId, provider, model, dispatchId);
      this.audit.append({ correlationId: crypto.randomUUID(), actorType: 'AI', actorId: actualAgentId, action: 'CHAT_REPLY_SENT', targetType: 'DISPATCH', targetId: dispatchId, result: 'OK' });
      return { replyId };
    });
  }

  fail(dispatchId: string, error: string): void {
    const dispatch = this.db.prepare('SELECT * FROM chat_dispatches WHERE id=?').get(dispatchId) as any;
    if (!dispatch) throw new Error('DISPATCH_NOT_FOUND');
    this.db.prepare("UPDATE chat_dispatches SET status='FAILED',error=? WHERE id=?").run(error, dispatchId);
  }

  dispatches(conversationId: string): any[] {
    return this.db.prepare(`SELECT d.* FROM chat_dispatches d JOIN chat_messages m ON m.id=d.message_id WHERE m.conversation_id=? ORDER BY d.created_at ASC`).all(conversationId);
  }

  messages(conversationId: string): any[] {
    return this.db.prepare('SELECT * FROM chat_messages WHERE conversation_id=? ORDER BY created_at ASC').all(conversationId);
  }
}
