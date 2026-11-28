CREATE TABLE document_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicId" uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  title text NOT NULL,
  category text NOT NULL CHECK (category IN ('certificado', 'prescripcion', 'contrato', 'formulario')),
  description text NOT NULL,
  content text NOT NULL,
  revision integer NOT NULL DEFAULT 1,
  "createdByMembershipId" uuid NOT NULL,
  "createdAt" timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX "IDX_document_templates_clinic" ON document_templates ("clinicId");
CREATE TABLE document_consent_configurations (
  "clinicId" uuid PRIMARY KEY REFERENCES clinics(id) ON DELETE CASCADE,
  "baseText" text NOT NULL DEFAULT '',
  procedures jsonb NOT NULL,
  revision integer NOT NULL DEFAULT 0,
  "updatedByMembershipId" uuid,
  "updatedAt" timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE patient_files ADD COLUMN "generatedDocumentId" uuid;
CREATE UNIQUE INDEX "IDX_patient_files_generated_document" ON patient_files ("patientId", "generatedDocumentId");
