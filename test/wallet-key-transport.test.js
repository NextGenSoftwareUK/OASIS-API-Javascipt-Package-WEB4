'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { HttpClient } = require('../src/core/httpClient');
const { WalletModule } = require('../src/modules/Wallet');

const endpoints = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'endpoints.json'), 'utf8'));
const SECRET_NAME = /^(key|privatekey|private_key|secret\w*|mnemonic\w*|seed\w*|phrase\w*|recovery\w*|wif)$/i;
const SECRET_ROUTE = /private-key|secret-phrase|mnemonic|seed-phrase/i;

test('no operation that carries key material declares it as a query parameter', () => {
  const offenders = [];
  for (const [file, ctrl] of Object.entries(endpoints)) {
    for (const [name, op] of Object.entries(ctrl.ops)) {
      const keyRoute = SECRET_ROUTE.test(op.route);
      for (const p of op.queryParams || []) {
        if (SECRET_NAME.test(p.name) && (keyRoute || /private/i.test(p.name)) && p.name !== op.bodyParam) offenders.push(`${file} ${name} ?${p.name}`);
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('the private-key imports take a JSON request body', () => {
  const wallet = endpoints['WalletController.cs'].ops;
  for (const name of ['ImportWalletUsingPrivateKeyById', 'ImportWalletUsingPrivateKeyByUsername', 'ImportWalletUsingPrivateKeyByEmail']) {
    assert.equal(wallet[name].requestType, 'ImportPrivateKeyRequest', name);
    assert.deepEqual(wallet[name].queryParams, [], name);
  }
});

test('the wallet update leaves the chain out unless it is given', () => {
  const wallet = endpoints['WalletController.cs'].ops;
  for (const name of ['UpdateWalletForAvatarByIdAsync', 'UpdateWalletForAvatarByUsernameAsync', 'UpdateWalletForAvatarByEmailAsync']) {
    assert.equal(wallet[name].requestType, 'UpdateWalletRequest', name);
  }
});

test('importWalletUsingPrivateKey* send the key in the body and never in the URL', { timeout: 15000 }, async () => {
  const key = crypto.randomBytes(32).toString('hex');
  const received = [];
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    received.push({ url: new URL(req.url, 'http://127.0.0.1'), body });
    res.writeHead(200, { 'Content-Type': 'application/json', Connection: 'close' });
    res.end('{"isError":false,"result":null}');
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const wallet = new WalletModule(new HttpClient({ baseUrl: 'http://127.0.0.1:' + server.address().port }));
    const calls = [
      ['importWalletUsingPrivateKeyById', { avatarId: '6bf56398-6aa1-4f22-b01b-42cf941b8d38' }, '/api/wallet/avatar/6bf56398-6aa1-4f22-b01b-42cf941b8d38/import/private-key'],
      ['importWalletUsingPrivateKeyByUsername', { username: 'owner' }, '/api/wallet/avatar/username/owner/import/private-key'],
      ['importWalletUsingPrivateKeyByEmail', { email: 'owner@example.test' }, '/api/wallet/avatar/email/owner%40example.test/import/private-key']
    ];
    for (const [method, selector, pathname] of calls) {
      const result = await wallet[method]({ ...selector, key, providerToImportTo: 'EthereumOASIS' });
      assert.equal(result.isError, false);
      const observed = received.at(-1);
      assert.equal(observed.url.pathname, pathname);
      assert.equal(observed.url.search, '', `${method} must not put anything in the query string`);
      assert.ok(!observed.url.href.includes(key), `${method} put the key in the URL`);
      assert.deepEqual(JSON.parse(observed.body), { key, providerToImportTo: 'EthereumOASIS' });
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test('the wallet typings name the key-import and update bodies', () => {
  const dts = fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'Wallet.d.ts'), 'utf8');
  assert.match(dts, /export interface ImportPrivateKeyRequest \{\s*key: string;\s*providerToImportTo: string;\s*\}/);
  assert.match(dts, /walletProviderType\?: string;/);
  for (const selector of ['ById', 'ByUsername', 'ByEmail']) {
    assert.match(dts, new RegExp(`importWalletUsingPrivateKey${selector}\\(args: ImportPrivateKeyRequest & \\{`));
    assert.match(dts, new RegExp(`updateWalletForAvatar${selector}Async\\(args: UpdateWalletRequest & \\{`));
  }
});
