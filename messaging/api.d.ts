import type { PushSubscriptionRecord, PushSubscriptionRequest, PushVapidKey, ServerConversation, ServerGroup, ServerMessage, SendRequest, SyncPage } from './types';
export declare class MessagingApiError extends Error {
    /** True when the request never reached the server (offline, DNS, timeout). Retry later. */
    readonly network: boolean;
    readonly status?: number;
    /** 401/403: the token is missing or expired. Not a rejection of the request; refresh the session and retry. */
    readonly auth: boolean;
    constructor(message: string, opts: {
        network: boolean;
        status?: number;
        auth?: boolean;
    });
}
/**
 * Encodes one id for use as a path segment. Refuses empty, "." and ".." (which the URL parser would
 * collapse, moving the request up a route) and any id that contains "/" or "\\" once decoded.
 * The MessagingApi methods that use it are async, so a refused id comes back as a rejected promise.
 */
export declare function pathSegment(name: string, value: string): string;
export interface MessagingApiOptions {
    /** e.g. https://api.oasisweb4.com (no trailing slash needed). */
    baseUrl: string;
    /** Returns the avatar's JWT. Called per request so refreshed tokens are picked up. */
    getToken: () => string | null | Promise<string | null>;
    fetch?: typeof fetch;
}
/** Typed client for the hosted `api/messaging` endpoints. */
export declare class MessagingApi {
    private readonly options;
    private readonly base;
    private readonly fetchImpl;
    constructor(options: MessagingApiOptions);
    get origin(): string;
    private call;
    /** Idempotent: re-sending the same `id` never creates a duplicate. */
    send(request: SendRequest): Promise<ServerMessage>;
    sync(since: string | null | undefined, limit?: number): Promise<SyncPage>;
    conversations(): Promise<ServerConversation[]>;
    markDelivered(ids: string[]): Promise<boolean>;
    markRead(ids: string[]): Promise<boolean>;
    realtimeTicket(): Promise<string>;
    createGroup(title: string, participantIds: string[], operationId?: string): Promise<ServerGroup>;
    groups(): Promise<ServerGroup[]>;
    addGroupMembers(conversationId: string, avatarIds: string[]): Promise<ServerGroup>;
    leaveGroup(conversationId: string): Promise<boolean>;
    groupMessages(conversationId: string, limit?: number, offset?: number): Promise<ServerMessage[]>;
    presence(avatarIds: string[]): Promise<Record<string, boolean>>;
    publishDeviceKey(deviceId: string, publicKey: string): Promise<unknown>;
    deviceKeys(avatarId: string): Promise<{
        deviceId: string;
        publicKey: string;
        createdDate?: string;
    }[]>;
    /** The active keys of several avatars at once. The server takes up to 100 ids a call, so longer lists are split. */
    lookupDeviceKeys(avatarIds: string[]): Promise<{
        avatarId: string;
        deviceId: string;
        publicKey: string;
    }[]>;
    /** Whether this server sends push, and the VAPID key a browser needs to subscribe (`applicationServerKey`). */
    pushVapidKey(): Promise<PushVapidKey>;
    /** Registers a browser's `PushSubscription` for "new message" pushes while the app is closed. Same endpoint again replaces it. */
    registerPushSubscription(request: PushSubscriptionRequest): Promise<PushSubscriptionRecord>;
    pushSubscriptions(): Promise<PushSubscriptionRecord[]>;
    deletePushSubscription(subscriptionId: string): Promise<boolean>;
    /** Revokes one of the signed-in avatar's own device keys (a lost or retired device). */
    revokeDeviceKey(deviceId: string): Promise<boolean>;
}
