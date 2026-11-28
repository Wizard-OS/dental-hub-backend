import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
  UpdateDateColumn,
} from 'typeorm';

import { Clinic } from '../../clinics/entities/clinic.entity';
import { Patient } from '../../patients/entities/patient.entity';
import type { ClinicalChannel, ContactPreference } from '../domain/messaging';

@Entity('clinical_contact_preferences')
@Unique(['clinicId', 'patientId', 'channel'])
export class ContactPreferenceEntity implements ContactPreference {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') clinicId: string;
  @ManyToOne(() => Clinic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clinicId' })
  clinic: Clinic;
  @Column('uuid') patientId: string;
  @ManyToOne(() => Patient, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'patientId' })
  patient: Patient;
  @Column('text') channel: ClinicalChannel;
  @Column('text', { default: 'unknown' }) consent: ContactPreference['consent'];
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt: Date;
}
