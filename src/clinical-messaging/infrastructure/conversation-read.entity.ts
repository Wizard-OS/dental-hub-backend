import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn } from 'typeorm';

import { User } from '../../auth/entities/user.entity';

import { ConversationEntity } from './conversation.entity';

@Entity('clinical_conversation_reads')
export class ConversationReadEntity {
  @PrimaryColumn('uuid') conversationId: string;
  @ManyToOne(() => ConversationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'conversationId' })
  conversation: ConversationEntity;
  @PrimaryColumn('uuid') userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;
  @Column('timestamptz') readThrough: Date;
}
