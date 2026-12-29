'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlacesModule } = require('../src/modules/Places');

test('Our World sends site arrays, journey operations and mission visits without wrapping the body', async () => {
  const request = (method, path, opts) => ({method, path, ...opts});
  const client = new PlacesModule({request, get: (path, opts) => request('GET', path, opts)});
  const prefix = 'api/places/';
  const command = {action: 'read', revision: 0, operationId: 'a4402713-41a2-45df-8c97-385ce3643675'};
  const visit = {action: 'Read', visitId: '9fd57af3-a405-48ed-831d-df667ce17506'};
  for (const [name, route, args, body] of [
    ['lightZones', 'light-zones', {sites: ['park', 'forest']}, ['park', 'forest']],
    ['forecast', 'forecast', {latitude:51.5,longitude:-0.1}, {latitude:51.5,longitude:-0.1}],
    ['species', 'species', {latitude:51.5,longitude:-0.1}, {latitude:51.5,longitude:-0.1}],
    ['learn', 'journal', {habitat:'Park',answer:'test'}, {habitat:'Park',answer:'test'}],
    ['journey', 'journey', command, command],
    ['restoreLight', 'light-mission', visit, visit]
  ]) {
    const sent = await client[name](args, {idempotencyKey: 'request-' + name});
    assert.equal(sent.method, 'POST');
    assert.equal(sent.path, prefix + route);
    assert.deepEqual(sent.body, body);
    assert.equal(sent.query, undefined);
  }
  const journal = await client.journal();
  assert.equal(journal.path, prefix + 'journal');
  assert.equal(journal.method, 'GET');
  const planet = await client.readPlanetLight();
  assert.equal(planet.path, prefix + 'planet-light');
  assert.equal(planet.method, 'GET');
});
