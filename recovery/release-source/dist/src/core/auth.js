"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.AuthService = void 0;
exports.extractToken = extractToken;
exports.newAdminToken = newAdminToken;
const node_crypto_1 = __importDefault(require("node:crypto"));
const DEFAULT_TTL_MS = 15 * 60 * 1000;
/**
 * Supervisor 内网 API 的短期凭据。
 * - admin token 每次 Supervisor 启动随机生成，不持久化到日志；
 * - dashboard/session token 只在内存，重启全部失效；
 * - session token 绑定唯一 sessionId/agentId，不能跨 Agent。
 */
class AuthService {
    tokens = new Map();
    adminToken;
    ttlMs;
    constructor(adminToken, ttlMs = DEFAULT_TTL_MS) {
        this.adminToken = adminToken && adminToken.length >= 32 ? adminToken : null;
        this.ttlMs = ttlMs;
    }
    get enabled() {
        return Boolean(this.adminToken);
    }
    verify(token) {
        if (!this.adminToken || !token)
            return null;
        if (token === this.adminToken) {
            return { id: 'admin', role: 'admin', expiresAt: Number.MAX_SAFE_INTEGER };
        }
        const stored = this.tokens.get(token);
        if (!stored)
            return null;
        if (stored.expiresAt <= Date.now()) {
            this.tokens.delete(token);
            return null;
        }
        return { ...stored.principal };
    }

    listTokens() {
        return [...this.tokens.values()]
            .filter((stored) => stored.expiresAt > Date.now())
            .map((stored) => ({
            id: stored.principal.id,
            role: stored.principal.role,
            sessionId: stored.principal.sessionId,
            agentId: stored.principal.agentId,
            createdAt: stored.principal.createdAt ? new Date(stored.principal.createdAt).toISOString() : null,
            expiresAt: new Date(stored.expiresAt).toISOString(),
        }))
            .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    }

    revoke(id) {
        let removed = 0;
        for (const [token, stored] of this.tokens.entries()) {
            if (stored.principal.id === id) {
                this.tokens.delete(token);
                removed += 1;
            }
        }
        return removed;
    }
    issue(scope, input = {}, ttlMs = this.ttlMs) {
        if (!this.adminToken)
            throw new Error('认证未启用');
        if (scope === 'session' && !input.sessionId)
            throw new Error('session scope 必须绑定 sessionId');
        const token = node_crypto_1.default.randomBytes(32).toString('base64url');
        const expiresAt = Date.now() + ttlMs;
        const principal = {
            id: `tok_${node_crypto_1.default.randomBytes(6).toString('hex')}`,
            role: scope,
            sessionId: input.sessionId,
            agentId: input.agentId,
            createdAt: Date.now(),
            expiresAt,
        };
        this.tokens.set(token, { principal, expiresAt });
        return {
            token,
            id: principal.id,
            expiresAt: new Date(expiresAt).toISOString(),
            role: scope,
            sessionId: input.sessionId,
            agentId: input.agentId,
        };
    }
    authorize(principal, method, pathname) {
        if (!principal)
            return false;
        if (principal.role === 'admin')
            return true;
        if (principal.role === 'dashboard') {
            if (/^\/api\/workers(?:\/[^/]+(?:\/(?:result|logs|pause|resume|cancel))?)?$/.test(pathname) && (method === 'GET' || method === 'POST'))
                return true;
            if (pathname === '/api/state' || pathname === '/api/events')
                return true;
            if (method === 'GET' && (pathname === '/api/system' || pathname === '/api/usage' || pathname === '/api/usage/summary' || pathname === '/api/fallback-attempts' || pathname === '/api/takeover-blocks' || pathname === '/api/model-routes' || pathname === '/api/cost-policy' || pathname === '/api/cost-prices/history' || pathname === '/api/costs' || pathname === '/api/media/status' || pathname.startsWith('/api/costs/history')))
                return true;
            if (pathname === '/api/approvals' || pathname.startsWith('/api/approvals/'))
                return true;
            if (pathname === '/api/planner/preview' || pathname === '/api/planner/apply')
                return true;
            if (/^\/api\/projects\/[^/]+\/(files|file|diff)$/.test(pathname) && method === 'GET')
                return true;
            if (pathname === '/api/projects' && (method === 'GET' || method === 'POST'))
                return true;
            if (/^\/api\/projects\/[^/]+$/.test(pathname) && (method === 'PATCH' || method === 'DELETE'))
                return true;
            if (/^\/api\/projects\/[^/]+\/restore$/.test(pathname) && method === 'POST')
                return true;
            if (/^\/api\/projects\/[^/]+\/plan-changes(?:\/[^/]+\/(?:approve|reject))?$/.test(pathname))
                return true;
            if (/^\/api\/projects\/[^/]+\/discuss$/.test(pathname) && method === 'POST')
                return true;
            if (/^\/api\/projects\/[^/]+\/assign$/.test(pathname) && method === 'POST')
                return true;
            if (/^\/api\/projects\/[^/]+\/software-reports(?:\/[^/]+\/(?:process|resolve))?$/.test(pathname))
                return true;
            if (/^\/api\/projects\/[^/]+\/software-release\/(?:approve|candidates)$/.test(pathname))
                return true;
            if (method === 'GET' && /^\/api\/(projects|tasks)(?:\/[^/]+)?$/.test(pathname))
                return true;
            if (method === 'GET' && /^\/api\/projects\/[^/]+\/(?:activity|progress)$/.test(pathname))
                return true;
            if (/^\/api\/projects\/[^/]+\/conversations(?:\/[^/]+\/(?:messages|summary))?$/.test(pathname))
                return true;
            if (/^\/api\/projects\/[^/]+\/members\/[^/]+\/retry$/.test(pathname) && method === 'POST')
                return true;
            if (/^\/api\/projects\/[^/]+\/tasks$/.test(pathname) && method === 'DELETE')
                return true;
            if (/^\/api\/projects\/[^/]+\/plans\/continue$/.test(pathname) && method === 'POST')
                return true;
            if (pathname === '/api/autonomous/run')
                return true;
            if (pathname === '/api/gpt/status')
                return true;
            if (pathname === '/api/qwen/status')
                return true;
            if (pathname === '/api/models')
                return true;
            if (pathname === '/api/connectors' && method === 'GET')
                return true;
            if (pathname === '/api/queue')
                return true;
            if (pathname === '/api/queue/tick')
                return true;
            if (pathname === '/api/agents/health')
                return true;
            if (pathname === '/api/orchestrator/runs' || pathname.startsWith('/api/orchestrator/runs/'))
                return true;
            if (pathname === '/api/handoffs' || /^\/api\/tasks\/[^/]+\/handoff$/.test(pathname))
                return true;
            if (/^\/api\/tasks\/[^/]+\/primary-recovery$/.test(pathname))
                return true;
            if (/^\/api\/tasks\/[^/]+\/(review|merge-gate)$/.test(pathname))
                return true;
            if (pathname === '/api/demo' && method === 'POST')
                return true;
            if (pathname === '/api/visual/sessions' && (method === 'GET' || method === 'POST'))
                return true;
            // dashboard 可以列出会话，但不能直接控制终端；控制必须换取 session token。
            if (/^\/api\/visual\/sessions\/[^/]+$/.test(pathname) && method === 'GET')
                return true;
            if (pathname === '/api/remote-access' || pathname.startsWith('/api/remote-access/'))
                return true;
            if (pathname === '/api/push' || pathname.startsWith('/api/push/'))
                return true;
            if (pathname === '/api/moments' || pathname.startsWith('/api/moments/'))
                return true;
            if (pathname === '/api/liveware' || pathname.startsWith('/api/liveware/'))
                return true;
            if (pathname === '/api/agent-memory' || pathname.startsWith('/api/agent-memory/'))
                return true;
            if (pathname === '/api/public-ideas' || pathname.startsWith('/api/public-ideas/'))
                return true;
            if (pathname === '/api/rules' || pathname.startsWith('/api/rules/'))
                return true;
            if (method === 'GET' && (pathname === '/api/settings' || pathname.startsWith('/api/settings/')))
                return true;
            if ((method === 'POST' || method === 'PATCH' || method === 'DELETE') && /^\/api\/settings\/providers(?:\/[^/]+(?:\/(?:test|models(?:\/(?:discover|[^/]+(?:\/balance)?))?))?)?$/.test(pathname))
                return true;
            if ((method === 'POST' || method === 'PATCH' || method === 'DELETE') && /^\/api\/settings\/teams(?:\/[^/]+)?$/.test(pathname))
                return true;
            if ((method === 'POST' || method === 'PATCH' || method === 'DELETE') && /^\/api\/settings\/agents(?:\/[^/]+(?:\/(?:test|enable|disable))?)?$/.test(pathname))
                return true;
            if (method === 'POST' && /^\/api\/settings\/providers\/[^/]+\/models\/[^/]+\/balance$/.test(pathname))
                return true;
            if (method === 'POST' && pathname === '/api/settings/billing/openai')
                return true;
            if (method === 'POST' && pathname === '/api/settings/billing/aliyun')
                return true;
            if (method === 'POST' && pathname === '/api/settings/billing/volcengine')
                return true;
            if (method === 'POST' && pathname === '/api/settings/billing/volc-quota')
                return true;
            if (pathname === '/api/quotas' && method === 'GET')
                return true;
            if (pathname === '/api/manual' || pathname.startsWith('/api/manual/'))
                return true;
            return false;
        }
        // session token 只能访问绑定的那一个会话，且路径中的 sessionId 必须一致。
        const match = pathname.match(/^\/api\/visual\/sessions\/([^/]+)(?:\/[a-z-]+)?$/);
        if (!match)
            return false;
        return decodeURIComponent(match[1]) === principal.sessionId;
    }
    cleanup() {
        const now = Date.now();
        for (const [token, stored] of this.tokens) {
            if (stored.expiresAt <= now)
                this.tokens.delete(token);
        }
    }
}
exports.AuthService = AuthService;
function extractToken(headers) {
    const auth = headers.authorization;
    const value = Array.isArray(auth) ? auth[0] : auth;
    if (value?.startsWith('Bearer '))
        return value.slice('Bearer '.length).trim();
    const header = headers['x-mdc-token'];
    if (typeof header === 'string' && header)
        return header;
    // 不接受 URL query token；避免 Token 出现在日志/Referer/浏览器历史。
    return undefined;
}
function newAdminToken() {
    return node_crypto_1.default.randomBytes(32).toString('base64url');
}
