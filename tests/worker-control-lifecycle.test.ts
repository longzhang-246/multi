import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import { startServer } from '../src/server';

test('normal server entry starts the mutual TLS worker listener and closes it with the console', async () => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'m3-worker-listener-'));
  const cert=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/cert.pem'),'utf8');
  const key=fs.readFileSync(path.resolve('tests/fixtures/executor-tls/key.pem'),'utf8');
  const server=await startServer({port:0,baseDir:root,dataDir:path.join(root,'data'),
    workerControl:{tls:{cert,key,ca:cert},host:'127.0.0.1',port:0}});
  try {
    assert.ok(server.workerControl?.listening);
    const port=(server.workerControl.address() as import('node:net').AddressInfo).port;
    const result=await new Promise<number>((resolve,reject)=>{
      const req=https.request({hostname:'localhost',port,path:'/heartbeat',method:'POST',
        cert,key,ca:cert,agent:false},response=>{
        response.resume();response.on('end',()=>resolve(response.statusCode!));
      });
      req.on('error',reject);req.end(JSON.stringify({nodeId:'not-registered'}));
    });
    assert.equal(result,403);
  } finally {
    await server.close();
    assert.equal(server.workerControl?.listening,false);
    fs.rmSync(root,{recursive:true});
  }
});
