'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { routeListFromEndpoints } = require('../scripts/extract-endpoints');

const root = path.join(__dirname, '..');
const endpoints = JSON.parse(fs.readFileSync(path.join(root, 'endpoints.json'), 'utf8'));
const opCount = Object.values(endpoints).reduce((n, c) => n + Object.keys(c.ops).length, 0);

test('every endpoints.json operation has a generated makeOperation call', () => {
  const modulesDir = path.join(root, 'src', 'modules');
  let calls = 0;
  for (const f of fs.readdirSync(modulesDir).filter((n) => n.endsWith('.js') && n !== 'index.js')) {
    calls += (fs.readFileSync(path.join(modulesDir, f), 'utf8').match(/makeOperation\(/g) || []).length;
  }
  assert.ok(opCount > 0, 'endpoints.json is empty');
  assert.strictEqual(calls, opCount, `src/modules has ${calls} operations, endpoints.json has ${opCount}: run npm run generate`);
});

test('no two operations share a verb and route', () => {
  const seen = new Map();
  for (const [file, ctrl] of Object.entries(endpoints)) {
    for (const [name, op] of Object.entries(ctrl.ops)) {
      const key = `${op.verb} ${ctrl.route_prefix}/${op.route}`.toLowerCase().replace(/\{(\w+)(?::[^}]*)?\}/g, '{$1}');
      assert.ok(!seen.has(key), `${file} ${name} duplicates ${seen.get(key)}`);
      seen.set(key, `${file} ${name}`);
    }
  }
});

// routes.json is the public route list generated from the OASIS controllers (node scripts/extract-endpoints.js <Controllers>
// --route-list=routes.json). The OASIS repo's CI fails when it is out of date; here endpoints.json must cover exactly it.
test('endpoints.json matches the public route list', () => {
  const routes = JSON.parse(fs.readFileSync(path.join(root, 'routes.json'), 'utf8'));
  assert.ok(routes.length > 0, 'routes.json is empty');
  const covered = routeListFromEndpoints(endpoints);
  assert.deepStrictEqual(
    { missing: routes.filter((r) => !covered.includes(r)), stale: covered.filter((r) => !routes.includes(r)) },
    { missing: [], stale: [] });
});
