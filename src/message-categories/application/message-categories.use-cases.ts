import {
  CategoryArchivedError,
  CategoryNotFoundError,
} from '../domain/message-category';

import { MessageCategoriesPort } from './message-categories.port';

export class MessageCategoriesUseCases {
  constructor(private readonly repository: MessageCategoriesPort) {}

  list(clinicId: string) {
    return this.repository.list(clinicId);
  }

  create(clinicId: string, name: string) {
    return this.repository.create(clinicId, name.trim());
  }

  async rename(clinicId: string, id: string, name: string) {
    const saved = await this.repository.update(clinicId, id, {
      name: name.trim(),
    });

    if (!saved) throw new CategoryNotFoundError();

    return saved;
  }

  async setArchived(clinicId: string, id: string, archived: boolean) {
    const saved = await this.repository.update(clinicId, id, {
      archivedAt: archived ? new Date() : null,
    });

    if (!saved) throw new CategoryNotFoundError();

    return saved;
  }

  async assertAssignable(clinicId: string, id: string) {
    const category = await this.repository.find(clinicId, id);

    if (!category) throw new CategoryNotFoundError();

    if (category.archivedAt) throw new CategoryArchivedError();
  }
}
