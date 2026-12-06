import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tempDir } from './helpers';
import { ReleaseCenter } from '../src/core/release-center';

test('release center exposes approved manifest and installer hashes without mutating files', () => {
  const dir = tempDir();
  try {
    const releaseDir = path.join(dir, 'release');
    fs.mkdirSync(releaseDir, { recursive: true });
    const manifest = {
      schemaVersion: 1, version: '1.0.0', gitCommit: 'a'.repeat(40),
      builtAt: '2026-11-29T00:00:00.000Z', installer: 'Multi-1.0.0-win-x64.msi',
      installerSha256: 'b'.repeat(64), sourceArchive: 'Multi-1.0.0-source.zip',
      sourceArchiveSha256: 'c'.repeat(64), status: 'APPROVED',
      tests: { total: 2, passed: 2, failed: 0, log: 'test.log' },
      preview: { projectId: 'prj', entrypoint: 'index.html', verified: true },
    };
    fs.writeFileSync(path.join(releaseDir, '1.0.0.json'), JSON.stringify(manifest));
    const center = new ReleaseCenter(dir);
    const view = center.view();
    assert.equal(view.current?.version, '1.0.0');
    assert.equal(view.current?.status, 'APPROVED');
    assert.equal(view.current?.installerSha256, 'b'.repeat(64));
    assert.equal(fs.readFileSync(path.join(releaseDir, '1.0.0.json'), 'utf8'), JSON.stringify(manifest));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
