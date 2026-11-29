ALTER TABLE push_devices
  ADD COLUMN IF NOT EXISTS "tokenType" varchar(8) NOT NULL DEFAULT 'fcm'
  CHECK ("tokenType" IN ('fcm', 'fid'));
