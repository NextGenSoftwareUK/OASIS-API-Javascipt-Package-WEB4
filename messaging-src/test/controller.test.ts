import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MessagingController } from '../controller';
import { MemoryStorage } from '../storage';
import type { ServerMessage } from '../types';
import { GROUP_INVITATION_NOT_FOUND, MessagingApiError } from '../api';
import { FakeApi, FakeSocket, asApi, makeTimers, settle } from './fakes';

const ME = 'me';
const BOB = 'bob';
const srv = (id: string, from: string, to: string, content: string, at: string, extra: Partial<ServerMessage> = {}): ServerMessage =>
  ({ id, fromAvatarId: from, toAvatarId: to, content, receivedAt: at, timestamp: at, deliveryState: 0, messageType: 0, ...extra });

function setup(opts: { realtime?: boolean } = {}) {
  const api = new FakeApi();
  const storage = new MemoryStorage();
  const sockets: FakeSocket[] = [];
  const t = makeTimers();
  const make = () => new MessagingController({
    api: asApi(api), avatarId: ME, storage, realtime: opts.realtime ?? false, timers: t.timers,
    socketFactory: url => { const s = new FakeSocket(url); sockets.push(s); return s; }
  });
  return { api, storage, sockets, t, make };
}

test('offline send is visible at once, queued, and sent exactly once when back online', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  api.online = false;

  const m = await c.sendDirect(BOB, 'hello offline');
  await settle();

  assert.equal(c.getState().messages['direct:bob'][0].state, 'queued');
  assert.equal(c.getState().pendingCount, 1);
  assert.equal(api.sent.length, 0);

  api.online = true;
  await c.onNetworkRestored();
  await c.onNetworkRestored();
  assert.equal(api.sent.length, 1);
  assert.equal(api.sent[0].id, m.id);
  assert.equal(c.getState().messages['direct:bob'][0].state, 'sent');
  assert.equal(c.getState().pendingCount, 0);
});

test('queued messages survive a restart and are sent by the new controller', async () => {
  const { api, make } = setup();
  const first = make();
  await first.start();
  api.online = false;
  const m = await first.sendDirect(BOB, 'persist me');
  await settle();
  first.stop();

  api.online = true;
  const second = make();
  await second.start();
  await settle();

  assert.equal(second.getState().messages['direct:bob'].length, 1);
  assert.equal(api.sent.filter(s => s.id === m.id).length, 1);
});

test('outbox preserves order and stops at the first network failure', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  api.online = false;
  await c.sendDirect(BOB, 'one');
  await new Promise(r => setTimeout(r, 2));
  await c.sendDirect(BOB, 'two');
  await settle();
  api.online = true;
  await c.onNetworkRestored();
  assert.deepEqual(api.sent.map(s => s.content), ['one', 'two']);
});

test('a rejected message is marked failed (not retried forever) and can be retried by the user', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  api.reject = 'Not allowed';
  const m = await c.sendDirect(BOB, 'nope');
  await settle();
  assert.equal(c.getState().messages['direct:bob'][0].state, 'failed');
  assert.equal(c.getState().lastError, 'Not allowed');

  api.reject = null;
  await c.retry(m.id);
  await settle();
  assert.equal(c.getState().messages['direct:bob'][0].state, 'sent');
});

test('empty messages are refused', async () => {
  const { make } = setup();
  const c = make();
  await c.start();
  await assert.rejects(() => c.sendDirect(BOB, '   '));
});

test('sync pages through the cursor, dedupes, and queues delivery receipts once', async () => {
  const { api, make } = setup();
  api.pageSize = 2;
  api.serverMessages = [
    srv('1', BOB, ME, 'a', '2026-01-01T00:00:01Z'),
    srv('2', BOB, ME, 'b', '2026-01-01T00:00:02Z'),
    srv('3', BOB, ME, 'c', '2026-01-01T00:00:03Z')
  ];
  const c = make();
  await c.start();
  await c.syncNow();

  const msgs = c.getState().messages['direct:bob'];
  assert.deepEqual(msgs.map(m => m.content), ['a', 'b', 'c']);
  assert.equal(c.getState().conversations[0].unreadCount, 3);
  assert.deepEqual(api.delivered.flat().sort(), ['1', '2', '3']);
  assert.equal(api.syncCalls[api.syncCalls.length - 1], '2026-01-01T00:00:03Z');
});

test('markConversationRead sends a read receipt and zeroes unread; works offline and flushes later', async () => {
  const { api, make } = setup();
  api.serverMessages = [srv('1', BOB, ME, 'hi', '2026-01-01T00:00:01Z')];
  const c = make();
  await c.start();
  api.online = false;
  await c.markConversationRead('direct:bob');
  assert.equal(c.getState().conversations[0].unreadCount, 0);
  assert.equal(api.read.length, 0);

  api.online = true;
  await c.onNetworkRestored();
  assert.deepEqual(api.read.flat(), ['1']);
});

test('server state for own messages advances and never regresses', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  const m = await c.sendDirect(BOB, 'x');
  await settle();
  api.serverMessages = [srv(m.id, ME, BOB, 'x', '2026-01-01T00:00:05Z', { deliveryState: 2 })];
  await c.syncNow();
  assert.equal(c.getState().messages['direct:bob'][0].state, 'read');

  api.serverMessages = [srv(m.id, ME, BOB, 'x', '2026-01-01T00:00:06Z', { deliveryState: 0 })];
  await c.syncNow();
  assert.equal(c.getState().messages['direct:bob'][0].state, 'read');
});

test('group messages are keyed by conversation id; groups can be created', async () => {
  const { api, make } = setup();
  api.serverMessages = [srv('9', BOB, '00000000-0000-0000-0000-000000000000', 'team hi', '2026-01-01T00:00:09Z', { messageType: 1, conversationId: 'g1' })];
  api.conversationList = [{ conversationId: 'g1', isGroup: true, title: 'Team', unreadCount: 1, lastActivity: '2026-01-01T00:00:09Z', participantIds: [ME, BOB] }];
  const c = make();
  await c.start();
  assert.equal(c.getState().messages['g1'][0].content, 'team hi');
  assert.equal(c.getState().conversations[0].title, 'Team');

  const g = await c.createGroup('Crew', [BOB]);
  assert.equal(g.title, 'Crew');
  const m = await c.sendToGroup('g1', 'reply');
  await settle();
  assert.equal(api.sent[0].conversationId, 'g1');
  assert.equal(api.sent[0].toAvatarId, undefined);
  assert.equal(m.conversationId, 'g1');
});

test('realtime: ticket -> socket, push message arrives and is acknowledged, receipts advance state', async () => {
  const { api, sockets, make } = setup({ realtime: true });
  const c = make();
  await c.start();
  await settle();
  assert.equal(sockets.length, 1);
  assert.match(sockets[0].url, /^wss?:\/\/api\.test\/ws\/messaging\?ticket=tkt-1$/);
  sockets[0].open();
  await settle();
  assert.equal(c.getState().connection, 'online');

  sockets[0].push({ type: 'message', message: srv('p1', BOB, ME, 'live', '2026-01-01T00:00:10Z') });
  await settle();
  assert.equal(c.getState().messages['direct:bob'][0].content, 'live');
  assert.ok(api.delivered.flat().includes('p1'));

  const mine = await c.sendDirect(BOB, 'out');
  await settle();
  sockets[0].push({ type: 'receipt', messageId: mine.id, conversationId: 'srv', state: 'Read', byAvatarId: BOB });
  await settle();
  assert.equal(c.getState().messages['direct:bob'].find(m => m.id === mine.id)!.state, 'read');
});

test('realtime: typing appears for the sender and expires', async () => {
  let now = 1_000_000;
  const api = new FakeApi();
  const sockets: FakeSocket[] = [];
  const t = makeTimers();
  const c = new MessagingController({ api: asApi(api), avatarId: ME, realtime: true, timers: t.timers, now: () => now,
    socketFactory: u => { const s = new FakeSocket(u); sockets.push(s); return s; } });
  await c.start(); await settle();
  sockets[0].open(); await settle();

  sockets[0].push({ type: 'typing', fromAvatarId: BOB, conversationId: 'whatever' });
  await settle();
  assert.deepEqual(c.getState().typing['direct:bob'], [BOB]);
  now += 5000;
  c['emit']();
  assert.equal(c.getState().typing['direct:bob'], undefined);
});

test('sendTyping is throttled and only sent on an open socket', async () => {
  let now = 5_000_000;
  const api = new FakeApi();
  const sockets: FakeSocket[] = [];
  const t = makeTimers();
  const c = new MessagingController({ api: asApi(api), avatarId: ME, realtime: true, timers: t.timers, now: () => now,
    socketFactory: u => { const s = new FakeSocket(u); sockets.push(s); return s; } });
  await c.start(); await settle();
  c.sendTyping({ toAvatarId: BOB });
  assert.equal(sockets[0].sentFrames.length, 0);
  sockets[0].open(); await settle();
  c.sendTyping({ toAvatarId: BOB });
  c.sendTyping({ toAvatarId: BOB });
  assert.equal(sockets[0].sentFrames.length, 1);
  now += 2000;
  c.sendTyping({ toAvatarId: BOB });
  assert.equal(sockets[0].sentFrames.length, 2);
});

test('a dropped socket reconnects with backoff and catches up from the cursor', async () => {
  const { api, sockets, t, make } = setup({ realtime: true });
  const c = make();
  await c.start(); await settle();
  sockets[0].open(); await settle();
  const before = api.syncCalls.length;

  api.serverMessages = [srv('m1', BOB, ME, 'missed while down', '2026-01-01T00:01:00Z')];
  sockets[0].drop();
  assert.equal(c.getState().connection, 'offline');
  const delay1 = t.fireNext();
  assert.equal(delay1, 1000);
  await settle();
  assert.equal(sockets.length, 2);
  sockets[1].open(); await settle();

  assert.ok(api.syncCalls.length > before);
  assert.equal(c.getState().messages['direct:bob'][0].content, 'missed while down');
});

test('stop() closes the socket and does not reconnect', async () => {
  const { sockets, t, make } = setup({ realtime: true });
  const c = make();
  await c.start(); await settle();
  sockets[0].open(); await settle();
  c.stop();
  assert.equal(sockets[0].readyState, 3);
  assert.equal(t.pending.filter(p => p.alive).length, 0);
});

test('a corrupt stored snapshot is ignored instead of crashing startup', async () => {
  const { storage, make } = setup();
  await storage.set(`oasis.messaging.${ME}.v1`, '{not json');
  const c = make();
  await c.start();
  assert.equal(c.getState().conversations.length, 0);
});

test('watchNetwork flushes the outbox when the browser reports it is online again, and detaches cleanly', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  const listeners: Record<string, () => void> = {};
  const target = {
    addEventListener: (n: string, f: () => void) => { listeners[n] = f; },
    removeEventListener: (n: string) => { delete listeners[n]; }
  };
  const detach = c.watchNetwork(target);
  api.online = false;
  await c.sendDirect(BOB, 'later');
  await settle();
  listeners.offline();
  assert.equal(c.getState().connection, 'offline');

  api.online = true;
  listeners.online();
  await settle(12);
  assert.equal(api.sent.length, 1);

  detach();
  assert.deepEqual(Object.keys(listeners), []);
});

test('an expired token keeps messages queued (never failed) and flags authRequired', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  api.authExpired = true;
  const m = await c.sendDirect(BOB, 'sent after a long offline period');
  await settle();
  const state = c.getState();
  assert.equal(state.messages['direct:bob'][0].state, 'queued');
  assert.equal(state.authRequired, true);
  assert.equal(state.pendingCount, 1);

  api.authExpired = false;
  await c.onNetworkRestored();
  assert.equal(api.sent.filter(s => s.id === m.id).length, 1);
  assert.equal(c.getState().authRequired, false);
  assert.equal(c.getState().messages['direct:bob'][0].state, 'sent');
});

test('onAuthRequired refreshes the session and the call is retried once', async () => {
  const api = new FakeApi();
  let refreshes = 0;
  const c = new MessagingController({
    api: asApi(api), avatarId: ME, realtime: false,
    onAuthRequired: () => { refreshes++; api.authExpired = false; return true; }
  });
  await c.start();
  api.authExpired = true;
  await c.sendDirect(BOB, 'hello');
  await settle();
  assert.equal(refreshes, 1);
  assert.equal(api.sent.length, 1);
  assert.equal(c.getState().messages['direct:bob'][0].state, 'sent');
  assert.equal(c.getState().authRequired, false);
});

test('a failed refresh leaves the message queued and requires sign-in', async () => {
  const api = new FakeApi();
  const c = new MessagingController({ api: asApi(api), avatarId: ME, realtime: false, onAuthRequired: () => false });
  await c.start();
  api.authExpired = true;
  await c.sendDirect(BOB, 'hi');
  await settle();
  assert.equal(c.getState().messages['direct:bob'][0].state, 'queued');
  assert.equal(c.getState().authRequired, true);
});

// ---- group invitations (consent) ------------------------------------------------

const CAROL = 'carol';
const invite = (conversationId: string, title: string, by = BOB) => ({ conversationId, title, invitedByAvatarId: by });

test('start reads the waiting invitations; sync, network-back and refreshInvitations read them again', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew')];
  const c = make();
  await c.start();
  assert.deepEqual(c.getState().invitations, [invite('g9', 'Crew')]);
  assert.equal(api.invitationCalls, 1);

  api.invitations.push(invite('g10', 'Book club', CAROL));
  await c.syncNow();
  assert.equal(c.getState().invitations.length, 2);
  await c.onNetworkRestored();
  await c.refreshInvitations();
  assert.equal(api.invitationCalls, 4);

  api.invitations = [];
  await c.refreshInvitations();
  assert.deepEqual(c.getState().invitations, []);
});

test('a reconnect reads the invitations that arrived while the socket was down', async () => {
  const { api, sockets, t, make } = setup({ realtime: true });
  const c = make();
  await c.start(); await settle();
  sockets[0].open(); await settle();
  assert.deepEqual(c.getState().invitations, []);

  sockets[0].drop();
  api.invitations = [invite('g9', 'Crew')];
  t.fireNext(); await settle();
  sockets[1].open(); await settle();
  assert.deepEqual(c.getState().invitations, [invite('g9', 'Crew')]);
});

test('a failed invitation load keeps the previous list and sets lastError', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew')];
  const c = make();
  await c.start();

  api.invitationsError = 'Storage unavailable';
  await c.refreshInvitations();
  assert.deepEqual(c.getState().invitations, [invite('g9', 'Crew')]);
  assert.match(c.getState().lastError!, /invitations could not be loaded: Storage unavailable/);

  api.invitationsError = null;
  api.online = false;
  await c.refreshInvitations();
  assert.deepEqual(c.getState().invitations, [invite('g9', 'Crew')]);
  assert.equal(c.getState().connection, 'offline');
  assert.match(c.getState().lastError!, /invitations could not be loaded/);
});

test('stored invitations are shown offline until the server is reachable', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew')];
  const first = make();
  await first.start();
  first.stop();

  api.online = false;
  const second = make();
  await second.start();
  assert.deepEqual(second.getState().invitations, [invite('g9', 'Crew')]);
});

test('accepting joins the group with its earlier messages, removes the invitation and persists', async () => {
  const { api, storage, make } = setup();
  api.invitations = [invite('g9', 'Crew')];
  const history = Array.from({ length: 120 }, (_, i) =>
    srv(`h${i}`, BOB, '00000000-0000-0000-0000-000000000000', `before you joined ${i}`, `2026-01-03T00:${String(Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}Z`, { messageType: 1, conversationId: 'g9' }));
  api.groupHistory.set('g9', history);
  const c = make();
  await c.start();

  const joined = await c.acceptInvitation('g9');
  assert.equal(joined.id, 'g9');
  assert.equal(joined.isGroup, true);
  assert.equal(joined.title, 'Crew');
  assert.deepEqual(joined.participantIds, [BOB, ME]);
  assert.deepEqual(api.answered, [{ conversationId: 'g9', accepted: true }]);
  assert.deepEqual(api.groupMessageCalls.map(p => p.offset), [0, 100]);
  const state = c.getState();
  assert.deepEqual(state.invitations, []);
  assert.equal(state.messages['g9'].length, 120);
  assert.equal(state.conversations.find(x => x.id === 'g9')!.unreadCount, 120);
  assert.equal(api.delivered.flat().length, 120);

  const raw = JSON.parse((await storage.get(`oasis.messaging.${ME}.v1`))!);
  assert.deepEqual(raw.invitations, []);
  assert.ok(raw.conversations.some((x: any) => x.id === 'g9' && x.title === 'Crew'));
});

test('declining removes the invitation and the group never appears', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew'), invite('g10', 'Book club', CAROL)];
  const c = make();
  await c.start();
  await c.declineInvitation('g9');
  assert.deepEqual(c.getState().invitations, [invite('g10', 'Book club', CAROL)]);
  assert.equal(c.getState().conversations.some(x => x.id === 'g9'), false);
  assert.deepEqual(api.answered, [{ conversationId: 'g9', accepted: false }]);
  await c.syncNow();
  assert.deepEqual(c.getState().invitations, [invite('g10', 'Book club', CAROL)]);
});

test('an invitation the server no longer has is removed; other failures keep it; both reject and set lastError', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew'), invite('g10', 'Book club')];
  const c = make();
  await c.start();

  api.online = false;
  await assert.rejects(c.acceptInvitation('g10'), (e: MessagingApiError) => e.network);
  assert.equal(c.getState().invitations.length, 2);
  api.online = true;

  api.invitations = api.invitations.filter(i => i.conversationId !== 'g9'); // answered on another device
  await assert.rejects(c.acceptInvitation('g9'), (e: MessagingApiError) => e.code === GROUP_INVITATION_NOT_FOUND);
  assert.deepEqual(c.getState().invitations, [invite('g10', 'Book club')]);
  assert.match(c.getState().lastError!, /no waiting invitation/);
  assert.equal(c.getState().conversations.some(x => x.id === 'g9'), false);

  api.invitations = [];
  await assert.rejects(c.declineInvitation('g10'), (e: MessagingApiError) => e.code === GROUP_INVITATION_NOT_FOUND);
  assert.deepEqual(c.getState().invitations, []);
});

test('an invitation answered while a refresh is in flight does not come back', async () => {
  const { api, make } = setup();
  api.invitations = [invite('g9', 'Crew')];
  const c = make();
  await c.start();
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  const read = api.groupInvitations.bind(api);
  api.groupInvitations = async () => { const list = await read(); await gate; return list; };

  const refreshing = c.refreshInvitations();
  await settle();
  await c.declineInvitation('g9');
  release();
  await refreshing;
  assert.deepEqual(c.getState().invitations, []);
});

test('a group you create lists the invited people as pending until they accept or decline', async () => {
  const { api, make } = setup();
  const c = make();
  await c.start();
  const g = await c.createGroup('Crew', [BOB, CAROL]);
  assert.deepEqual(g.participantIds, [ME]);
  assert.deepEqual(g.pendingParticipantIds, [BOB, CAROL]);

  const added = await c.addGroupMembers('g1', ['dave']);
  assert.deepEqual(added.pendingParticipantIds, [BOB, CAROL, 'dave']);

  // Bob accepts, Carol declines: the conversation list shows Bob as a member, the group list shows who is left.
  api.groupList[0] = { ...api.groupList[0], participantIds: [ME, BOB], pendingParticipantIds: ['dave'] };
  api.conversationList = [{ conversationId: 'g1', isGroup: true, title: 'Crew', unreadCount: 0, lastActivity: '2026-01-02T00:00:00Z', participantIds: [ME, BOB] }];
  await c.syncNow();
  const after = c.getState().conversations.find(x => x.id === 'g1')!;
  assert.deepEqual(after.participantIds, [ME, BOB]);
  assert.deepEqual(after.pendingParticipantIds, ['dave']);

  // A message in the group, sent or received, keeps the list of who is still to answer.
  await c.sendToGroup('g1', 'hello crew');
  await settle();
  assert.deepEqual(c.getState().conversations.find(x => x.id === 'g1')!.pendingParticipantIds, ['dave']);
  api.serverMessages.push({ id: 'in-1', conversationId: 'g1', fromAvatarId: BOB, content: 'hi', receivedAt: '2026-01-03T00:00:00Z', messageType: 'Group' });
  await c.syncNow();
  assert.equal(c.getState().messages['g1'].some(m => m.id === 'in-1'), true);
  assert.deepEqual(c.getState().conversations.find(x => x.id === 'g1')!.pendingParticipantIds, ['dave']);
});

test('a rate-limited send stays queued in order and goes out after Retry-After', async () => {
  const { api, t, make } = setup();
  const c = make();
  await c.start();
  api.rateLimitSeconds = 30;
  await c.sendDirect(BOB, 'one');
  await new Promise(r => setTimeout(r, 2));
  await c.sendDirect(BOB, 'two');
  await settle();
  // Neither is failed: the first is queued behind the limit and the second waits behind it, as when offline.
  assert.deepEqual(c.getState().messages['direct:bob'].map(m => m.state), ['queued', 'sending']);
  assert.equal(c.getState().pendingCount, 2);
  assert.equal(api.sent.length, 0);
  assert.match(c.getState().lastError!, /Too many messages/);
  assert.equal(t.pending.filter(p => p.alive).length, 1);
  assert.equal(t.pending.find(p => p.alive)!.ms, 30_000);

  api.rateLimitSeconds = null;
  t.fireNext();
  await settle();
  assert.deepEqual(api.sent.map(s => s.content), ['one', 'two']);
  assert.deepEqual(c.getState().messages['direct:bob'].map(m => m.state), ['sent', 'sent']);
});

test('stop() cancels a pending rate-limit retry', async () => {
  const { api, t, make } = setup();
  const c = make();
  await c.start();
  api.rateLimitSeconds = 5;
  await c.sendDirect(BOB, 'later');
  await settle();
  assert.equal(t.pending.filter(p => p.alive).length, 1);
  c.stop();
  assert.equal(t.pending.filter(p => p.alive).length, 0);
});
