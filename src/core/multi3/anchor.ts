import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface AnchorRecord {
  lastHash: string;
  count: number;
  at: number;
  previousAnchorHash: string;
}

interface StoredAnchor {
  record: AnchorRecord;
  signature: string;
}

export class SignedAnchorStore {
  constructor(private readonly file: string, private readonly privateKeyPem: string, private readonly publicKeyPem: string) {}

  append(lastHash: string, count: number): AnchorRecord {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const current = this.verify();
    if (!current.ok && current.reason !== 'ANCHOR_MISSING') throw new Error(current.reason || 'ANCHOR_INVALID');
    const latest = current.latest;
    const record: AnchorRecord = { lastHash, count, at: Date.now(), previousAnchorHash: latest?.lastHash || 'GENESIS' };
    const signature = crypto.sign(null, Buffer.from(JSON.stringify(record)), this.privateKeyPem).toString('base64');
    fs.appendFileSync(this.file, JSON.stringify({ record, signature }) + '\n', 'utf8');
    return record;
  }

  verify(): { ok: boolean; latest?: AnchorRecord; reason?: string } {
    if (!fs.existsSync(this.file)) return { ok: false, reason: 'ANCHOR_MISSING' };
    const lines = fs.readFileSync(this.file, 'utf8').split(/\r?\n/).filter(Boolean);
    let previous = 'GENESIS';
    let latest: AnchorRecord | undefined;
    for (const line of lines) {
      let stored: StoredAnchor;
      try { stored = JSON.parse(line) as StoredAnchor; } catch { return { ok: false, latest, reason: 'ANCHOR_PARSE_ERROR' }; }
      if (!stored.record || typeof stored.signature !== 'string') return { ok: false, latest, reason: 'ANCHOR_LEGACY_UNSIGNED' };
      if (!crypto.verify(null, Buffer.from(JSON.stringify(stored.record)), this.publicKeyPem, Buffer.from(stored.signature, 'base64'))) return { ok: false, latest, reason: 'ANCHOR_SIGNATURE_INVALID' };
      if (stored.record.previousAnchorHash !== previous) return { ok: false, latest, reason: 'ANCHOR_CHAIN_BROKEN' };
      previous = stored.record.lastHash;
      latest = stored.record;
    }
    return latest ? { ok: true, latest } : { ok: false, reason: 'ANCHOR_EMPTY' };
  }
}
