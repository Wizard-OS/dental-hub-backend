import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { Clinic } from '../../clinics/entities/clinic.entity';
import { Patient } from '../../patients/entities/patient.entity';
import type { ClinicalConversation } from '../domain/conversation';
import type { ClinicalChannel } from '../domain/messaging';

@Entity('clinical_conversations')
@Unique(['clinicId', 'channel', 'sender', 'recipient'])
export class ConversationEntity implements ClinicalConversation {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') clinicId: string;
  @ManyToOne(() => Clinic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clinicId' })
  clinic: Clinic;
  @Column('uuid', { nullable: true }) patientId: string | null;
  @ManyToOne(() => Patient, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'patientId' })
  patient: Patient | null;
  @Column('text') channel: ClinicalChannel;
  @Column('text') sender: string;
  @Column('text') recipient: string;
  @Column('timestamptz', { default: () => 'now()' }) lastMessageAt: Date;
}
