// Test-child preload. It is written into the sandbox at runtime, before the
// untrusted test file is loaded. The HMAC key is read from the environment and
// immediately removed, so test code cannot forge a signed assertion receipt.
export const TEST_PRELOAD_SOURCE = String.raw`'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const Module = require('node:module');
const writeSync = fs.writeSync.bind(fs);
const key = process.env.M3_TEST_KEY || '';
const runId = process.env.M3_TEST_RUN_ID || '';
delete process.env.M3_TEST_KEY;
delete process.env.M3_TEST_RUN_ID;
let assertions = 0;
let tests = 0;
let completed = 0;
function wrapAssert(value) {
  if (typeof value === 'function') {
    return new Proxy(value, {
      apply(target, thisArg, args) { assertions += 1; return Reflect.apply(target, thisArg, args); },
      get(target, prop, receiver) {
        const current = Reflect.get(target, prop, receiver);
        return typeof current === 'function' ? wrapAssert(current) : current;
      }
    });
  }
  if (value && typeof value === 'object') {
    return new Proxy(value, {
      get(target, prop, receiver) {
        const current = Reflect.get(target, prop, receiver);
        return typeof current === 'function' ? wrapAssert(current) : current;
      }
    });
  }
  return value;
}
function wrapTestFunction(value) {
  if (typeof value !== 'function') return value;
  return new Proxy(value, {
    apply(target, thisArg, args) {
      tests += 1;
      if (typeof args[1] === 'function') {
        const original = args[1];
        args[1] = async function wrappedTest() {
          try { return await original.apply(this, arguments); }
          finally { completed += 1; }
        };
      }
      return Reflect.apply(target, thisArg, args);
    },
    get(target, prop, receiver) {
      const current = Reflect.get(target, prop, receiver);
      if (['skip', 'todo', 'only', 'failing', 'test', 'it'].includes(prop) && typeof current === 'function') return wrapTestFunction(current);
      return current;
    }
  });
}
function wrapTestModule(moduleValue) {
  if (typeof moduleValue === 'function') return wrapTestFunction(moduleValue);
  if (!moduleValue || typeof moduleValue !== 'object') return moduleValue;
  return new Proxy(moduleValue, {
    get(target, prop, receiver) {
      const current = Reflect.get(target, prop, receiver);
      if (['test', 'it'].includes(prop)) return wrapTestFunction(current);
      return current;
    }
  });
}
const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  const loaded = originalLoad.apply(this, arguments);
  if (request === 'assert' || request === 'node:assert' || request === 'assert/strict' || request === 'node:assert/strict') return wrapAssert(loaded);
  if (request === 'test' || request === 'node:test') return wrapTestModule(loaded);
  return loaded;
};
function finish(code) {
  if (!key || !runId) return;
  const payload = { runId: runId, tests: tests, completed: completed, assertions: assertions, exitCode: code, at: Date.now() };
  const mac = crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(payload)).digest('hex');
  const line = 'M3_ASSERT_RECEIPT ' + Buffer.from(JSON.stringify({ payload: payload, mac: mac })).toString('base64') + '\n';
  try { writeSync(2, line); } catch (error) { /* no trustworthy receipt */ }
}
process.on('exit', finish);
`;
