import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface ReleaseManifest {
  product: 'Multi-AI Studio';
  version: string;
  commit: string;
  msi: { path: string; name: string; size: number; sha256: string };
  signed: boolean;
  regression: { tests: number; passed: number; failed: number };
  releaseBlocked: boolean;
  blockers: string[];
  createdAt: string;
  manifestHash: string;
}

export class ReleaseManifestService {
  build(input: { version: string; commit: string; msiPath: string; signed: boolean; regression: { tests: number; passed: number; failed: number }; blockers: string[] }): ReleaseManifest {
    const bytes = fs.readFileSync(input.msiPath);
    const base = {
      product: 'Multi-AI Studio' as const,
      version: input.version,
      commit: input.commit,
      msi: { path: input.msiPath, name: path.basename(input.msiPath), size: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') },
      signed: input.signed,
      regression: input.regression,
      releaseBlocked: !input.signed || input.regression.failed > 0 || input.blockers.length > 0,
      blockers: input.blockers,
      createdAt: new Date().toISOString(),
    };
    const manifestHash = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
    return { ...base, manifestHash };
  }

  write(manifest: ReleaseManifest, file: string): void {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  }

  verify(file: string, msiPath: string): { ok: boolean; reasons: string[] } {
    const reasons: string[] = [];
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as ReleaseManifest;
    const bytes = fs.readFileSync(msiPath);
    const hash = crypto.createHash('sha256').update(bytes).digest('hex');
    if (manifest.msi.sha256 !== hash) reasons.push('MSI_HASH_MISMATCH');
    if (manifest.msi.size !== bytes.length) reasons.push('MSI_SIZE_MISMATCH');
    const { manifestHash, ...base } = manifest;
    const expected = crypto.createHash('sha256').update(JSON.stringify(base)).digest('hex');
    if (expected !== manifestHash) reasons.push('MANIFEST_HASH_MISMATCH');
    if (!manifest.signed) reasons.push('MSI_NOT_SIGNED');
    if (manifest.releaseBlocked) reasons.push('RELEASE_BLOCKED');
    return { ok: reasons.length === 0, reasons };
  }
}
