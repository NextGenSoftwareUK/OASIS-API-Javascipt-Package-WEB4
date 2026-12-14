import { GROUP_INVITATION_NOT_FOUND, MESSAGE_RATE_LIMITED, MessagingApi, MessagingApiError } from '../api';
import type { GroupInvitation, ServerConversation, ServerMessage, SyncPage, SendRequest, ServerGroup } from '../types';
import type { SocketLike } from '../controller';

export class FakeApi {
  origin = 'https://api.test';
  online = true;
  authExpired = false;
  reject: string | null = null;
  sent: SendRequest[] = [];
  serverMessages: ServerMessage[] = [];
  delivered: string[][] = [];
  read: string[][] = [];
  syncCalls: (string | null | undefined)[] = [];
  pageSize = 100;
  tickets = 0;
  conversationList: ServerConversation[] = [];
  /** Like the server: invitations waiting for 'me', groups 'me' belongs to, and each group's stored messages. */
  invitations: GroupInvitation[] = [];
  invitationsError: string | null = null;
  invitationCalls = 0;
  groupList: ServerGroup[] = [];
  groupHistory = new Map<string, ServerMessage[]>();
  groupMessageCalls: { conversationId: string; limit: number; offset: number }[] = [];
  answered: { conversationId: string; accepted: boolean }[] = [];
  /** Seconds for the Retry-After of the next send; the send is refused with 429 while set. */
  rateLimitSeconds: number | null = null;

  keys = new Map<string, { deviceId: string; publicKey: string }[]>();
  async publishDeviceKey(deviceId: string, publicKey: string, owner = 'me') {
    this.guard();
    const list = this.keys.get(owner) ?? [];
    if (!list.some(k => k.deviceId === deviceId)) this.keys.set(owner, [...list, { deviceId, publicKey }]);
    return true;
  }
  async deviceKeys(avatarId: string) { this.guard(); return this.keys.get(avatarId) ?? []; }
  revoked: string[] = [];
  async revokeDeviceKey(deviceId: string, owner = 'me') {
    this.guard();
    this.revoked.push(deviceId);
    this.keys.set(owner, (this.keys.get(owner) ?? []).filter(k => k.deviceId !== deviceId));
    return true;
  }

  private guard() {
    if (!this.online) throw new MessagingApiError('offline', { network: true });
    if (this.authExpired) throw new MessagingApiError('expired', { network: false, status: 401, auth: true });
  }
  async send(r: SendRequest): Promise<ServerMessage> {
    this.guard();
    if (this.rateLimitSeconds !== null) {
      throw new MessagingApiError('Too many messages. Try again later.', { network: false, status: 429, code: MESSAGE_RATE_LIMITED, retryAfterMs: this.rateLimitSeconds * 1000 });
    }
    if (this.reject) throw new MessagingApiError(this.reject, { network: false, status: 400 });
    if (!this.sent.some(s => s.id === r.id)) this.sent.push(r);
    return { id: r.id, fromAvatarId: 'me', content: r.content, receivedAt: '2026-01-01T00:00:00Z' };
  }
  async sync(since: string | null | undefined): Promise<SyncPage> {
    this.guard();
    this.syncCalls.push(since);
    const rest = this.serverMessages.filter(m => !since || (m.receivedAt as string) > since);
    const page = rest.slice(0, this.pageSize);
    return { messages: page, hasMore: rest.length > page.length, nextCursor: page.length ? page[page.length - 1].receivedAt : since };
  }
  async conversations(): Promise<ServerConversation[]> { this.guard(); return this.conversationList; }
  async markDelivered(ids: string[]) { this.guard(); this.delivered.push(ids); return true; }
  async markRead(ids: string[]) { this.guard(); this.read.push(ids); return true; }
  async realtimeTicket() { this.guard(); this.tickets++; return 'tkt-' + this.tickets; }
  /** The creator is the only member; everyone else is invited (pendingParticipantIds), as on the server. */
  async createGroup(title: string, ids: string[]): Promise<ServerGroup> {
    this.guard();
    const group = { id: 'g1', title, createdByAvatarId: 'me', createdAt: '2026-01-02T00:00:00Z', participantIds: ['me'], pendingParticipantIds: ids.filter(i => i !== 'me') };
    this.groupList.push(group);
    return { ...group, pendingParticipantIds: [...group.pendingParticipantIds] };
  }
  async groups(): Promise<ServerGroup[]> { this.guard(); return this.groupList.map(g => ({ ...g })); }
  async addGroupMembers(conversationId: string, ids: string[]): Promise<ServerGroup> {
    this.guard();
    const g = this.groupList.find(x => x.id === conversationId);
    if (!g) throw new MessagingApiError('Group not found.', { network: false, status: 400 });
    g.pendingParticipantIds = [...new Set([...(g.pendingParticipantIds ?? []), ...ids.filter(i => !g.participantIds.includes(i))])];
    return { ...g, pendingParticipantIds: [...g.pendingParticipantIds] };
  }
  async groupInvitations(): Promise<GroupInvitation[]> {
    this.guard();
    this.invitationCalls++;
    if (this.invitationsError) throw new MessagingApiError(this.invitationsError, { network: false, status: 500 });
    return this.invitations.map(i => ({ ...i }));
  }
  async acceptGroupInvitation(conversationId: string): Promise<ServerGroup> {
    this.guard();
    const invitation = this.invitations.find(i => i.conversationId === conversationId);
    if (!invitation) throw new MessagingApiError('There is no waiting invitation to this group for you.', { network: false, status: 400, code: GROUP_INVITATION_NOT_FOUND });
    this.invitations = this.invitations.filter(i => i !== invitation);
    this.answered.push({ conversationId, accepted: true });
    const group: ServerGroup = { id: conversationId, title: invitation.title, createdByAvatarId: invitation.invitedByAvatarId, createdAt: '2026-01-03T00:00:00Z',
      lastActivity: '2026-01-03T00:00:05Z', participantIds: [invitation.invitedByAvatarId, 'me'], pendingParticipantIds: [] };
    this.groupList.push(group);
    return { ...group };
  }
  async declineGroupInvitation(conversationId: string): Promise<boolean> {
    this.guard();
    if (!this.invitations.some(i => i.conversationId === conversationId)) {
      throw new MessagingApiError('There is no waiting invitation to this group for you.', { network: false, status: 400, code: GROUP_INVITATION_NOT_FOUND });
    }
    this.invitations = this.invitations.filter(i => i.conversationId !== conversationId);
    this.answered.push({ conversationId, accepted: false });
    return true;
  }
  async groupMessages(conversationId: string, limit = 50, offset = 0): Promise<ServerMessage[]> {
    this.guard();
    this.groupMessageCalls.push({ conversationId, limit, offset });
    return (this.groupHistory.get(conversationId) ?? []).slice(offset, offset + limit);
  }
  async leaveGroup() { return true; }
}
export const asApi = (f: FakeApi) => f as unknown as MessagingApi;

export class FakeSocket implements SocketLike {
  onopen: any = null; onmessage: any = null; onclose: any = null; onerror: any = null;
  readyState = 0; sentFrames: string[] = [];
  constructor(public url: string) {}
  send(d: string) { this.sentFrames.push(d); }
  close() { this.readyState = 3; }
  open() { this.readyState = 1; this.onopen?.(); }
  push(ev: unknown) { this.onmessage?.({ data: JSON.stringify(ev) }); }
  drop() { this.readyState = 3; this.onclose?.(); }
}

export const tick = () => new Promise<void>(r => setImmediate(r));
export async function settle(n = 6) { for (let i = 0; i < n; i++) await tick(); }

export function makeTimers() {
  const pending: { fn: () => void; ms: number; id: number; alive: boolean }[] = [];
  let id = 0;
  return {
    pending,
    timers: {
      setTimeout: (fn: () => void, ms: number) => { const t = { fn, ms, id: ++id, alive: true }; pending.push(t); return t.id; },
      clearTimeout: (h: number) => { const t = pending.find(p => p.id === h); if (t) t.alive = false; }
    },
    fireNext() { const t = pending.find(p => p.alive); if (t) { t.alive = false; t.fn(); } return t?.ms; }
  };
}
