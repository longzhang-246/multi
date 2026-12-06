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
let started = 0;
let completed = 0;
let treeClosed = 1;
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
function finishScope(scope) {
  if (scope.closed) return;
  scope.closed = true;
  if (scope.pending > 0) treeClosed = 0;
  if (scope.parent) scope.parent.pending -= 1;
  completed += 1;
}
function wrapContext(context, parentScope) {
  if (!context || typeof context !== 'object') return context;
  return new Proxy(context, {
    get(target, prop, receiver) {
      const current = Reflect.get(target, prop, receiver);
      if ((prop === 'test' || prop === 'it') && typeof current === 'function') return wrapTestFunction(current.bind(target), parentScope);
      return current;
    }
  });
}
function wrapTestFunction(value, parentScope) {
  if (typeof value !== 'function') return value;
  return new Proxy(value, {
    apply(target, thisArg, args) {
      let callbackIndex = -1;
      for (let index = 0; index < args.length; index += 1) {
        if (typeof args[index] === 'function') { callbackIndex = index; break; }
      }
      if (callbackIndex < 0) throw new Error('TEST_CALLBACK_REQUIRED');
      tests += 1;
      const scope = { pending: 0, parent: parentScope || null, closed: false };
      if (scope.parent) scope.parent.pending += 1;
      const original = args[callbackIndex];
      args[callbackIndex] = function wrappedTestCallback() {
        started += 1;
        const callbackArgs = Array.prototype.slice.call(arguments);
        if (callbackArgs.length > 0) callbackArgs[0] = wrapContext(callbackArgs[0], scope);
        let result;
        try {
          result = original.apply(this, callbackArgs);
        } catch (error) {
          finishScope(scope);
          throw error;
        }
        if (result && typeof result.then === 'function') {
          return result.then(
            function (value) { finishScope(scope); return value; },
            function (error) { finishScope(scope); throw error; }
          );
        }
        finishScope(scope);
        return result;
      };
      try {
        return Reflect.apply(target, thisArg, args);
      } catch (error) {
        finishScope(scope);
        throw error;
      }
    },
    get(target, prop, receiver) {
      const current = Reflect.get(target, prop, receiver);
      if (['skip', 'todo'].includes(prop)) return current;
      if (['only', 'failing', 'test', 'it'].includes(prop) && typeof current === 'function') return wrapTestFunction(current, parentScope);
      return current;
    }
  });
}
function wrapTestModule(moduleValue) {
  if (typeof moduleValue === 'function') return wrapTestFunction(moduleValue, null);
  if (!moduleValue || typeof moduleValue !== 'object') return moduleValue;
  return new Proxy(moduleValue, {
    get(target, prop, receiver) {
      const current = Reflect.get(target, prop, receiver);
      if (['test', 'it'].includes(prop)) return wrapTestFunction(current, null);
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
  const payload = { runId: runId, tests: tests, started: started, completed: completed, treeClosed: treeClosed, assertions: assertions, exitCode: code, at: Date.now() };
  const mac = crypto.createHmac('sha256', Buffer.from(key, 'hex')).update(JSON.stringify(payload)).digest('hex');
  const line = 'M3_ASSERT_RECEIPT ' + Buffer.from(JSON.stringify({ payload: payload, mac: mac })).toString('base64') + '\n';
  try { writeSync(2, line); } catch (error) { /* no trustworthy receipt */ }
}
process.on('exit', finish);
`;
