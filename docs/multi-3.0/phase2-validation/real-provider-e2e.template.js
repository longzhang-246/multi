'use strict';
// Preflight only. This script never calls a paid provider.
const required = ['M3_E2E_PROVIDER', 'M3_E2E_MODEL', 'M3_E2E_API_KEY', 'M3_E2E_MAX_USD', 'M3_E2E_CONFIRM'];
const missing = required.filter((key) => !process.env[key]);
const confirm = process.env.M3_E2E_CONFIRM === 'YES';
if (missing.length || !confirm) {
  console.error(JSON.stringify({ status: 'BLOCKED', missing, confirm }, null, 2));
  process.exit(2);
}
console.log(JSON.stringify({
  status: 'READY_NOT_EXECUTED',
  provider: process.env.M3_E2E_PROVIDER,
  model: process.env.M3_E2E_MODEL,
  maxUsd: Number(process.env.M3_E2E_MAX_USD),
  note: 'No provider request is made by this preflight script.',
}, null, 2));
