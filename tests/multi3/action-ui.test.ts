import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const html = fs.readFileSync(path.resolve(process.cwd(), 'dashboard', 'multi3.html'), 'utf8');

assert.match(html, /id="actionTask"/);
for (const id of ['claimTask', 'assignReview', 'startReview', 'submitReview']) {
  assert.match(html, new RegExp(`id="${id}"`));
}
for (const route of ['/claim', '/reviews', '/start', '/submit']) {
  assert.ok(html.includes(route), `missing route ${route}`);
}
assert.match(html, /data-review|state\.reviews/);
console.log(JSON.stringify({ ok: true, buttons: 5, routes: ['/claim', '/reviews', '/start', '/submit'] }));
