"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.vapidKeyToBytes = vapidKeyToBytes;
exports.enablePush = enablePush;
exports.disablePush = disablePush;
/** base64url `applicationServerKey` to bytes, as `pushManager.subscribe` wants it. */
function vapidKeyToBytes(publicKey) {
    const b64 = publicKey.replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
    const bytes = new Uint8Array(new ArrayBuffer(raw.length));
    for (let i = 0; i < raw.length; i++)
        bytes[i] = raw.charCodeAt(i);
    return bytes;
}
/**
 * Subscribes this browser for "new message" pushes and registers it with the server. Call it after sign-in, once the
 * person has granted notification permission. Resolves to null when the server has push switched off. Safe to call
 * on every start: it reuses the browser's existing subscription and refreshes the server's copy.
 */
async function enablePush(api, registration, options = {}) {
    const vapid = await api.pushVapidKey();
    if (!vapid.enabled || !vapid.publicKey)
        return null;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription)
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: vapidKeyToBytes(vapid.publicKey) });
    const json = subscription.toJSON();
    if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth)
        throw new Error('The browser returned an incomplete push subscription.');
    return api.registerPushSubscription({ endpoint: json.endpoint, p256dh: json.keys.p256dh, auth: json.keys.auth, deviceId: options.deviceId, platform: 'webpush' });
}
/** Removes this browser's push subscription from the server and the browser (for sign-out). Never throws for "already gone". */
async function disablePush(api, registration) {
    const subscription = await registration.pushManager.getSubscription();
    if (!subscription)
        return;
    const mine = (await api.pushSubscriptions()).find(s => s.endpoint === subscription.endpoint);
    if (mine)
        await api.deletePushSubscription(mine.id);
    await subscription.unsubscribe();
}
