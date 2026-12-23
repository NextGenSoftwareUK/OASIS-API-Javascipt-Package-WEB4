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

// The controllers live in the OASIS repo: OASIS_CONTROLLERS_DIR, or a checkout of
// OASIS (with the API Core submodule) beside this repo. endpoints.json must match
// every route the controllers declare, less the routes that repo's
// Scripts/api_surface_allowlist.json excludes from the SDK. Never skipped: CI
// checks OASIS out, and without it this fails and says what is missing.
const controllersDir = process.env.OASIS_CONTROLLERS_DIR ||
  path.join(root, '..', 'OASIS', 'ONODE', 'NextGenSoftware.OASIS.API.ONODE.WebAPI', 'Controllers');
test('endpoints.json matches the routes declared by the controllers', () => {
  assert.ok(fs.existsSync(controllersDir),
    `OASIS controllers not found at ${controllersDir}: clone NextGenSoftwareUK/OASIS (and its API Core submodule) beside this repo, or set OASIS_CONTROLLERS_DIR`);
  const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'extract-endpoints.js'), controllersDir, '--check'], {
    encoding: 'utf8'
  });
  assert.strictEqual(r.status, 0, r.stdout + r.stderr);
});
