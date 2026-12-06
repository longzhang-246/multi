import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type FileMode = 'read' | 'write' | 'delete';

export class PluginFileAccess {
  constructor(private readonly allowedRoots: string[]) {
    if (!allowedRoots.length) throw new Error('PLUGIN_FILE_ROOTS_REQUIRED');
  }

  resolve(relativePath: string, mode: FileMode): string {
    if (!relativePath || path.isAbsolute(relativePath) || relativePath.includes('\0')) throw new Error('PLUGIN_PATH_INVALID');
    const parts = relativePath.split(/[\\/]+/);
    if (parts.some(part => part === '..')) throw new Error('PLUGIN_PATH_TRAVERSAL');
    for (const root of this.allowedRoots) {
      const rootReal = fs.realpathSync(root);
      const target = path.resolve(rootReal, relativePath);
      const targetDir = mode === 'delete' || mode === 'read' ? path.dirname(target) : path.dirname(target);
      let anchor = targetDir;
      while (!fs.existsSync(anchor) && path.dirname(anchor) !== anchor) anchor = path.dirname(anchor);
      const anchorReal = fs.realpathSync(anchor);
      if (anchorReal !== rootReal && !anchorReal.startsWith(rootReal + path.sep)) continue;
      if (fs.existsSync(target)) {
        const targetReal = fs.realpathSync(target);
        if (targetReal !== rootReal && !targetReal.startsWith(rootReal + path.sep)) throw new Error('PLUGIN_PATH_ESCAPE');
      }
      return target;
    }
    throw new Error('PLUGIN_PATH_OUTSIDE_ALLOWED_ROOTS');
  }

  read(relativePath: string): Buffer { return fs.readFileSync(this.resolve(relativePath, 'read')); }
  readText(relativePath: string): string { return this.read(relativePath).toString('utf8'); }
  write(relativePath: string, content: string | Buffer): { sha256: string; size: number } {
    const target = this.resolve(relativePath, 'write');
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
    const data = fs.readFileSync(target);
    return { sha256: crypto.createHash('sha256').update(data).digest('hex'), size: data.length };
  }
  remove(relativePath: string): void { fs.rmSync(this.resolve(relativePath, 'delete')); }
  hash(relativePath: string): string { return crypto.createHash('sha256').update(this.read(relativePath)).digest('hex'); }
}
