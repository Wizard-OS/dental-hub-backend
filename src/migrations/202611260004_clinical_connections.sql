CREATE TABLE clinical_messaging_connections (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicId" uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('twilio', 'resend')),
  settings jsonb NOT NULL DEFAULT '{}',
  "encryptedCredentials" text NOT NULL,
  state text NOT NULL DEFAULT 'unverified',
  "verifiedAt" timestamptz,
  "dispatchEnabled" boolean NOT NULL DEFAULT false,
  UNIQUE ("clinicId", provider)
);
CREATE TABLE clinical_contact_preferences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "clinicId" uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  "patientId" uuid NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('whatsapp', 'sms', 'email')),
  consent text NOT NULL DEFAULT 'unknown' CHECK (consent IN ('unknown', 'opted_in', 'opted_out')),
  "updatedAt" timestamptz NOT NULL DEFAULT now(),
  UNIQUE ("clinicId", "patientId", channel)
);
