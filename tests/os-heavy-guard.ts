import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, after } from 'node:test';

/**
 * Serialize only test files that spawn real OS workers / JobKeeper / ConPTY.
 * Node test-runner file concurrency is unchanged; this prevents a burst of
 * native child processes from starving the HTTP client process under test.
 */
const LOCK = path.join(os.tmpdir(), 'mdc-os-heavy-test.lock');
const STALE_MS = 5 * 60 * 1000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function acquire(timeoutMs = 180000): Promise<void> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    try {
      const fd = fs.openSync(LOCK, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      fs.closeSync(fd);
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        const stat = fs.statSync(LOCK);
        if (Date.now() - stat.mtimeMs > STALE_MS) fs.rmSync(LOCK, { force: true });
      } catch { /* lock vanished */ }
      await sleep(100);
    }
  }
  throw new Error('OS-heavy test lock timeout');
}

let held = false;
before(async () => {
  await acquire();
  held = true;
});
after(() => {
  if (!held) return;
  held = false;
  try { fs.rmSync(LOCK, { force: true }); } catch { /* ignore */ }
});
