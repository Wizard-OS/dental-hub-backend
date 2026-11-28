import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Documents } from './application/documents.use-cases';
import { ConsentConfigurationEntity } from './infrastructure/consent-configuration.entity';
import { DocumentTemplateEntity } from './infrastructure/document-template.entity';
import { TypeOrmDocumentsRepository } from './infrastructure/typeorm-documents.repository';
import { DocumentsController } from './presentation/documents.controller';
import { DocumentsAccessGuard } from './presentation/documents-access.guard';
@Module({
  imports: [
    TypeOrmModule.forFeature([
      DocumentTemplateEntity,
      ConsentConfigurationEntity,
    ]),
  ],
  controllers: [DocumentsController],
  providers: [
    DocumentsAccessGuard,
    TypeOrmDocumentsRepository,
    {
      provide: Documents,
      useFactory: (repository: TypeOrmDocumentsRepository) =>
        new Documents(repository),
      inject: [TypeOrmDocumentsRepository],
    },
  ],
})
export class DocumentTemplatesModule {}
