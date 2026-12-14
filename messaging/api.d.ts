import type { PushSubscriptionRecord, PushSubscriptionRequest, PushVapidKey, GroupInvitation, ServerConversation, ServerGroup, ServerMessage, SendRequest, SyncPage } from './types';
/** `errorCode` the server sets when a send or a group invitation is over the avatar's limit (HTTP 429). */
export declare const MESSAGE_RATE_LIMITED = "MESSAGE_RATE_LIMITED";
/** `errorCode` the server sets when there is no waiting invitation to accept or decline. */
export declare const GROUP_INVITATION_NOT_FOUND = "GROUP_INVITATION_NOT_FOUND";
export declare class MessagingApiError extends Error {
    /** True when the request never reached the server (offline, DNS, timeout). Retry later. */
    readonly network: boolean;
    readonly status?: number;
    /** 401/403: the token is missing or expired. Not a rejection of the request; refresh the session and retry. */
    readonly auth: boolean;
    /** The server's `errorCode`, when it sent one (for example `MESSAGE_RATE_LIMITED` or `GROUP_INVITATION_NOT_FOUND`). */
    readonly code?: string;
    /** From the `Retry-After` header: how long the server asked the client to wait, in milliseconds. */
    readonly retryAfterMs?: number;
    constructor(message: string, opts: {
        network: boolean;
        status?: number;
        auth?: boolean;
        code?: string;
        retryAfterMs?: number;
    });
    /** HTTP 429: a send or invitation limit was reached. Not a rejection of the content; try again after `retryAfterMs`. */
    get rateLimited(): boolean;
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
    conversations(limit?: number, offset?: number): Promise<ServerConversation[]>;
    markDelivered(ids: string[]): Promise<boolean>;
    markRead(ids: string[]): Promise<boolean>;
    realtimeTicket(): Promise<string>;
    createGroup(title: string, participantIds: string[]): Promise<ServerGroup>;
    groups(): Promise<ServerGroup[]>;
    addGroupMembers(conversationId: string, avatarIds: string[]): Promise<ServerGroup>;
    /** Groups this avatar is invited to and has not answered (newest 200): title and inviter only. */
    groupInvitations(): Promise<GroupInvitation[]>;
    /** Joins the group. Fails with `GROUP_INVITATION_NOT_FOUND` when there is no waiting invitation. */
    acceptGroupInvitation(conversationId: string): Promise<ServerGroup>;
    /** Refuses the invitation; the group stays closed to this avatar. Fails with `GROUP_INVITATION_NOT_FOUND` when there is none. */
    declineGroupInvitation(conversationId: string): Promise<boolean>;
    leaveGroup(conversationId: string): Promise<boolean>;
    groupMessages(conversationId: string, limit?: number, offset?: number): Promise<ServerMessage[]>;
    presence(avatarIds: string[]): Promise<Record<string, boolean>>;
    publishDeviceKey(deviceId: string, publicKey: string): Promise<unknown>;
    deviceKeys(avatarId: string): Promise<{
        deviceId: string;
        publicKey: string;
        createdDate?: string;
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
