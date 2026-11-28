-- Separate migration so PostgreSQL commits the new value before it is used.
ALTER TYPE reminder_type_enum ADD VALUE IF NOT EXISTS 'whatsapp';
