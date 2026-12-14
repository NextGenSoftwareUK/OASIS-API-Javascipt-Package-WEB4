import type { MessagingController } from './controller';
import type { ChatMessage, Conversation } from './types';
export interface MessagingViewOptions {
    theme?: 'light' | 'dark' | 'oasis';
    /** Display name for an avatar id. Defaults to a shortened id. */
    resolveName?: (avatarId: string) => string;
    /** Pre-select a conversation (conversation id, e.g. `direct:<avatarId>` or a group id). */
    initialConversationId?: string;
    /** Show the "new chat / new group" controls. */
    allowNewConversations?: boolean;
    placeholder?: string;
    /**
     * Turns what a person typed in the "new chat" box (username, email, ...) into an avatar id. Throw with a readable
     * message when nobody matches. Without it the box takes an avatar id.
     */
    resolveRecipient?: (input: string) => Promise<string> | string;
    recipientPlaceholder?: string;
    /**
     * Show the "Verify" control in direct chats so two people can compare device-key safety numbers. Defaults to on
     * whenever the controller encrypts content.
     */
    showSafetyNumbers?: boolean;
}
export interface MessagingView {
    destroy(): void;
    select(conversationId: string): void;
    /** Re-renders, e.g. after the host has learnt more display names. */
    refresh(): void;
    /** Opens the safety-number comparison for a direct chat partner. */
    showSafetyNumbers(avatarId: string): Promise<void>;
}
export declare function tick(m: ChatMessage): string;
/** "Waiting for 2 to accept" for a group you created with open invitations; '' when there are none. */
export declare function waitingToAccept(c: Conversation | undefined): string;
/**
 * Mounts a complete chat UI (conversation list, group invitations, thread, composer, offline banner, receipts,
 * typing, groups) into `container`. Plain DOM with no framework: every OASIS UI kit wraps this, and all user text is set via
 * textContent, never innerHTML.
 */
export declare function createMessagingView(container: HTMLElement, controller: MessagingController, options?: MessagingViewOptions): MessagingView;
