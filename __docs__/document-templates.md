# Document templates and generated patient documents

Implemented November 28, 2026: DOC-01, DOC-02, DOC-03, and PAT-24.

## Deployment

Run `pnpm migrate:sql` before deploying the API or the Flutter client. The additive migration `202611280001_document_templates.sql` creates `document_templates`, `document_consent_configurations`, and the nullable `patient_files.generatedDocumentId` column with a unique patient/document index. Keep `DB_SYNCHRONIZE=false` in production. No environment variables or external providers are added.

New clinics start with no templates, empty legal text, and seven named procedure modules with empty content. Existing clinics also start empty. No reference clinic text, patient data, medical regimens, or legal claims are seeded.

## HTTP contract

All routes use the existing bearer session and `x-clinic-id` tenant selection. Paths below omit the `/api` prefix.

| Method | Path | Authorization and behavior |
| --- | --- | --- |
| GET | `/document-templates` | Owner/admin or clinical permission; returns the active clinic catalog. |
| GET | `/document-templates/:id` | Same read permission; another clinic's ID returns 404. |
| POST | `/document-templates` | Owner/admin only; persists a shared template. |
| GET | `/document-templates/consent-config` | Same read permission; returns the saved configuration or the empty initial configuration at revision 0. |
| PUT | `/document-templates/consent-config` | Owner/admin only; requires the current revision and all seven procedure keys exactly once. |

Template creation takes `title`, `category`, `description`, and `content`. Categories: `certificado`, `prescripcion`, `contrato`, `formulario`. Title and content must contain non-whitespace text. Limits: title 200, description 2,000, content 100,000 characters. Content is plain text and is preserved without trimming. The response adds `id`, `clinicId`, `revision` (initially 1), `createdAt`, and `createdByMembershipId`.

Consent configuration contains `revision`, `baseText`, and `procedures`, each with `key`, `title`, and `content`. Keys, in document order: `operatoria`, `cirugia`, `implantes`, `endodoncia`, `protesis`, `ortodoncia`, `carillas`. Titles require text and allow 200 characters; base/procedure text allows 100,000 characters each. Empty content is allowed during configuration. Concurrent updates are serialized; a stale revision receives HTTP 409. Successful saves increment the revision. Resetting a section in Flutter clears its draft; the administrator must explicitly save it. Configuration editing never changes an existing patient PDF.

## Flutter workflows

Open **Ajustes → Documentos**, or **Paciente → Acciones → Generar documento**. The catalog combines text search and category filtering. Complete text can be viewed, copied, or prepared as a PDF. Authorized clinical members can use templates; only owner/admin roles see shared-content editors.

Custom templates and consent configuration persist in the API per clinic and are available on other devices when refreshed/reopened. No live subscription, offline write queue, or local persistent draft cache is added. Loading/saving failures show recovery messages and retain the current draft. Session-bound routes remove private draft/preview content after clinic changes or sign-out.

Consent generation requires a nonempty legal base and at least one selected module with content. Only selected modules are included, in catalog order. Notes apply only to that document. There is no electronic signature capture; PDFs provide physical signature spaces.

`{{field_name}}` placeholders are resolved before generation. Recognized fields: `nombre_paciente`, `dni_paciente`, `documento_paciente`, `cedula_paciente`, `nombre_doctor`, `colegiado_doctor`, `nombre_clinica`, `fecha_actual`. Available identity values are read-only in the field list. The clinician and date can be changed through their dedicated inputs. Remaining fields are entered manually. Patient-filled generation requires every placeholder; blank generation substitutes labeled writing spaces for empty fields.

A generated snapshot has one UUID and one immutable PDF byte buffer, reused for preview, native printing, export, and saving to Files. Bundled Apache-licensed Roboto fonts support Spanish without font downloads. Automatic pagination preserves long paragraphs and newlines.

## Saving to patient Files

The existing `POST /patients/:patientId/files` multipart endpoint accepts an optional `generatedDocumentId` UUID. Flutter sends the PDF bytes with `application/pdf`, `type=pdf`, description, and that identifier. Existing patient visibility, clinical permission, membership storage quotas, file validation, and storage-provider behavior remain in force. The normal authenticated download endpoint opens the saved file.

For generated uploads, identical retries return the same file, including concurrent requests from different API instances. Reusing the identifier with different bytes or a deleted file returns 409. Requests must contain a PDF. A patient ID belongs to only one clinic; the unique patient/document index and authenticated patient access preserve tenant isolation.

The deployment's existing personal Google Drive authorization requirement still applies. The integration tests replace that external adapter with local test storage; no live Google Drive integration or physical printer was exercised for this feature.

## Verification

- API: build, lint, and TypeScript checks; all 268 unit tests; 22 isolated PostgreSQL E2E scenarios across document templates, clinical care/files, and membership quotas.
- New E2E checks include SQL migration application to an existing schema, shared persistence, read/write permissions, tenant isolation, concurrent configuration edits, PDF upload retries/conflicts, authenticated downloads, and deletion tombstones.
- Flutter: document domain/API/widget tests plus profile and patient-screen regression tests; 34 tests pass. Search, clipboard completeness, failed-save retention, reset confirmation, stale-session hiding, and PDF MIME/retry contracts are covered.
- Synthetic PDF QA: an 11-page document retained all 700 numbered passages, Spanish accents, the patient identity, and the final sentinel. Blank consent PDF contained only the two selected modules. PDF pages and phone/tablet widget captures were inspected.
- Flutter analysis reports informational diagnostics (principally the repository's Material-library deprecation migration), with no errors or warnings. Native printing and live-provider/device acceptance remain manual checks.
