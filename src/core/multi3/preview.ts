import fs from 'node:fs';
import path from 'node:path';
import { Multi3Db } from './db';

export interface PreviewFile {
  path: string;
  mime: string;
  size: number;
  content: Buffer;
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
};

export class PreviewService {
  constructor(private readonly db: Multi3Db) {}

  resolve(projectId: string, relativePath: string, maxBytes = 10 * 1024 * 1024): PreviewFile {
    const project = this.db.prepare('SELECT root_path FROM projects WHERE id=?').get(projectId) as any;
    if (!project) throw new Error('PROJECT_NOT_FOUND');
    if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\0') || relativePath.includes('..')) throw new Error('UNSAFE_PREVIEW_PATH');
    const root = fs.realpathSync(project.root_path);
    const full = path.resolve(root, relativePath);
    if (!(full === root || full.startsWith(root + path.sep))) throw new Error('PREVIEW_PATH_ESCAPE');
    const real = fs.realpathSync(full);
    if (!(real === root || real.startsWith(root + path.sep))) throw new Error('PREVIEW_REPARSE_ESCAPE');
    if (relativePath.split(/[\\/]/).some(part => part === '.git' || part === 'node_modules')) throw new Error('PREVIEW_PATH_DENIED');
    const stat = fs.statSync(real);
    if (!stat.isFile()) throw new Error('PREVIEW_NOT_FILE');
    if (stat.size > maxBytes) throw new Error('PREVIEW_TOO_LARGE');
    const mime = MIME[path.extname(real).toLowerCase()] || 'application/octet-stream';
    return { path: relativePath, mime, size: stat.size, content: fs.readFileSync(real) };
  }
}
