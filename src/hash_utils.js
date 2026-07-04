'use strict';

const crypto = require('crypto');

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function canonicalStringify(value) {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(v => canonicalStringify(v)).join(',')}]`;

  const keys = Object.keys(value).sort();
  return `{${keys.map(k => `${JSON.stringify(k)}:${canonicalStringify(value[k])}`).join(',')}}`;
}

function hashCanonical(value) {
  return sha256Hex(canonicalStringify(value));
}

const ZERO_HASH = sha256Hex('tlzk:zero');

module.exports = {
  sha256Hex,
  canonicalStringify,
  hashCanonical,
  ZERO_HASH
};
