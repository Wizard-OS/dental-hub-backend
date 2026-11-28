import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { DataSource, Repository } from 'typeorm';

import type { DocumentsPort } from '../application/documents.port';
import type { ConsentConfiguration, TemplateInput } from '../domain/documents';
import { DocumentConflictError, emptyConsent } from '../domain/documents';

import { ConsentConfigurationEntity } from './consent-configuration.entity';
import { DocumentTemplateEntity } from './document-template.entity';
@Injectable()
export class TypeOrmDocumentsRepository implements DocumentsPort {
  constructor(
    @InjectRepository(DocumentTemplateEntity)
    private readonly templates: Repository<DocumentTemplateEntity>,
    @InjectRepository(ConsentConfigurationEntity)
    private readonly configurations: Repository<ConsentConfigurationEntity>,
    private readonly source: DataSource,
  ) {}

  list(clinicId: string) {
    return this.templates.find({
      where: { clinicId },
      order: { createdAt: 'DESC', id: 'ASC' },
    });
  }

  find(clinicId: string, id: string) {
    return this.templates.findOneBy({ clinicId, id });
  }

  create(clinicId: string, authorId: string, input: TemplateInput) {
    return this.templates.save(
      this.templates.create({
        ...input,
        clinicId,
        createdByMembershipId: authorId,
        revision: 1,
      }),
    );
  }

  async consent(clinicId: string): Promise<ConsentConfiguration> {
    const config = await this.configurations.findOneBy({ clinicId });

    return config
      ? {
          revision: config.revision,
          baseText: config.baseText,
          procedures: config.procedures,
        }
      : emptyConsent();
  }

  saveConsent(clinicId: string, authorId: string, input: ConsentConfiguration) {
    return this.source.transaction(async (manager) => {
      const repository = manager.getRepository(ConsentConfigurationEntity);

      await repository
        .createQueryBuilder()
        .insert()
        .values({ clinicId, ...emptyConsent() })
        .orIgnore()
        .execute();
      const current = await repository.findOneOrFail({
        where: { clinicId },
        lock: { mode: 'pessimistic_write' },
      });

      if (current.revision !== input.revision)
        throw new DocumentConflictError(
          'Configuration changed. Reload before saving again.',
        );

      const saved = await repository.save({
        ...current,
        baseText: input.baseText,
        procedures: input.procedures,
        revision: current.revision + 1,
        updatedByMembershipId: authorId,
      });

      return {
        revision: saved.revision,
        baseText: saved.baseText,
        procedures: saved.procedures,
      };
    });
  }
}
