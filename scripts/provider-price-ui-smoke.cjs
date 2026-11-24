const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: pause } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');
const { startServer } = require('../dist/src/server');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-108-price-ui-'));
app.setPath('userData', dir);
app.setPath('sessionData', dir);

async function run() {
  await app.whenReady();
  let requests = 0;
  const upstream = http.createServer((_req, res) => {
    requests += 1;
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: 'OK' } }], usage: { prompt_tokens: 15, completion_tokens: 1 } }));
  });
  await new Promise(resolve => upstream.listen(0, '127.0.0.1', resolve));
  const server = await startServer({ port: 0, baseDir: dir, dashboardDir: path.resolve(__dirname, '../dashboard'), scriptedOnly: { payloads: {} } });
  const win = new BrowserWindow({ show: false, width: 1440, height: 900, webPreferences: { sandbox: true } });
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (condition) => {
    for (let attempt = 0; attempt < 80; attempt++) {
      if (await js(condition)) return;
      await pause(100);
    }
    throw Error('Timed out: ' + condition);
  };
  try {
    const patch = (route, body) => fetch(server.url + route, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    assert.ok((await patch('/api/settings', { onboarding: { status: 'skipped', step: 0, completedSteps: [] } })).ok);
    assert.ok((await patch('/api/settings/providers/provider-qwen', { apiKey: 'ui-fixture-key', baseUrl: 'http://127.0.0.1:' + upstream.address().port + '/v1' })).ok);
    await win.loadURL(server.url);
    await wait('Boolean(document.querySelector("[data-st-provider-test=provider-qwen]"))');
    await js('document.querySelector(".nav a[href=\\"#settingsCenter\\"]").click()');
    await js('document.querySelector("[data-st-provider-test=provider-qwen]").click()');
    await wait('Boolean(document.querySelector("[data-provider-kind=qwen] [data-connection=price_blocked]"))');
    assert.equal(requests, 0);
    await js('document.querySelector("[data-st-model-price=\\"provider-qwen:qwen-default\\"]").click()');
    assert.equal(await js('document.querySelector("#stPriceDialog").open'), true);
    await js(`(() => {
      const form = document.querySelector('#stPriceForm');
      form.elements.input.value = '0.345';
      form.elements.output.value = '1.377';
      form.elements.cached.value = '0.072';
      form.elements.source.value = 'https://www.alibabacloud.com/help/en/model-studio/qwen-max';
      form.elements.effectiveAt.value = '2026-11-24';
      form.requestSubmit();
    })()`);
    await wait('!document.querySelector("#stPriceDialog").open');
    await wait('document.querySelector("#stNotice").textContent.includes("已保存")');
    await js('document.querySelector("[data-st-provider-test=provider-qwen]").click()');
    await wait('Boolean(document.querySelector("[data-provider-kind=qwen] [data-connection=connected]"))');
    assert.equal(requests, 1);
    assert.match(await js('document.querySelector("#stNotice").textContent'), /USD/);
    console.log('PASS Electron settings: unknown price blocked, price dialog saved, verification connected and displayed USD cost.');
  } finally {
    win.destroy();
    server.server.closeAllConnections();
    await server.close();
    upstream.closeAllConnections();
    await new Promise(resolve => upstream.close(resolve));
  }
}
run().then(() => app.exit(0), (error) => { console.error(error); app.exit(1); });
