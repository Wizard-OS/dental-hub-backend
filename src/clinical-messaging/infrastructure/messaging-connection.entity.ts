import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { Clinic } from '../../clinics/entities/clinic.entity';
import type {
  ConnectionState,
  MessagingProvider,
  StringFields,
} from '../domain/messaging';

@Entity('clinical_messaging_connections')
@Unique(['clinicId', 'provider'])
export class MessagingConnectionEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') clinicId: string;
  @ManyToOne(() => Clinic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clinicId' })
  clinic: Clinic;
  @Column('text') provider: MessagingProvider;
  @Column('jsonb', { default: {} }) settings: StringFields;
  @Column('text', { select: false }) encryptedCredentials: string;
  @Column('text', { default: 'unverified' }) state: ConnectionState;
  @Column('timestamptz', { nullable: true }) verifiedAt: Date | null;
  @Column({ default: false }) dispatchEnabled: boolean;
}
