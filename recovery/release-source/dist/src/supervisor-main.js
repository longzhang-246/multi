"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_fs_1 = __importDefault(require("node:fs"));
const node_path_1 = __importDefault(require("node:path"));
const server_1 = require("./server");
const auth_1 = require("./core/auth");
const remote_access_1 = require("./core/remote-access");
const tls_1 = require("./core/tls");
const appRoot = node_path_1.default.resolve(__dirname, '..', '..');
const baseDir = node_path_1.default.resolve(process.env.MDC_SUPERVISOR_BASE_DIR || appRoot);
const dataDir = node_path_1.default.resolve(process.env.MDC_SUPERVISOR_DATA_DIR || node_path_1.default.join(baseDir, 'data'));
const logDir = node_path_1.default.resolve(process.env.MDC_SUPERVISOR_LOG_DIR || node_path_1.default.join(baseDir, 'logs'));
const statePath = node_path_1.default.resolve(process.env.MDC_SUPERVISOR_STATE_PATH || node_path_1.default.join(dataDir, 'supervisor.json'));
function log(message) {
    try {
        node_fs_1.default.mkdirSync(logDir, { recursive: true });
        node_fs_1.default.appendFileSync(node_path_1.default.join(logDir, 'supervisor.log'), `[${new Date().toISOString()}] ${message}\n`, 'utf8');
    }
    catch {
        /* ignore */
    }
}
async function main() {
    node_fs_1.default.mkdirSync(dataDir, { recursive: true });
    const adminToken = (0, auth_1.newAdminToken)();
    const remote = new remote_access_1.RemoteAccess(dataDir);
    const remoteTls = new tls_1.tlsStatus(dataDir);
    const server = await (0, server_1.startServer)({
        port: process.env.MDC_SUPERVISOR_PORT ? Number(process.env.MDC_SUPERVISOR_PORT) : 0,
        host: remote.status().enabled && !remoteTls.ready ? '0.0.0.0' : '127.0.0.1',
        baseDir,
        dataDir,
        dashboardDir: process.env.MDC_DASHBOARD_DIR || node_path_1.default.join(appRoot, 'dashboard'),
        authToken: adminToken,
        allowScriptedOrchestrator: process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR === '1',
    });
    node_fs_1.default.writeFileSync(statePath, JSON.stringify({
        pid: process.pid,
        url: server.url,
        token: adminToken,
        startedAt: new Date().toISOString(),
        baseDir,
    }, null, 2), 'utf8');
    log(`supervisor started pid=${process.pid} url=${server.url}`);
    let stopping = false;
    const stop = async (signal) => {
        if (stopping)
            return;
        stopping = true;
        log(`supervisor stopping (${signal})`);
        try {
            await server.close();
        }
        finally {
            try {
                node_fs_1.default.rmSync(statePath, { force: true });
            }
            catch {
                /* ignore */
            }
            log('supervisor stopped');
            process.exit(0);
        }
    };
    process.on('SIGINT', () => void stop('SIGINT'));
    process.on('SIGTERM', () => void stop('SIGTERM'));
    process.on('uncaughtException', (error) => {
        log(`uncaughtException: ${error.stack || error}`);
    });
    process.on('unhandledRejection', (error) => {
        log(`unhandledRejection: ${String(error)}`);
    });
}
main().catch((error) => {
    log(`startup failed: ${error.stack || error}`);
    try {
        node_fs_1.default.rmSync(statePath, { force: true });
    }
    catch {
        /* ignore */
    }
    process.exit(1);
});
