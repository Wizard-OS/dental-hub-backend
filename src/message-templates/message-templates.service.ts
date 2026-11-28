import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { isUUID } from 'class-validator';
import { Repository } from 'typeorm';

import { apiMessage } from '../common/i18n/api-message';
import { MessageCategoriesUseCases } from '../message-categories/application/message-categories.use-cases';
import {
  CategoryArchivedError,
  CategoryNotFoundError,
} from '../message-categories/domain/message-category';

import { CreateMessageTemplateDto } from './dto/create-message-template.dto';
import { UpdateMessageTemplateDto } from './dto/update-message-template.dto';
import { MessageTemplate } from './entities/message-template.entity';
import { MessageTemplateStatus } from './interfaces/message-template-status.enum';

@Injectable()
export class MessageTemplatesService {
  constructor(
    @InjectRepository(MessageTemplate)
    private readonly messageTemplateRepository: Repository<MessageTemplate>,
    private readonly categories: MessageCategoriesUseCases,
  ) {}

  async create(clinicId: string, dto: CreateMessageTemplateDto) {
    if (dto.clinicId && dto.clinicId !== clinicId) {
      throw new BadRequestException(
        apiMessage('api.messages.clinicid_does_not_match_x_clinic_id_scope'),
      );
    }

    await this.assertCategory(clinicId, dto.categoryId);

    const template = this.messageTemplateRepository.create({
      ...dto,
      clinicId,
      status: dto.status ?? MessageTemplateStatus.ACTIVE,
    });

    return await this.messageTemplateRepository.save(template);
  }

  async findAll(clinicId: string) {
    return await this.messageTemplateRepository.find({
      where: { clinicId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(clinicId: string, id: string) {
    if (!isUUID(id))
      throw new BadRequestException(
        apiMessage('api.messages.invalid_message_template_id'),
      );

    const template = await this.messageTemplateRepository.findOne({
      where: { id, clinicId },
    });

    if (!template) {
      throw new NotFoundException(
        apiMessage('api.messages.message_template_with_id_not_found', {
          id: id,
        }),
      );
    }

    return template;
  }

  async update(clinicId: string, id: string, dto: UpdateMessageTemplateDto) {
    const template = await this.findOne(clinicId, id);

    if (dto.clinicId && dto.clinicId !== clinicId) {
      throw new BadRequestException(
        apiMessage('api.messages.clinicid_does_not_match_x_clinic_id_scope'),
      );
    }

    if (dto.categoryId !== template.categoryId) {
      await this.assertCategory(clinicId, dto.categoryId);
    }

    Object.assign(template, dto);

    return await this.messageTemplateRepository.save(template);
  }

  private async assertCategory(clinicId: string, id?: string | null) {
    if (!id) return;

    try {
      await this.categories.assertAssignable(clinicId, id);
    } catch (error) {
      if (
        error instanceof CategoryArchivedError ||
        error instanceof CategoryNotFoundError
      ) {
        throw new BadRequestException(
          'Message category is unavailable in this clinic',
        );
      }

      throw error;
    }
  }

  async remove(clinicId: string, id: string) {
    const template = await this.findOne(clinicId, id);

    template.status = MessageTemplateStatus.INACTIVE;
    await this.messageTemplateRepository.save(template);

    return {
      message: apiMessage('api.messages.message_template_archived', { id: id }),
    };
  }
}
