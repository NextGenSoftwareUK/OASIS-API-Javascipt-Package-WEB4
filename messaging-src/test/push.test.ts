import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessagingApi } from '../api';
import { disablePush, enablePush, vapidKeyToBytes, type PushRegistrationLike, type PushSubscriptionLike } from '../push';

const ok = (result: unknown) => ({ ok: true, status: 200, json: async () => ({ result, isError: false }) });

function server(vapid: { enabled: boolean; publicKey?: string }) {
  const calls: { method: string; url: string; body?: any }[] = [];
  const stored: any[] = [];
  const fetch = async (url: string, init: any) => {
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, url, body });
    if (url.endsWith('/vapid-public-key')) return ok(vapid);
    if (init.method === 'POST') { const rec = { id: 'sub-1', avatarId: 'me', createdAt: 'now', ...body }; stored.push(rec); return ok(rec); }
    if (init.method === 'DELETE') { stored.length = 0; return ok(true); }
    return ok(stored);
  };
  return { api: new MessagingApi({ baseUrl: 'https://api.test', getToken: () => 'jwt', fetch: fetch as any }), calls, stored };
}

function browser(existing: PushSubscriptionLike | null = null) {
  const subscribed: any[] = [];
  let current = existing;
  const make = (): PushSubscriptionLike => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
    toJSON: () => ({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'BPUB', auth: 'AUTH' } }),
    unsubscribe: async () => { current = null; return true; }
  });
  const registration: PushRegistrationLike = {
    pushManager: {
      getSubscription: async () => current,
      subscribe: async options => { subscribed.push(options); current = make(); return current; }
    }
  };
  return { registration, subscribed, get current() { return current; } };
}

test('vapidKeyToBytes decodes the base64url application server key', () => {
  assert.deepEqual([...vapidKeyToBytes('BAEC_w')], [4, 1, 2, 255]);
});

test('enablePush subscribes with the server key and registers the subscription', async () => {
  const s = server({ enabled: true, publicKey: 'BAEC_w' });
  const b = browser();
  const record = await enablePush(s.api, b.registration, { deviceId: 'dev-1' });
  assert.equal(record?.id, 'sub-1');
  assert.equal(b.subscribed.length, 1);
  assert.equal(b.subscribed[0].userVisibleOnly, true);
  assert.deepEqual([...b.subscribed[0].applicationServerKey], [4, 1, 2, 255]);
  const post = s.calls.find(c => c.method === 'POST')!;
  assert.equal(post.url, 'https://api.test/api/messaging/push-subscriptions');
  assert.deepEqual(post.body, { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p256dh: 'BPUB', auth: 'AUTH', deviceId: 'dev-1', platform: 'webpush' });
});

test('enablePush reuses the browser subscription and does nothing when the server has push off', async () => {
  const on = server({ enabled: true, publicKey: 'BAEC_w' });
  const b = browser();
  await enablePush(on.api, b.registration);
  await enablePush(on.api, b.registration);
  assert.equal(b.subscribed.length, 1); // second call reuses it

  const off = server({ enabled: false });
  const fresh = browser();
  assert.equal(await enablePush(off.api, fresh.registration), null);
  assert.equal(fresh.subscribed.length, 0);
  assert.equal(off.calls.filter(c => c.method === 'POST').length, 0);
});

test('enablePush rejects an incomplete browser subscription instead of registering it', async () => {
  const s = server({ enabled: true, publicKey: 'BAEC_w' });
  const bad: PushRegistrationLike = { pushManager: { getSubscription: async () => ({ endpoint: 'x', toJSON: () => ({ endpoint: 'x' }), unsubscribe: async () => true }), subscribe: async () => { throw new Error('unused'); } } };
  await assert.rejects(enablePush(s.api, bad), /incomplete push subscription/);
  assert.equal(s.calls.filter(c => c.method === 'POST').length, 0);
});

test('disablePush deletes this browser’s server record and unsubscribes it', async () => {
  const s = server({ enabled: true, publicKey: 'BAEC_w' });
  const b = browser();
  await enablePush(s.api, b.registration);
  await disablePush(s.api, b.registration);
  const del = s.calls.find(c => c.method === 'DELETE')!;
  assert.equal(del.url, 'https://api.test/api/messaging/push-subscriptions/sub-1');
  assert.equal(b.current, null);
  await disablePush(s.api, b.registration); // already gone: no error, no second delete
  assert.equal(s.calls.filter(c => c.method === 'DELETE').length, 1);
});
