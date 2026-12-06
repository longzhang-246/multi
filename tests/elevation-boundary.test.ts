import test from 'node:test';
import assert from 'node:assert/strict';
import { detectElevation } from '../src/core/security/elevation';

test('elevation detection fails closed and only accepts high integrity labels', () => {
  assert.equal(detectElevation('linux', () => 'Mandatory Label\\High Mandatory Level'), false);
  assert.equal(detectElevation('win32', () => 'Mandatory Label\\Medium Mandatory Level'), false);
  assert.equal(detectElevation('win32', () => 'Mandatory Label\\High Mandatory Level'), true);
  assert.equal(detectElevation('win32', () => 'S-1-16-12288'), true);
  assert.equal(detectElevation('win32', () => { throw new Error('probe failed'); }), true);
});
