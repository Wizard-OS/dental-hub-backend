CREATE TABLE IF NOT EXISTS message_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicId" uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 100),
  "archivedAt" timestamptz,
  UNIQUE (id, "clinicId")
);
CREATE INDEX IF NOT EXISTS idx_message_categories_clinic ON message_categories ("clinicId");
ALTER TABLE message_templates ADD COLUMN IF NOT EXISTS "categoryId" uuid;
ALTER TABLE message_templates ADD CONSTRAINT fk_template_category_clinic
  FOREIGN KEY ("categoryId", "clinicId") REFERENCES message_categories (id, "clinicId");
