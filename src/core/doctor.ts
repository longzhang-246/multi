import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CodexProvider } from './providers/codex';
import { DeepSeekProvider } from './providers/deepseek';

function version(command: string, args: string[] = ['--version']): string | null {
  try {
    return execFileSync(command, args, {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 8000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
      .trim()
      .split('\n')[0];
  } catch {
    return null;
  }
}

export interface DoctorReport {
  at: string;
  platform: string;
  cwd: string;
  node: string;
  npm: string | null;
  git: string | null;
  python: string | null;
  docker: string | null;
  electron: string | null;
  providers: {
    codex: Awaited<ReturnType<CodexProvider['health']>>;
    deepseek: Awaited<ReturnType<DeepSeekProvider['health']>>;
  };
  warnings: string[];
}

export async function collectDoctor(): Promise<DoctorReport> {
  const codex = new CodexProvider();
  const deepseek = new DeepSeekProvider();
  const warnings: string[] = [];
  const dockerVersion = version('docker');
  if (!dockerVersion) warnings.push('Docker CLI 不可用');
  else {
    try {
      execFileSync('docker', ['info', '--format', '{{.ServerVersion}}'], {
        encoding: 'utf8',
        timeout: 5000,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      warnings.push('Docker 守护进程未启动，容器隔离不可用');
    }
  }
  if (!process.env.DEEPSEEK_API_KEY) warnings.push('未配置 DEEPSEEK_API_KEY');
  const electronExe = path.join(process.cwd(), 'node_modules', 'electron', 'dist', 'electron.exe');
  let electronVersion: string | null = null;
  try {
    electronVersion = JSON.parse(
      fs.readFileSync(path.join(process.cwd(), 'node_modules', 'electron', 'package.json'), 'utf8'),
    ).version;
    if (!fs.existsSync(electronExe)) warnings.push('Electron 已声明但二进制不存在');
  } catch {
    warnings.push('Electron 未安装');
  }
  return {
    at: new Date().toISOString(),
    platform: `${os.platform()} ${os.release()} ${process.arch}`,
    cwd: process.cwd(),
    node: process.version,
    npm: version(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'npm --version']) || version('npm.cmd'),
    git: version('git'),
    python: version('python') || version('py', ['--version']),
    docker: dockerVersion,
    electron: electronVersion,
    providers: {
      codex: await codex.health(),
      deepseek: await deepseek.health(),
    },
    warnings,
  };
}
