import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { Multi3Db, now } from './db';

export interface TestRunResult {
  command: string;
  cwd: string;
  exitCode: number;
  passed: boolean;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export class TestRunner {
  run(command: string, args: string[], cwd: string, timeoutMs = 120000): Promise<TestRunResult> {
    return new Promise((resolve, reject) => {
      const started = Date.now();
      const child = spawn(command, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error('TEST_TIMEOUT')); }, timeoutMs);
      child.stdout.on('data', chunk => { stdout += String(chunk); });
      child.stderr.on('data', chunk => { stderr += String(chunk); });
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => {
        clearTimeout(timer);
        resolve({ command: [command, ...args].join(' '), cwd, exitCode: code ?? -1, passed: code === 0, stdout, stderr, durationMs: Date.now() - started });
      });
    });
  }

  record(db: Multi3Db, result: TestRunResult, taskRunId?: string): string {
    const id = crypto.randomUUID();
    db.prepare('INSERT INTO test_results (id,task_run_id,command,cwd,exit_code,passed,stdout,stderr,duration_ms,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, taskRunId ?? null, result.command, result.cwd, result.exitCode, result.passed ? 1 : 0, result.stdout, result.stderr, result.durationMs, now());
    return id;
  }
}

export class QualityGate {
  evaluate(input: { changedFiles: string[]; reportOnly?: boolean; requiresTest: boolean; test?: TestRunResult }): { ok: boolean; reasons: string[] } {
    const reasons: string[] = [];
    if (input.reportOnly && input.changedFiles.length === 0) reasons.push('REPORT_ONLY_NO_CODE_CHANGE');
    if (input.requiresTest && !input.test) reasons.push('TEST_REQUIRED');
    if (input.test && !input.test.passed) reasons.push('TEST_FAILED');
    if (input.requiresTest && input.changedFiles.length === 0) reasons.push('NO_CHANGED_FILES');
    return { ok: reasons.length === 0, reasons };
  }
}
