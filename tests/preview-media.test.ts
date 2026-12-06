import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ArtifactPreview, contentTypeFor } from '../src/core/artifact-preview';

test('artifact preview discovers video and audio with correct MIME types', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'm3-preview-media-'));
  try {
    fs.writeFileSync(path.join(dir, 'clip.mp4'), Buffer.from([0, 0, 0, 0]));
    fs.writeFileSync(path.join(dir, 'voice.mp3'), Buffer.from([0, 0, 0, 0]));
    fs.writeFileSync(path.join(dir, 'index.html'), '<html></html>');
    const snapshot = new ArtifactPreview().snapshot({ id: 'p', name: 'P', rootPath: dir });
    const byPath = new Map(snapshot.artifacts.map((artifact) => [artifact.path, artifact]));
    assert.equal(byPath.get('clip.mp4')?.kind, 'video');
    assert.equal(byPath.get('voice.mp3')?.kind, 'audio');
    assert.equal(contentTypeFor('clip.mp4'), 'video/mp4');
    assert.equal(contentTypeFor('voice.mp3'), 'audio/mpeg');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
