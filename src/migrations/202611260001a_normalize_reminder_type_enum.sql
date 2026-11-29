-- Run after adding WhatsApp and before aligning reminder values. Older databases
-- may use TypeORM's generated enum name instead of the SQL migration's enum.
-- Keep previously applied migrations unchanged so their checksums remain valid.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_attribute
    WHERE attrelid = 'reminders'::regclass
      AND attname = 'type'
      AND atttypid <> 'reminder_type_enum'::regtype
      AND NOT attisdropped
  ) THEN
    ALTER TABLE reminders
      ALTER COLUMN type DROP DEFAULT,
      ALTER COLUMN type TYPE reminder_type_enum USING type::text::reminder_type_enum,
      ALTER COLUMN type SET DEFAULT 'email'::reminder_type_enum;
  END IF;
END $$;
