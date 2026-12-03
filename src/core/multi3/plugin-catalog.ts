import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { sha256 } from './db';

const packages = {
  'file-tool': { pin: 'fbb064ac0fff1e7996e9194f2d18ad4204292b8330ec5797cbadd413f7cf6c98', permissions: ['file.read', 'file.write'], sample: 'hash' },
  'git-tool': { pin: '093545cadf6e49c37796170dd03f29a6d66d9971900846d4c41be328c755f0e7', permissions: ['git.worktree'], sample: 'status' },
  'test-runner': { pin: '879148425b1b02a2dfc29853afccf40ff60fa127ba06da84fe5edf9cf96665ef', permissions: ['test.execute'], sample: 'unit' },
} as const;
export type Builtin = keyof typeof packages;
export function catalog(id: string) {
  if (!Object.hasOwn(packages, id)) throw new Error('PLUGIN_PACKAGE_UNTRUSTED');
  const spec = packages[id as Builtin];
  const entry = path.resolve(__dirname, '../../../../plugins', id, 'index.js');
  return { ...spec, entry };
}
export function descriptor(id: string, entry: string): {
  operations: string[]; run<T>(request: Record<string, any>, dispatch?: (input: any) => T): T
} {
  const spec = catalog(id);
  if (entry !== spec.entry || fs.realpathSync.native(entry) !== entry ||
      fs.lstatSync(entry).nlink !== 1) throw new Error('PLUGIN_ENTRY_UNTRUSTED');
  const bytes = fs.readFileSync(entry);
  if (sha256(bytes) !== spec.pin) throw new Error('PLUGIN_ENTRY_INTEGRITY');
  // Execute only the exact bytes authenticated above. Never resolve project modules.
  const api: any = {};
  vm.compileFunction(bytes.toString('utf8'), ['exports'])(api);
  return api;
}
export function requiredPermission(id: string, op: string) {
  const spec = catalog(id);
  if (id === 'file-tool') return ['write','create','modify','delete'].includes(op) ? 'file.write' : 'file.read';
  return spec.permissions[0];
}
