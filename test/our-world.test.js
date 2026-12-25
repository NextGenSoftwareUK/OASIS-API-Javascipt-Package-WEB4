'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EggsModule } = require('../src/modules/Eggs');
const { PlacesModule } = require('../src/modules/Places');

const http = { request: (method, url, opts) => ({ method, url: url.replace(/^\//, ''), body: opts.body }) };
const id = 'c6b13bd6-6a0b-4307-bd6a-c78f79823ec6';

test('crossTime sends the turn to api/places/cross-time with its operation and revision', async () => {
  const body = { action: 'Read', operationId: id, revision: 1 };
  const sent = await new PlacesModule(http).crossTime(body);
  assert.deepEqual(sent, { method: 'POST', url: 'api/places/cross-time', body });
});
test('care sends the turn to api/pets/care with its operation and revision', async () => {
  const body = { action: 'Read', operationId: id, revision: 1 };
  const sent = await new EggsModule(http).care(body);
  assert.deepEqual(sent, { method: 'POST', url: 'api/pets/care', body });
});
test('arena sends the turn to api/pets/arena with its operation and revision', async () => {
  const body = { action: 'Read', operationId: id, revision: 1 };
  const sent = await new EggsModule(http).arena(body);
  assert.deepEqual(sent, { method: 'POST', url: 'api/pets/arena', body });
});
test('nest routes put the id in the path', async () => {
  const eggs = new EggsModule(http);
  assert.equal((await eggs.incubate({ eggId: id })).url, 'api/eggs/incubate/' + id);
  assert.equal((await eggs.cleanup({ visitId: id })).url, 'api/eggs/cleanup/' + id);
  await assert.rejects(eggs.incubate({ eggId: '..' }));
});
