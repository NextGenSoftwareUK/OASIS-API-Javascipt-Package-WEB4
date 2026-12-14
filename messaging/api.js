"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MessagingApi = exports.MessagingApiError = exports.GROUP_INVITATION_NOT_FOUND = exports.MESSAGE_RATE_LIMITED = void 0;
exports.pathSegment = pathSegment;
/** `errorCode` the server sets when a send or a group invitation is over the avatar's limit (HTTP 429). */
exports.MESSAGE_RATE_LIMITED = 'MESSAGE_RATE_LIMITED';
/** `errorCode` the server sets when there is no waiting invitation to accept or decline. */
exports.GROUP_INVITATION_NOT_FOUND = 'GROUP_INVITATION_NOT_FOUND';
class MessagingApiError extends Error {
    constructor(message, opts) {
        super(message);
        this.name = 'MessagingApiError';
        this.network = opts.network;
        this.status = opts.status;
        this.auth = opts.auth === true;
        this.code = opts.code;
        this.retryAfterMs = opts.retryAfterMs;
    }
    /** HTTP 429: a send or invitation limit was reached. Not a rejection of the content; try again after `retryAfterMs`. */
    get rateLimited() { return this.status === 429 || this.code === exports.MESSAGE_RATE_LIMITED; }
}
exports.MessagingApiError = MessagingApiError;
/** Reads `Retry-After` (seconds or an HTTP date) as milliseconds from now. */
function readRetryAfter(response) {
    const raw = response.headers?.get?.('Retry-After')?.trim();
    if (!raw)
        return undefined;
    if (/^\d+$/.test(raw))
        return Number(raw) * 1000;
    const at = Date.parse(raw);
    return Number.isNaN(at) ? undefined : Math.max(0, at - Date.now());
}
/**
 * Encodes one id for use as a path segment. Refuses empty, "." and ".." (which the URL parser would
 * collapse, moving the request up a route) and any id that contains "/" or "\\" once decoded.
 * The MessagingApi methods that use it are async, so a refused id comes back as a rejected promise.
 */
function pathSegment(name, value) {
    const raw = String(value);
    let decoded = raw;
    for (let i = 0; i < 5; i++) {
        let next;
        try {
            next = decodeURIComponent(decoded);
        }
        catch {
            break;
        }
        if (next === decoded)
            break;
        decoded = next;
    }
    if (raw === '' || decoded === '' || decoded === '.' || decoded === '..' || /[\/\\]/.test(decoded) || /[\/\\]/.test(raw)) {
        throw new MessagingApiError(`Invalid ${name}: it must not be empty, "." or "..", or contain "/" or "\\"`, { network: false });
    }
    return encodeURIComponent(raw);
}
/** Typed client for the hosted `api/messaging` endpoints. */
class MessagingApi {
    constructor(options) {
        this.options = options;
        this.base = options.baseUrl.replace(/\/+$/, '');
        this.fetchImpl = options.fetch ?? ((...a) => globalThis.fetch(...a));
    }
    get origin() { return this.base; }
    async call(method, path, body) {
        const token = await this.options.getToken();
        let response;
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
        }
        catch (e) {
            throw new MessagingApiError(`Network error: ${e.message}`, { network: true });
        }
        // Gateway/availability failures are transient, not a rejection of the request.
        if (response.status === 502 || response.status === 503 || response.status === 504 || response.status === 408) {
            throw new MessagingApiError(`Service unavailable (${response.status})`, { network: true, status: response.status });
        }
        if (response.status === 401 || response.status === 403) {
            throw new MessagingApiError('Your session has expired. Please sign in again.', { network: false, status: response.status, auth: true });
        }
        let envelope = null;
        try {
            envelope = (await response.json());
        }
        catch { /* non-JSON error body */ }
        if (!response.ok || !envelope || envelope.isError) {
            throw new MessagingApiError(envelope?.message || `Request failed (${response.status})`, {
                network: false, status: response.status, code: envelope?.errorCode || undefined, retryAfterMs: readRetryAfter(response)
            });
        }
        return envelope.result;
    }
    /** Idempotent: re-sending the same `id` never creates a duplicate. */
    send(request) { return this.call('POST', 'send', request); }
    sync(since, limit = 100) {
        const q = `limit=${encodeURIComponent(limit)}` + (since ? `&since=${encodeURIComponent(since)}` : '');
        return this.call('GET', `sync?${q}`);
    }
    conversations(limit = 100, offset = 0) {
        return this.call('GET', `conversations?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
    }
    markDelivered(ids) { return this.call('POST', 'mark-messages-delivered', ids); }
    markRead(ids) { return this.call('POST', 'mark-messages-read', ids); }
    realtimeTicket() { return this.call('POST', 'realtime-ticket'); }
    createGroup(title, participantIds) { return this.call('POST', 'groups', { title, participantIds }); }
    groups() { return this.call('GET', 'groups'); }
    async addGroupMembers(conversationId, avatarIds) { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/members`, avatarIds); }
    /** Groups this avatar is invited to and has not answered (newest 200): title and inviter only. */
    groupInvitations() { return this.call('GET', 'groups/invitations'); }
    /** Joins the group. Fails with `GROUP_INVITATION_NOT_FOUND` when there is no waiting invitation. */
    async acceptGroupInvitation(conversationId) { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/accept`); }
    /** Refuses the invitation; the group stays closed to this avatar. Fails with `GROUP_INVITATION_NOT_FOUND` when there is none. */
    async declineGroupInvitation(conversationId) { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/decline`); }
    async leaveGroup(conversationId) { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/leave`); }
    async groupMessages(conversationId, limit = 50, offset = 0) {
        return this.call('GET', `groups/${pathSegment('conversationId', conversationId)}/messages?limit=${encodeURIComponent(limit)}&offset=${encodeURIComponent(offset)}`);
    }
    presence(avatarIds) {
        return this.call('GET', `presence?${avatarIds.map(id => `avatarIds=${encodeURIComponent(id)}`).join('&')}`);
    }
    publishDeviceKey(deviceId, publicKey) {
        return this.call('POST', 'device-keys', { deviceId, publicKey });
    }
    async deviceKeys(avatarId) {
        return this.call('GET', `device-keys/${pathSegment('avatarId', avatarId)}`);
    }
    /** Whether this server sends push, and the VAPID key a browser needs to subscribe (`applicationServerKey`). */
    pushVapidKey() { return this.call('GET', 'push-subscriptions/vapid-public-key'); }
    /** Registers a browser's `PushSubscription` for "new message" pushes while the app is closed. Same endpoint again replaces it. */
    registerPushSubscription(request) {
        return this.call('POST', 'push-subscriptions', request);
    }
    pushSubscriptions() { return this.call('GET', 'push-subscriptions'); }
    async deletePushSubscription(subscriptionId) {
        return this.call('DELETE', `push-subscriptions/${pathSegment('subscriptionId', subscriptionId)}`);
    }
    /** Revokes one of the signed-in avatar's own device keys (a lost or retired device). */
    async revokeDeviceKey(deviceId) {
        return this.call('POST', `device-keys/${pathSegment('deviceId', deviceId)}/revoke`);
    }
}
exports.MessagingApi = MessagingApi;
