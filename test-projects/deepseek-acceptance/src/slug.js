'use strict';

// TODO: AI should replace this with a clean implementation.
function slugify(text) {
  return String(text).trim().toLowerCase().replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '');
}

module.exports = { slugify };
