/** Where a message is in its life on this device. Only ever advances (except `failed`). */
export type MessageState = 'sending' | 'queued' | 'sent' | 'delivered' | 'read' | 'received' | 'failed';
export interface ChatMessage {
    id: string;
    conversationId: string;
    fromAvatarId: string;
    /** Direct messages only. */
    toAvatarId?: string;
    content: string;
    /** When the sender composed it (ISO). Offline sends keep this even if received much later. */
    createdAt: string;
    /** When the server received it (ISO), once known. */
    serverReceivedAt?: string;
    state: MessageState;
    isOwn: boolean;
    /** Group messages: avatars that have read it. */
    readBy?: string[];
}
export interface Conversation {
    id: string;
    isGroup: boolean;
    title?: string;
    otherAvatarId?: string;
    /** Group members who have accepted. */
    participantIds?: string[];
    /**
     * Groups you created: the people you invited who have not accepted yet. They join (and start receiving the group)
     * when they accept. Empty for everyone else, and for groups with no open invitations.
     */
    pendingParticipantIds?: string[];
    lastMessage?: ChatMessage;
    unreadCount: number;
    lastActivity: string;
}
export type ConnectionStatus = 'offline' | 'connecting' | 'online';
export interface MessagingState {
    connection: ConnectionStatus;
    conversations: Conversation[];
    /** Messages per conversation id, oldest first. */
    messages: Record<string, ChatMessage[]>;
    /** conversationId -> avatar ids currently typing. */
    typing: Record<string, string[]>;
    /** Messages not yet accepted by the server (sending or queued). */
    pendingCount: number;
    /**
     * Groups this avatar has been invited to and has not answered. Accept or decline with the controller's
     * `acceptInvitation` / `declineInvitation`. Refreshed on start, on every sync and by `refreshInvitations()`.
     */
    invitations: GroupInvitation[];
    /** The session expired and could not be refreshed: the host must sign the avatar in again. Queued messages are kept. */
    authRequired: boolean;
    lastError?: string;
}
/** Wire shapes returned by the hosted `api/messaging` endpoints (camelCase). */
export interface ServerMessage {
    id: string;
    conversationId?: string;
    fromAvatarId: string;
    toAvatarId?: string;
    content: string;
    messageType?: number | string;
    timestamp?: string;
    clientTimestamp?: string | null;
    receivedAt?: string;
    deliveryState?: number | string;
    isRead?: boolean;
    readBy?: string[];
}
export interface ServerConversation {
    conversationId: string;
    otherAvatarId?: string;
    lastMessage?: ServerMessage;
    unreadCount: number;
    lastActivity: string;
    isGroup?: boolean;
    title?: string;
    participantIds?: string[];
}
export interface ServerGroup {
    id: string;
    title: string;
    createdByAvatarId: string;
    createdAt: string;
    /** Accepted members only. A person you invite is listed in pendingParticipantIds until they accept. */
    participantIds: string[];
    /** Invited and not yet answered. Only the group creator sees this list. */
    pendingParticipantIds?: string[];
    /** When the group's newest message arrived (its creation time until the first message). */
    lastActivity?: string;
}
/** A group you have been invited to and have not answered. */
export interface GroupInvitation {
    conversationId: string;
    title: string;
    invitedByAvatarId: string;
}
export interface SyncPage {
    messages: ServerMessage[];
    nextCursor?: string | null;
    hasMore: boolean;
}
export interface SendRequest {
    id: string;
    toAvatarId?: string;
    conversationId?: string;
    content: string;
    clientTimestamp?: string;
}
/** Push events from `/ws/messaging`. */
export type RealtimeEvent = {
    type: 'message';
    message: ServerMessage;
} | {
    type: 'receipt';
    messageId: string;
    conversationId: string;
    state: string;
    byAvatarId: string;
} | {
    type: 'typing';
    fromAvatarId: string;
    conversationId: string;
};
/** What `GET api/messaging/push-subscriptions/vapid-public-key` returns. */
export interface PushVapidKey {
    enabled: boolean;
    publicKey?: string | null;
}
/** A browser `PushSubscription` in the shape the server stores. `p256dh` and `auth` are base64url. */
export interface PushSubscriptionRequest {
    endpoint: string;
    p256dh: string;
    auth: string;
    deviceId?: string;
    platform?: 'webpush';
}
export interface PushSubscriptionRecord extends PushSubscriptionRequest {
    id: string;
    avatarId: string;
    createdAt: string;
}
