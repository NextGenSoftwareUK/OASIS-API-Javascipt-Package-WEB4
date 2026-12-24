import { test } from 'node:test';
import assert from 'node:assert/strict';
import { messagingFromClient } from '../fromClient';
import { MemoryStorage } from '../storage';

// One lock manager, shared as tabs of one origin share it.
function installLocks() {
  const queues = new Map<string, Promise<unknown>>();
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks: {
    request(name: string, work: () => Promise<unknown>) {
      const run = (queues.get(name) ?? Promise.resolve()).then(work, work);
      queues.set(name, run.catch(() => { }));
      return run;
    } } } });
}

test('two tabs opened together create one device key', async () => {
  installLocks();
  const storage = new MemoryStorage();
  const published: string[] = [];
  const client = { tokenStore: { getToken: () => 'jwt' }, http: { baseUrl: 'https://api.test', _customFetch: (async (_url: any, init: any) => {
    if (init?.body) published.push(JSON.parse(init.body).deviceId ?? JSON.parse(init.body).DeviceId);
    return new Response(JSON.stringify({ isError: false, result: true }), { headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch } };
  const tab = () => messagingFromClient(client, 'me', { storage, realtime: false }) as any;
  const [a, b] = await Promise.all([tab().deviceIdentity(), tab().deviceIdentity()]);
  assert.equal(a.deviceId, b.deviceId);
  assert.deepEqual(published, [a.deviceId, a.deviceId]);
});
