'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatGreeting } = require('../src/greeting');

test('formatGreeting trims and formats', () => {
  assert.equal(formatGreeting('  Ada  '), 'Hello, Ada!');
});
