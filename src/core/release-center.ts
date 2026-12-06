import fs from 'node:fs';
import path from 'node:path';

export type ReleaseStatus = 'CANDIDATE' | 'APPROVED' | 'ROLLED_BACK' | 'BLOCKED';

export interface ReleaseManifest {
  schemaVersion: 1;
  version: string;
  gitCommit: string;
  builtAt: string;
  installer: string;
  installerSha256: string;
  sourceArchive: string;
  sourceArchiveSha256: string;
  status: ReleaseStatus;
  tests: { total: number; passed: number; failed: number; log: string };
  preview: { projectId: string; entrypoint: string; verified: boolean };
  rollbackTarget?: string;
  approvals?: Array<{ actor: string; at: string; note?: string }>;
}

export interface ReleaseCenterView {
  current: ReleaseManifest | null;
  history: ReleaseManifest[];
  releaseDir: string;
  blockedReason?: string;
}

function parseManifest(file: string): ReleaseManifest | null {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as ReleaseManifest;
    if (!value || value.schemaVersion !== 1 || !value.version || !value.gitCommit) return null;
    return value;
  } catch {
    return null;
  }
}

/**
 * Release Center is read-only for the dashboard. Building and approving a
 * release is an explicit operator action backed by a signed-in admin token.
 */
export class ReleaseCenter {
  constructor(private readonly baseDir: string) {}

  view(): ReleaseCenterView {
    const releaseDir = path.join(this.baseDir, 'release');
    if (!fs.existsSync(releaseDir)) {
      return { current: null, history: [], releaseDir, blockedReason: '还没有发布构建' };
    }
    const files = fs.readdirSync(releaseDir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .reverse();
    const manifests = files.map((name) => parseManifest(path.join(releaseDir, name))).filter((item): item is ReleaseManifest => Boolean(item));
    const current = manifests.find((item) => item.status === 'APPROVED')
      || manifests.find((item) => item.status === 'CANDIDATE')
      || manifests[0]
      || null;
    return { current, history: manifests, releaseDir };
  }
}
