#!/usr/bin/env node
'use strict';
const path = require('node:path');
const { createMulti3Context } = require('../dist/src/core/multi3/bootstrap');
const { AutoRunner, appendAutoRunnerLog } = require('../dist/src/core/multi3/auto-runner');

function usage() {
  console.error('Usage: node scripts/multi3-auto-runner.js <db> <anchor> [--once] [--cwd DIR] [--max-tasks N] [--timeout MS] [--poll MS] -- <command> [args...]');
  process.exit(2);
}

async function main() {
  const argv = process.argv.slice(2);
  const split = argv.indexOf('--');
  if (split < 0 || split + 1 >= argv.length) usage();
  const options = argv.slice(0, split); const command = argv.slice(split + 1);
  if (options.length < 2) usage();
  const dbPath = path.resolve(options[0]); const anchorPath = path.resolve(options[1]);
  let once = false, cwd = path.dirname(dbPath), maxTasks = 1, timeoutMs = 600000, pollMs = 1000;
  for (let i = 2; i < options.length; i += 1) {
    const flag = options[i];
    if (flag === '--once') once = true;
    else if (flag === '--cwd') cwd = path.resolve(options[++i]);
    else if (flag === '--max-tasks') maxTasks = Number(options[++i]);
    else if (flag === '--timeout') timeoutMs = Number(options[++i]);
    else if (flag === '--poll') pollMs = Number(options[++i]);
    else usage();
  }
  const ctx = createMulti3Context(dbPath, anchorPath);
  const runner = new AutoRunner(ctx.db, ctx.scheduler, ctx.audit, { command, cwd, maxTasks, taskTimeoutMs: timeoutMs, pollMs });
  const controller = new AbortController();
  const stop = () => { controller.abort(); };
  process.on('SIGINT', stop); process.on('SIGTERM', stop);
  appendAutoRunnerLog(dbPath, `start cwd=${cwd} maxTasks=${maxTasks} command=${JSON.stringify(command)}`);
  const onTick = ticks => { for (const tick of ticks) { const line = `${tick.status} task=${tick.taskId} run=${tick.runId} exit=${tick.exitCode}${tick.error ? ' error=' + tick.error : ''}`; console.log(line); appendAutoRunnerLog(dbPath, line); } };
  if (once) {
    const ticks = await runner.runOnce(controller.signal); onTick(ticks);
    if (!ticks.length) console.log('NO_READY_TASKS');
  } else {
    await runner.run(controller.signal, onTick);
  }
  ctx.db.close();
  appendAutoRunnerLog(dbPath, 'stop');
}
main().catch(error => { console.error(error); process.exit(1); });
