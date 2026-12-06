import fs from 'node:fs';
import path from 'node:path';

/**
 * 工作目录边界：用于受控文件操作与终端命令的路径校验。
 * 这不是 OS 沙箱，但可以阻止控制平面自己把路径解析到其他项目。
 */
export class WorkspaceBoundary {
  readonly roots: string[];
  readonly denied: string[];

  constructor(roots: string[], denied: string[] = []) {
    this.roots = roots.map((root) => path.resolve(root).toLowerCase());
    this.denied = denied.map((entry) => path.resolve(entry).toLowerCase()).filter(Boolean);
  }

  private isInside(candidate: string, root: string): boolean {
    const relative = path.relative(root, candidate);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  }

  assertAllowed(target: string, root?: string): string {
    const resolved = path.resolve(target);
    const lower = resolved.toLowerCase();
    for (const denied of this.denied) {
      if (lower === denied || lower.startsWith(`${denied}${path.sep}`)) {
        throw new Error(`路径被保护策略拒绝: ${resolved}`);
      }
    }
    const roots = root ? [path.resolve(root).toLowerCase()] : this.roots;
    if (!roots.some((candidate) => this.isInside(lower, candidate))) {
      throw new Error(`路径越出工作目录: ${resolved}`);
    }
    // 阻止通过符号链接逃逸；路径不存在时保留原路径。
    try {
      const real = fs.realpathSync.native(resolved).toLowerCase();
      if (!roots.some((candidate) => this.isInside(real, candidate))) {
        throw new Error(`符号链接越出工作目录: ${resolved}`);
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
    return resolved;
  }

  commandMentionsProtectedPath(command: string): boolean {
    const lower = command.toLowerCase();
    return this.denied.some((entry) => lower.includes(entry));
  }
}
