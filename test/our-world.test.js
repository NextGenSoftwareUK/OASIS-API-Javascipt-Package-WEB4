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

test('avatar achievements bind the code in the path and keep evidence in the body', async () => {
  const { AvatarModule } = require('../src/modules/Avatar');
  const avatar = new AvatarModule({ ...http, get: url => http.request('GET', url, {}) });
  const list = await avatar.achievements();
  assert.equal(list.method, 'GET');
  assert.equal(list.url, 'api/avatar/achievements');
  const claim = await avatar.claimAchievement({ code: 'field.plant.5' });
  assert.equal(claim.method, 'POST');
  assert.equal(claim.url, 'api/avatar/achievements/field.plant.5');
  assert.equal(claim.body?.code, undefined);
  const tiers = [1,0,0,2,0,0,0,0,0];
  for (const [method, path, body] of [
    ['syncJournalBadges', 'journal/sync', { tiers }],
    ['syncBadgeCollection', 'collection/sync', { tiers }],
    ['confirmAttendance', 'attendance/confirm', { playerId: id, visitId: id, placeId: 'studio' }]
  ]) {
    assert.deepEqual(await avatar[method](body), { method: 'POST', url: 'api/avatar/achievements/' + path, body });
  }
});

test('shared avatar routes escape names, sync without stats and page the signed-in roster', async () => {
  const { AvatarModule } = require('../src/modules/Avatar');
  const { ClanModule } = require('../src/modules/Clan');
  const client = { ...http, get: (url, options) => ({ url: url.replace(/^\//, ''), query: options.query }) };
  const avatar = new AvatarModule(client);
  assert.deepEqual(await avatar.playerCardByUsername({ username: 'Sky #1' }),
    { url: 'api/avatar/player-card/Sky%20%231', query: undefined });
  assert.deepEqual(await avatar.syncGameProgression(),
    { method: 'POST', url: 'api/avatar/progression/sync', body: undefined });
  const clan = new ClanModule(client);
  assert.deepEqual(await clan.myRoster(), { url: 'api/clan/my-roster', query: undefined });
  assert.deepEqual(await clan.myRoster({ after: id }), { url: 'api/clan/my-roster', query: { after: id } });
});

test('outdoor credit reuses the operation ID and takes no avatar or amount', async () => {
  const { KarmaModule } = require('../src/modules/Karma');
  const karma = new KarmaModule(http);
  for (const activity of ['Walking100Steps', 'SpendingTimeInNature']) {
    const args = { activity, operationId: id };
    const first = await karma.creditOutdoorActivity(args);
    assert.equal(first.method, 'POST');
    assert.equal(first.url, `api/karma/outdoor-activity/${activity}/${id}`);
    assert.deepEqual(await karma.creditOutdoorActivity(args), first);
  }
});
