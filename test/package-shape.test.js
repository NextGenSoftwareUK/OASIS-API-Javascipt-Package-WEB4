'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

test('one module can be imported on its own, without the others', () => {
  const before = new Set(Object.keys(require.cache));
  const { KarmaModule } = require('@oasisomniverse/web4-api/modules/Karma');
  const { HttpClient } = require('@oasisomniverse/web4-api/client/http');
  assert.ok(new KarmaModule(new HttpClient({ baseUrl: 'https://api.test' })));
  const loaded = Object.keys(require.cache).filter(f => !before.has(f) && f.includes(`${path.sep}modules${path.sep}`));
  assert.equal(loaded.length, 1);
});

test('the README states the number of modules and operations the package has', () => {
  const { OASISClient } = require('..');
  const client = new OASISClient({ baseUrl: 'https://api.test' });
  const dir = path.join(root, 'src', 'modules');
  const modules = fs.readdirSync(dir).filter(f => f.endsWith('.js') && !['index.js', 'Auth.js', 'Profile.js'].includes(f));
  let operations = 0;
  for (const file of modules) {
    operations += (fs.readFileSync(path.join(dir, file), 'utf8').match(/= makeOperation\(/g) || []).length;
  }
  assert.ok(client);
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  assert.ok(readme.includes(`(${modules.length} modules, ${operations} operations)`), `${modules.length} modules, ${operations} operations`);
});
