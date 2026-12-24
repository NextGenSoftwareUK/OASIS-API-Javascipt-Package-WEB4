'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HttpClient } = require('../src/core/httpClient');
const { FilesModule } = require('../src/modules/Files');


test('a file uploads as multipart and downloads as bytes', async () => {
  const calls = [];
  const http = new HttpClient({ baseUrl: 'https://api.test', fetchImpl: async (url, init) => {
    calls.push({ url, init });
    return init.method === 'POST'
      ? new Response(JSON.stringify({ isError: false, result: { id: 'f1' } }), { headers: { 'content-type': 'application/json' } })
      : new Response(new Uint8Array([0, 255, 7]), { headers: { 'content-type': 'application/octet-stream' } });
  } });
  const files = new FilesModule(http);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array([0, 255, 7])]), 'a.bin');

  await files.uploadFileContent(form);
  const down = await files.downloadFileContent({ fileId: 'f1' });

  assert.equal(calls[0].init.body, form);
  assert.equal(calls[0].init.headers['Content-Type'], undefined);
  assert.equal(calls[1].url, 'https://api.test/api/files/download-file-content/f1');
  assert.deepEqual([...down.result], [0, 255, 7]);
});
