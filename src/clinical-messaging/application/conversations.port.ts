import {
  ClinicalConversation,
  ClinicalMessage,
  InboxQuery,
  MessagePage,
} from '../domain/conversation';

export interface ConversationsRepository {
  list(
    clinicId: string,
    userId: string,
    query: InboxQuery,
  ): Promise<MessagePage<ClinicalConversation & { unreadCount: number }>>;
  find(clinicId: string, id: string): Promise<ClinicalConversation | null>;
  messages(
    clinicId: string,
    id: string,
    offset: number,
    limit: number,
  ): Promise<MessagePage<ClinicalMessage>>;
  markRead(
    clinicId: string,
    id: string,
    userId: string,
    messageId: string,
  ): Promise<boolean>;
  associate(
    clinicId: string,
    id: string,
    patientId: string,
  ): Promise<ClinicalConversation | null>;
  importHistory(clinicId: string): Promise<void>;
}
