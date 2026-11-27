#!/usr/bin/env node
/* Read-only reproduction against the recovered pre-fix release source. */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

async function readFirstEvents(url, headers, count) {
  const controller = new AbortController();
  const response = await fetch(url, { headers: { accept: 'text/event-stream', ...headers }, signal: controller.signal });
  if (response.status !== 200) throw new Error(`status=${response.status}`);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const ids = [];
  while (ids.length < count) {
    const timeout = new Promise((resolve) => setTimeout(() => resolve({ done: true, timedOut: true }), 1500));
    const chunk = await Promise.race([reader.read(), timeout]);
    if (chunk.done) break;
    buffer += decoder.decode(chunk.value, { stream: true });
    let boundary = buffer.indexOf('\n\n');
    while (boundary >= 0) {
      const block = buffer.slice(0, boundary);
      buffer = buffer.slice(boundary + 2);
      const data = block.split('\n').find((line) => line.startsWith('data: '));
      if (data) {
        try { ids.push(JSON.parse(data.slice(6)).seq); } catch { /* heartbeat */ }
      }
      if (ids.length >= count) break;
      boundary = buffer.indexOf('\n\n');
    }
  }
  controller.abort();
  await reader.cancel().catch(() => undefined);
  return ids;
}

(async () => {
  const root = path.resolve(__dirname, '..');
  const release = path.resolve(process.env.LEGACY_ROOT || path.join(root, 'recovery', 'release-source'));
  const { StateStore } = require(path.join(release, 'dist', 'src', 'core', 'store.js'));
  const { startServer } = require(path.join(release, 'dist', 'src', 'server.js'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mdc-q002-r-legacy-'));
  const dataDir = path.join(dir, 'data');
  const store = new StateStore(dataDir);
  store.load();
  for (let i = 0; i < 1001; i += 1) store.appendEvent('legacy_bulk', { data: { i } });

  const server = await startServer({ port: 0, baseDir: release, dataDir, dashboardDir: path.join(release, 'dashboard') });
  try {
    const all = await readFirstEvents(`${server.url}/api/events?after=0`, {}, 1001);
    const resumed = await readFirstEvents(`${server.url}/api/events`, { 'last-event-id': '1000' }, 2);
    const totalEvents = fs.readFileSync(path.join(dataDir, 'events.jsonl'), 'utf8').split('\n').filter(Boolean).length;
    const evidence = {
      source: 'baseline worktree (HEAD 36796ca) / release-source',
      expectedEvents: 1001,
      totalEvents,
      receivedFromZero: all.length,
      firstFromZero: all[0],
      lastFromZero: all.at(-1),
      receivedWithLastEventId1000: resumed,
      legacyProblems: {
        truncatedTo1000: all.length === 1000 && all.length < totalEvents,
        lastEventIdIgnored: resumed[0] === all[0],
        missingTail: all.at(-1) !== totalEvents,
      },
    };
    fs.mkdirSync(path.join(root, 'docs', 'evidence'), { recursive: true });
    fs.writeFileSync(path.join(root, 'docs', 'evidence', 'q002-r-legacy-repro.json'), JSON.stringify(evidence, null, 2));
    console.log(JSON.stringify(evidence, null, 2));
  } finally {
    await server.close();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
