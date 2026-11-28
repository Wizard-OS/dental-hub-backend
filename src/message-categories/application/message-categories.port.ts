import { MessageCategory } from '../domain/message-category';

export const MESSAGE_CATEGORIES = Symbol('MESSAGE_CATEGORIES');

export interface MessageCategoriesPort {
  list(clinicId: string): Promise<MessageCategory[]>;
  find(clinicId: string, id: string): Promise<MessageCategory | null>;
  create(clinicId: string, name: string): Promise<MessageCategory>;
  update(
    clinicId: string,
    id: string,
    changes: Partial<Pick<MessageCategory, 'name' | 'archivedAt'>>,
  ): Promise<MessageCategory | null>;
}
