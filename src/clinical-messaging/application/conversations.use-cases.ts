import { InboxQuery } from '../domain/conversation';
import { MessagingNotFoundError } from '../domain/messaging';

import { ConnectionsRepository } from './connections.port';
import { ConversationsRepository } from './conversations.port';

export class MessagingConversations {
  constructor(
    private readonly repository: ConversationsRepository,
    private readonly patients: Pick<ConnectionsRepository, 'patientExists'>,
  ) {}

  async list(clinicId: string, userId: string, query: InboxQuery) {
    await this.repository.importHistory(clinicId);

    return this.repository.list(clinicId, userId, query);
  }

  async find(clinicId: string, id: string) {
    const conversation = await this.repository.find(clinicId, id);

    if (!conversation) throw new MessagingNotFoundError();

    return conversation;
  }

  async messages(clinicId: string, id: string, offset: number, limit: number) {
    await this.find(clinicId, id);

    await this.repository.importHistory(clinicId);

    return this.repository.messages(clinicId, id, offset, limit);
  }

  async markRead(
    clinicId: string,
    id: string,
    userId: string,
    messageId: string,
  ) {
    await this.find(clinicId, id);

    if (!(await this.repository.markRead(clinicId, id, userId, messageId)))
      throw new MessagingNotFoundError();

    return { read: true };
  }

  async associate(clinicId: string, id: string, patientId: string) {
    await this.find(clinicId, id);

    if (!(await this.patients.patientExists(clinicId, patientId)))
      throw new MessagingNotFoundError();

    const updated = await this.repository.associate(clinicId, id, patientId);

    if (!updated) throw new MessagingNotFoundError();

    return updated;
  }
}
