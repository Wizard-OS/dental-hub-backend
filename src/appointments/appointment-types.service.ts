import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { isUUID } from 'class-validator';
import { ILike, Repository } from 'typeorm';

import { apiMessage } from '../common/i18n/api-message';

import { throwAppointmentPersistenceError } from './appointment-persistence-errors';
import { ensureClinicScope } from './appointment-validation';
import { CreateAppointmentTypeDto } from './dto/create-appointment-type.dto';
import { UpdateAppointmentTypeDto } from './dto/update-appointment-type.dto';
import { AppointmentType } from './entities/appointment-type.entity';

@Injectable()
export class AppointmentTypesService {
  constructor(
    @InjectRepository(AppointmentType)
    private readonly appointmentTypeRepository: Repository<AppointmentType>,
  ) {}

  async createType(clinicId: string, dto: CreateAppointmentTypeDto) {
    ensureClinicScope(clinicId, dto.clinicId);
    try {
      const appointmentType = this.appointmentTypeRepository.create({
        ...dto,
        clinicId,
      });

      return await this.appointmentTypeRepository.save(appointmentType);
    } catch (error) {
      throwAppointmentPersistenceError(error);
    }
  }

  async findTypes(clinicId: string, search?: string, includeInactive = false) {
    return await this.appointmentTypeRepository.find({
      where: {
        clinicId,
        ...(includeInactive ? {} : { isActive: true }),
        ...(search ? { name: ILike(`%${search}%`) } : {}),
      },
      order: { name: 'ASC' },
    });
  }

  async recentColors(clinicId: string) {
    const rows = await this.appointmentTypeRepository
      .createQueryBuilder('type')
      .select('UPPER(type.color)', 'color')
      .where('type.clinicId = :clinicId', { clinicId })
      .groupBy('UPPER(type.color)')
      .orderBy('MAX(type.updatedAt)', 'DESC')
      .addOrderBy('UPPER(type.color)', 'ASC')
      .limit(8)
      .getRawMany<{ color: string }>();

    return rows.map((row) => row.color);
  }

  async findType(clinicId: string, id: string) {
    if (!isUUID(id))
      throw new BadRequestException(
        apiMessage('api.messages.invalid_appointment_type_id'),
      );

    const type = await this.appointmentTypeRepository.findOne({
      where: { id, clinicId },
    });

    if (!type)
      throw new NotFoundException(
        apiMessage('api.messages.appointment_type_not_found'),
      );

    return type;
  }

  async updateType(
    clinicId: string,
    id: string,
    dto: UpdateAppointmentTypeDto,
  ) {
    if (!isUUID(id))
      throw new BadRequestException(
        apiMessage('api.messages.invalid_appointment_type_id'),
      );

    const appointmentType = await this.appointmentTypeRepository.findOne({
      where: { id, clinicId },
    });

    if (!appointmentType) {
      throw new NotFoundException(
        apiMessage('api.messages.appointment_type_with_id_not_found', {
          id: id,
        }),
      );
    }

    if (dto.clinicId) ensureClinicScope(clinicId, dto.clinicId);

    Object.assign(appointmentType, dto);

    return await this.appointmentTypeRepository.save(appointmentType);
  }

  async removeType(clinicId: string, id: string) {
    if (!isUUID(id))
      throw new BadRequestException(
        apiMessage('api.messages.invalid_appointment_type_id'),
      );

    const appointmentType = await this.appointmentTypeRepository.findOne({
      where: { id, clinicId },
    });

    if (!appointmentType) {
      throw new NotFoundException(
        apiMessage('api.messages.appointment_type_with_id_not_found', {
          id: id,
        }),
      );
    }

    appointmentType.isActive = false;

    return await this.appointmentTypeRepository.save(appointmentType);
  }
}
