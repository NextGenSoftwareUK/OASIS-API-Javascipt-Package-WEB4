# Messaging — `oasis.messaging`

Source controller: [`MessagingController.cs`](https://github.com/NextGenSoftwareUK/OASIS/blob/Development/ONODE/NextGenSoftware.OASIS.API.ONODE.WebAPI/Controllers/MessagingController.cs)
Route prefix: `api/messaging`
28 operation(s).

All methods are generated 1:1 from the controller's real `[Http*]` routes (see
[Conventions](../README.md#calling-any-endpoint)). They take a single args
object: any key matching a `{token}` in the route is substituted into the
URL. GET sends remaining fields as query parameters; other methods send a JSON body.
For a declared body parameter, that named argument becomes the JSON body value and
other fields become query parameters. See [body binding](../body-binding.md).

## Explicit JSON body parameters

- addGroupMembers: args.avatarIds is the JSON body value; other non-route fields are query parameters.
- markMessagesAsRead: args.messageIds is the JSON body value; other non-route fields are query parameters.
- markMessagesDelivered: args.messageIds is the JSON body value; other non-route fields are query parameters.
- markNotificationsAsRead: args.notificationIds is the JSON body value; other non-route fields are query parameters.
- sendMessageToAvatar: args.content is the JSON body value; other non-route fields are query parameters.

## Group invitations and send limits

A group is joined by consent. `createGroup({ title, participantIds })` makes the caller the group's only member and
invites everyone else: the result lists accepted members in `participantIds` and, for the creator only, the invited
people in `pendingParticipantIds`. `addGroupMembers({ conversationId, avatarIds })` invites in the same way.
An invited avatar sees nothing of the group (no listing, no messages, no real-time events) until it accepts.

- `groupInvitations()` returns the waiting invitations (newest 200), each `{ conversationId, title, invitedByAvatarId }`.
- `acceptGroupInvitation({ conversationId })` makes the caller a member and returns the group;
  `declineGroupInvitation({ conversationId })` refuses it. With no waiting invitation both fail with
  `errorCode` `GROUP_INVITATION_NOT_FOUND`.
- No real-time event announces an invitation: read them on start, after a reconnect and when the person opens the
  conversation list.
- A send, `createGroup` or `addGroupMembers` past the avatar's limit is refused with HTTP 429, `errorCode`
  `MESSAGE_RATE_LIMITED` and a `Retry-After` header (seconds).
- `conversations({ limit, offset })` pages the conversation list (`limit` up to 200, default 100).

The messaging engine in `@oasisomniverse/web4-api/messaging` handles all of this: `MessagingController` keeps
`state.invitations` current (on start, on every sync and with `refreshInvitations()`), `acceptInvitation(id)` joins
the group with the messages sent to it so far, `declineInvitation(id)` refuses it, a group you created keeps
`pendingParticipantIds` until each person answers, and a rate-limited send stays queued and goes out after
`Retry-After`. `createMessagingView` shows an Invitations section (Accept, Decline) above the conversation list and
"Waiting for N to accept" on groups you created.

## Methods

| Method | HTTP | Route | Route params |
| --- | --- | --- | --- |
| `acceptGroupInvitation` | POST | `api/messaging/groups/{conversationId}/accept` | `conversationId` |
| `addGroupMembers` | POST | `api/messaging/groups/{conversationId}/members` | `conversationId` |
| `conversations` | GET | `api/messaging/conversations` | – |
| `createGroup` | POST | `api/messaging/groups` | – |
| `declineGroupInvitation` | POST | `api/messaging/groups/{conversationId}/decline` | `conversationId` |
| `deletePushSubscription` | DELETE | `api/messaging/push-subscriptions/{subscriptionId}` | `subscriptionId` |
| `getConversation` | GET | `api/messaging/conversation/{otherAvatarId}` | `otherAvatarId` |
| `getCurrentAvatarMessageSummary` | GET | `api/messaging/current-avatar/summary` | – |
| `getDeviceKeys` | GET | `api/messaging/device-keys/{avatarId}` | `avatarId` |
| `getMessages` | GET | `api/messaging/messages` | – |
| `getNotifications` | GET | `api/messaging/notifications` | – |
| `getPushSubscriptions` | GET | `api/messaging/push-subscriptions` | – |
| `getPushVapidPublicKey` | GET | `api/messaging/push-subscriptions/vapid-public-key` | – |
| `groupInvitations` | GET | `api/messaging/groups/invitations` | – |
| `groupMessages` | GET | `api/messaging/groups/{conversationId}/messages` | `conversationId` |
| `groups` | GET | `api/messaging/groups` | – |
| `leaveGroup` | POST | `api/messaging/groups/{conversationId}/leave` | `conversationId` |
| `markMessagesAsRead` | POST | `api/messaging/mark-messages-read` | – |
| `markMessagesDelivered` | POST | `api/messaging/mark-messages-delivered` | – |
| `markNotificationsAsRead` | POST | `api/messaging/mark-notifications-read` | – |
| `presence` | GET | `api/messaging/presence` | – |
| `publishDeviceKey` | POST | `api/messaging/device-keys` | – |
| `realtimeTicket` | POST | `api/messaging/realtime-ticket` | – |
| `registerPushSubscription` | POST | `api/messaging/push-subscriptions` | – |
| `revokeDeviceKey` | POST | `api/messaging/device-keys/{deviceId}/revoke` | `deviceId` |
| `send` | POST | `api/messaging/send` | – |
| `sendMessageToAvatar` | POST | `api/messaging/send-message-to-avatar/{toAvatarId}` | `toAvatarId` |
| `sync` | GET | `api/messaging/sync` | – |

## Example

```js
const oasis = new OASISClient({ baseUrl: '...' });
oasis.setToken(jwtToken); // or: await oasis.auth.login({ username, password })

const { isError, message, result } = await oasis.messaging.acceptGroupInvitation({
    conversationId: '<conversationId>',
    /* ...other fields per the request body */
  });
if (isError) throw new Error(message);
console.log(result);
```
