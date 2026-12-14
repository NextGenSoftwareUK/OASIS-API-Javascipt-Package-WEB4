import type { PushSubscriptionRecord, PushSubscriptionRequest, PushVapidKey, GroupInvitation, ServerConversation, ServerGroup, ServerMessage, SendRequest, SyncPage } from './types';

/** `errorCode` the server sets when a send or a group invitation is over the avatar's limit (HTTP 429). */
export const MESSAGE_RATE_LIMITED = 'MESSAGE_RATE_LIMITED';
/** `errorCode` the server sets when there is no waiting invitation to accept or decline. */
export const GROUP_INVITATION_NOT_FOUND = 'GROUP_INVITATION_NOT_FOUND';

export class MessagingApiError extends Error {
  /** True when the request never reached the server (offline, DNS, timeout). Retry later. */
  readonly network: boolean;
  readonly status?: number;
  /** 401/403: the token is missing or expired. Not a rejection of the request; refresh the session and retry. */
  readonly auth: boolean;
  /** The server's `errorCode`, when it sent one (for example `MESSAGE_RATE_LIMITED` or `GROUP_INVITATION_NOT_FOUND`). */
  readonly code?: string;
  /** From the `Retry-After` header: how long the server asked the client to wait, in milliseconds. */
  readonly retryAfterMs?: number;
  constructor(message: string, opts: { network: boolean; status?: number; auth?: boolean; code?: string; retryAfterMs?: number }) {
    super(message);
    this.name = 'MessagingApiError';
    this.network = opts.network;
    this.status = opts.status;
    this.auth = opts.auth === true;
    this.code = opts.code;
    this.retryAfterMs = opts.retryAfterMs;
  }

  /** HTTP 429: a send or invitation limit was reached. Not a rejection of the content; try again after `retryAfterMs`. */
  get rateLimited(): boolean { return this.status === 429 || this.code === MESSAGE_RATE_LIMITED; }
}

/** Reads `Retry-After` (seconds or an HTTP date) as milliseconds from now. */
function readRetryAfter(response: Response): number | undefined {
  const raw = response.headers?.get?.('Retry-After')?.trim();
  if (!raw) return undefined;
  if (/^\d+$/.test(raw)) return Number(raw) * 1000;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}

/**
 * Encodes one id for use as a path segment. Refuses empty, "." and ".." (which the URL parser would
 * collapse, moving the request up a route) and any id that contains "/" or "\\" once decoded.
 * The MessagingApi methods that use it are async, so a refused id comes back as a rejected promise.
 */
export function pathSegment(name: string, value: string): string {
  const raw = String(value);
  let decoded = raw;
  for (let i = 0; i < 5; i++) {
    let next: string;
    try { next = decodeURIComponent(decoded); } catch { break; }
    if (next === decoded) break;
    decoded = next;
  }
  if (raw === '' || decoded === '' || decoded === '.' || decoded === '..' || /[\/\\]/.test(decoded) || /[\/\\]/.test(raw)) {
    throw new MessagingApiError(`Invalid ${name}: it must not be empty, "." or "..", or contain "/" or "\\"`, { network: false });
  }
  return encodeURIComponent(raw);
}

export interface MessagingApiOptions {
  /** e.g. https://api.oasisweb4.com (no trailing slash needed). */
  baseUrl: string;
  /** Returns the avatar's JWT. Called per request so refreshed tokens are picked up. */
  getToken: () => string | null | Promise<string | null>;
  fetch?: typeof fetch;
}

interface OASISResultEnvelope<T> { result: T; isError?: boolean; message?: string; errorCode?: string }

/** Typed client for the hosted `api/messaging` endpoints. */
export class MessagingApi {
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly options: MessagingApiOptions) {
    this.base = options.baseUrl.replace(/\/+$/, '');
    this.fetchImpl = options.fetch ?? ((...a) => (globalThis as any).fetch(...a));
  }

  get origin(): string { return this.base; }

  private async call<T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
    const token = await this.options.getToken();
    let response: Response;
    try {
      response = await this.fetchImpl(`${this.base}/api/messaging/${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: body !== undefined ? JSON.stringify(body) : undefined
      });
    } catch (e) {
      throw new MessagingApiError(`Network error: ${(e as Error).message}`, { network: true });
    }
    // Gateway/availability failures are transient, not a rejection of the request.
    if (response.status === 502 || response.status === 503 || response.status === 504 || response.status === 408) {
      throw new MessagingApiError(`Service unavailable (${response.status})`, { network: true, status: response.status });
    }
    if (response.status === 401 || response.status === 403) {
      throw new MessagingApiError('Your session has expired. Please sign in again.', { network: false, status: response.status, auth: true });
    }
    let envelope: OASISResultEnvelope<T> | null = null;
    try { envelope = (await response.json()) as OASISResultEnvelope<T>; } catch { /* non-JSON error body */ }
    if (!response.ok || !envelope || envelope.isError) {
      throw new MessagingApiError(envelope?.message || `Request failed (${response.status})`, {
        network: false, status: response.status, code: envelope?.errorCode || undefined, retryAfterMs: readRetryAfter(response)
      });
    }
    return envelope.result;
  }

  /** Idempotent: re-sending the same `id` never creates a duplicate. */
  send(request: SendRequest): Promise<ServerMessage> { return this.call('POST', 'send', request); }

  sync(since: string | null | undefined, limit = 100): Promise<SyncPage> {
    const q = `limit=${encodeURIComponent(limit)}` + (since ? `&since=${encodeURIComponent(since)}` : '');
    return this.call('GET', `sync?${q}`);
  }

  conversations(limit = 100, offset = 0): Promise<ServerConversation[]> {
    return this.call('GET', `conversations?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
  }
  markDelivered(ids: string[]): Promise<boolean> { return this.call('POST', 'mark-messages-delivered', ids); }
  markRead(ids: string[]): Promise<boolean> { return this.call('POST', 'mark-messages-read', ids); }
  realtimeTicket(): Promise<string> { return this.call('POST', 'realtime-ticket'); }
  createGroup(title: string, participantIds: string[]): Promise<ServerGroup> { return this.call('POST', 'groups', { title, participantIds }); }
  groups(): Promise<ServerGroup[]> { return this.call('GET', 'groups'); }
  async addGroupMembers(conversationId: string, avatarIds: string[]): Promise<ServerGroup> { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/members`, avatarIds); }
  /** Groups this avatar is invited to and has not answered (newest 200): title and inviter only. */
  groupInvitations(): Promise<GroupInvitation[]> { return this.call('GET', 'groups/invitations'); }
  /** Joins the group. Fails with `GROUP_INVITATION_NOT_FOUND` when there is no waiting invitation. */
  async acceptGroupInvitation(conversationId: string): Promise<ServerGroup> { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/accept`); }
  /** Refuses the invitation; the group stays closed to this avatar. Fails with `GROUP_INVITATION_NOT_FOUND` when there is none. */
  async declineGroupInvitation(conversationId: string): Promise<boolean> { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/decline`); }
  async leaveGroup(conversationId: string): Promise<boolean> { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/leave`); }
  async groupMessages(conversationId: string, limit = 50, offset = 0): Promise<ServerMessage[]> {
    return this.call('GET', `groups/${pathSegment('conversationId', conversationId)}/messages?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
  }
  presence(avatarIds: string[]): Promise<Record<string, boolean>> {
    return this.call('GET', `presence?${avatarIds.map(id => `avatarIds=${encodeURIComponent(id)}`).join('&')}`);
  }

  publishDeviceKey(deviceId: string, publicKey: string): Promise<unknown> {
    return this.call('POST', 'device-keys', { deviceId, publicKey });
  }

  async deviceKeys(avatarId: string): Promise<{ deviceId: string; publicKey: string; createdDate?: string }[]> {
    return this.call('GET', `device-keys/${pathSegment('avatarId', avatarId)}`);
  }

  /** Whether this server sends push, and the VAPID key a browser needs to subscribe (`applicationServerKey`). */
  pushVapidKey(): Promise<PushVapidKey> { return this.call('GET', 'push-subscriptions/vapid-public-key'); }

  /** Registers a browser's `PushSubscription` for "new message" pushes while the app is closed. Same endpoint again replaces it. */
  registerPushSubscription(request: PushSubscriptionRequest): Promise<PushSubscriptionRecord> {
    return this.call('POST', 'push-subscriptions', request);
  }

  pushSubscriptions(): Promise<PushSubscriptionRecord[]> { return this.call('GET', 'push-subscriptions'); }

  async deletePushSubscription(subscriptionId: string): Promise<boolean> {
    return this.call('DELETE', `push-subscriptions/${pathSegment('subscriptionId', subscriptionId)}`);
  }

  /** Revokes one of the signed-in avatar's own device keys (a lost or retired device). */
  async revokeDeviceKey(deviceId: string): Promise<boolean> {
    return this.call('POST', `device-keys/${pathSegment('deviceId', deviceId)}/revoke`);
  }

}
