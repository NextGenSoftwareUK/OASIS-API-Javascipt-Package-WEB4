import { MessagingApi } from './api';
import { type MessagingStorage } from './storage';
import type { ChatMessage, Conversation, MessagingState } from './types';
/** Minimal WebSocket surface so browsers, Node (ws) and React Native all work. */
export interface SocketLike {
    onopen: ((ev?: any) => void) | null;
    onmessage: ((ev: {
        data: any;
    }) => void) | null;
    onclose: ((ev?: any) => void) | null;
    onerror: ((ev?: any) => void) | null;
    send(data: string): void;
    close(): void;
    readyState: number;
}
export type SocketFactory = (url: string) => SocketLike;
export interface MessagingControllerOptions {
    api: MessagingApi;
    avatarId: string;
    storage?: MessagingStorage;
    /** Defaults to the browser WebSocket. */
    socketFactory?: SocketFactory;
    /** Set false to run without real-time push (polling via `syncNow`). */
    realtime?: boolean;
    reconnectMinMs?: number;
    reconnectMaxMs?: number;
    /**
     * Called when the server says the token expired (JWTs are short-lived). Refresh the session and return true to
     * retry at once; return false (or omit) to keep messages queued and flag `authRequired`.
     */
    onAuthRequired?: () => Promise<boolean | void> | boolean | void;
    /**
     * End-to-end encryption of content. 'off' (default) sends plain text. 'whenAvailable' encrypts when every
     * recipient has published a device key and otherwise sends plain text. 'required' never sends plain text.
     * Received encrypted messages are decrypted whatever this is set to, once this device has a key.
     */
    encryption?: 'off' | 'whenAvailable' | 'required';
    now?: () => number;
    timers?: {
        setTimeout: (fn: () => void, ms: number) => any;
        clearTimeout: (h: any) => void;
    };
}
/**
 * Offline-first messaging engine used by every OASIS UI kit.
 *
 *  - Sends are stored locally first and queued in an outbox; the server accepts them idempotently by id,
 *    so retries after a drop never duplicate.
 *  - `syncNow()` pulls everything after a server cursor; real-time push only makes delivery immediate and
 *    is always backed by that cursor, so nothing is lost across disconnects.
 *  - State is persisted via a pluggable storage and survives reloads.
 */
export declare class MessagingController {
    private readonly api;
    private readonly avatarId;
    private readonly storage;
    private readonly options;
    private readonly listeners;
    private readonly messageIndex;
    private readonly byConversation;
    private conversations;
    private cursor;
    private pendingDelivered;
    private pendingRead;
    private typing;
    private lastTypingSent;
    private connection;
    private lastError;
    private authRequired;
    private socket;
    private reconnectAttempt;
    private reconnectHandle;
    private started;
    /** Set once the stored snapshot has been read; saving before then would overwrite it. */
    private loaded;
    private stopped;
    private flushing;
    private persistChain;
    private cached;
    private identity;
    private invitations;
    /** True once this session has read the invitations from the server, so a stored copy no longer applies. */
    private invitationsFetched;
    private invitationsLoading;
    /** Counts local answers to invitations, so a list fetched before an answer does not bring the answered one back. */
    private invitationAnswers;
    private answeredAt;
    private outboxRetryHandle;
    constructor(options: MessagingControllerOptions);
    private get now();
    private get timers();
    private get storageKey();
    subscribe(listener: (state: MessagingState) => void): () => void;
    getState(): MessagingState;
    private emit;
    /** Loads persisted state, syncs with the server and opens the real-time channel. Safe to call once. */
    start(): Promise<void>;
    stop(): void;
    /** Call when the host learns the network came back (window 'online' event, app foreground). */
    onNetworkRestored(): Promise<void>;
    /**
     * Hooks the browser's online/offline events so queued messages go out the moment connectivity returns.
     * Returns a function that removes the listeners. No-op where there is no event target (SSR, native).
     */
    watchNetwork(target?: {
        addEventListener: Function;
        removeEventListener: Function;
    } | undefined): () => void;
    /** Stores the message locally at once (visible immediately, even offline) and queues it for the server. */
    sendDirect(toAvatarId: string, content: string): Promise<ChatMessage>;
    sendToGroup(conversationId: string, content: string): Promise<ChatMessage>;
    private enqueue;
    /** Re-queues a failed message so the user can retry it. */
    retry(messageId: string): Promise<void>;
    /** Sends queued messages in order. Stops at the first network failure; a rejected message is marked failed. */
    flushOutbox(): Promise<void>;
    private scheduleOutboxRetry;
    /**
     * Pulls everything after the stored cursor, merges it idempotently, refreshes the group invitations, then sends
     * pending outbox and receipts.
     */
    syncNow(): Promise<void>;
    /**
     * Runs an API call; on an expired token asks the host to refresh and retries once.
     * Anything else (including a failed refresh) propagates to the caller.
     */
    private withAuth;
    private mergeServerConversations;
    /**
     * While a group you created has people who have not answered, reads the groups again: that is the only place a
     * decline shows up. A failure keeps the previous lists and sets `lastError`.
     */
    private refreshPendingMembers;
    private mergeServerMessage;
    private get encryptionMode();
    /** True when this controller encrypts content, so device keys (and safety numbers) matter. */
    get encryptionEnabled(): boolean;
    private verifiedKey;
    /**
     * Safety numbers for comparing device keys with another person out of band. One entry per device the other avatar
     * has published. `verified` means this person marked that exact key as checked; `changed` means they had verified
     * this avatar before and this key is not one of the keys they checked (a new device or a swapped key).
     */
    getSafetyNumbers(otherAvatarId: string): Promise<SafetyNumberReport>;
    /** The signed-in avatar's published devices, with fingerprints; `isThisDevice` marks the one running this app. */
    getMyDevices(): Promise<MyDevice[]>;
    /** Revokes another of this avatar's devices; new messages are no longer encrypted for it. */
    revokeDevice(deviceId: string): Promise<void>;
    /** Records the devices in `report` as checked. Call only after the two people compared the numbers. */
    markSafetyNumbersVerified(report: SafetyNumberReport): Promise<void>;
    /** Forgets the checks for this avatar (for example after they reset a device). */
    clearSafetyNumberVerification(otherAvatarId: string): Promise<void>;
    /** This device's key pair: created once, kept with the local history, public half published to WEB4. */
    private deviceIdentity;
    /** The content to put on the wire. Local history keeps the plain text. */
    private seal;
    /**
     * The group's accepted members as the server has them now. People join by accepting an invitation and nothing
     * announces it, so the member list from the last sync can be missing someone who would then get a message
     * sealed without their key.
     */
    private currentGroupMembers;
    private unseal;
    /** Marks everything unread in the conversation as read (locally now, on the server when reachable). */
    markConversationRead(conversationId: string): Promise<void>;
    private flushReceipts;
    /**
     * Creates a group. You are its only member at first: everyone in `participantIds` is invited, and the returned
     * conversation lists them in `pendingParticipantIds` until each accepts (only then do they receive the group).
     * Can be refused with HTTP 429 (`MESSAGE_RATE_LIMITED`) when the daily invitation limit is reached.
     */
    createGroup(title: string, participantIds: string[]): Promise<Conversation>;
    /** Invites more people to a group you created. They are in `pendingParticipantIds` until they accept. */
    addGroupMembers(conversationId: string, avatarIds: string[]): Promise<Conversation>;
    /**
     * Reads the group invitations waiting for this avatar. There is no push event for a new invitation, so this runs on
     * start and on every sync (including after a reconnect); call it too when the person opens the conversation list.
     * A failure keeps the previous list and sets `lastError`; it never empties the list.
     */
    refreshInvitations(): Promise<void>;
    private loadInvitations;
    /**
     * Accepts a group invitation: you become a member, the group joins the conversation list with the messages sent to
     * it so far, and the invitation is removed. Rejects (and sets `lastError`) when the server refuses; an invitation
     * the server no longer has (`GROUP_INVITATION_NOT_FOUND`) is removed from the list too.
     */
    acceptInvitation(conversationId: string): Promise<Conversation>;
    /** Declines a group invitation and removes it. Rejects (and sets `lastError`) like `acceptInvitation`. */
    declineInvitation(conversationId: string): Promise<void>;
    private invitationAnswerFailed;
    private removeInvitation;
    /** Messages sent before this avatar joined are not in its sync feed: read them from the group's history. */
    private loadGroupHistory;
    private storeGroup;
    leaveGroup(conversationId: string): Promise<void>;
    /** Throttled. Direct: pass the other avatar; group: pass the conversation id. */
    sendTyping(target: {
        toAvatarId?: string;
        conversationId?: string;
    }): void;
    private connectRealtime;
    private scheduleReconnect;
    private onRealtime;
    /** Typing events carry the server's direct conversation id; map it to the local `direct:<avatar>` key. */
    private findConversationForServerId;
    private directKey;
    private setConnection;
    /** Inserts or merges. Content is immutable once stored; state only advances. */
    private upsert;
    private advance;
    private refreshConversation;
    private load;
    private persist;
}
export interface DeviceSafetyNumber {
    deviceId: string;
    /** That device's 30-digit fingerprint. */
    fingerprint: string;
    /** The 60-digit number both people see for this pair of devices. */
    safetyNumber: string;
    verified: boolean;
    changed: boolean;
}
export interface SafetyNumberReport {
    avatarId: string;
    myDeviceId: string;
    myFingerprint: string;
    devices: DeviceSafetyNumber[];
}
export interface MyDevice {
    deviceId: string;
    fingerprint: string;
    createdDate?: string;
    isThisDevice: boolean;
}
