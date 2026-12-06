import { assertHostExecutionDisabled } from './external-execution-policy';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { runProcess } from './exec';
import { StateStore, newId, nowIso } from './store';
import { WorkspaceManager } from './workspace';
import { normalizeClaimPath } from './security';
import { TestResult, Workspace } from './types';

export function requiredNodeTestFailure(output: string, expectedFiles: string[], requiredCases: string[] = []): string | undefined {
  const count = (name: string) => {
    const summary = output.match(new RegExp("^# " + name + " (\\d+)\\s*$", "m"));
    return summary ? Number(summary[1]) : undefined;
  };
  const tests = count("tests");
  const passed = count("pass");
  const failed = count("fail");
  const skipped = count("skipped");
  const todo = count("todo");
  if (tests === undefined || passed === undefined || failed === undefined || skipped === undefined || todo === undefined)
    return "集成验收缺少 Node 测试统计";
  if (tests === 0) return "集成验收实际运行 0 项测试";
  const fileNames = expectedFiles.map((file) => file.replaceAll("\\", "/"));
  const emptyFile = [...output.matchAll(/^ok \d+ - (.+)$/gm)].map((match) => match[1].trim().replaceAll("\\", "/").replace(/\/{2,}/g, "/"))
    .find((name) => fileNames.some((file) => name === file || name.endsWith("/" + file)));
  if (emptyFile) return "测试文件没有注册用例：" + emptyFile;
  if (skipped || todo) return "集成验收有 " + skipped + " 项跳过、" + todo + " 项待补测试";
  if (failed || passed !== tests) return "集成验收存在未通过的测试";
  const passedCases = new Set([...output.matchAll(/^[ \t]*ok \d+ - (.+)$/gm)].map((match) => match[1].trim()));
  const missing = requiredCases.filter((name) => !passedCases.has(name));
  if (missing.length) return "缺少功能用例通过记录：" + missing.join("；");
  return undefined;
}

export interface AcceptanceOutcome {
  result: TestResult;
  changedFiles: string[];
  violation?: string;
  evidenceFailure?: string;
}

/** 检查 Agent 是否修改了未声明文件/验收测试。 */
export function verifyChangedFiles(
  workspace: Workspace,
  workspaces: WorkspaceManager,
  allowTestEdits = false,
): { changedFiles: string[]; violation?: string } {
  const changedRaw = workspaces.changedFiles(workspace.path);
  const changed = changedRaw.map((file) => file.replace(/\\/g, '/'));
  const allowed = new Set(workspace.fileClaims.map(normalizeClaimPath));
  const violations: string[] = [];
  for (const file of changed) {
    if (file.startsWith('.git/')) continue;
    if (!allowed.has(file)) violations.push(`未声明文件: ${file}`);
    if (!allowTestEdits && /(^|\/)tests?\//i.test(file) &&
      (!allowed.has(file) || workspaces.isTrackedAtHead(workspace.path, file))) {
      violations.push(`验收测试被修改: ${file}`);
    }
  }
  return { changedFiles: changed, violation: violations.length ? violations.join('; ') : undefined };
}

export async function runAcceptance(
  taskId: string,
  workspace: Workspace,
  runId: string,
  store: StateStore,
  workspaces: WorkspaceManager,
  artifactDir: string,
  signal: AbortSignal,
  taskAcceptance: {
    file: string;
    args: string[];
    display: string;
    timeoutMs?: number;
    expectedFiles?: string[];
    allowTestEdits?: boolean;
    requiredCases?: string[];
  },
): Promise<AcceptanceOutcome> {
  fs.mkdirSync(artifactDir, { recursive: true });
  const stamp = Date.now();
  const stdoutPath = path.join(artifactDir, `test-${stamp}.stdout.log`);
  const stderrPath = path.join(artifactDir, `test-${stamp}.stderr.log`);

  const processResult = await runProcess(
    { file: taskAcceptance.file, args: taskAcceptance.args, display: taskAcceptance.display },
    {
      cwd: workspace.path,
      timeoutMs: taskAcceptance.timeoutMs ?? 120000,
      signal,
      maxOutputBytes: 2 * 1024 * 1024,
    },
  );

  fs.writeFileSync(stdoutPath, processResult.stdout, 'utf8');
  fs.writeFileSync(stderrPath, processResult.stderr, 'utf8');

  if (process.platform === 'win32') {
    const exeFiles = (taskAcceptance.expectedFiles || []).filter((file) => /\.exe$/i.test(file));
    const validExe = (file: string) => {
      try {
        const full = path.join(workspace.path, normalizeClaimPath(file));
        return fs.existsSync(full) && fs.statSync(full).size >= 100 * 1024 && fs.readFileSync(full).subarray(0, 2).toString('ascii') === 'MZ';
      } catch { return false; }
    };
    if (exeFiles.length && exeFiles.some((file) => !validExe(file))) {
      const entry = ['src/main.py', 'main.py'].find((candidate) => fs.existsSync(path.join(workspace.path, candidate)));
      if (entry) {
        const name = path.basename(exeFiles[0], path.extname(exeFiles[0]));
        const buildScratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-pyinstaller-'));
        try {
          await runProcess({ file: 'pyinstaller', args: ['--noconfirm', '--clean', '--onefile', '--windowed', '--name', name, '--distpath', 'dist', '--workpath', buildScratch, '--specpath', buildScratch, entry], display: 'pyinstaller ' + entry }, { cwd: workspace.path, timeoutMs: 240000, signal, maxOutputBytes: 2 * 1024 * 1024 });
        } finally {
          fs.rmSync(buildScratch, { recursive: true, force: true });
        }
      }
    }
  }

  const missing = (taskAcceptance.expectedFiles || []).filter((file) => {
    try {
      return !fs.existsSync(path.join(workspace.path, normalizeClaimPath(file)));
    } catch {
      return true;
    }
  });
  const invalidArtifacts = (taskAcceptance.expectedFiles || []).filter((file) => {
    try {
      const full = path.join(workspace.path, normalizeClaimPath(file));
      if (!/\.exe$/i.test(file) || !fs.existsSync(full)) return false;
      if (fs.statSync(full).size < 100 * 1024) return true;
      return fs.readFileSync(full).subarray(0, 2).toString('ascii') !== 'MZ';
    } catch { return true; }
  });
  const exitedImmediately: string[] = [];
  if (process.platform === 'win32') {
    for (const file of taskAcceptance.expectedFiles || []) {
      if (!/\.exe$/i.test(file) || invalidArtifacts.includes(file)) continue;
      const full = path.join(workspace.path, normalizeClaimPath(file));
      if (!fs.existsSync(full)) continue;
      const stayedAlive = await new Promise<boolean>((resolve) => {
        let settled = false;
        let child: ReturnType<typeof spawn>;
        try {
          assertHostExecutionDisabled();
          child = spawn(full, [], { cwd: workspace.path, stdio: 'ignore', windowsHide: true });
        } catch { resolve(false); return; }
        const finish = (value: boolean) => {
          if (settled) return;
          settled = true;
          try { child.kill(); } catch { /* already gone */ }
          resolve(value);
        };
        child.once('error', () => finish(false));
        child.once('exit', () => finish(false));
        setTimeout(() => finish(true), 1800);
      });
      if (!stayedAlive) exitedImmediately.push(file);
    }
  }
  let evidenceFailure: string | undefined;
  if (taskAcceptance.requiredCases?.length) {
    if (processResult.exitCode === 0) {
      evidenceFailure = requiredNodeTestFailure(processResult.stdout, taskAcceptance.expectedFiles || [], taskAcceptance.requiredCases);
    } else {
      const unavailable = (processResult.stderr + "\n" + processResult.stdout)
        .match(/Cannot find (?:module|package) ['"]([@\w./-]{1,120})['"]/u)?.[1];
      if (unavailable) evidenceFailure = "功能测试引用了不可用的依赖 " + unavailable + "。仅使用 Node 内置模块，直接读取并执行交付页面脚本，不安装依赖。";
    }
  }
  const passed = processResult.exitCode === 0 && !processResult.timedOut && missing.length === 0 && invalidArtifacts.length === 0 && exitedImmediately.length === 0 && !evidenceFailure;
  const digest = createHash('sha256')
    .update(processResult.stdout)
    .update(processResult.stderr)
    .digest('hex');

  const requiredCases = new Set(taskAcceptance.requiredCases || []);
  const failedFunctionalCases = processResult.exitCode !== 0 && !evidenceFailure
    ? processResult.stdout.split(/(?=^[ \t]*not ok \d+ - )/m).flatMap((block) => {
        const name = block.match(/^[ \t]*not ok \d+ - (.+)$/m)?.[1]?.trim();
        return name && requiredCases.has(name) && /\bERR_ASSERTION\b/.test(block) ? [name] : [];
      }) : [];
  const result: TestResult = {
    id: newId('tr'),
    taskId,
    runId,
    command: `${taskAcceptance.display} (${taskAcceptance.file} ${taskAcceptance.args.join(' ')})`,
    cwd: workspace.path,
    exitCode: processResult.exitCode,
    passed,
    durationMs: processResult.durationMs,
    stdoutPath,
    stderrPath,
    outputDigest: digest,
    ...(failedFunctionalCases.length ? { failedFunctionalCases } : {}),
    createdAt: nowIso(),
  };
  store.addTestResult(result);

  const changed = verifyChangedFiles(workspace, workspaces, taskAcceptance.allowTestEdits === true);
  if ((taskAcceptance.expectedFiles || []).some((file) => /\.exe$/i.test(file))) {
    changed.changedFiles = changed.changedFiles.filter((file) => !/^build\//i.test(file));
    if (changed.violation) {
      const kept = changed.violation.split('; ').filter((item) => !/未声明文件: build\//i.test(item));
      changed.violation = kept.length ? kept.join('; ') : undefined;
    }
  }
  return {
    result,
    evidenceFailure: evidenceFailure || (failedFunctionalCases.length ? "页面功能断言失败" : undefined),
    changedFiles: changed.changedFiles,
    violation: missing.length ? `缺少预期文件: ${missing.join(', ')}` : invalidArtifacts.length ? `不是有效可执行文件: ${invalidArtifacts.join(', ')}` : exitedImmediately.length ? `程序启动后立即退出: ${exitedImmediately.join(', ')}` : changed.violation || evidenceFailure || (failedFunctionalCases.length ? "页面功能断言失败：" + failedFunctionalCases.join("；") : undefined),
  };
}
