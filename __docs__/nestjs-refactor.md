# NestJS maintainability refactor

The API uses feature modules, cohesive injectable providers, and explicit exports. Services can inject TypeORM repositories directly. Additional query providers and integration boundaries isolate substantial responsibilities; four-layer architecture is not required for simple CRUD. Existing layered features retain their boundaries.

The framework mechanisms follow the NestJS documentation for [modules](https://docs.nestjs.com/modules), [providers](https://docs.nestjs.com/providers), [TypeORM](https://docs.nestjs.com/techniques/database), and [circular dependencies](https://docs.nestjs.com/fundamentals/circular-dependency). The responsibility splits below are project decisions based on the reviewed code, rather than framework requirements. Context7 served current documentation because version 12.0.4 was not separately indexed.

## Responsibility and ownership changes

| Area                   | Result                                                                                                                                                                                                                                                                                                            |
| ---------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Patient access         | The existing access service coordinates checks and preserves its consumer interface. Permission decisions, assignment/filter queries, and contact redaction have separate collaborators. SQL access filtering stays with query code.                                                                              |
| Storage                | The existing personal Drive entry point delegates to connection, client/credential, transfer, file-operation, migration, synchronization, and watch providers. Synchronization retains one shared lock map. Legacy storage support remains.                                                                       |
| Patient files          | Upload/import orchestration retains generated-document locking and membership checks. Access/downloads, maintenance, and upload persistence/compensation have dedicated services. Temporary-file utilities are separate functions.                                                                                |
| Appointments           | CRUD orchestrates scope/overlap checks and availability. Agenda/read queries and appointment-type operations have dedicated providers. Time/scope validation and persistence-error mapping are named functions.                                                                                                   |
| Auth                   | Password-reset orchestration and OTP state checks have their own provider. Account locking remains in the existing security transaction adapter; auth response/session behavior remains in the auth service.                                                                                                      |
| Billing                | Enrollment/cancellation, charge processing, settlement, and renewal-date/order policies are separated. The maintenance provider performs scheduled work; the worker retains startup, non-overlap, and shutdown handling. Existing checkout, webhook, reconciliation, and payment-method services remain cohesive. |
| Financial calculations | Invoice calculations and payment-driven status updates are independently testable functions. Their existing differences remain explicit.                                                                                                                                                                          |
| Module interfaces      | Unused service, repository, and adapter exports were removed. Shared token encryption is registered once by a lightweight module imported by storage and messaging.                                                                                                                                               |
| Clinical cleanup       | Unused patient-scope checks and their repository dependencies were removed from clinical records and treatments; active checks continue through patient access.                                                                                                                                                   |

Auth remains global because its guards and authentication infrastructure are already used across feature modules. Its TypeORM exports are retained for guard dependency resolution. Repository registrations remain local where features actually inject those repositories. The refactor adds no module/provider circular dependencies and no `forwardRef()` calls.

## Remaining feature review

- Clinics, clinic memberships, patients, and patient assignments retain their existing workflows and role/assignment behavior; unnecessary exports were narrowed. Clinic configuration and availability already have focused collaborators.
- Clinical notes, treatment sessions, patient exams, and odontogram retain their existing scoped workflows. Odontogram already delegates PDF rendering to a dedicated provider; replacing its renderer or adding wrappers would not improve this refactor.
- Expenses, professional specialties, payment methods, notification preferences, help center, and user sessions remain compact services; their unused exports were removed.
- Membership retains its entitlement, checkout-intent, license, and plan-assignment collaborators. Backoffice already separates clinics, users, overview, and support requests.
- Message categories, document templates, clinical messaging, and notifications retain their existing application/infrastructure boundaries. Clinical messaging consumes the shared encryption module instead of registering another encryption provider.
- Message templates, outbound messages, and reminders retain their current cohesive workflows. Outbound messages remains exported because membership and billing consume it.
- Common retains its dashboard, country, localization, and gender-option collaborators. Seed retains its explicit development-only composition and repository registrations.

## Compatibility guarantees and limits

No controllers, DTOs, entity declarations, enum values, migrations, dependencies, or frontend contracts were changed by this refactor. Existing clinic-timezone edits present before the refactor are preserved.

Transaction boundaries, advisory-lock keys and lifetimes, provider-call ordering, durable checkpoints, retry decisions, file compensation, and soft-delete behavior are retained. Feature entry points remain stable where controllers or other features consume them; constructors change only for dependency wiring.

Invoice reads preserve cancelled/draft/sent/rejected/expired states. Payment mutations preserve cancelled states but can recalculate the other states. This pre-existing difference is covered by characterization tests and deliberately remains; reconciling the business rules is a separate behavior change. Existing `Number`/`toFixed` rounding is also preserved.

`pnpm contracts:check` compares hashes of normalized controller, DTO, and entity declarations with the pre-refactor baseline. It checks routing/authorization annotations, validation metadata, parameter declarations, and entity declarations while ignoring imports, constructors, and implementation bodies. It cannot prove response behavior or runtime SQL semantics; behavioral tests remain required. After an intentional contract change, review the declaration diff before explicitly updating the baseline with `node scripts/check-contracts.mjs --write`.

## Validation

Use Node 26.12.1 or a supported later Node 26 release and the pinned pnpm version:

```sh
pnpm contracts:check
pnpm lint
pnpm exec tsc --project tsconfig.eslint.json --noEmit --incremental false
pnpm test --runInBand
pnpm build
node --test __test__/personal-google-drive.test.cjs
pnpm test:e2e:isolated
```

The isolated E2E runner creates and removes disposable PostgreSQL containers. It covers real queries and tenant filtering, generated-document retry serialization, concurrent membership checkout/default-method selection, durable capture recovery, and HTTP response/localization behavior. No live provider calls are required.

Focused characterization tests cover patient role defaults and overrides, assignment access, contact redaction, invoice-status differences, totals/rounding, and worker in-flight/shutdown behavior. Existing Drive lifecycle tests exercise migration commits, failed uploads/compensation, identity checks, revision access, and synchronization.

Verified after refactoring: 50 unit suites / 306 tests, all 16 isolated E2E suites, and 31 Drive lifecycle tests pass. Lint, the TypeScript check including E2E sources, build, and all 202 declaration checks pass.
