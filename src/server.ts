import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { URL } from 'node:url';
import { StateStore, nowIso } from './core/store';
import { runDemo } from './core/demo';
import { CodexProvider } from './core/providers/codex';
import { DeepSeekProvider } from './core/providers/deepseek';
import { ScriptedProvider } from './core/providers/scripted';
import { ProviderHealth } from './core/types';

export interface ServerOptions {
  port?: number;
  baseDir?: string;
  dataDir?: string;
}

export interface ConsoleServer {
  server: http.Server;
  url: string;
  store: StateStore;
  close(): Promise<void>;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function writeJson(res: http.ServerResponse, code: number, value: unknown): void {
  const body = JSON.stringify(value);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function readBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk: Buffer) => {
      body += chunk.toString('utf8');
      if (body.length > 1024 * 1024) {
        reject(new Error('body too large'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? (JSON.parse(body) as Record<string, unknown>) : {});
      } catch (error) {
        reject(error);
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(res: http.ServerResponse, dashboardDir: string, pathname: string): void {
  const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const file = path.resolve(dashboardDir, relative);
  if (!file.startsWith(path.resolve(dashboardDir))) {
    res.writeHead(403).end('forbidden');
    return;
  }
  fs.readFile(file, (error, data) => {
    if (error) {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('not found');
      return;
    }
    res.writeHead(200, {
      'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream',
      'cache-control': 'no-cache',
    });
    res.end(data);
  });
}

function publicState(store: StateStore, providers: Record<string, ProviderHealth>, demoRunning: boolean): unknown {
  const state = store.state;
  return {
    at: nowIso(),
    summary: store.summary(),
    projects: state.projects.slice(-10).reverse(),
    agents: state.agents,
    tasks: [...state.tasks].slice(-100).reverse(),
    runs: [...state.runs].slice(-100).reverse(),
    tests: [...state.testResults].slice(-100).reverse(),
    usage: state.usage.slice(-50).reverse(),
    eventsSeq: state.lastEventSeq,
    providers,
    demoRunning,
  };
}

export async function startServer(options: ServerOptions = {}): Promise<ConsoleServer> {
  const baseDir = path.resolve(options.baseDir || path.resolve(__dirname, '..', '..'));
  const dataDir = path.resolve(options.dataDir || path.join(baseDir, 'data'));
  const dashboardDir = path.join(baseDir, 'dashboard');
  const store = new StateStore(dataDir);
  store.load();

  const [codex, deepseek, scripted] = await Promise.all([
    new CodexProvider().health(),
    new DeepSeekProvider().health(),
    new ScriptedProvider().health(),
  ]);
  const providers: Record<string, ProviderHealth> = { codex, deepseek, scripted };

  let demoRunning = false;
  let latestDemo: { demoId: string; summaryPath: string; finishedAt: string } | null = null;

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;

    try {
      if (req.method === 'GET' && pathname === '/api/state') {
        return writeJson(res, 200, { ...((publicState(store, providers, demoRunning) as object) || {}), latestDemo });
      }

      if (req.method === 'GET' && pathname === '/api/health') {
        return writeJson(res, 200, { providers, at: nowIso() });
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        const after = Number(url.searchParams.get('after') || '0');
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        const send = (event: unknown) => {
          if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
        };
        for (const event of store.readEvents(after, 1000)) send(event);
        const listener = (event: unknown) => send(event);
        store.on('event', listener);
        const heartbeat = setInterval(() => {
          if (!res.writableEnded) res.write(': ping\n\n');
        }, 15000);
        res.on('close', () => {
          clearInterval(heartbeat);
          store.off('event', listener);
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/demo') {
        if (demoRunning) return writeJson(res, 409, { error: '已有演示正在运行' });
        const body = await readBody(req);
        const provider = String(body.provider || 'scripted');
        if (!['scripted', 'codex', 'deepseek'].includes(provider)) {
          return writeJson(res, 400, { error: 'provider 必须是 scripted/codex/deepseek' });
        }
        demoRunning = true;
        store.appendEvent('demo_requested', { data: { provider } });
        runDemo({ provider: provider as 'scripted' | 'codex' | 'deepseek', baseDir, dataDir, store })
          .then((report) => {
            latestDemo = { demoId: report.demoId, summaryPath: report.summaryPath, finishedAt: report.finishedAt };
            demoRunning = false;
          })
          .catch((error) => {
            demoRunning = false;
            store.appendEvent('demo_failed', { data: { error: (error as Error).message } });
          });
        return writeJson(res, 202, { started: true, provider });
      }

      if (req.method === 'GET') return serveStatic(res, dashboardDir, pathname);
      res.writeHead(405).end('method not allowed');
    } catch (error) {
      if (!res.headersSent) writeJson(res, 500, { error: (error as Error).message });
      else if (!res.writableEnded) res.end();
    }
  });

  const port = Number(options.port ?? 7791);
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;

  return {
    server,
    url: `http://127.0.0.1:${actualPort}`,
    store,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}
