import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

import type { DocumentCategory } from '../domain/documents';
@Entity('document_templates')
@Index('IDX_document_templates_clinic', ['clinicId'])
export class DocumentTemplateEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column('uuid') clinicId: string;
  @Column('text') title: string;
  @Column('text') category: DocumentCategory;
  @Column('text') description: string;
  @Column('text') content: string;
  @Column('int', { default: 1 }) revision: number;
  @Column('uuid') createdByMembershipId: string;
  @CreateDateColumn() createdAt: Date;
}
