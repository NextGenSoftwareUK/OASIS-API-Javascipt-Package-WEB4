import type { MessagingApi } from './api';
import type { PushSubscriptionRecord } from './types';
/** The parts of a service worker registration the helpers use. */
export interface PushRegistrationLike {
    pushManager: {
        getSubscription(): Promise<PushSubscriptionLike | null>;
        subscribe(options: {
            userVisibleOnly: boolean;
            applicationServerKey: BufferSource | string;
        }): Promise<PushSubscriptionLike>;
    };
}
export interface PushSubscriptionLike {
    endpoint: string;
    toJSON(): {
        endpoint?: string;
        keys?: Record<string, string>;
    };
    unsubscribe(): Promise<boolean>;
}
/** base64url `applicationServerKey` to bytes, as `pushManager.subscribe` wants it. */
export declare function vapidKeyToBytes(publicKey: string): Uint8Array<ArrayBuffer>;
/**
 * Subscribes this browser for "new message" pushes and registers it with the server. Call it after sign-in, once the
 * person has granted notification permission. Resolves to null when the server has push switched off. Safe to call
 * on every start: it reuses the browser's existing subscription and refreshes the server's copy.
 */
export declare function enablePush(api: MessagingApi, registration: PushRegistrationLike, options?: {
    deviceId?: string;
}): Promise<PushSubscriptionRecord | null>;
/** Removes this browser's push subscription from the server and the browser (for sign-out). Never throws for "already gone". */
export declare function disablePush(api: MessagingApi, registration: PushRegistrationLike): Promise<void>;
