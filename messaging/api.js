"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.MessagingApi = exports.MessagingApiError = void 0;
exports.pathSegment = pathSegment;
const ids_1 = require("./ids");
class MessagingApiError extends Error {
    constructor(message, opts) {
        super(message);
        this.name = 'MessagingApiError';
        this.network = opts.network;
        this.status = opts.status;
        this.auth = opts.auth === true;
    }
}
exports.MessagingApiError = MessagingApiError;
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
    async call(method, path, body, operationId) {
        const token = await this.options.getToken();
        let response;
        try {
            response = await this.fetchImpl(`${this.base}/api/messaging/${path}`, {
                method,
                headers: {
                    Accept: 'application/json',
                    ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                    ...(operationId ? { 'Idempotency-Key': operationId, 'X-COSMIC-Operation-Id': operationId } : {})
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
            throw new MessagingApiError(envelope?.message || `Request failed (${response.status})`, { network: false, status: response.status });
        }
        return envelope.result;
    }
    /** Idempotent: re-sending the same `id` never creates a duplicate. */
    send(request) { return this.call('POST', 'send', request); }
    sync(since, limit = 100) {
        const q = `limit=${encodeURIComponent(limit)}` + (since ? `&since=${encodeURIComponent(since)}` : '');
        return this.call('GET', `sync?${q}`);
    }
    conversations() { return this.call('GET', 'conversations'); }
    markDelivered(ids) { return this.call('POST', 'mark-messages-delivered', ids); }
    markRead(ids) { return this.call('POST', 'mark-messages-read', ids); }
    realtimeTicket() { return this.call('POST', 'realtime-ticket'); }
    createGroup(title, participantIds, operationId = (0, ids_1.newId)()) {
        return this.call('POST', 'groups', { title, participantIds }, operationId);
    }
    groups() { return this.call('GET', 'groups'); }
    async addGroupMembers(conversationId, avatarIds) { return this.call('POST', `groups/${pathSegment('conversationId', conversationId)}/members`, avatarIds); }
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
    /** The active keys of several avatars at once. The server takes up to 100 ids a call, so longer lists are split. */
    async lookupDeviceKeys(avatarIds) {
        const chunks = [];
        for (let i = 0; i < avatarIds.length; i += 100)
            chunks.push(avatarIds.slice(i, i + 100));
        const found = await Promise.all(chunks.map(ids => this.call('POST', 'device-keys/lookup', ids)));
        return found.flat();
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
