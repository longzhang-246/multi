import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { readWorkBuddyQuota } from './workbuddy-quota';

export interface QuotaSnapshot {
  ok: boolean;
  source: string;
  fetchedAt: string;
  deepseek?: { ok: boolean; currency?: string; total?: number; available?: boolean; error?: string };
  codex?: { ok: boolean; plan?: string; primaryUsed?: number; secondaryUsed?: number; primaryResetAt?: number; secondaryResetAt?: number; error?: string };
  openai?: { ok: boolean; creditUsd?: number; error?: string };
  moonshot?: { ok: boolean; currency?: string; total?: number; available?: boolean; error?: string };
  qwen?: { ok: boolean; remaining?: number; note?: string; error?: string };
  aliyun?: { ok: boolean; currency?: string; total?: number; error?: string };
  volcengine?: { ok: boolean; currency?: string; total?: number; freeTotalTokens?: number; freeUsedTokens?: number; freeRemainingTokens?: number; error?: string };
  workbuddy?: { ok: boolean; credits?: number; packages?: Array<{ name: string; remaining: number; total: number }>; checkedIn?: boolean; claimed?: boolean; dailyCredit?: number; streakDays?: number; error?: string; fetchedAt?: string };
  errors: string[];
}

export interface ProviderQuotaKeys {
  openaiKey?: string;
  openaiBaseUrl?: string;
  moonshotKey?: string;
  moonshotBaseUrl?: string;
  qwenKey?: string;
  qwenBaseUrl?: string;
  aliyunAccessKeyId?: string;
  aliyunAccessKeySecret?: string;
  volcAccessKeyId?: string;
  volcSecretKey?: string;
  volcFreeQuotaTokens?: number;
}

let cached: { at: number; key: string; value: QuotaSnapshot } | undefined;

function quotaSettingsPath(): string {
  if (process.env.MDC_QUOTA_PANEL_SETTINGS) return process.env.MDC_QUOTA_PANEL_SETTINGS;
  return path.join(os.homedir(), 'Desktop', '额度面板', 'settings.json');
}

export async function readQuotaSnapshot(force = false, providerKeys: ProviderQuotaKeys = {}): Promise<QuotaSnapshot> {
  const keyFingerprint = `${Boolean(providerKeys.openaiKey)}:${Boolean(providerKeys.moonshotKey)}:${Boolean(providerKeys.qwenKey)}:${Boolean(providerKeys.aliyunAccessKeyId)}:${Boolean(providerKeys.volcAccessKeyId)}:${providerKeys.volcFreeQuotaTokens || 0}`;
  if (!force && cached && cached.key === keyFingerprint && Date.now() - cached.at < 30_000) return cached.value;
  const result: QuotaSnapshot = { ok: false, source: quotaSettingsPath(), fetchedAt: new Date().toISOString(), errors: [] };
  let cfg: any;
  try {
    cfg = JSON.parse(fs.readFileSync(quotaSettingsPath(), 'utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    result.errors.push(`额度面板配置不可用：${(error as Error).message}`);
    return result;
  }
  const deepseekKey = String(cfg?.deepseek?.apiKey || '');
  if (deepseekKey) {
    try {
      const response = await fetch('https://api.deepseek.com/user/balance', {
        headers: { authorization: `Bearer ${deepseekKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const data: any = await response.json();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const infos = Array.isArray(data.balance_infos) ? data.balance_infos : [];
      const info = infos.find((item: any) => item.currency === 'CNY') || infos[0];
      if (!info) throw new Error('余额响应为空');
      result.deepseek = {
        ok: true,
        currency: String(info.currency || ''),
        total: Number(info.total_balance || 0),
        available: Boolean(data.is_available),
      };
    } catch (error) {
      result.deepseek = { ok: false, error: (error as Error).message };
      result.errors.push(`DeepSeek: ${(error as Error).message}`);
    }
  } else {
    result.deepseek = { ok: false, error: '额度面板未配置 DeepSeek Key' };
  }

  const authPath = String(cfg?.codex?.authPath || '');
  const usageUrl = String(cfg?.codex?.usageUrl || 'https://chatgpt.com/backend-api/codex/usage');
  try {
    const auth: any = JSON.parse(fs.readFileSync(authPath, 'utf8'));
    const token = String(auth?.tokens?.access_token || '');
    const accountId = String(auth?.tokens?.account_id || '');
    if (!token) throw new Error('Codex 登录令牌不可用');
    const response = await fetch(usageUrl, {
      headers: {
        authorization: `Bearer ${token}`,
        'chatgpt-account-id': accountId,
        accept: 'application/json',
        'user-agent': 'codex_cli_rs/0.140.0',
      },
      signal: AbortSignal.timeout(12_000),
    });
    const data: any = await response.json();
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const primary = data?.rate_limit?.primary_window;
    const secondary = data?.rate_limit?.secondary_window;
    // 免费计划只有主窗口，次窗口可能为 null
    if (!primary) throw new Error('用量响应中没有额度窗口');
    result.codex = {
      ok: true,
      plan: String(data.plan_type || ''),
      primaryUsed: Number(primary?.used_percent || 0),
      secondaryUsed: secondary ? Number(secondary.used_percent || 0) : undefined,
      primaryResetAt: Number(primary?.reset_at || 0),
      secondaryResetAt: secondary ? Number(secondary.reset_at || 0) : undefined,
    };
  } catch (error) {
    result.codex = { ok: false, error: (error as Error).message };
    result.errors.push(`Codex: ${(error as Error).message}`);
  }

  result.ok = Boolean(result.deepseek?.ok || result.codex?.ok);
  result.workbuddy = await readWorkBuddyQuota();
  if (result.workbuddy.ok) result.ok = true;

  if (providerKeys.openaiKey) {
    try {
      const base = String(providerKeys.openaiBaseUrl || 'https://api.openai.com').replace(/\/+$/, '');
      const response = await fetch(`${base}/v1/dashboard/billing/credit_grants`, {
        headers: { authorization: `Bearer ${providerKeys.openaiKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const data: any = await response.json();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const credit = Number(data.total_available ?? data.total_granted ?? 0);
      result.openai = { ok: true, creditUsd: credit };
      result.ok = true;
    } catch (error) {
      result.openai = { ok: false, error: (error as Error).message };
      result.errors.push(`OpenAI: ${(error as Error).message}`);
    }
  } else {
    result.openai = { ok: false, error: '未配置 OpenAI Key' };
  }

  if (providerKeys.moonshotKey) {
    try {
      const base = String(providerKeys.moonshotBaseUrl || 'https://api.moonshot.cn/v1').replace(/\/+$/, '');
      const response = await fetch(`${base}/users/me/balance`, {
        headers: { authorization: `Bearer ${providerKeys.moonshotKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const raw: any = await response.json();
      if (!response.ok) throw new Error(raw?.error?.message || `HTTP ${response.status}`);
      const info = raw?.data || raw;
      const total = Number(info?.available_balance ?? (Number(info?.cash_balance || 0) + Number(info?.voucher_balance || 0)));
      result.moonshot = { ok: true, currency: 'CNY', total: Number.isFinite(total) ? total : 0, available: total > 0 };
      result.ok = true;
    } catch (error) {
      result.moonshot = { ok: false, error: (error as Error).message };
      result.errors.push(`Kimi: ${(error as Error).message}`);
    }
  } else {
    result.moonshot = { ok: false, error: '未配置 Kimi Key' };
  }

  if (providerKeys.qwenKey) {
    try {
      const base = String(providerKeys.qwenBaseUrl || 'https://dashscope.aliyuncs.com').replace(/\/+$/, '');
      const response = await fetch(`${base}/api/v1/account/quota`, {
        headers: { authorization: `Bearer ${providerKeys.qwenKey}`, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const data: any = await response.json();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const remaining = Number(data?.remaining ?? data?.data?.remaining ?? data?.quota?.remaining);
      if (!Number.isFinite(remaining)) throw new Error('响应中没有剩余额度字段');
      result.qwen = { ok: true, remaining };
      result.ok = true;
    } catch (error) {
      result.qwen = { ok: false, error: (error as Error).message };
      result.errors.push(`Qwen: ${(error as Error).message}`);
    }
  } else {
    result.qwen = { ok: false, error: '未配置 Qwen Key' };
  }

  if (providerKeys.aliyunAccessKeyId && providerKeys.aliyunAccessKeySecret) {
    try {
      const percent = (value: string) => encodeURIComponent(value).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()).replace(/%7E/g, '~');
      const params: Record<string, string> = {
        AccessKeyId: providerKeys.aliyunAccessKeyId,
        Action: 'QueryAccountBalance',
        Format: 'JSON',
        SignatureMethod: 'HMAC-SHA1',
        SignatureNonce: crypto.randomUUID(),
        SignatureVersion: '1.0',
        Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'),
        Version: '2017-12-14',
      };
      const canonical = Object.keys(params).sort().map((key) => `${percent(key)}=${percent(params[key])}`).join('&');
      const stringToSign = `GET&%2F&${percent(canonical)}`;
      const signature = crypto.createHmac('sha1', providerKeys.aliyunAccessKeySecret + '&').update(stringToSign).digest('base64');
      const url = `https://business.aliyuncs.com/?${canonical}&Signature=${percent(signature)}`;
      const response = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(12_000) });
      const data: any = await response.json();
      if (!response.ok || (data.Code && String(data.Code) !== '200')) throw new Error(data.Message || `HTTP ${response.status}`);
      const info = data.Data || {};
      const total = Number(info.AvailableAmount ?? info.AvailableCashAmount ?? NaN);
      if (!Number.isFinite(total)) throw new Error('响应中没有可用金额');
      result.aliyun = { ok: true, currency: String(info.Currency || 'CNY'), total };
      result.ok = true;
    } catch (error) {
      result.aliyun = { ok: false, error: (error as Error).message };
      result.errors.push(`Aliyun: ${(error as Error).message}`);
    }
  } else {
    result.aliyun = { ok: false, error: '未配置阿里云 AccessKey' };
  }

  if (providerKeys.volcAccessKeyId && providerKeys.volcSecretKey) {
    try {
      const host = 'billing.volcengineapi.com';
      const region = 'cn-beijing';
      const service = 'billing';
      const xDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
      const date = xDate.slice(0, 8);
      const query = 'Action=QueryBalanceAcct&Version=2022-01-01';
      const canonicalHeaders = `host:${host}\nx-date:${xDate}\n`;
      const signedHeaders = 'host;x-date';
      const payloadHash = crypto.createHash('sha256').update('').digest('hex');
      const canonicalRequest = `GET\n/\n${query}\n${canonicalHeaders}\n${signedHeaders}\n${payloadHash}`;
      const credentialScope = `${date}/${region}/${service}/request`;
      const stringToSign = `HMAC-SHA256\n${xDate}\n${credentialScope}\n${crypto.createHash('sha256').update(canonicalRequest).digest('hex')}`;
      const hmac = (key: Buffer | string, value: string) => crypto.createHmac('sha256', key).update(value).digest();
      const kDate = hmac(providerKeys.volcSecretKey, date);
      const kRegion = hmac(kDate, region);
      const kService = hmac(kRegion, service);
      const kSigning = hmac(kService, 'request');
      const signature = crypto.createHmac('sha256', kSigning).update(stringToSign).digest('hex');
      const authorization = `HMAC-SHA256 Credential=${providerKeys.volcAccessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
      const response = await fetch(`https://${host}/?${query}`, {
        headers: { 'x-date': xDate, authorization, accept: 'application/json' },
        signal: AbortSignal.timeout(12_000),
      });
      const data: any = await response.json();
      if (!response.ok) throw new Error(`HTTP ${response.status} ${data?.ResponseMetadata?.Error?.Message || ''}`.trim());
      const resultData = data.Result || data.result || {};
      const raw = resultData.AvailableBalance ?? resultData.CashBalance ?? resultData.Balance;
      const total = Number(raw);
      if (!Number.isFinite(total)) throw new Error('响应中没有可用余额');
      result.volcengine = { ok: true, currency: String(resultData.Currency || 'CNY'), total };
      result.ok = true;
      if (providerKeys.volcFreeQuotaTokens) {
        try {
          const usageHost = 'ark.cn-beijing.volcengineapi.com';
          const usageService = 'ark';
          const usageQuery = 'Action=GetInferenceUsage&Version=2024-01-01';
          const end = new Date();
          const start = new Date(Date.now() - 30 * 86400000);
          const fmt = (value: Date) => value.toISOString().slice(0, 10);
          const body = JSON.stringify({ StartTime: fmt(start), EndTime: fmt(end), QueryInterval: 'Day' });
          const bodyHash = crypto.createHash('sha256').update(body).digest('hex');
          const usageDate = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
          const day = usageDate.slice(0, 8);
          const headers = `content-type:application/json\nhost:${usageHost}\nx-content-sha256:${bodyHash}\nx-date:${usageDate}\n`;
          const signed = 'content-type;host;x-content-sha256;x-date';
          const canonical = `POST\n/\n${usageQuery}\n${headers}\n${signed}\n${bodyHash}`;
          const scope = `${day}/cn-beijing/${usageService}/request`;
          const stringToSign = `HMAC-SHA256\n${usageDate}\n${scope}\n${crypto.createHash('sha256').update(canonical).digest('hex')}`;
          const h = (key: Buffer | string, value: string) => crypto.createHmac('sha256', key).update(value).digest();
          const kd = h(providerKeys.volcSecretKey, day);
          const kr = h(kd, 'cn-beijing');
          const ks = h(kr, usageService);
          const ksg = h(ks, 'request');
          const signature = crypto.createHmac('sha256', ksg).update(stringToSign).digest('hex');
          const authorization = `HMAC-SHA256 Credential=${providerKeys.volcAccessKeyId}/${scope}, SignedHeaders=${signed}, Signature=${signature}`;
          const response = await fetch(`https://${usageHost}/?${usageQuery}`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'x-date': usageDate, 'x-content-sha256': bodyHash, authorization, accept: 'application/json' },
            body,
            signal: AbortSignal.timeout(12_000),
          });
          const usageData: any = await response.json();
          if (!response.ok) throw new Error(`HTTP ${response.status}`);
          const fieldIndex = new Map<string, number>((usageData.Result?.Fields || []).map((field: any, index: number) => [String(field.Name), index]));
          const tokenIndex = fieldIndex.get('TotalTokens');
          const used = tokenIndex === undefined ? 0 : (usageData.Result?.Data || []).reduce((sum: number, row: any[]) => sum + Number(row[tokenIndex] || 0), 0);
          result.volcengine.freeTotalTokens = providerKeys.volcFreeQuotaTokens;
          result.volcengine.freeUsedTokens = used;
          result.volcengine.freeRemainingTokens = Math.max(0, providerKeys.volcFreeQuotaTokens - used);
        } catch (usageError) {
          result.errors.push(`Volcengine usage: ${(usageError as Error).message}`);
        }
      }
    } catch (error) {
      result.volcengine = { ok: false, error: (error as Error).message };
      result.errors.push(`Volcengine: ${(error as Error).message}`);
    }
  } else {
    result.volcengine = { ok: false, error: '未配置火山引擎 AccessKey' };
  }

  cached = { at: Date.now(), key: keyFingerprint, value: result };
  return result;
}
