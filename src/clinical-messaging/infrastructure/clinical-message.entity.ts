import {
  Column,
  CreateDateColumn,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { ClinicalMessage } from '../domain/conversation';

import { ConversationEntity } from './conversation.entity';

@Entity('clinical_messages')
export class ClinicalMessageEntity implements ClinicalMessage {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') clinicId: string;
  @Column('uuid') conversationId: string;
  @ManyToOne(() => ConversationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversationId' })
  conversation: ConversationEntity;
  @Column('text') direction: 'inbound' | 'outbound';
  @Column('text') body: string;
  @Column('text', { nullable: true }) subject: string | null;
  @Column('text') status: string;
  @Column('text', { nullable: true }) providerMessageId: string | null;
  @Column('uuid', { nullable: true, unique: true }) outboundId: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt: Date;
  @Column('timestamptz', { nullable: true }) sentAt: Date | null;
  @Column('timestamptz', { nullable: true }) deliveredAt: Date | null;
  @Column('timestamptz', { nullable: true }) readAt: Date | null;
  @Column('text', { nullable: true }) error: string | null;
}
