// Deep audit SDK-1, SDK-5, SDK-11, SDK-12: renewal, timeouts, logout and unreadable replies, against a real server.
'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const { HttpClient } = require('../src/core/httpClient');
const { TokenStore } = require('../src/core/tokenStore');
const { AuthModule } = require('../src/modules/Auth');

async function server(t, handler) {
  const app = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => handler(req, res, body ? JSON.parse(body) : null));
  });
  await new Promise((done) => app.listen(0, '127.0.0.1', done));
  t.after(() => { app.closeAllConnections(); app.close(); });
  return `http://127.0.0.1:${app.address().port}`;
}

function signedIn() {
  const tokenStore = new TokenStore({ persist: false });
  tokenStore.setSession({ jwtToken: 'old', refreshToken: 'r1' });
  return tokenStore;
}

const json = (res, status, value) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
};

test('ten parallel calls with an expired token renew once and keep their operation ids', async (t) => {
  let renewals = 0;
  const ids = new Map();
  const baseUrl = await server(t, (req, res, body) => {
    if (req.url === '/api/avatar/refresh-token') {
      renewals++;
      assert.strictEqual(body.refreshToken, 'r1');
      return json(res, 200, { result: { result: { jwtToken: 'new', refreshToken: 'r2' } } });
    }
    const seen = ids.get(req.url) || [];
    ids.set(req.url, seen.concat(req.headers['idempotency-key']));
    if (req.headers.authorization !== 'Bearer new') return json(res, 401, { message: 'expired' });
    return json(res, 200, { result: { result: 1 } });
  });
  const client = new HttpClient({ baseUrl, tokenStore: signedIn() });

  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => client.post(`api/x/${i}`, { body: {} })));

  assert.ok(results.every((r) => !r.isError));
  assert.strictEqual(renewals, 1);
  assert.ok([...ids.values()].every((seen) => seen.length === 2 && seen[0] === seen[1]));
});

test('a stalled call times out and returns its operation id', async (t) => {
  const baseUrl = await server(t, () => {});
  const client = new HttpClient({ baseUrl, tokenStore: signedIn() });
  const res = await client.post('api/x', { body: {}, timeoutMs: 100, operationId: 'op-1' });
  assert.strictEqual(res.isError, true);
  assert.match(res.message, /Timed out/);
  assert.strictEqual(res.operationId, 'op-1');
});

test('a reply that is not JSON is an error', async (t) => {
  const baseUrl = await server(t, (req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<html>'); });
  const res = await new HttpClient({ baseUrl }).get('api/x');
  assert.strictEqual(res.isError, true);
  assert.match(res.message, /text\/html/);
});

test('logout revokes the refresh token and clears the session', async () => {
  const tokenStore = signedIn();
  let revoked;
  const auth = new AuthModule(null, tokenStore, { revokeToken: async (args) => { revoked = args.Token; return { isError: false }; } });
  await auth.logout();
  assert.strictEqual(revoked, 'r1');
  assert.strictEqual(tokenStore.getSession(), null);
});

test('a renewal that lands after sign-out does not sign back in', async () => {
  const { HttpClient } = require('../src/core/httpClient');
  const { TokenStore } = require('../src/core/tokenStore');
  const tokenStore = new TokenStore({ persist: false });
  tokenStore.setSession({ jwtToken: 'old', refreshToken: 'signed-out-while-in-flight' });
  const http = new HttpClient({ baseUrl: 'https://api.test', tokenStore, fetchImpl: async () => {
    tokenStore.clear();
    return new Response(JSON.stringify({ result: { jwtToken: 'new', refreshToken: 'r2' } }), { headers: { 'Content-Type': 'application/json' } });
  } });
  assert.strictEqual(await http.renew('old'), false);
  assert.strictEqual(tokenStore.getSession(), null);
});
