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
const { KeysModule } = require('../src/modules/Keys');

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

test('no operation that carries key material takes it as a path token', () => {
  const KEY_OPERATION = /private-key|private-wif|base58-check-decode|secret-phrase|mnemonic|seed-phrase/i;
  // Path tokens that only select the avatar, wallet or chain. A bare "key" path token is a data key (save-data/{key}).
  const SELECTORS = new Set(['id', 'avatarid', 'username', 'email', 'walletid', 'providertype']);
  const KEY_MATERIAL_NAME = /^(private_?key\w*|wif|seed\w*|mnemonic\w*|secret_?(phrase|recovery)\w*|recovery\w*)$/i;
  const offenders = [];
  for (const [file, ctrl] of Object.entries(endpoints)) {
    for (const [name, op] of Object.entries(ctrl.ops)) {
      for (const p of op.routeParams || []) {
        if (KEY_MATERIAL_NAME.test(p.name) || (KEY_OPERATION.test(op.route) && !SELECTORS.has(p.name.toLowerCase()))) {
          offenders.push(`${file} ${name} {${p.name}}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, []);
});

test('the WIF and Base58Check key operations send the key in the body and never in the URL', { timeout: 15000 }, async () => {
  const wif = '5' + crypto.randomBytes(25).toString('base64').replace(/[^1-9A-HJ-NP-Za-km-z]/g, 'x');
  const source = crypto.randomBytes(32).toString('base64');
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
    const keys = new KeysModule(new HttpClient({ baseUrl: 'http://127.0.0.1:' + server.address().port }));
    const calls = [
      ['decodePrivateWif', { data: wif }, '/api/keys/decode-private-wif', wif],
      ['base58CheckDecode', { data: wif }, '/api/keys/base58-check-decode', wif],
      ['getPrivateWif', { source }, '/api/keys/get-private-wifi', source]
    ];
    for (const [method, args, pathname, secret] of calls) {
      assert.equal(typeof keys[method], 'function', `${method} is missing`);
      const result = await keys[method](args);
      assert.equal(result.isError, false);
      const observed = received.at(-1);
      assert.equal(observed.url.pathname, pathname);
      assert.equal(observed.url.search, '', `${method} must not put anything in the query string`);
      assert.ok(!decodeURIComponent(observed.url.href).includes(secret), `${method} put the key in the URL`);
      assert.deepEqual(JSON.parse(observed.body), args);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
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

test('the keys typings name the WIF request bodies', () => {
  const dts = fs.readFileSync(path.join(__dirname, '..', 'src', 'modules', 'Keys.d.ts'), 'utf8');
  assert.match(dts, /export interface PrivateWifRequest \{\s*source: string;\s*\}/);
  assert.match(dts, /export interface DecodePrivateWifRequest \{\s*data: string;\s*\}/);
  assert.match(dts, /export interface Base58CheckDecodeRequest \{\s*data: string;\s*\}/);
  assert.match(dts, /getPrivateWif\(args: PrivateWifRequest\)/);
  assert.match(dts, /decodePrivateWif\(args: DecodePrivateWifRequest\)/);
  assert.match(dts, /base58CheckDecode\(args: Base58CheckDecodeRequest\)/);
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
