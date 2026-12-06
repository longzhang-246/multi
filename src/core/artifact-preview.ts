import fs from 'node:fs';
import path from 'node:path';

export type PreviewKind = 'html' | 'image' | 'video' | 'audio' | 'document' | 'data' | 'text' | 'other';

export interface PreviewArtifact {
  path: string;
  size: number;
  modifiedAt: string;
  kind: PreviewKind;
  contentType: string;
}

export interface PreviewSnapshot {
  projectId: string;
  projectName: string;
  rootPath: string;
  entrypoint: string | null;
  artifacts: PreviewArtifact[];
  truncated: boolean;
  generatedAt: string;
}

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'workspaces', 'data', 'runs', '.cache', 'coverage']);
const MAX_FILES = 500;
const MAX_DEPTH = 5;
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4',
  '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8', '.pdf': 'application/pdf',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function kindOf(file: string): PreviewKind {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.html' || ext === '.htm') return 'html';
  if (['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.ico'].includes(ext)) return 'image';
  if (['.mp4', '.webm', '.mov'].includes(ext)) return 'video';
  if (['.mp3', '.wav', '.ogg', '.m4a'].includes(ext)) return 'audio';
  if (['.pdf', '.ppt', '.pptx', '.xls', '.xlsx'].includes(ext)) return 'document';
  if (['.json', '.csv'].includes(ext)) return 'data';
  if (['.md', '.txt', '.css', '.js', '.mjs'].includes(ext)) return 'text';
  return 'other';
}

export function contentTypeFor(file: string): string {
  return MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
}

/**
 * Read-only artifact discovery for the final product surface. It never writes
 * to the project and never follows a path outside the project root.
 */
export class ArtifactPreview {
  constructor(private readonly options: { maxFiles?: number; maxDepth?: number } = {}) {}

  snapshot(project: { id: string; name: string; rootPath: string }): PreviewSnapshot {
    const root = this.realRoot(project.rootPath);
    const artifacts: PreviewArtifact[] = [];
    let truncated = false;
    const maxFiles = this.options.maxFiles ?? MAX_FILES;
    const maxDepth = this.options.maxDepth ?? MAX_DEPTH;
    const walk = (dir: string, depth: number): void => {
      if (truncated || depth > maxDepth) return;
      let entries: fs.Dirent[];
      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
      for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
        if (artifacts.length >= maxFiles) { truncated = true; return; }
        if (entry.isSymbolicLink()) continue;
        const absolute = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          if (!SKIP_DIRS.has(entry.name)) walk(absolute, depth + 1);
          continue;
        }
        if (!entry.isFile()) continue;
        const relative = path.relative(root, absolute).replaceAll(path.sep, '/');
        if (!relative || relative.startsWith('../')) continue;
        let stat: fs.Stats;
        try { stat = fs.statSync(absolute); } catch { continue; }
        artifacts.push({
          path: relative,
          size: stat.size,
          modifiedAt: stat.mtime.toISOString(),
          kind: kindOf(relative),
          contentType: contentTypeFor(relative),
        });
      }
    };
    if (!fs.existsSync(root)) throw new Error('项目目录不存在');
    walk(root, 0);
    const html = artifacts.find((artifact) => artifact.kind === 'html' && /(^|\/)index\.html$/i.test(artifact.path));
    const entrypoint = html?.path || artifacts.find((artifact) => artifact.kind === 'html')?.path || null;
    return {
      projectId: project.id,
      projectName: project.name,
      rootPath: root,
      entrypoint,
      artifacts,
      truncated,
      generatedAt: new Date().toISOString(),
    };
  }

  resolve(rootPath: string, relative: string): { absolute: string; contentType: string } {
    const root = this.realRoot(rootPath);
    const requested = String(relative || '').replaceAll('\\', '/').replace(/^\/+/, '');
    if (!requested || requested.includes('\0')) throw new Error('无效的预览路径');
    const target = path.resolve(root, requested);
    if (target !== root && !target.startsWith(root + path.sep)) throw new Error('预览路径越界');
    let real: string;
    try { real = fs.realpathSync(target); } catch { throw new Error('预览文件不存在'); }
    if (real !== root && !real.startsWith(root + path.sep)) throw new Error('预览路径越界');
    const stat = fs.statSync(real);
    if (!stat.isFile()) throw new Error('预览路径不是文件');
    return { absolute: real, contentType: contentTypeFor(real) };
  }

  private realRoot(rootPath: string): string {
    const root = path.resolve(rootPath);
    if (!fs.existsSync(root)) throw new Error('项目目录不存在');
    return fs.realpathSync(root);
  }
}
