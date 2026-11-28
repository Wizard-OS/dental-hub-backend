import { ClinicalChannel } from './messaging';

export interface ClinicalConversation {
  id: string;
  clinicId: string;
  patientId: string | null;
  channel: ClinicalChannel;
  sender: string;
  recipient: string;
  lastMessageAt: Date;
}
export interface ClinicalMessage {
  id: string;
  clinicId: string;
  conversationId: string;
  direction: 'inbound' | 'outbound';
  body: string;
  subject: string | null;
  status: string;
  providerMessageId: string | null;
  outboundId: string | null;
  createdAt: Date;
  sentAt: Date | null;
  deliveredAt: Date | null;
  readAt: Date | null;
  error: string | null;
}
export interface MessagePage<T> {
  items: T[];
  total: number;
  offset: number;
  limit: number;
}
export interface InboxQuery {
  offset: number;
  limit: number;
  unmatched?: boolean;
  patientId?: string;
}
