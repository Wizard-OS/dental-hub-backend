import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';

import type { ConsentProcedure } from '../domain/documents';
@Entity('document_consent_configurations')
export class ConsentConfigurationEntity {
  @PrimaryColumn('uuid') clinicId: string;
  @Column('text', { default: '' }) baseText: string;
  @Column('jsonb') procedures: ConsentProcedure[];
  @Column('int', { default: 0 }) revision: number;
  @Column('uuid', { nullable: true }) updatedByMembershipId: string | null;
  @UpdateDateColumn() updatedAt: Date;
}
