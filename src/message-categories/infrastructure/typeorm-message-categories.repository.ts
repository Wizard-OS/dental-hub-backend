import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { MessageCategoriesPort } from '../application/message-categories.port';
import { MessageCategory } from '../domain/message-category';

import { MessageCategoryEntity } from './message-category.entity';

@Injectable()
export class TypeOrmMessageCategoriesRepository implements MessageCategoriesPort {
  constructor(
    @InjectRepository(MessageCategoryEntity)
    private readonly categories: Repository<MessageCategoryEntity>,
  ) {}

  list(clinicId: string) {
    return this.categories.find({
      where: { clinicId },
      order: { name: 'ASC', id: 'ASC' },
    });
  }

  find(clinicId: string, id: string) {
    return this.categories.findOne({ where: { clinicId, id } });
  }

  create(clinicId: string, name: string) {
    return this.categories.save(
      this.categories.create({ clinicId, name, archivedAt: null }),
    );
  }

  async update(
    clinicId: string,
    id: string,
    changes: Partial<Pick<MessageCategory, 'name' | 'archivedAt'>>,
  ) {
    const result = await this.categories.update({ clinicId, id }, changes);

    return result.affected ? this.find(clinicId, id) : null;
  }
}
