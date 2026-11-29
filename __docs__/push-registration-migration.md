# Firebase installation-ID push registration

The Flutter app uses Firebase Messaging `register()`, `unregister()`, and
`onRegistered` to obtain a Firebase Installation ID (FID). A FID must be sent to
Firebase through the `fid` message field; it is not a legacy FCM registration token.

## API contract

`PUT /api/push-devices` accepts an optional `tokenType`:

```json
{
  "token": "firebase-installation-id",
  "platform": "android",
  "tokenType": "fid"
}
```

The existing `token` field remains the delivery address. Use `platform: "ios"`
for iOS. Older clients can continue omitting `tokenType`; the API defaults it to
`"fcm"`. `DELETE /api/push-devices` still accepts `{ "token": "..." }` and scopes
removal to the authenticated user.

The delivery adapter supports both address types in the same batch and removes
addresses Firebase reports as unregistered. Temporary delivery failures retain
the registration for a later attempt.

## Deployment order

1. Apply `src/migrations/202611280001_push_device_token_type.sql` through the
   normal migration runner (`pnpm migrate:sql`). It adds a non-null `tokenType`
   column and backfills existing rows with `fcm`. Keep `DB_SYNCHRONIZE=false`
   in production.
2. Deploy the API with typed push-target storage and FID delivery support.
3. Release the updated Flutter app. It registers with `tokenType: "fid"` and
   enables the native FID opt-in flags on Android and Apple platforms.

Older apps continue using token delivery during the rollout. Do not release the
new app against the old API: its request validation does not accept `tokenType`.

## Verification

The regression suites cover early and late registration events, registration
failure and timeout cleanup, disabling push during registration, legacy/FID
delivery routing, invalid-address cleanup, batching, and migration backfill.
Android and iOS builds check native configuration. Actual push delivery still
requires an authorized test device and configured Firebase credentials.
