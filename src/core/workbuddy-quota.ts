import fs from 'node:fs';
import http from 'node:http';
import { spawn, execFileSync } from 'node:child_process';

export interface WorkBuddyQuota {
  ok: boolean;
  credits?: number;
  packages?: Array<{ name: string; remaining: number; total: number }>;
  checkedIn?: boolean;
  claimed?: boolean;
  dailyCredit?: number;
  streakDays?: number;
  error?: string;
  fetchedAt?: string;
}

let cache: { at: number; value: WorkBuddyQuota } | undefined;

function workBuddyRunning(): boolean {
  try {
    return execFileSync('tasklist', ['/FI', 'IMAGENAME eq WorkBuddy.exe'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }).toLowerCase().includes('workbuddy.exe');
  } catch { return false; }
}

function resolveWorkBuddyExe(): string {
  const fromEnv = process.env.MDC_WORKBUDDY_EXE;
  if (fromEnv && fs.existsSync(fromEnv)) return fromEnv;
  try {
    // 常见安装位置：C 盘、D 盘 wb 目录、LocalAppData
    const roots = [
      'C:\\Program Files\\WorkBuddy\\versions',
      'D:\\Program Files\\wb\\WorkBuddy\\versions',
      'D:\\Program Files\\WorkBuddy\\versions',
      process.env.LOCALAPPDATA ? process.env.LOCALAPPDATA + '\\Programs\\WorkBuddy\\versions' : '',
    ].filter(Boolean);
    for (const root of roots) {
      if (!fs.existsSync(root)) continue;
      const found = fs.readdirSync(root)
        .map((name) => root + '\\' + name + '\\WorkBuddy-app.exe')
        .filter((full) => fs.existsSync(full))
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
      if (found.length) return found[0];
    }
    const base = 'C:\\Program Files\\WorkBuddy\\versions';
    if (fs.existsSync(base)) {
      const versions = fs.readdirSync(base)
        .map((name) => ({ name, full: base + '\\' + name + '\\WorkBuddy-app.exe' }))
        .filter((item) => fs.existsSync(item.full))
        .sort((a, b) => b.name.localeCompare(a.name, undefined, { numeric: true }));
      if (versions.length) return versions[0].full;
    }
  } catch { /* ignore */ }
  for (const candidate of ['D:\\Program Files\\wb\\WorkBuddy\\WorkBuddy.exe', 'C:\\Program Files\\WorkBuddy\\WorkBuddy.exe']) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return 'C:\\Program Files\\WorkBuddy\\WorkBuddy.exe';
}

async function ensureDebugPort(): Promise<void> {
  const exe = resolveWorkBuddyExe();
  if (workBuddyRunning()) {
    for (const image of ['WorkBuddy-app.exe', 'WorkBuddy.exe', 'WorkBuddyUpdateService.exe']) {
      try { execFileSync('taskkill', ['/IM', image, '/F'], { windowsHide: true, timeout: 5000 }); } catch { /* ignore */ }
    }
    // 等待旧进程完全退出（单实例锁会让新进程直接退出）
    for (let index = 0; index < 12; index += 1) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      if (!workBuddyRunning()) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 800));
  }
  {
    if (!fs.existsSync(exe)) throw new Error('WorkBuddy 未安装');
    const env = { ...process.env } as any;
    delete env.ELECTRON_RUN_AS_NODE;
    spawn(exe, ['--remote-debugging-port=9333'], { detached: true, stdio: 'ignore', windowsHide: true, env }).unref();
  }
  for (let index = 0; index < 40; index += 1) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    try { await getJson('http://127.0.0.1:9333/json'); return; } catch { /* wait */ }
  }
}

function getJson(url: string, timeoutMs = 2500): Promise<any> {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: timeoutMs }, (response) => {
      let data = '';
      response.on('data', (chunk) => { data += chunk; });
      response.on('end', () => {
        try { resolve(JSON.parse(data)); } catch (error) { reject(error); }
      });
    });
    request.on('error', reject);
    request.on('timeout', () => { request.destroy(new Error('timeout')); });
  });
}

let allowAutoLaunch = false;
export function allowWorkBuddyLaunch(value: boolean): void { allowAutoLaunch = value; }

export async function readWorkBuddyQuota(): Promise<WorkBuddyQuota> {
  if (cache && cache.value.ok && Date.now() - cache.at < 30_000) return cache.value;
  try {
    let targets: any;
    try {
      targets = await getJson('http://127.0.0.1:9333/json');
    } catch {
      if (!allowAutoLaunch) throw new Error('WorkBuddy 未以调试端口 9333 运行');
      await ensureDebugPort();
      targets = await getJson('http://127.0.0.1:9333/json');
    }
    const target = Array.isArray(targets) ? targets.find((item) => String(item.url || '').includes('WorkBuddy')) : null;
    if (!target?.webSocketDebuggerUrl) throw new Error('WorkBuddy 调试端口未开启');
    const WebSocket = require('ws');
    const value = await new Promise<any>((resolve, reject) => {
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      const timer = setTimeout(() => { socket.close(); reject(new Error('WorkBuddy 积分查询超时')); }, 25000);
      socket.on('open', () => {
        socket.send(JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: {
            expression: "(async()=>{try{const q=await window.wb.http.post('/v2/billing/meter/get-user-resource',{body:{ProductCode:'p_tcaca',Status:[0,3]}});let s=await window.wb.http.post('/v2/billing/meter/checkin-activity-status',{body:{}});let claimed=false;if(s&&s.data&&s.data.today_checked_in===false){try{await window.wb.http.post('/v2/billing/meter/daily-checkin',{body:{}});claimed=true;s=await window.wb.http.post('/v2/billing/meter/checkin-activity-status',{body:{}});q=await window.wb.http.post('/v2/billing/meter/get-user-resource',{body:{ProductCode:'p_tcaca',Status:[0,3]}})}catch(e){}}return {q,s,claimed}}catch(e){return {error:String(e&&e.message||e)}}})()",
            awaitPromise: true,
            returnByValue: true,
          },
        }));
      });
      socket.on('message', (raw: any) => {
        const message = JSON.parse(raw.toString());
        if (message.id !== 1) return;
        clearTimeout(timer);
        socket.close();
        resolve(message.result?.result?.value);
      });
      socket.on('error', (error: Error) => { clearTimeout(timer); reject(error); });
    });
    if (value?.error) throw new Error(String(value.error));
    const accountData = value?.q || value;
    const accounts = accountData?.data?.Response?.Data?.Accounts || accountData?.data?.Accounts || [];
    const packages = accounts.map((account: any) => ({
      name: String(account.PackageName || account.SubProductName || '积分包'),
      remaining: Number(account.CapacityRemainPrecise ?? account.CapacityRemain ?? 0),
      total: Number(account.CapacitySizePrecise ?? account.CapacitySize ?? 0),
    }));
    const credits = packages.reduce((sum: number, item: any) => sum + (Number.isFinite(item.remaining) ? item.remaining : 0), 0);
    const status = value?.s?.data || {};
    const result: WorkBuddyQuota = {
      ok: true, credits, packages,
      checkedIn: Boolean(status.today_checked_in),
      claimed: Boolean(value?.claimed),
      dailyCredit: Number(status.daily_credit || 0),
      streakDays: Number(status.streak_days || 0),
      fetchedAt: new Date().toISOString(),
    };
    cache = { at: Date.now(), value: result };
    return result;
  } catch (error) {
    const result: WorkBuddyQuota = { ok: false, error: (error as Error).message };
    cache = { at: Date.now(), value: result };
    return result;
  }
}
