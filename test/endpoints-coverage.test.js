'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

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

// The controllers live in the OASIS repo. Set OASIS_CONTROLLERS_DIR to its
// ONODE WebAPI Controllers folder (CI checks the OASIS repo out beside this one)
// to assert endpoints.json matches every route the controllers declare, less the
// routes Scripts/api_surface_allowlist.json in that repo excludes from the SDK.
const controllersDir = process.env.OASIS_CONTROLLERS_DIR;
test(
  'endpoints.json matches the routes declared by the controllers',
  { skip: controllersDir ? false : 'set OASIS_CONTROLLERS_DIR to the OASIS ONODE WebAPI Controllers folder' },
  () => {
    const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'extract-endpoints.js'), controllersDir, '--check'], {
      encoding: 'utf8'
    });
    assert.strictEqual(r.status, 0, r.stdout + r.stderr);
  }
);
