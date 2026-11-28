import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { DataSource, IsNull, MoreThan, Repository } from 'typeorm';

import { ConversationsRepository } from '../application/conversations.port';
import { InboxQuery } from '../domain/conversation';

import { ClinicalMessageEntity } from './clinical-message.entity';
import { ConversationEntity } from './conversation.entity';
import { ConversationReadEntity } from './conversation-read.entity';

@Injectable()
export class TypeOrmConversationsRepository implements ConversationsRepository {
  constructor(
    private readonly db: DataSource,
    @InjectRepository(ConversationEntity)
    private readonly conversations: Repository<ConversationEntity>,
    @InjectRepository(ClinicalMessageEntity)
    private readonly history: Repository<ClinicalMessageEntity>,
    @InjectRepository(ConversationReadEntity)
    private readonly reads: Repository<ConversationReadEntity>,
  ) {}

  async list(clinicId: string, userId: string, query: InboxQuery) {
    const [rows, total] = await this.conversations.findAndCount({
      where: {
        clinicId,
        ...(query.unmatched
          ? { patientId: IsNull() }
          : query.patientId
            ? { patientId: query.patientId }
            : {}),
      },
      order: { lastMessageAt: 'DESC', id: 'DESC' },
      skip: query.offset,
      take: query.limit,
    });
    const items = await Promise.all(
      rows.map(async (row) => {
        const marker = await this.reads.findOneBy({
          conversationId: row.id,
          userId,
        });
        const unreadCount = await this.history.countBy({
          clinicId,
          conversationId: row.id,
          direction: 'inbound',
          createdAt: MoreThan(marker?.readThrough ?? new Date(0)),
        });

        return { ...row, unreadCount };
      }),
    );

    return { items, total, offset: query.offset, limit: query.limit };
  }

  find(clinicId: string, id: string) {
    return this.conversations.findOneBy({ clinicId, id });
  }

  async messages(clinicId: string, id: string, offset: number, limit: number) {
    const [items, total] = await this.history.findAndCount({
      where: { clinicId, conversationId: id },
      order: { createdAt: 'DESC', id: 'DESC' },
      skip: offset,
      take: limit,
    });

    return { items, total, offset, limit };
  }

  async markRead(
    clinicId: string,
    id: string,
    userId: string,
    messageId: string,
  ) {
    const message = await this.history.findOneBy({
      clinicId,
      conversationId: id,
      id: messageId,
    });

    if (!message) return false;

    await this.db.query(
      `INSERT INTO clinical_conversation_reads ("conversationId", "userId", "readThrough") VALUES ($1,$2,$3)
      ON CONFLICT ("conversationId", "userId") DO UPDATE SET "readThrough" = GREATEST(clinical_conversation_reads."readThrough", EXCLUDED."readThrough")`,
      [id, userId, message.createdAt],
    );

    return true;
  }

  async associate(clinicId: string, id: string, patientId: string) {
    await this.conversations.update({ clinicId, id }, { patientId });

    return this.find(clinicId, id);
  }

  async importHistory(clinicId: string) {
    await this.db.transaction(async (manager) => {
      await manager.query(
        `INSERT INTO clinical_conversations ("clinicId", "patientId", channel, sender, recipient, "lastMessageAt")
        SELECT "clinicId", "patientId", channel::text, 'legacy', "patientId"::text, max("createdAt")
        FROM outbound_messages WHERE "clinicId" = $1 AND "patientId" IS NOT NULL AND channel::text IN ('whatsapp','sms','email')
        GROUP BY "clinicId", "patientId", channel
        ON CONFLICT ("clinicId", channel, sender, recipient) DO UPDATE SET "lastMessageAt" = GREATEST(clinical_conversations."lastMessageAt", EXCLUDED."lastMessageAt")`,
        [clinicId],
      );
      await manager.query(
        `INSERT INTO clinical_messages ("clinicId", "conversationId", direction, body, status, "providerMessageId", "outboundId", "createdAt", "sentAt", error)
        SELECT o."clinicId", c.id, 'outbound', coalesce(o."payloadJson"->>'body', o."payloadJson"->>'message', o."payloadJson"->>'text', ''), o.status::text, o."providerMessageId", o.id, o."createdAt", o."sentAt", o.error
        FROM outbound_messages o JOIN clinical_conversations c ON c."clinicId" = o."clinicId" AND c.sender = 'legacy' AND c.recipient = o."patientId"::text AND c.channel = o.channel::text
        WHERE o."clinicId" = $1 AND o."patientId" IS NOT NULL
        ON CONFLICT ("outboundId") DO UPDATE SET status = EXCLUDED.status, "sentAt" = EXCLUDED."sentAt", error = EXCLUDED.error`,
        [clinicId],
      );
    });
  }
}
