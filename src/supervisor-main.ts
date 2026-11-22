import fs from 'node:fs';
import path from 'node:path';
import { startServer } from './server';
import { newAdminToken } from './core/auth';

const appRoot = path.resolve(__dirname, '..', '..');
const baseDir = path.resolve(process.env.MDC_SUPERVISOR_BASE_DIR || appRoot);
const dataDir = path.resolve(process.env.MDC_SUPERVISOR_DATA_DIR || path.join(baseDir, 'data'));
const logDir = path.resolve(process.env.MDC_SUPERVISOR_LOG_DIR || path.join(baseDir, 'logs'));
const statePath = path.resolve(process.env.MDC_SUPERVISOR_STATE_PATH || path.join(dataDir, 'supervisor.json'));

function log(message: string): void {
  try {
    fs.mkdirSync(logDir, { recursive: true });
    fs.appendFileSync(
      path.join(logDir, 'supervisor.log'),
      `[${new Date().toISOString()}] ${message}\n`,
      'utf8',
    );
  } catch {
    /* ignore */
  }
}

async function main(): Promise<void> {
  fs.mkdirSync(dataDir, { recursive: true });
  const adminToken = newAdminToken();
  const server = await startServer({
    port: process.env.MDC_SUPERVISOR_PORT ? Number(process.env.MDC_SUPERVISOR_PORT) : 0,
    baseDir,
    dataDir,
    dashboardDir: process.env.MDC_DASHBOARD_DIR || path.join(appRoot, 'dashboard'),
    authToken: adminToken,
    allowScriptedOrchestrator: process.env.MDC_ALLOW_SCRIPTED_ORCHESTRATOR === '1',
  });
  fs.writeFileSync(
    statePath,
    JSON.stringify(
      {
        pid: process.pid,
        url: server.url,
        token: adminToken,
        startedAt: new Date().toISOString(),
        baseDir,
      },
      null,
      2,
    ),
    'utf8',
  );
  log(`supervisor started pid=${process.pid} url=${server.url}`);

  let stopping = false;
  const stop = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log(`supervisor stopping (${signal})`);
    try {
      await server.close();
    } finally {
      try {
        fs.rmSync(statePath, { force: true });
      } catch {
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
  log(`startup failed: ${(error as Error).stack || error}`);
  try {
    fs.rmSync(statePath, { force: true });
  } catch {
    /* ignore */
  }
  process.exit(1);
});
