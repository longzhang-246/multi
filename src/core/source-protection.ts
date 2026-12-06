import fs from 'node:fs';
import path from 'node:path';

const SOFTWARE_PACKAGE_NAMES = new Set(['multi-ai-dev-console']);
const SOFTWARE_PRODUCT_NAMES = new Set(['Multi-AI Studio']);
const SOURCE_DIRS = ['src', 'dashboard', 'dist', 'desktop', 'scripts', 'config', 'runtime', 'resources', 'node_modules'];

function inside(root: string, target: string): boolean {
  return target === root || target.startsWith(root + path.sep);
}

function isProtectedSourceDir(root: string, target: string): boolean {
  if (target === root) return true;
  const relative = path.relative(root, target);
  return SOURCE_DIRS.some((dir) => relative === dir || relative.startsWith(dir + path.sep));
}

function packageRoots(target: string): string[] {
  const roots: string[] = [];
  let current = path.resolve(target);
  for (;;) {
    try {
      const pkg = JSON.parse(fs.readFileSync(path.join(current, 'package.json'), 'utf8'));
      if (SOFTWARE_PACKAGE_NAMES.has(String(pkg?.name)) || SOFTWARE_PRODUCT_NAMES.has(String(pkg?.productName))) roots.push(current);
    } catch { /* no package at this level */ }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return roots;
}

/** True when target is the software checkout, the installed app, or any subdirectory of them. */
export function isSoftwareSourcePath(target: string): boolean {
  const resolved = path.resolve(String(target || ''));
  const explicit = [process.env.MDC_SOFTWARE_ROOT]
    .filter((value): value is string => Boolean(value))
    .map((value) => path.resolve(value));
  if (explicit.some((root) => inside(root, resolved))) return true;
  return packageRoots(resolved).some((root) => isProtectedSourceDir(root, resolved));
}

export function assertSafeProjectRoot(target: string): void {
  if (isSoftwareSourcePath(target)) throw new Error('禁止把软件本体源码目录作为项目；软件改进只接收建议');
}
