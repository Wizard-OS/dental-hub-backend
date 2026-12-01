# Create a clinic and a doctor

Verified against the repository implementation on November 28, 2026. This guide describes the API workflow; the feature backlog describes intended product scope separately.

A clinic is the tenant. A doctor is a user account linked to that clinic through a `ClinicMembership` with role `odontologist` (or `specialist`). Registering an account does not create a clinic or assign a clinical role.

The Flutter app now guides accounts without clinic access through creation or waiting for an administrator. See the [implemented screen reference](../../dental_hub_documentation/design/clinic-setup.md) for copy, navigation, screenshots, and recovery behavior (November 29, 2026).

## Before starting

- Start the API using the [backend setup instructions](../README.md#configuración-rápida).
- The examples use `http://localhost:3000/api`. Replace the host for your environment; keep the `/api` prefix.
- Use JSON request bodies. Protected requests require `Authorization: Bearer <token>`.
- Swagger is available at `http://localhost:3000/api/docs` when enabled.
- Replace every `<...>` placeholder with the corresponding response value. Tokens and IDs below belong to different accounts; keep the owner and doctor values separate.

## 1. Register the clinic owner

If the owner already has an account, use `POST /api/auth/login` with `email` and `password` instead.

```bash
curl --request POST 'http://localhost:3000/api/auth/register' \
  --header 'Content-Type: application/json' \
  --data '{
    "email": "owner@example.com",
    "password": "example owner passphrase 2026",
    "firstName": "Ana",
    "lastName": "Perez"
  }'
```

Use your own password; the example is illustrative. Passwords require at least 15 characters and at most 72 UTF-8 bytes. `email`, `password`, `firstName`, and `lastName` are required; `profilePhotoUrl` is optional. Do not send `role`, `roles`, or professional profile fields in registration: unsupported fields are rejected.

Successful registration returns `201` with the user fields, `id`, `memberships`, and `token` at the top level. Save the owner's `token` as `<owner-token>`.

## 2. Create the clinic

```bash
curl --request POST 'http://localhost:3000/api/clinics' \
  --header 'Authorization: Bearer <owner-token>' \
  --header 'Content-Type: application/json' \
  --data '{
    "name": "Clinica Dental Centro",
    "phone": "+59824000000",
    "email": "clinic@example.com",
    "address": "Av. 18 de Julio 1234",
    "countryCode": "UY",
    "timezone": "America/Montevideo"
  }'
```

Only `name` is required (2–120 characters). Optional fields are `phone`, `email`, `address`, `logoUrl`, `timezone`, `countryCode`, `currency`, and `workingHoursJson`. `countryCode` must contain two letters and resolve through the country metadata service; when supplied, it fills country and calling-code metadata and the default currency. An explicit `currency` overrides that default. Set `timezone` explicitly for the clinic's location.

When supplied on creation or update, `timezone` must be an IANA time-zone identifier supported by the API runtime, such as `America/Montevideo` or `Europe/Madrid`. Raw offsets such as `UTC-03:00` or `+03:00` and unknown identifiers return `400`. Use `GET /api/common/countries` for country names and default currencies; its country offsets are not IANA identifiers.

This request requires authentication but no `x-clinic-id`: the clinic does not exist yet. The API creates the clinic and an active `owner` membership for the authenticated user in one transaction. It returns `201` with the clinic object; save its `id` as `<clinic-id>`.

To retrieve the owner's membership ID and role:

```bash
curl 'http://localhost:3000/api/clinics' \
  --header 'Authorization: Bearer <owner-token>'
```

The response lists only active clinics where the caller has an active membership. Each item includes `id` (clinic ID), `membershipId`, `membershipRole`, and `permissionsJson`.

## 3. Register the doctor account

The doctor registers their own account using the same registration endpoint:

```bash
curl --request POST 'http://localhost:3000/api/auth/register' \
  --header 'Content-Type: application/json' \
  --data '{
    "email": "doctor@example.com",
    "password": "example doctor passphrase 2026",
    "firstName": "Lucia",
    "lastName": "Gomez"
  }'
```

Save the returned `id` as `<doctor-user-id>` and `token` as `<doctor-token>`. For an existing account, skip registration: the doctor can sign in and obtain their user `id` from `GET /api/auth/profile` with their own token. Share the user ID with the clinic administrator; the doctor keeps their credentials private.

## 4. Add the doctor to the clinic

The owner or an administrator makes this request using their own token. The caller needs an active membership in the clinic, role `owner` or `admin`, and permission `canManageTeam`.

```bash
curl --request POST 'http://localhost:3000/api/clinic-memberships' \
  --header 'Authorization: Bearer <owner-token>' \
  --header 'x-clinic-id: <clinic-id>' \
  --header 'Content-Type: application/json' \
  --data '{
    "clinicId": "<clinic-id>",
    "userId": "<doctor-user-id>",
    "role": "odontologist"
  }'
```

Both IDs must be UUIDs. `clinicId` is required in the body and must match `x-clinic-id`. Use `specialist` instead of `odontologist` when appropriate. `permissionsJson` is optional; omitting it uses the role defaults. The clinic's membership and professional capacity limits are checked before creation.

The response is `201` with the active membership. Save its `id` as `<doctor-membership-id>`. Appointment requests use this membership ID in `professionalMembershipId`, rather than the doctor's user ID.

A user can have only one membership per clinic. If the user is already linked, update the existing membership with `PATCH /api/clinic-memberships/:id` instead of creating a duplicate. Do not change the last active owner's role to make them a doctor; clinic ownership must be retained.

## 5. Complete the doctor's profile (optional)

The doctor updates their own profile using their token:

```bash
curl --request PATCH 'http://localhost:3000/api/auth/profile' \
  --header 'Authorization: Bearer <doctor-token>' \
  --header 'Content-Type: application/json' \
  --data '{
    "phone": "+59899123456",
    "professionalLicenseNumber": "CJPPU-12345"
  }'
```

An existing specialty UUID can also be supplied as `professionalSpecialtyId`. These are account profile fields; editing them does not assign a clinic role or create a membership.

## 6. Verify access

1. With the owner's token and `x-clinic-id`, call `GET /api/clinic-memberships`. Confirm the doctor's `userId`, role, and `isActive: true`.
2. With the doctor's token, call `GET /api/clinics`. Confirm that the new clinic appears with the expected membership role and ID. No new registration is needed after membership creation.
3. Send `x-clinic-id: <clinic-id>` and the doctor's token on subsequent clinic-scoped requests. A doctor's default role does not grant team administration or schedule management; grant optional permissions only when required.

## Common problems

| Problem | Check |
| --- | --- |
| `400` on registration | Required fields, email format, password limits, duplicate email, or unsupported fields such as `role`. |
| `401` on a protected request | The bearer token and its session are valid. |
| Membership request rejected | The clinic header is present, both clinic IDs match, and the caller has an active owner/admin membership with team permission. |
| Capacity limit reached | Review the clinic's current subscription and usage before adding another member or professional. |
| Duplicate membership | Retrieve and update the existing membership, including reactivation if appropriate. |
| Clinic missing for the doctor | The membership belongs to the correct user and clinic, and both clinic and membership are active. |

There is no email invitation step in this workflow. Membership creation links an existing user by UUID; it does not register an account or send an invitation.

## Implementation references

- [Authentication controller](../src/auth/auth.controller.ts), [registration DTO](../src/auth/dto/create-user.dto.ts), and [profile DTO](../src/auth/dto/update-profile.dto.ts).
- [Clinic creation DTO](../src/clinics/dto/create-clinic.dto.ts) and [clinic service](../src/clinics/clinics.service.ts).
- [Membership controller](../src/clinic-memberships/clinic-memberships.controller.ts), [creation DTO](../src/clinic-memberships/dto/create-clinic-membership.dto.ts), and [membership service](../src/clinic-memberships/clinic-memberships.service.ts).
- [Role permission defaults](../src/auth/utils/clinic-permissions.ts) and [capacity checks](../src/membership/membership.service.ts).
