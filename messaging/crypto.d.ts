/**
 * End-to-end encryption of message content.
 *
 * Wire form (also implemented by the .NET Edge runtime; keep the two in step):
 *   "oasis-e2e:v1:" + base64(JSON { s: senderDeviceId, e: ephemeral public key (SPKI), iv, ct, k: [{ d, iv, k }] })
 * A random AES-256-GCM key encrypts the content. For every recipient device that key is wrapped with
 * AES-256-GCM under SHA-256(ECDH-P256 shared secret || "oasis-e2e:v1:" + deviceId). Content is bound to
 * "oasis-e2e:v1|messageId|fromAvatarId", so a ciphertext cannot be replayed as another message or sender.
 */
export declare const E2E_PREFIX = "oasis-e2e:v1:";
export interface DevicePublicKey {
    deviceId: string;
    publicKey: string;
}
export interface DeviceIdentity {
    deviceId: string;
    publicKey: string;
    privateKey: JsonWebKey;
}
export interface MessageContext {
    messageId: string;
    fromAvatarId: string;
}
export declare function generateDeviceIdentity(deviceId: string): Promise<DeviceIdentity>;
export declare const isEncrypted: (content: string) => boolean;
export declare function encryptContent(plain: string, context: MessageContext, senderDeviceId: string, recipients: DevicePublicKey[]): Promise<string>;
/** Throws when this device is not a recipient or the envelope was altered. */
export declare function decryptContent(content: string, context: MessageContext, identity: DeviceIdentity): Promise<string>;
