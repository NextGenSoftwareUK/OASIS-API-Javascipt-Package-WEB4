import { test } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { MessagingController } from '../controller';
import { createMessagingView, tick as tickText } from '../view';
import { FakeApi, asApi, settle } from './fakes';

function mount() {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>');
  const api = new FakeApi();
  const c = new MessagingController({ api: asApi(api), avatarId: 'me', realtime: false });
  const view = createMessagingView(dom.window.document.getElementById('root') as HTMLElement, c, { resolveName: id => id.toUpperCase() });
  return { dom, api, c, view, doc: dom.window.document };
}

test('keeps the empty message outside the named conversation listbox', async () => {
  const { c, view, doc } = mount();
  await c.start();
  const list = doc.querySelector<HTMLElement>('[role="listbox"]');
  assert.ok(list);
  assert.equal(list.getAttribute('aria-label'), 'Conversations');
  assert.equal(list.hidden, true);
  assert.equal(list.childElementCount, 0);
  const empty = doc.querySelector<HTMLElement>('.oasis-chat__side > p.oasis-chat__empty');
  assert.equal(empty?.textContent, 'No conversations yet.');
  assert.equal(empty?.hidden, false);
  view.destroy();
});

test('keeps unsent text scoped to its thread across direct switches and Back', async () => {
  const { dom, c, view, doc, api } = mount();
  await c.start();
  const input = doc.querySelector<HTMLInputElement>('.oasis-chat__composer input')!;
  const send = doc.querySelector<HTMLButtonElement>('.oasis-chat__composer button')!;
  view.select('direct:bob');
  input.value = 'For Bob only';
  input.dispatchEvent(new dom.window.Event('input'));
  view.select('direct:alice');
  assert.equal(input.value, '');
  assert.equal(send.disabled, true);
  input.value = 'For Alice only';
  input.dispatchEvent(new dom.window.Event('input'));
  doc.querySelector<HTMLButtonElement>('.oasis-chat__back')!.click();
  assert.equal(input.value, '');
  view.select('direct:bob');
  assert.equal(input.value, 'For Bob only');
  assert.equal(send.disabled, false);
  view.select('direct:alice');
  assert.equal(input.value, 'For Alice only');
  assert.equal(api.sent.length, 0);
  view.destroy();
});

test('renders conversations, sends from the composer, and shows ticks', async () => {
  const { api, c, view, doc } = mount();
  api.serverMessages = [{ id: '1', fromAvatarId: 'bob', toAvatarId: 'me', content: 'hey', receivedAt: '2026-01-01T00:00:01Z' }];
  await c.start();
  await settle();
  assert.equal(doc.querySelector('.oasis-chat__name')!.textContent, 'BOB');
  assert.equal(doc.querySelector('.oasis-chat__badge')?.textContent, '1');

  view.select('direct:bob');
  await settle();
  const input = doc.querySelector('.oasis-chat__composer input') as HTMLInputElement;
  const sendButton = doc.querySelector('.oasis-chat__composer button') as HTMLButtonElement;
  const sending = doc.querySelector('progress[aria-label="Sending message"]')!.closest('[role=status]') as HTMLElement;
  assert.equal(sendButton.disabled, true);
  input.value = '  ';
  input.dispatchEvent(new (doc.defaultView as any).Event('input'));
  assert.equal(sendButton.disabled, true);
  input.value = 'reply';
  input.dispatchEvent(new (doc.defaultView as any).Event('input'));
  assert.equal(sendButton.disabled, false);
  doc.querySelector('.oasis-chat__composer')!.dispatchEvent(new (doc.defaultView as any).Event('submit', { cancelable: true, bubbles: true }));
  assert.equal(sending.hidden, false);
  assert.equal(sendButton.disabled, true);
  await settle();
  assert.equal(sending.hidden, true);
  assert.equal(sendButton.disabled, true);
  assert.equal(api.sent[0].content, 'reply');
  const bubbles = Array.from(doc.querySelectorAll('.oasis-chat__msg'));
  assert.equal(bubbles.length, 2);
  assert.match(bubbles[1].textContent!, /reply/);
  assert.match(bubbles[1].textContent!, /✓/);
  assert.equal(doc.querySelector('.oasis-chat__badge'), null, 'conversation is read once open');
  view.destroy();
});

test('shows the offline banner with the waiting count', async () => {
  const { api, c, doc } = mount();
  await c.start();
  api.online = false;
  await c.sendDirect('bob', 'queued one');
  await settle();
  const banner = doc.querySelector('.oasis-chat__banner') as HTMLElement;
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent!, /Offline/);
  assert.match(banner.textContent!, /1 waiting/);
});

test('message text is never interpreted as HTML', async () => {
  const { api, c, view, doc } = mount();
  api.serverMessages = [{ id: '1', fromAvatarId: 'bob', toAvatarId: 'me', content: '<img src=x onerror=alert(1)><b>bold</b>', receivedAt: '2026-01-01T00:00:01Z' }];
  await c.start();
  view.select('direct:bob');
  await settle();
  assert.equal(doc.querySelector('.oasis-chat__thread img'), null);
  assert.equal(doc.querySelector('.oasis-chat__thread b'), null);
  assert.match(doc.querySelector('.oasis-chat__msg')!.textContent!, /<img src=x/);
});

test('tick text per state', () => {
  const base = { id: '1', conversationId: 'c', fromAvatarId: 'me', content: '', createdAt: '', isOwn: true } as any;
  assert.equal(tickText({ ...base, state: 'sent' }), '✓');
  assert.equal(tickText({ ...base, state: 'delivered' }), '✓✓');
  assert.equal(tickText({ ...base, state: 'failed' }), '⚠ failed');
  assert.equal(tickText({ ...base, isOwn: false, state: 'received' }), '');
});

test('failed messages offer Retry', async () => {
  const { api, c, view, doc } = mount();
  await c.start();
  api.reject = 'bad';
  await c.sendDirect('bob', 'x');
  await settle();
  view.select('direct:bob');
  await settle();
  const retry = doc.querySelector('.oasis-chat__meta button') as HTMLButtonElement;
  assert.ok(retry);
  api.reject = null;
  retry.click();
  await settle();
  assert.equal(api.sent.length, 1);
});

test('the oasis theme is applied and themes are scoped by attribute', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>');
  const c = new MessagingController({ api: asApi(new FakeApi()), avatarId: 'me', realtime: false });
  createMessagingView(dom.window.document.getElementById('root') as HTMLElement, c, { theme: 'oasis' });
  assert.equal(dom.window.document.querySelector('.oasis-chat')!.getAttribute('data-theme'), 'oasis');
  assert.match(dom.window.document.getElementById('oasis-messaging-styles')!.textContent!, /data-theme=oasis/);
});

test('shows a sign-in-again banner when the session expired', async () => {
  const { api, c, doc } = mount();
  await c.start();
  api.authExpired = true;
  await c.sendDirect('bob', 'x');
  await settle();
  const banner = doc.querySelector('.oasis-chat__banner') as HTMLElement;
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent!, /sign in again/i);
});

test('starts a chat from a username and reports an unknown one', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>');
  const c = new MessagingController({ api: asApi(new FakeApi()), avatarId: 'me', realtime: false });
  createMessagingView(dom.window.document.getElementById('root') as HTMLElement, c, {
    resolveName: id => id,
    resolveRecipient: async input => { if (input !== 'bob') throw new Error('No avatar was found.'); return 'bob-id'; }
  });
  const doc = dom.window.document;
  const submit = async (value: string) => {
    const field = doc.querySelector('.oasis-chat__new input') as HTMLInputElement;
    field.value = value;
    field.dispatchEvent(new dom.window.Event('input'));
    doc.querySelector('.oasis-chat__new')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await settle();
  };
  await submit('nobody');
  const problem = doc.querySelector('[role=alert]') as HTMLElement;
  assert.equal(problem.hidden, false);
  assert.match(problem.textContent!, /No avatar/);
  const recipient = doc.querySelector('.oasis-chat__new input') as HTMLInputElement;
  recipient.value = ' ';
  recipient.dispatchEvent(new dom.window.Event('input'));
  assert.equal(problem.hidden, true);
  assert.equal((doc.querySelector('.oasis-chat__new button') as HTMLButtonElement).disabled, true);
  const lookup = submit('bob');
  const stage = doc.querySelector('progress[aria-label="Finding avatar"]')!.closest('[role=status]') as HTMLElement;
  const input = doc.querySelector('.oasis-chat__new input') as HTMLInputElement;
  const chat = doc.querySelector('.oasis-chat__new button') as HTMLButtonElement;
  assert.equal(stage.hidden, false);
  assert.match(stage.textContent!, /Finding avatar/);
  assert.equal(input.disabled, true);
  assert.equal(chat.disabled, true);
  await lookup;
  assert.equal(stage.hidden, true);
  assert.equal(input.disabled, false);
  assert.equal(chat.disabled, true);
  assert.equal(problem.hidden, true);
  assert.equal(doc.querySelector('.oasis-chat')!.getAttribute('data-view'), 'thread');
  assert.match(doc.querySelector('.oasis-chat__main .oasis-chat__name')!.textContent!, /bob-id/);
});
