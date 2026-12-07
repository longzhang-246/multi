'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { slugify } = require('../src/slug');

test('slugify normalizes text', () => {
  assert.equal(slugify(' Hello World '), 'hello-world');
});
