'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { PlacesModule } = require('../src/modules/Places');
test('cross-time preserves the operation and revision in the POST body', async () => {
  const api = new PlacesModule({ request: (method,url,opts) => ({method,url,body:opts.body}) });
  const body = { action:'Read', sessionId:'c6b13bd6-6a0b-4307-bd6a-c78f79823ec6', revision:1 };
  const sent = await api.crossTime(body);
  assert.equal(sent.method,'POST');
  assert.equal(sent.url.replace(/^\//,''),'api/places/cross-time');
  assert.deepEqual(sent.body,body);
});
