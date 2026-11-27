"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.readWorkBuddyQuota = readWorkBuddyQuota;
const node_fs_1 = __importDefault(require("node:fs"));
const node_http_1 = __importDefault(require("node:http"));
const node_child_process_1 = require("node:child_process");
let cache;
function workBuddyRunning() {
    try {
        return (0, node_child_process_1.execFileSync)('tasklist', ['/FI', 'IMAGENAME eq WorkBuddy.exe'], { encoding: 'utf8', windowsHide: true, timeout: 3000 }).toLowerCase().includes('workbuddy.exe');
    }
    catch {
        return false;
    }
}
async function ensureDebugPort() {
    if (!workBuddyRunning()) {
        const exe = process.env.MDC_WORKBUDDY_EXE || 'C:\\Program Files\\WorkBuddy\\WorkBuddy.exe';
        if (!node_fs_1.default.existsSync(exe))
            throw new Error('WorkBuddy 未安装');
        (0, node_child_process_1.spawn)(exe, ['--remote-debugging-port=9333'], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    }
    for (let index = 0; index < 12; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        try {
            await getJson('http://127.0.0.1:9333/json');
            return;
        }
        catch { /* wait */ }
    }
}
function getJson(url, timeoutMs = 2500) {
    return new Promise((resolve, reject) => {
        const request = node_http_1.default.get(url, { timeout: timeoutMs }, (response) => {
            let data = '';
            response.on('data', (chunk) => { data += chunk; });
            response.on('end', () => {
                try {
                    resolve(JSON.parse(data));
                }
                catch (error) {
                    reject(error);
                }
            });
        });
        request.on('error', reject);
        request.on('timeout', () => { request.destroy(new Error('timeout')); });
    });
}
async function readWorkBuddyQuota(retried = false) {
    if (cache && Date.now() - cache.at < 30_000)
        return cache.value;
    try {
        let targets;
        try {
            targets = await getJson('http://127.0.0.1:9333/json');
        }
        catch {
            await ensureDebugPort();
            targets = await getJson('http://127.0.0.1:9333/json');
        }
        const target = Array.isArray(targets) ? targets.find((item) => String(item.url || '').includes('WorkBuddy')) : null;
        if (!target?.webSocketDebuggerUrl)
            throw new Error('WorkBuddy 调试端口未开启');
        const WebSocket = require('ws');
        const value = await new Promise((resolve, reject) => {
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
            socket.on('message', (raw) => {
                const message = JSON.parse(raw.toString());
                if (message.id !== 1)
                    return;
                clearTimeout(timer);
                socket.close();
                resolve(message.result?.result?.value);
            });
            socket.on('error', (error) => { clearTimeout(timer); reject(error); });
        });
        if (value?.error)
            throw new Error(String(value.error));
        const accountData = value?.q || value;
        const accounts = accountData?.data?.Response?.Data?.Accounts || accountData?.data?.Accounts || [];
        const packages = accounts.map((account) => ({
            name: String(account.PackageName || account.SubProductName || '积分包'),
            remaining: Number(account.CapacityRemainPrecise ?? account.CapacityRemain ?? 0),
            total: Number(account.CapacitySizePrecise ?? account.CapacitySize ?? 0),
        }));
        const credits = packages.reduce((sum, item) => sum + (Number.isFinite(item.remaining) ? item.remaining : 0), 0);
        const status = value?.s?.data || {};
        const result = {
            ok: true, credits, packages,
            checkedIn: Boolean(status.today_checked_in),
            claimed: Boolean(value?.claimed),
            dailyCredit: Number(status.daily_credit || 0),
            streakDays: Number(status.streak_days || 0),
            fetchedAt: new Date().toISOString(),
        };
        cache = { at: Date.now(), value: result };
        return result;
    }
    catch (error) {
        if (!retried && /reading 'http'|undefined.*http/i.test(String(error.message || ''))) {
            await new Promise((resolve) => setTimeout(resolve, 2000));
            return readWorkBuddyQuota(true);
        }
        const result = { ok: false, error: error.message };
        cache = { at: Date.now(), value: result };
        return result;
    }
}
