import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROUP_INVITATION_NOT_FOUND, MESSAGE_RATE_LIMITED, MessagingApi, MessagingApiError } from '../api';

function api(fetchImpl: any, token: string | null = 'jwt') {
  return new MessagingApi({ baseUrl: 'https://api.test/', getToken: () => token, fetch: fetchImpl });
}
const ok = (result: unknown, status = 200) => ({ ok: status < 400, status, json: async () => ({ result, isError: false }) });

test('sends the bearer token and unwraps the OASIS result envelope', async () => {
  let seen: any;
  const a = api(async (url: string, init: any) => { seen = { url, init }; return ok({ id: 'x' }); });
  const r = await a.send({ id: 'x', toAvatarId: 'b', content: 'hi' });
  assert.equal(r.id, 'x');
  assert.equal(seen.url, 'https://api.test/api/messaging/send');
  assert.equal(seen.init.headers.Authorization, 'Bearer jwt');
  assert.equal(JSON.parse(seen.init.body).content, 'hi');
});

test('sync encodes the cursor', async () => {
  let url = '';
  await api(async (u: string) => { url = u; return ok({ messages: [], hasMore: false }); }).sync('2026-01-01T00:00:00+00:00', 50);
  assert.equal(url, 'https://api.test/api/messaging/sync?limit=50&since=2026-01-01T00%3A00%3A00%2B00%3A00');
});

test('server rejections are non-network errors carrying the server message', async () => {
  const a = api(async () => ({ ok: false, status: 400, json: async () => ({ isError: true, message: 'Bad content' }) }));
  await assert.rejects(a.send({ id: 'x', content: '' }), (e: MessagingApiError) => e.network === false && e.message === 'Bad content' && e.status === 400);
});

test('thrown fetch and gateway errors are network errors (retry later)', async () => {
  await assert.rejects(api(async () => { throw new TypeError('Failed to fetch'); }).conversations(), (e: MessagingApiError) => e.network);
  await assert.rejects(api(async () => ({ ok: false, status: 503, json: async () => ({}) })).conversations(), (e: MessagingApiError) => e.network && e.status === 503);
});

test('omits Authorization without a token and handles non-JSON error bodies', async () => {
  let headers: any;
  const a = api(async (_u: string, init: any) => { headers = init.headers; return { ok: false, status: 401, json: async () => { throw new Error('html'); } }; }, null);
  await assert.rejects(a.conversations(), (e: MessagingApiError) => !e.network && e.status === 401);
  assert.equal(headers.Authorization, undefined);
});

test('401 and 403 are auth errors (refresh and retry), not request rejections', async () => {
  for (const status of [401, 403]) {
    const a = api(async () => ({ ok: false, status, json: async () => ({ isError: true, message: 'x' }) }));
    await assert.rejects(a.send({ id: 'x', content: 'y' }), (e: MessagingApiError) => e.auth === true && e.network === false && e.status === status);
  }
});

test('device-key calls hit the WEB4 device-key routes exactly once under api/messaging', async () => {
  const seen: { url: string; method: string; body?: string }[] = [];
  const a = api(async (url: string, init: any) => { seen.push({ url, method: init.method, body: init.body }); return ok(true); });
  await a.publishDeviceKey('d1', 'pk');
  await a.deviceKeys('avatar 1');
  await a.revokeDeviceKey('d1');
  assert.deepEqual(seen.map(s => `${s.method} ${s.url}`), [
    'POST https://api.test/api/messaging/device-keys',
    'GET https://api.test/api/messaging/device-keys/avatar%201',
    'POST https://api.test/api/messaging/device-keys/d1/revoke'
  ]);
  assert.deepEqual(JSON.parse(seen[0].body!), { deviceId: 'd1', publicKey: 'pk' });
});

test('group paths encode conversationId and refuse traversal values', async () => {
  const urls: string[] = [];
  const a = api(async (u: string) => { urls.push(u); return ok({}); });
  await a.leaveGroup('grp 1');
  await a.addGroupMembers('g-2', ['x']);
  await a.groupMessages('g-3', 10, 0);
  await a.acceptGroupInvitation('g 4');
  await a.declineGroupInvitation('g-5');
  await a.groupInvitations();
  await a.conversations(20, 40);
  assert.equal(urls[3], 'https://api.test/api/messaging/groups/g%204/accept');
  assert.equal(urls[4], 'https://api.test/api/messaging/groups/g-5/decline');
  assert.equal(urls[5], 'https://api.test/api/messaging/groups/invitations');
  assert.equal(urls[6], 'https://api.test/api/messaging/conversations?limit=20&offset=40');
  assert.equal(urls[0], 'https://api.test/api/messaging/groups/grp%201/leave');
  assert.equal(urls[1], 'https://api.test/api/messaging/groups/g-2/members');
  assert.equal(urls[2], 'https://api.test/api/messaging/groups/g-3/messages?limit=10&offset=0');
  for (const bad of ['..', '.', '', 'a/b', 'a\\b', '%2e%2e', '%252e%252e', '%2F']) {
    // A refused id is a rejected promise (never a synchronous throw), so .catch() and await both see it.
    let pending: Promise<unknown> | undefined;
    assert.doesNotThrow(() => { pending = a.leaveGroup(bad); }, JSON.stringify(bad));
    await assert.rejects(pending!, (e: MessagingApiError) => e instanceof MessagingApiError && !e.network && /conversationId/.test(e.message), JSON.stringify(bad));
    await assert.rejects(a.addGroupMembers(bad, []), MessagingApiError);
    await assert.rejects(a.groupMessages(bad), MessagingApiError);
    await assert.rejects(a.acceptGroupInvitation(bad), MessagingApiError);
    await assert.rejects(a.declineGroupInvitation(bad), MessagingApiError);
    await assert.rejects(a.deviceKeys(bad), (e: MessagingApiError) => e instanceof MessagingApiError && /avatarId/.test(e.message));
    await assert.rejects(a.revokeDeviceKey(bad), (e: MessagingApiError) => e instanceof MessagingApiError && /deviceId/.test(e.message));
    await assert.rejects(a.deletePushSubscription(bad), (e: MessagingApiError) => e instanceof MessagingApiError && /subscriptionId/.test(e.message));
  }
  assert.equal(urls.length, 7);
});

test('query numbers are encoded, so a string limit cannot add query fields', async () => {
  const urls: string[] = [];
  const a = api(async (u: string) => { urls.push(u); return ok([]); });
  await a.groupMessages('g-1', '5&x=1' as unknown as number, 0);
  await a.sync(null, '7&y=2' as unknown as number);
  assert.equal(urls[0], 'https://api.test/api/messaging/groups/g-1/messages?limit=5%26x%3D1&offset=0');
  assert.equal(urls[1], 'https://api.test/api/messaging/sync?limit=7%26y%3D2');
});

test('a 429 carries the server error code and the Retry-After wait', async () => {
  const limited = (retryAfter: string | null) => api(async () => ({
    ok: false, status: 429, headers: { get: (name: string) => (name === 'Retry-After' ? retryAfter : null) },
    json: async () => ({ isError: true, message: 'Too many messages.', errorCode: 'MESSAGE_RATE_LIMITED' })
  }));
  await assert.rejects(limited('30').send({ id: 'x', content: 'y' }), (e: MessagingApiError) =>
    e.rateLimited && !e.network && !e.auth && e.status === 429 && e.code === MESSAGE_RATE_LIMITED && e.retryAfterMs === 30_000 && e.message === 'Too many messages.');
  const at = new Date(Date.now() + 90_000).toUTCString();
  await assert.rejects(limited(at).createGroup('t', ['b']), (e: MessagingApiError) => e.rateLimited && e.retryAfterMs! > 80_000 && e.retryAfterMs! <= 90_000);
  await assert.rejects(limited(null).addGroupMembers('g', ['b']), (e: MessagingApiError) => e.rateLimited && e.retryAfterMs === undefined);
});

test('a refused invitation answer carries GROUP_INVITATION_NOT_FOUND', async () => {
  const a = api(async () => ({ ok: true, status: 200, json: async () => ({ isError: true, message: 'There is no waiting invitation to this group for you.', errorCode: 'GROUP_INVITATION_NOT_FOUND', result: null }) }));
  await assert.rejects(a.acceptGroupInvitation('g'), (e: MessagingApiError) => e.code === GROUP_INVITATION_NOT_FOUND && !e.rateLimited && !e.network);
  await assert.rejects(a.declineGroupInvitation('g'), (e: MessagingApiError) => e.code === GROUP_INVITATION_NOT_FOUND);
});
