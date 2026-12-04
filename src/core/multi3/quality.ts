import crypto from 'node:crypto';
import { HOST_EXECUTION_DENIED } from '../external-execution-policy';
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
  async run(command: string,args: string[],cwd: string,_timeoutMs = 120000): Promise<TestRunResult> {
    return { command:[command,...args].join(' '),cwd,exitCode:126,passed:false,stdout:'',stderr:HOST_EXECUTION_DENIED,durationMs:0 };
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
