import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';

import { Clinic } from '../../clinics/entities/clinic.entity';

@Entity('message_categories')
@Unique(['id', 'clinicId'])
export class MessageCategoryEntity {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column('uuid')
  clinicId: string;

  @ManyToOne(() => Clinic, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'clinicId' })
  clinic: Clinic;

  @Column('text')
  name: string;

  @Column('timestamptz', { nullable: true })
  archivedAt: Date | null;
}
