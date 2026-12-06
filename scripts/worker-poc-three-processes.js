'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { WorkerSupervisor } = require('../dist/src/core/worker/worker-supervisor');

const root = path.join(__dirname, '..');
const out = path.join(root, 'docs', 'evidence');
const parallel = process.env.MDC_WORKER_POC_PARALLEL !== '0';

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const workers = [];
  for (const [id, provider] of [['deepseek', 'deepseek'], ['qwen', 'qwen'], ['openai', 'openai']]) {
    workers.push(await WorkerSupervisor.start({
      workerId: `poc-${id}`,
      taskId: `poc-${id}`,
      env: { MDC_WORKER_PROVIDER: provider },
    }));
  }
  const startedAt = new Date().toISOString();
  const snapshots = workers.map((worker) => worker.snapshot());
  const executions = parallel
    ? await Promise.all(workers.map((worker, i) => worker.execute('sleep', { sleepMs: 1200 + i * 100 })))
    : await (async () => {
        const results = [];
        for (let i = 0; i < workers.length; i += 1) results.push(await workers[i].execute('sleep', { sleepMs: 1200 + i * 100 }));
        return results;
      })();
  const endedAt = new Date().toISOString();
  const finalSnapshots = workers.map((worker) => worker.snapshot());
  for (const worker of workers) await worker.terminate();
  const report = {
    purpose: 'WorkerHost real process proof (echo/sleep only)',
    parallel,
    startedAt,
    endedAt,
    workers: finalSnapshots,
    executions,
    hostPids: finalSnapshots.map((s) => s.hostPid),
    workerPids: finalSnapshots.map((s) => s.workerPid),
    distinctHostPids: new Set(finalSnapshots.map((s) => s.hostPid)).size,
    distinctWorkerPids: new Set(finalSnapshots.map((s) => s.workerPid)).size,
    jobStatusFromLauncher: finalSnapshots.map((s) => s.jobStatus),
    taskExecutorIntegrated: false,
    providerExecuted: false,
    note: 'Worker processes are real; TaskExecutor/Provider not integrated; no claim of three-model process workers.',
  };
  fs.writeFileSync(path.join(out, 'worker-poc-three-processes.json'), JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.distinctHostPids === 3 && report.distinctWorkerPids === 3 ? 0 : 2;
}

main().catch((error) => { console.error(error); process.exit(1); });
