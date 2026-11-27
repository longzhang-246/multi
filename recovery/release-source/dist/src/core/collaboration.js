"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.CollaborationStore = void 0;
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const security_1 = require("./security");
const SAFE_ID = /^[A-Za-z0-9_.:-]+$/;
function assertId(value, label) {
    if (!value || !SAFE_ID.test(value))
        throw new Error(`${label} 非法`);
}
function nowIso() {
    return new Date().toISOString();
}
function newId(prefix) {
    return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}
/**
 * Append-only project conversation store. Conversations are isolated by projectId
 * and never stored in the global settings file. Message content is redacted before
 * it is written so an accidental credential paste cannot enter chat history.
 */
class CollaborationStore {
    baseDir;
    constructor(baseDir) {
        this.baseDir = baseDir;
    }
    projectDir(projectId) {
        assertId(projectId, 'projectId');
        return node_path_1.default.join(this.baseDir, 'runs', 'projects', projectId, 'collaboration');
    }
    indexFile(projectId) {
        return node_path_1.default.join(this.projectDir(projectId), 'conversations.json');
    }
    messagesFile(projectId, conversationId) {
        assertId(conversationId, 'conversationId');
        return node_path_1.default.join(this.projectDir(projectId), `${conversationId}.jsonl`);
    }
    readIndex(projectId) {
        const file = this.indexFile(projectId);
        if (!node_fs_1.default.existsSync(file))
            return [];
        try {
            const parsed = JSON.parse(node_fs_1.default.readFileSync(file, 'utf8'));
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            return [];
        }
    }
    writeIndex(projectId, conversations) {
        const dir = this.projectDir(projectId);
        node_fs_1.default.mkdirSync(dir, { recursive: true });
        const file = this.indexFile(projectId);
        const tmp = `${file}.${process.pid}.tmp`;
        node_fs_1.default.writeFileSync(tmp, JSON.stringify(conversations, null, 2), 'utf8');
        node_fs_1.default.renameSync(tmp, file);
    }
    ensureDefault(projectId) {
        const existing = this.listConversations(projectId);
        if (existing.length)
            return existing[0];
        return this.createConversation(projectId, '项目协作');
    }
    listConversations(projectId) {
        return this.readIndex(projectId).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    }
    createConversation(projectId, title = '项目协作') {
        const conversations = this.readIndex(projectId);
        const at = nowIso();
        const conversation = {
            id: newId('conv'), projectId, title: (0, security_1.redactSecrets)(String(title || '项目协作')).slice(0, 120),
            createdAt: at, updatedAt: at,
        };
        conversations.push(conversation);
        this.writeIndex(projectId, conversations);
        node_fs_1.default.mkdirSync(this.projectDir(projectId), { recursive: true });
        node_fs_1.default.appendFileSync(this.messagesFile(projectId, conversation.id), '', 'utf8');
        return conversation;
    }
    appendMessage(projectId, conversationId, input) {
        const conversation = this.listConversations(projectId).find((item) => item.id === conversationId);
        if (!conversation)
            throw new Error('会话不存在');
        const content = (0, security_1.redactSecrets)(String(input.content || '').trim()).slice(0, 20000);
        if (!content)
            throw new Error('消息内容不能为空');
        const message = {
            id: newId('msg'), projectId, conversationId,
            runId: input.runId, taskId: input.taskId,
            senderAgentId: input.senderAgentId, receiverAgentId: input.receiverAgentId,
            messageType: input.messageType || (input.senderAgentId ? 'agent_message' : 'user_message'),
            content, createdAt: nowIso(),
            attachment: input.attachment,
            quote: input.quote && typeof input.quote === 'object'
                ? { name: String(input.quote.name || '').slice(0, 120), text: String(input.quote.text || '').slice(0, 600) }
                : undefined,
        };
        node_fs_1.default.appendFileSync(this.messagesFile(projectId, conversationId), `${JSON.stringify(message)}\n`, 'utf8');
        conversation.updatedAt = message.createdAt;
        this.writeIndex(projectId, this.readIndex(projectId).map((item) => item.id === conversation.id ? conversation : item));
        return message;
    }
    clearMessages(projectId, conversationId) {
        assertId(projectId, 'projectId');
        assertId(conversationId, 'conversationId');
        const conversation = this.listConversations(projectId).find((item) => item.id === conversationId);
        if (!conversation)
            throw new Error('会话不存在');
        node_fs_1.default.rmSync(this.messagesFile(projectId, conversationId), { force: true });
        conversation.updatedAt = nowIso();
        this.writeIndex(projectId, this.readIndex(projectId).map((item) => item.id === conversation.id ? conversation : item));
        return { cleared: true };
    }
    listMessages(projectId, conversationId, limit = 500) {
        return this.readMessages(projectId, conversationId).slice(-Math.max(1, Math.min(2000, limit)));
    }
    searchMessages(projectId, conversationId, query) {
        const keyword = query.toLowerCase();
        return this.readMessages(projectId, conversationId)
            .filter((message) => ['user_message', 'agent_message'].includes(message.messageType) &&
                typeof message.content === 'string' && message.content.toLowerCase().includes(keyword))
            .slice(-100).reverse();
    }
    readMessages(projectId, conversationId) {
        const file = this.messagesFile(projectId, conversationId);
        if (!node_fs_1.default.existsSync(file))
            return [];
        const messages = [];
        for (const line of node_fs_1.default.readFileSync(file, 'utf8').split('\n')) {
            if (!line.trim())
                continue;
            try {
                messages.push(JSON.parse(line));
            }
            catch { /* ignore malformed line */ }
        }
        return messages;
    }
    /** Deterministic summary for long-chat context; never invents an AI-authored summary. */
    summarize(projectId, conversationId) {
        const conversation = this.listConversations(projectId).find((item) => item.id === conversationId);
        if (!conversation)
            throw new Error('会话不存在');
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
    deleteProject(projectId) {
        assertId(projectId, 'projectId');
        node_fs_1.default.rmSync(this.projectDir(projectId), { recursive: true, force: true });
    }
}
exports.CollaborationStore = CollaborationStore;
