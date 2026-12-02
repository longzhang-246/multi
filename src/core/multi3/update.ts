import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface UpdateManifest {
  version: string;
  msiSha256: string;
  url: string;
  publishedAt: string;
}

export interface SignedUpdate {
  manifest: UpdateManifest;
  signature: string;
  publicKeyPem: string;
}

export class UpdateService {
  verifySignature(bundle: SignedUpdate): boolean {
    const body = JSON.stringify(bundle.manifest);
    return crypto.verify(null, Buffer.from(body), bundle.publicKeyPem, Buffer.from(bundle.signature, 'base64'));
  }

  check(currentVersion: string, bundle: SignedUpdate, signerPublicKey: string): { ok: boolean; reason?: string } {
    if (!this.verifySignature({ ...bundle, publicKeyPem: signerPublicKey })) return { ok: false, reason: 'UPDATE_SIGNATURE_INVALID' };
    const [a, b, c] = currentVersion.split('.').map(Number);
    const [x, y, z] = bundle.manifest.version.split('.').map(Number);
    const current = a * 1000000 + b * 1000 + c;
    const next = x * 1000000 + y * 1000 + z;
    if (!(next > current)) return { ok: false, reason: 'UPDATE_NOT_NEWER' };
    if (!/^[a-f0-9]{64}$/.test(bundle.manifest.msiSha256)) return { ok: false, reason: 'UPDATE_HASH_INVALID' };
    return { ok: true };
  }
}

export class UpgradeSimulator {
  apply(currentDir: string, nextDir: string, backupDir: string): { files: number } {
    if (!fs.existsSync(currentDir) || !fs.existsSync(nextDir)) throw new Error('UPGRADE_DIRECTORY_MISSING');
    if (fs.existsSync(backupDir)) throw new Error('UPGRADE_BACKUP_EXISTS');
    fs.mkdirSync(path.dirname(backupDir), { recursive: true });
    fs.cpSync(currentDir, backupDir, { recursive: true });
    fs.rmSync(currentDir, { recursive: true, force: true });
    fs.cpSync(nextDir, currentDir, { recursive: true });
    return { files: this.count(currentDir) };
  }

  rollback(currentDir: string, backupDir: string): { files: number } {
    if (!fs.existsSync(backupDir)) throw new Error('UPGRADE_BACKUP_MISSING');
    fs.rmSync(currentDir, { recursive: true, force: true });
    fs.cpSync(backupDir, currentDir, { recursive: true });
    return { files: this.count(currentDir) };
  }

  private count(dir: string): number {
    let n = 0;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) n += this.count(full); else n++;
    }
    return n;
  }
}
