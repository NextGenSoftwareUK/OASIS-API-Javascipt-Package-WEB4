// Encrypted messages come back exactly, whatever the writing system (deep audit OCHAT-1).
const test = require('node:test');
const assert = require('node:assert/strict');
const { generateDeviceIdentity, encryptContent, decryptContent, isEncrypted } = require('../messaging');

test('non-English text and emoji survive encryption', async () => {
  const sender = await generateDeviceIdentity('a');
  const receiver = await generateDeviceIdentity('b');
  const text = 'Héllo, Ελληνικά, العربية, 中文, 👩🏽‍💻🇬🇧\nline two';
  const context = { messageId: 'm1', fromAvatarId: 'from' };
  const devices = [sender, receiver].map(d => ({ deviceId: d.deviceId, publicKey: d.publicKey }));

  const content = await encryptContent(text, context, sender.deviceId, devices);

  assert.ok(isEncrypted(content));
  assert.ok(!content.includes('中文'));
  assert.equal(await decryptContent(content, context, receiver), text);
});
