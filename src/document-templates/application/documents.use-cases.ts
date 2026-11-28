import type { ConsentConfiguration, TemplateInput } from '../domain/documents';
import { DocumentNotFoundError, validateConsent } from '../domain/documents';

import type { DocumentsPort } from './documents.port';
export class Documents {
  constructor(private readonly repository: DocumentsPort) {}

  list(clinicId: string) {
    return this.repository.list(clinicId);
  }

  async find(clinicId: string, id: string) {
    const template = await this.repository.find(clinicId, id);

    if (!template) throw new DocumentNotFoundError();

    return template;
  }

  create(clinicId: string, authorId: string, input: TemplateInput) {
    return this.repository.create(clinicId, authorId, input);
  }

  consent(clinicId: string) {
    return this.repository.consent(clinicId);
  }

  saveConsent(clinicId: string, authorId: string, input: ConsentConfiguration) {
    validateConsent(input);

    return this.repository.saveConsent(clinicId, authorId, input);
  }
}
