import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';

import { User } from '../../auth/entities/user.entity';
import type {
  PushPlatform,
  PushTokenType,
} from '../application/notifications.port';

@Entity('push_devices')
@Index(['userId'])
export class PushDevice {
  @PrimaryColumn('text')
  token: string;

  @Column('uuid')
  userId: string;

  @ManyToOne(() => User, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'userId' })
  user: User;

  @Column('varchar', { length: 16 })
  platform: PushPlatform;

  @Column('varchar', { length: 8, default: 'fcm' })
  tokenType: PushTokenType;

  @CreateDateColumn({ type: 'timestamp' })
  createdAt: Date;

  @UpdateDateColumn({ type: 'timestamp' })
  updatedAt: Date;
}
