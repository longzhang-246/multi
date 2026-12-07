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

async function ensureDebugPort(): Promise<void> {
  if (workBuddyRunning()) {
    // 没有调试端口时重启一次，让“查询 WorkBuddy 积分”可以直接读取。
    try { execFileSync('taskkill', ['/IM', 'WorkBuddy.exe', '/F'], { windowsHide: true, timeout: 5000 }); } catch { /* ignore */ }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  {
    const exe = process.env.MDC_WORKBUDDY_EXE || 'C:\\Program Files\\WorkBuddy\\WorkBuddy.exe';
    if (!fs.existsSync(exe)) throw new Error('WorkBuddy 未安装');
    spawn(exe, ['--remote-debugging-port=9333'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
  }
  for (let index = 0; index < 12; index += 1) {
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

export async function readWorkBuddyQuota(): Promise<WorkBuddyQuota> {
  if (cache && cache.value.ok && Date.now() - cache.at < 30_000) return cache.value;
  try {
    let targets: any;
    try {
      targets = await getJson('http://127.0.0.1:9333/json');
    } catch {
      await ensureDebugPort();
      targets = await getJson('http://127.0.0.1:9333/json');
    }
    const target = Array.isArray(targets) ? targets.find((item) => String(item.url || '').includes('WorkBuddy')) : null;
    if (!target?.webSocketDebuggerUrl) throw new Error('WorkBuddy 调试端口未开启');
    const WebSocket = require('ws');
    const value = await new Promise<any>((resolve, reject) => {
      const socket = new WebSocket(target.webSocketDebuggerUrl);
      const timer = setTimeout(() => { socket.close(); reject(new Error('WorkBuddy 积分查询超时')); }, 8000);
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
