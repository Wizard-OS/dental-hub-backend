CREATE TABLE clinical_conversations (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicId" uuid NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
 "patientId" uuid REFERENCES patients(id) ON DELETE SET NULL,
 channel text NOT NULL CHECK (channel IN ('whatsapp','sms','email')),
 sender text NOT NULL,
 recipient text NOT NULL,
 "lastMessageAt" timestamptz NOT NULL DEFAULT now(),
 UNIQUE ("clinicId", channel, sender, recipient),
 UNIQUE (id, "clinicId")
);
CREATE INDEX idx_clinical_conversations_inbox ON clinical_conversations ("clinicId", "lastMessageAt" DESC, id DESC);
CREATE TABLE clinical_messages (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 "clinicId" uuid NOT NULL,
 "conversationId" uuid NOT NULL,
 direction text NOT NULL CHECK (direction IN ('inbound','outbound')),
 body text NOT NULL,
 subject text,
 status text NOT NULL,
 "providerMessageId" text,
 "outboundId" uuid UNIQUE REFERENCES outbound_messages(id) ON DELETE SET NULL,
 "createdAt" timestamptz NOT NULL DEFAULT now(),
 "sentAt" timestamptz, "deliveredAt" timestamptz, "readAt" timestamptz, error text,
 FOREIGN KEY ("conversationId", "clinicId") REFERENCES clinical_conversations(id, "clinicId") ON DELETE CASCADE
);
CREATE INDEX idx_clinical_messages_thread ON clinical_messages ("clinicId", "conversationId", "createdAt" DESC, id DESC);
CREATE TABLE clinical_conversation_reads (
 "conversationId" uuid NOT NULL REFERENCES clinical_conversations(id) ON DELETE CASCADE,
 "userId" uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 "readThrough" timestamptz NOT NULL,
 PRIMARY KEY ("conversationId", "userId")
);
-- History is imported idempotently by the inbox repository after deployment.
-- Importing history never creates a dispatch job.
