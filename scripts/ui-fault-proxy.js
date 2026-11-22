'use strict';
const http = require('node:http');
const { URL } = require('node:url');
const port = Number(process.argv[2] || 7804);
const upstream = process.argv[3] || 'http://127.0.0.1:7802';
let mode = 'normal';
function proxy(req, res) {
  const target = new URL(req.url, upstream);
  const headers = { ...req.headers, host: target.host };
  const up = http.request({ hostname: target.hostname, port: target.port, path: target.pathname + target.search, method: req.method, headers }, (r) => {
    res.writeHead(r.statusCode || 502, r.headers); r.pipe(res);
  });
  up.on('error', () => { if (res.headersSent) { res.destroy(); return; } res.writeHead(502); res.end('proxy error'); });
  req.pipe(up);
}
const server = http.createServer((req, res) => {
  const u = new URL(req.url, `http://127.0.0.1:${port}`);
  if (u.pathname === '/__fault') {
    if (req.method === 'POST' || u.searchParams.get('mode')) {
      const next = u.searchParams.get('mode');
      if (next && ['normal', '500', 'timeout', 'offline'].includes(next)) mode = next;
    }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ mode })); return;
  }
  if (!u.pathname.startsWith('/api/')) return proxy(req, res);
  if (mode === '500') { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'injected 500' })); return; }
  if (mode === 'offline') { req.socket.destroy(); return; }
  if (mode === 'timeout') { setTimeout(() => { if (!res.writableEnded) { res.writeHead(504); res.end('timeout'); } }, 20000); return; }
  proxy(req, res);
});
server.listen(port, '127.0.0.1', () => console.log(JSON.stringify({ url: `http://127.0.0.1:${port}`, upstream })));
