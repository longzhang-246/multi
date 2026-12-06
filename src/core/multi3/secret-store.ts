import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { canonicalJson, Multi3Db } from './db';

const cache = new Map<string, Buffer>();

function dpapi(script: string, input: string): string {
  if (process.platform !== 'win32') throw new Error('DPAPI_REQUIRES_WINDOWS');
  const systemRoot = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  const powershell = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const output = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference='Stop';" + script],
    { input, encoding: 'utf8', windowsHide: true, timeout: 15000 }).trim();
  if (!output) throw new Error('DPAPI_EMPTY_RESULT');
  return output;
}

function protect(key: Buffer): string {
  const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$b=[Text.Encoding]::UTF8.GetBytes($s);$p=[Security.Cryptography.ProtectedData]::Protect($b,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Convert]::ToBase64String($p)";
  return dpapi(script, key.toString('base64'));
}

function unprotect(cipher: string): Buffer {
  const script = "Add-Type -AssemblyName System.Security;$s=[Console]::In.ReadToEnd();$p=[Convert]::FromBase64String($s);$b=[Security.Cryptography.ProtectedData]::Unprotect($p,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser);[Text.Encoding]::UTF8.GetString($b)";
  const decoded = dpapi(script, cipher);
  return Buffer.from(decoded, 'base64');
}

/** Signing keys live outside the business database, protected by DPAPI. */
export class SecretStore {
  private readonly dir: string;
  private readonly db: Multi3Db;

  constructor(db: Multi3Db) {
    this.db = db;
    const file = db.name;
    if (!file || file === ':memory:') throw new Error('SECRET_STORE_REQUIRES_FILE_DATABASE');
    this.dir = path.join(path.dirname(file), 'keys');
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
  }

  key(name: string, legacyMetaKey?: string): Buffer {
    const file = path.join(this.dir, `${name}.key`);
    const cached = cache.get(file);
    if (cached) return cached;
    if (fs.existsSync(file)) {
      const cipher = fs.readFileSync(file, 'utf8').trim();
      if (!cipher) throw new Error('SECRET_KEY_EMPTY');
      let key: Buffer;
      try { key = unprotect(cipher); } catch { throw new Error('SECRET_KEY_UNREADABLE'); }
      if (key.length !== 32) throw new Error('SECRET_KEY_INVALID');
      cache.set(file, key);
      return key;
    }
    const legacy = legacyMetaKey ? this.db.prepare('SELECT value FROM m3_meta WHERE key=?').get(legacyMetaKey) as any : undefined;
    const key = legacy?.value ? Buffer.from(String(legacy.value), 'hex') : crypto.randomBytes(32);
    if (key.length !== 32) throw new Error('SECRET_KEY_LEGACY_INVALID');
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, protect(key), { mode: 0o600, flag: 'wx' });
    try { fs.renameSync(tmp, file); } catch (error) {
      if (fs.existsSync(file)) { try { fs.unlinkSync(tmp); } catch {} }
      else throw error;
    }
    if (legacy?.value) this.db.prepare('DELETE FROM m3_meta WHERE key=?').run(legacyMetaKey);
    cache.set(file, key);
    return key;
  }

  privateKeyPem(name: string): string {
    const file = path.join(this.dir, `${name}.pem`);
    const cacheKey = `${file}#private`;
    const cached = cache.get(cacheKey);
    if (cached) return cached.toString('utf8');
    if (fs.existsSync(file)) {
      const cipher = fs.readFileSync(file, 'utf8').trim();
      try { const pem = unprotect(cipher).toString('utf8'); cache.set(cacheKey, Buffer.from(pem)); return pem; }
      catch { throw new Error('SECRET_KEY_UNREADABLE'); }
    }
    const pair = crypto.generateKeyPairSync('ed25519');
    const pem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
    const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, protect(Buffer.from(pem)), { mode: 0o600, flag: 'wx' });
    fs.renameSync(tmp, file);
    cache.set(cacheKey, Buffer.from(pem));
    return pem;
  }

  publicKeyPem(name: string): string {
    return crypto.createPublicKey(this.privateKeyPem(name)).export({ type: 'spki', format: 'pem' }).toString();
  }

  hmac(name: string, payload: unknown, legacyMetaKey?: string): string {
    return crypto.createHmac('sha256', this.key(name, legacyMetaKey)).update(canonicalJson(payload)).digest('hex');
  }

  verify(name: string, payload: unknown, signature: string, legacyMetaKey?: string): boolean {
    const expected = this.hmac(name, payload, legacyMetaKey);
    return typeof signature === 'string' && signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature));
  }
}

export function secretStoreDirectory(db: Multi3Db): string {
  const file = db.name;
  if (!file || file === ':memory:') return os.tmpdir();
  return path.join(path.dirname(file), 'keys');
}
