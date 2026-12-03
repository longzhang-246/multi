import path from 'node:path';
import { StateStore } from './core/store';
import { collectDoctor } from './core/doctor';
import { runDemo } from './core/demo';
import { recover } from './core/recovery';
import { startServer } from './server';

function baseDir(): string {
  return path.resolve(__dirname, '..', '..');
}

function flag(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1];
  return fallback;
}

function hasFlag(name: string): boolean {
  return process.argv.includes(name);
}

async function main(): Promise<void> {
  const command = process.argv[2] || 'help';
  const root = baseDir();
  const dataDir = path.resolve(flag('--data-dir', path.join(root, 'data')) as string);

  if (command === 'doctor') {
    const report = await collectDoctor();
    console.log(JSON.stringify(report, null, 2));
    return;
  }

  if (command === 'demo') {
    const provider = (flag('--provider', 'scripted') as 'scripted' | 'codex' | 'deepseek') || 'scripted';
    const report = await runDemo({ provider, baseDir: root, dataDir });
    console.log(`Demo: ${report.demoId}`);
    console.log(`Provider: ${report.providerLabel}`);
    console.log(`Tasks: ${report.tasks.map((task) => `${String(task.title)}=${String(task.status)}`).join(' | ')}`);
    console.log(
      `Parallel: ${report.parallelProof.parallel} (overlap ${report.parallelProof.overlapMs}ms, start delta ${report.parallelProof.startedDeltaMs}ms)`,
    );
    console.log(
      `Tests: ${report.tests.map((test) => `${String(test.command)} -> exit ${String(test.exitCode)}`).join(' | ') || 'none'}`,
    );
    console.log(`Integration: ${report.integration.passed ? 'PASS' : report.integration.attempted ? 'FAIL' : 'SKIPPED'}`);
    console.log(`Summary: ${report.summaryPath}`);
    if (report.blockers.length) console.log(`Blockers: ${report.blockers.join(' | ')}`);
    const ok =
      report.tasks.every((task) => task.status === 'Completed') &&
      report.integration.passed &&
      report.blockers.length === 0;
    if (!ok) process.exitCode = 2;
    return;
  }

  if (command === 'status' || command === 'resume') {
    const store = new StateStore(dataDir);
    store.load();
    if (command === 'resume') {
      const report = recover(store);
      console.log(JSON.stringify(report, null, 2));
      return;
    }
    const summary = store.summary();
    console.log(JSON.stringify({ dataDir, summary, tasks: store.state.tasks.slice(-20) }, null, 2));
    return;
  }

  if (command === 'serve') {
    const port = Number(flag('--port', '7791'));
    const server = await startServer({ port, baseDir: root, dataDir });
    console.log(`Multi-AI Dev Console: ${server.url}`);
    return;
  }

  console.log('Multi-AI Dev Console');
  console.log('  node dist/src/cli.js doctor');
  console.log('  node dist/src/cli.js demo [--provider scripted|codex|deepseek]');
  console.log('  node dist/src/cli.js status');
  console.log('  node dist/src/cli.js resume');
  console.log('  node dist/src/cli.js serve [--port 7791]');
  if (!hasFlag('--help')) process.exitCode = command === 'help' ? 0 : 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
