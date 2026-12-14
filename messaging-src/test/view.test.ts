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
  input.value = 'reply';
  doc.querySelector('.oasis-chat__composer')!.dispatchEvent(new (doc.defaultView as any).Event('submit', { cancelable: true, bubbles: true }));
  await settle();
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
    (doc.querySelector('.oasis-chat__new input') as HTMLInputElement).value = value;
    doc.querySelector('.oasis-chat__new')!.dispatchEvent(new dom.window.Event('submit', { cancelable: true }));
    await settle();
  };
  await submit('nobody');
  const problem = doc.querySelector('[role=alert]') as HTMLElement;
  assert.equal(problem.hidden, false);
  assert.match(problem.textContent!, /No avatar/);
  await submit('bob');
  assert.equal(problem.hidden, true);
  assert.equal(doc.querySelector('.oasis-chat')!.getAttribute('data-view'), 'thread');
  assert.match(doc.querySelector('.oasis-chat__main .oasis-chat__name')!.textContent!, /bob-id/);
});

test('lists group invitations with the inviter\'s name; Accept joins and opens the group', async () => {
  const { api, c, doc } = mount();
  api.invitations = [{ conversationId: 'g9', title: 'Crew', invitedByAvatarId: 'bob' }];
  api.groupHistory.set('g9', [{ id: 'h1', conversationId: 'g9', messageType: 1, fromAvatarId: 'bob', content: 'welcome', receivedAt: '2026-01-03T00:00:01Z' }]);
  await c.start();
  await settle();
  const region = doc.querySelector('.oasis-chat__invites') as HTMLElement;
  assert.equal(region.hidden, false);
  const rows = doc.querySelectorAll('.oasis-chat__invite');
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent!, /Crew/);
  assert.match(rows[0].textContent!, /Invited by BOB/);
  assert.ok(region.compareDocumentPosition(doc.querySelector('.oasis-chat__list')!) & 4, 'invitations come before the conversation list');

  (doc.querySelector('.oasis-chat__accept') as HTMLButtonElement).click();
  await settle(12);
  assert.deepEqual(api.answered, [{ conversationId: 'g9', accepted: true }]);
  assert.equal(doc.querySelectorAll('.oasis-chat__invite').length, 0);
  assert.equal(region.hidden, true);
  assert.equal(doc.querySelector('.oasis-chat')!.getAttribute('data-view'), 'thread');
  assert.equal(doc.querySelector('.oasis-chat__main .oasis-chat__name')!.textContent, 'Crew');
  assert.match(doc.querySelector('.oasis-chat__msg')!.textContent!, /welcome/);
});

test('Decline removes the invitation; a refused answer is shown as an alert', async () => {
  const { api, c, doc } = mount();
  api.invitations = [{ conversationId: 'g9', title: 'Crew', invitedByAvatarId: 'bob' }, { conversationId: 'g10', title: 'Old', invitedByAvatarId: 'carol' }];
  await c.start();
  await settle();
  (doc.querySelector('.oasis-chat__invite[data-conversation-id="g9"] .oasis-chat__decline') as HTMLButtonElement).click();
  await settle();
  assert.deepEqual(api.answered, [{ conversationId: 'g9', accepted: false }]);
  assert.equal(doc.querySelectorAll('.oasis-chat__invite').length, 1);
  assert.equal(c.getState().conversations.some(x => x.id === 'g9'), false);

  api.invitations = []; // the other one was withdrawn on the server
  (doc.querySelector('.oasis-chat__invite[data-conversation-id="g10"] .oasis-chat__accept') as HTMLButtonElement).click();
  await settle();
  const alert = doc.querySelector('.oasis-chat__invites [role=alert]') as HTMLElement;
  assert.match(alert.textContent!, /no waiting invitation/);
  assert.equal(doc.querySelectorAll('.oasis-chat__invite').length, 0);
});

test('a group you created says who has not accepted yet', async () => {
  const { c, view, doc } = mount();
  await c.start();
  await c.createGroup('Crew', ['bob', 'carol']);
  await settle();
  const item = Array.from(doc.querySelectorAll('li.oasis-chat__item')).find(li => /Crew/.test(li.textContent!))!;
  assert.match(item.querySelector('.oasis-chat__preview')!.textContent!, /^Waiting for 2 to accept$/);
  view.select('g1');
  await settle();
  const note = doc.querySelector('.oasis-chat__pending') as HTMLElement;
  assert.equal(note.hidden, false);
  assert.match(note.textContent!, /Waiting for 2 to accept: BOB, CAROL\. Invited people join the group when they accept\./);

  view.select('direct:bob');
  await settle();
  assert.equal(note.hidden, true);
});

test('opening the conversation list, or mounting on a running controller, reads the invitations again', async () => {
  const { api, c, view, doc, dom } = mount();
  await c.start();
  await settle();
  const before = api.invitationCalls;
  view.select('direct:bob');
  (doc.querySelector('.oasis-chat__back') as HTMLButtonElement).click();
  await settle();
  assert.equal(api.invitationCalls, before + 1);

  c['setConnection']('online');
  const second = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(second);
  api.invitations = [{ conversationId: 'g9', title: 'Crew', invitedByAvatarId: 'bob' }];
  createMessagingView(second, c, {});
  await settle();
  assert.equal(api.invitationCalls, before + 2);
  assert.equal(second.querySelectorAll('.oasis-chat__invite').length, 1);
});
