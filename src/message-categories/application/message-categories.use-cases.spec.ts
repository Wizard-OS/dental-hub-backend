import {
  CategoryArchivedError,
  CategoryNotFoundError,
  MessageCategory,
} from '../domain/message-category';

import { MessageCategoriesPort } from './message-categories.port';
import { MessageCategoriesUseCases } from './message-categories.use-cases';

class MemoryCategories implements MessageCategoriesPort {
  rows: MessageCategory[] = [];

  list(clinicId: string) {
    return Promise.resolve(this.rows.filter((c) => c.clinicId === clinicId));
  }

  find(clinicId: string, id: string) {
    return Promise.resolve(
      this.rows.find((c) => c.clinicId === clinicId && c.id === id) ?? null,
    );
  }

  create(clinicId: string, name: string) {
    const category = {
      id: String(this.rows.length),
      clinicId,
      name,
      archivedAt: null,
    };

    this.rows.push(category);

    return Promise.resolve(category);
  }

  async update(
    clinicId: string,
    id: string,
    changes: Partial<Pick<MessageCategory, 'name' | 'archivedAt'>>,
  ) {
    const category = await this.find(clinicId, id);

    return category ? Object.assign(category, changes) : null;
  }
}

describe('Message categories', () => {
  test('create, rename, archive and restore preserve category identity', async () => {
    const repository = new MemoryCategories();
    const categories = new MessageCategoriesUseCases(repository);
    const created = await categories.create('a', '  Follow up  ');

    expect(created.name).toBe('Follow up');
    await categories.rename('a', created.id, 'Recall');
    await categories.setArchived('a', created.id, true);
    await expect(
      categories.assertAssignable('a', created.id),
    ).rejects.toBeInstanceOf(CategoryArchivedError);
    expect((await categories.list('a'))[0].name).toBe('Recall');
    await categories.setArchived('a', created.id, false);
    await expect(
      categories.assertAssignable('a', created.id),
    ).resolves.toBeUndefined();
    expect(repository.rows).toHaveLength(1);
  });

  test('foreign clinic IDs cannot be read, renamed, archived, restored or assigned', async () => {
    const categories = new MessageCategoriesUseCases(new MemoryCategories());
    const category = await categories.create('a', 'Recall');

    expect(await categories.list('b')).toEqual([]);
    await expect(
      categories.rename('b', category.id, 'Changed'),
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
    await expect(
      categories.setArchived('b', category.id, true),
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
    await expect(
      categories.setArchived('b', category.id, false),
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
    await expect(
      categories.assertAssignable('b', category.id),
    ).rejects.toBeInstanceOf(CategoryNotFoundError);
    expect((await categories.list('a'))[0]).toMatchObject({
      name: 'Recall',
      archivedAt: null,
    });
  });
});
