import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function evidenceDir(): string {
  const configured=process.env.M3_TEST_EVIDENCE_DIR;
  if (!configured) return fs.mkdtempSync(path.join(os.tmpdir(),'m3-test-evidence-'));
  const folder=path.resolve(configured);
  fs.mkdirSync(folder,{recursive:true});
  return fs.mkdtempSync(path.join(folder,'run-'));
}
