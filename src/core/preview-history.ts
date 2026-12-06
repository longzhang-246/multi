import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { ArtifactPreview, PreviewSnapshot } from './artifact-preview';

export interface PreviewVersion {
  id: string;
  capturedAt: string;
  taskTitle?: string;
  entrypoint: string;
  files: string[];
  changed: string[];
}

interface StoredVersion extends PreviewVersion {
  source: string;
  fingerprint: string;
  fileMarks: Record<string, string>;
}

export function isLivePreviewFile(relative: string): boolean {
  return !relative.split(/[/\\]/).some(segment => segment.startsWith('.') ||
    ['node_modules', 'data', 'runs'].includes(segment.toLowerCase())) &&
    /\.(html?|css|m?js|json|svg|png|jpe?g|webp|gif|ico|pdf|csv|txt|md|woff2?)$/i.test(relative);
}

export class PreviewHistory {
  private readonly entries = new Map<string, StoredVersion[]>();

  constructor(private readonly directory: string, private readonly preview: ArtifactPreview) {}

  private projectDir(projectId: string): string {
    return path.join(this.directory, createHash('sha256').update(projectId).digest('hex'));
  }

  private read(projectId: string): StoredVersion[] {
    let versions = this.entries.get(projectId);
    if (!versions) {
      try {
        versions = JSON.parse(fs.readFileSync(path.join(this.projectDir(projectId), 'versions.json'), 'utf8')) as StoredVersion[];
      } catch {
        versions = [];
      }
      this.entries.set(projectId, versions);
    }
    return versions;
  }

  list(projectId: string): PreviewVersion[] {
    return this.read(projectId).map(({ id, capturedAt, taskTitle, entrypoint, files, changed }) =>
      ({ id, capturedAt, taskTitle, entrypoint, files, changed }));
  }

  root(projectId: string, id: string): string | undefined {
    if (!/^[0-9a-f-]{36}$/.test(id) || !this.read(projectId).some(version => version.id === id)) return undefined;
    return path.join(this.projectDir(projectId), id);
  }

  capture(snapshot: PreviewSnapshot, workspaceId?: string, taskTitle?: string): void {
    const eligible = snapshot.artifacts.filter(item => isLivePreviewFile(item.path));
    const files = eligible.filter(item => item.kind === 'html' || item.kind === 'image' ||
      item.kind === 'document' || item.kind === 'data' || /\.(txt|md)$/i.test(item.path)).map(item => item.path);
    const entrypoint = snapshot.entrypoint || files[0];
    if (!entrypoint || eligible.length > 100 || eligible.reduce((bytes, item) => bytes + item.size, 0) > 8 * 1024 * 1024) return;
    const source = workspaceId || 'project';
    const fileMarks = Object.fromEntries(eligible.map(item => [item.path, item.size + ':' + item.modifiedAt]));
    const fingerprint = JSON.stringify(fileMarks);
    const versions = this.read(snapshot.projectId);
    const last = [...versions].reverse().find(item => item.source === source);
    if (last?.fingerprint === fingerprint) return;
    const changed = Object.keys(fileMarks).filter(file => fileMarks[file] !== last?.fileMarks[file]);
    const id = randomUUID();
    const dir = this.projectDir(snapshot.projectId);
    const destination = path.join(dir, id);
    const index = path.join(dir, 'versions.json');
    const next = [...versions, { id, capturedAt: new Date().toISOString(), taskTitle, entrypoint, files,
      changed, source, fingerprint, fileMarks }].slice(-12);

    try {
      let bytes = 0;
      for (const artifact of eligible) {
        const output = path.join(destination, artifact.path);
        const original = this.preview.resolve(snapshot.rootPath, artifact.path).absolute;
        const stat = fs.statSync(original);
        bytes += stat.size;
        if (bytes > 8 * 1024 * 1024 || stat.size !== artifact.size || stat.mtime.toISOString() !== artifact.modifiedAt) {
          throw new Error('Preview changed during capture');
        }
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.copyFileSync(original, output);
      }
      fs.writeFileSync(index + '.next', JSON.stringify(next));
      fs.renameSync(index + '.next', index);
    } catch (error) {
      fs.rmSync(destination, { recursive: true, force: true });
      throw error;
    }
    this.entries.set(snapshot.projectId, next);
    for (const removed of versions.slice(0, Math.max(0, versions.length + 1 - next.length))) {
      if (!/^[0-9a-f-]{36}$/.test(removed.id)) continue;
      try { fs.rmSync(path.join(dir, removed.id), { recursive: true, force: true }); } catch { /* open file */ }
    }
  }
}
