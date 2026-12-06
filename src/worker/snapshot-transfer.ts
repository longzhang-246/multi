import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { canonicalJson, sha256 } from '../core/multi3/json-hash';
import { relativePathParts, safePath } from '../core/multi3/plugin-resources';

export interface WorkerSnapshotFile {
  path: string;
  size: number;
  sha256: string;
  base64: string;
}

export function validateWorkerSnapshotPaths(files: readonly WorkerSnapshotFile[]): void {
  const names = new Set<string>();
  const spellings = new Map<string, string>();
  for (const file of files) {
    if (!file || typeof file.path !== 'string' || file.path.includes('\\')) {
      throw new Error('WORKER_SNAPSHOT_INVALID');
    }
    const segments = relativePathParts(file.path);
    const key = file.path.toLowerCase();
    if (names.has(key)) throw new Error('WORKER_SNAPSHOT_DUPLICATE_PATH');
    names.add(key);
    for (let length = 1; length <= segments.length; length++) {
      const spelling = segments.slice(0, length).join('/');
      const previous = spellings.get(spelling.toLowerCase());
      if (previous && previous !== spelling) throw new Error('WORKER_SNAPSHOT_CASE_CONFLICT');
      spellings.set(spelling.toLowerCase(), spelling);
    }
  }
  for (const name of names) {
    const parts = name.split('/');
    for (let length = 1; length < parts.length; length++) {
      if (names.has(parts.slice(0, length).join('/'))) throw new Error('WORKER_SNAPSHOT_PATH_CONFLICT');
    }
  }
}

/** Materializes an approved copy. Paths and hashes are validated before creating any files. */
export function receiveWorkerSnapshot(
  receiveRoot: string,
  files: WorkerSnapshotFile[],
  expectedSha256: string,
): { directory: string; manifestSha256: string } {
  if (!Array.isArray(files) || files.length > 10000 || !/^[0-9a-f]{64}$/.test(expectedSha256)) {
    throw new Error('WORKER_SNAPSHOT_INVALID');
  }
  const root = path.resolve(receiveRoot);
  if (!fs.statSync(root).isDirectory() || fs.lstatSync(root).isSymbolicLink() ||
      fs.realpathSync.native(root).toLowerCase() !== root.toLowerCase()) {
    throw new Error('WORKER_RECEIVE_ROOT_INVALID');
  }
  validateWorkerSnapshotPaths(files);
  let total = 0;
  const validated = files.map(file => {
    if (!Number.isSafeInteger(file.size) || file.size < 0 || typeof file.base64 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(file.sha256)) throw new Error('WORKER_SNAPSHOT_INVALID');
    safePath(root, file.path);
    total += file.size;
    if (total > 64 * 1024 * 1024 || file.base64.length > 90 * 1024 * 1024) {
      throw new Error('WORKER_SNAPSHOT_SIZE_LIMIT');
    }
    const bytes = Buffer.from(file.base64, 'base64');
    if (bytes.toString('base64') !== file.base64 || bytes.length !== file.size ||
        sha256(bytes) !== file.sha256) throw new Error('WORKER_SNAPSHOT_FILE_HASH_MISMATCH');
    return { file, bytes };
  });
  const manifest = validated.map(({ file }) => ({path:file.path,size:file.size,sha256:file.sha256}))
    .sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const manifestSha256 = sha256(canonicalJson(manifest));
  if (manifestSha256 !== expectedSha256) throw new Error('WORKER_SNAPSHOT_MANIFEST_MISMATCH');
  const directory = path.join(root, crypto.randomUUID());
  fs.mkdirSync(directory);
  for (const {file,bytes} of validated) {
    const target = safePath(directory,file.path);
    fs.mkdirSync(path.dirname(target),{recursive:true});
    fs.writeFileSync(target,bytes,{flag:'wx'});
    if (sha256(fs.readFileSync(target)) !== file.sha256) throw new Error('WORKER_SNAPSHOT_WRITE_MISMATCH');
  }
  return {directory,manifestSha256};
}
