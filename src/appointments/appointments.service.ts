import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { isUUID } from 'class-validator';
import { ILike, Repository } from 'typeorm';

import { ClinicMembership } from '../clinic-memberships/entities/clinic-membership.entity';
import { AppointmentAvailabilityService } from '../clinics/appointment-availability.service';
import { ListQueryDto } from '../common/dtos/list-query.dto';
import { apiMessage } from '../common/i18n/api-message';
import { Patient } from '../patients/entities/patient.entity';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';

import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { CreateAppointmentTypeDto } from './dto/create-appointment-type.dto';
import { QueryAgendaAppointmentsDto } from './dto/query-agenda-appointments.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { UpdateAppointmentTypeDto } from './dto/update-appointment-type.dto';
import { Appointment } from './entities/appointment.entity';
import { AppointmentType } from './entities/appointment-type.entity';
import { AppointmentConfirmationStatus } from './interfaces/appointment-confirmation-status.enum';
import { AppointmentStatus } from './interfaces/AppointmentStatus.enum';

@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,

    @InjectRepository(AppointmentType)
    private readonly appointmentTypeRepository: Repository<AppointmentType>,

    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,

    @InjectRepository(ClinicMembership)
    private readonly clinicMembershipRepository: Repository<ClinicMembership>,

    private readonly patientAccessService: PatientAccessService,

    private readonly appointmentAvailabilityService: AppointmentAvailabilityService,
  ) {}

  async create(context: ClinicAccessContext, dto: CreateAppointmentDto) {
    if (!this.patientAccessService.canManagePatients(context)) {
      this.patientAccessService.assertCanManageClinical(context);
      await this.patientAccessService.assertPatientAccessible(
        context,
        dto.patientId,
      );
    }

    this.ensureClinicScope(context.clinicId, dto.clinicId);
    this.validateTimeWindow(dto.startTime, dto.endTime);

    await this.assertPatientInClinic(dto.patientId, context.clinicId);
    await this.assertMembershipInClinic(
      dto.professionalMembershipId,
      context.clinicId,
    );
    await this.assertUserMembershipInClinic(dto.dentistId, context.clinicId);
    await this.assertAppointmentTypeInClinic(
      dto.appointmentTypeId,
      context.clinicId,
    );

    const professionalMembershipId = await this.resolveProfessionalMembershipId(
      context.clinicId,
      dto.professionalMembershipId,
      dto.dentistId,
    );
    const availability =
      await this.appointmentAvailabilityService.resolveProfessionalAvailability(
        context.clinicId,
        professionalMembershipId,
      );

    this.appointmentAvailabilityService.assertAppointmentWithinAvailability(
      availability,
      dto.startTime,
      dto.endTime,
    );

    await this.assertNoOverlap(
      context.clinicId,
      dto.startTime,
      dto.endTime,
      professionalMembershipId,
      dto.dentistId,
    );

    try {
      const appointment = this.appointmentRepository.create({
        ...dto,
        clinicId: context.clinicId,
        professionalMembershipId,
        status: dto.status ?? AppointmentStatus.SCHEDULED,
        confirmationStatus:
          dto.confirmationStatus ?? AppointmentConfirmationStatus.PENDING,
        rescheduleCount: dto.rescheduleCount ?? 0,
      });

      return await this.appointmentRepository.save(appointment);
    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  async findAll(context: ClinicAccessContext, pagination = new ListQueryDto()) {
    const query = this.appointmentRepository
      .createQueryBuilder('appointment')
      .leftJoinAndSelect('appointment.patient', 'patient')
      .leftJoinAndSelect('appointment.appointmentType', 'appointmentType')
      .leftJoinAndSelect(
        'appointment.professionalMembership',
        'professionalMembership',
      )
      .where('appointment.clinicId = :clinicId', {
        clinicId: context.clinicId,
      });

    if (!this.patientAccessService.canViewAllPatients(context)) {
      query.andWhere(
        'appointment.professionalMembershipId = :professionalMembershipId',
        { professionalMembershipId: context.membershipId },
      );
    }

    const [appointments, total] = await query
      .orderBy('appointment.startTime', 'ASC')
      .addOrderBy('appointment.id', 'ASC')
      .skip(pagination.offset)
      .take(pagination.limit)
      .getManyAndCount();

    for (const appointment of appointments) {
      if (appointment.patient) {
        this.patientAccessService.sanitizePatient(appointment.patient, context);
      }
    }

    return {
      items: appointments,
      total,
      limit: pagination.limit,
      offset: pagination.offset,
    };
  }

  async findAgenda(
    context: ClinicAccessContext,
    queryDto: QueryAgendaAppointmentsDto,
  ) {
    const from = new Date(queryDto.from);
    const to = new Date(queryDto.to);

    this.validateTimeWindow(from, to);

    if (
      !this.patientAccessService.canViewAllPatients(context) &&
      queryDto.professionalMembershipId !== context.membershipId
    ) {
      throw new ForbiddenException(
        apiMessage('api.messages.cannot_view_this_professional_agenda'),
      );
    }

    await this.assertMembershipInClinic(
      queryDto.professionalMembershipId,
      context.clinicId,
    );

    const availability =
      await this.appointmentAvailabilityService.resolveProfessionalAvailability(
        context.clinicId,
        queryDto.professionalMembershipId,
      );

    const appointments = await this.appointmentRepository
      .createQueryBuilder('appointment')
      .leftJoinAndSelect('appointment.patient', 'patient')
      .leftJoinAndSelect('appointment.appointmentType', 'appointmentType')
      .leftJoinAndSelect(
        'appointment.professionalMembership',
        'professionalMembership',
      )
      .where('appointment.clinicId = :clinicId', {
        clinicId: context.clinicId,
      })
      .andWhere(
        'appointment.professionalMembershipId = :professionalMembershipId',
        { professionalMembershipId: queryDto.professionalMembershipId },
      )
      .andWhere('appointment.startTime < :to', { to })
      .andWhere('appointment.endTime > :from', { from })
      .orderBy('appointment.startTime', 'ASC')
      .addOrderBy('appointment.id', 'ASC')
      .getMany();

    for (const appointment of appointments) {
      if (appointment.patient) {
        this.patientAccessService.sanitizePatient(appointment.patient, context);
      }
    }

    return {
      appointments,
      availability: {
        timezone: availability.timezone,
        ...availability.settings.availability,
        scheduling: availability.settings.scheduling,
      },
    };
  }

  async findOne(context: ClinicAccessContext, id: string) {
    if (!isUUID(id))
      throw new BadRequestException(
        apiMessage('api.messages.invalid_appointment_id'),
      );

    const appointment = await this.appointmentRepository.findOne({
      where: { id, clinicId: context.clinicId },
      relations: {
        patient: true,
        appointmentType: true,
        professionalMembership: true,
      },
    });

    if (!appointment) {
      throw new NotFoundException(
        apiMessage('api.messages.appointment_with_id_not_found', { id: id }),
      );
    }

    await this.patientAccessService.assertPatientAccessible(
      context,
      appointment.patientId,
    );

    if (appointment.patient) {
      this.patientAccessService.sanitizePatient(appointment.patient, context);
    }

    return appointment;
  }

  async update(
    context: ClinicAccessContext,
    id: string,
    dto: UpdateAppointmentDto,
  ) {
    if (!this.patientAccessService.canManagePatients(context)) {
      this.patientAccessService.assertCanManageClinical(context);
    }

    const appointment = await this.findOne(context, id);

    const nextStart = dto.startTime ?? appointment.startTime;
    const nextEnd = dto.endTime ?? appointment.endTime;

    this.validateTimeWindow(nextStart, nextEnd);

    if (dto.patientId)
      await this.assertPatientInClinic(dto.patientId, context.clinicId);

    if (dto.professionalMembershipId !== undefined) {
      await this.assertMembershipInClinic(
        dto.professionalMembershipId,
        context.clinicId,
      );
    }

    if (dto.dentistId !== undefined) {
      await this.assertUserMembershipInClinic(dto.dentistId, context.clinicId);
    }

    if (dto.appointmentTypeId !== undefined) {
      await this.assertAppointmentTypeInClinic(
        dto.appointmentTypeId,
        context.clinicId,
      );
    }

    const nextProfessionalMembershipId =
      await this.resolveProfessionalMembershipId(
        context.clinicId,
        dto.professionalMembershipId ?? appointment.professionalMembershipId,
        dto.dentistId ?? appointment.dentistId,
      );
    const availability =
      await this.appointmentAvailabilityService.resolveProfessionalAvailability(
        context.clinicId,
        nextProfessionalMembershipId,
      );

    this.appointmentAvailabilityService.assertAppointmentWithinAvailability(
      availability,
      nextStart,
      nextEnd,
    );

    await this.assertNoOverlap(
      context.clinicId,
      nextStart,
      nextEnd,
      nextProfessionalMembershipId,
      dto.dentistId ?? appointment.dentistId,
      id,
    );

    Object.assign(appointment, dto, {
      professionalMembershipId: nextProfessionalMembershipId,
    });

    try {
      return await this.appointmentRepository.save(appointment);
    } catch (error) {
      this.handleDBErrors(error);
    }
  }

  async remove(context: ClinicAccessContext, id: string) {
    this.patientAccessService.assertCanManagePatients(context);
    const appointment = await this.findOne(context, id);

    await this.appointmentRepository.remove(appointment);

    return {
      message: apiMessage('api.messages.appointment_removed', { id: id }),
    };
  }

  async createType(clinicId: string, dto: CreateAppointmentTypeDto) {
    this.ensureClinicScope(clinicId, dto.clinicId);
    try {
      const appointmentType = this.appointmentTypeRepository.create({
        ...dto,
        clinicId,
      });

      return await this.appointmentTypeRepository.save(appointmentType);
    } catch (error) {
      this.handleDBErrors(error);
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

    if (dto.clinicId) this.ensureClinicScope(clinicId, dto.clinicId);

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

  private ensureClinicScope(headerClinicId: string, bodyClinicId?: string) {
    if (bodyClinicId && headerClinicId !== bodyClinicId) {
      throw new BadRequestException(
        apiMessage('api.messages.clinicid_does_not_match_x_clinic_id_scope'),
      );
    }
  }

  private validateTimeWindow(startTime: Date, endTime: Date) {
    if (new Date(startTime) >= new Date(endTime)) {
      throw new BadRequestException(
        apiMessage('api.messages.starttime_must_be_before_endtime'),
      );
    }
  }

  private async assertPatientInClinic(patientId: string, clinicId: string) {
    const patient = await this.patientRepository.findOne({
      where: { id: patientId, clinicId },
      select: { id: true },
    });

    if (!patient) {
      throw new BadRequestException(
        apiMessage(
          'api.messages.patient_does_not_belong_to_the_requested_clinic',
        ),
      );
    }
  }

  private async assertMembershipInClinic(
    membershipId: string | undefined,
    clinicId: string,
  ) {
    if (!membershipId) return;

    const membership = await this.clinicMembershipRepository.findOne({
      where: { id: membershipId, clinicId, isActive: true },
      select: { id: true },
    });

    if (!membership) {
      throw new BadRequestException(
        apiMessage(
          'api.messages.professional_membership_does_not_belong_to_the_requested_clinic',
        ),
      );
    }
  }

  private async assertUserMembershipInClinic(
    userId: string | undefined,
    clinicId: string,
  ) {
    if (!userId) return;

    const membership = await this.clinicMembershipRepository.findOne({
      where: { userId, clinicId, isActive: true, user: { isActive: true } },
      relations: { user: true },
      select: { id: true },
    });

    if (!membership) {
      throw new BadRequestException(
        apiMessage(
          'api.messages.dentist_user_does_not_belong_to_the_requested_clinic',
        ),
      );
    }
  }

  private async assertAppointmentTypeInClinic(
    appointmentTypeId: string | undefined,
    clinicId: string,
  ) {
    if (!appointmentTypeId) return;

    const appointmentType = await this.appointmentTypeRepository.findOne({
      where: { id: appointmentTypeId, clinicId, isActive: true },
      select: { id: true },
    });

    if (!appointmentType) {
      throw new BadRequestException(
        apiMessage(
          'api.messages.appointment_type_does_not_belong_to_the_requested_clinic',
        ),
      );
    }
  }

  private async resolveProfessionalMembershipId(
    clinicId: string,
    professionalMembershipId?: string | null,
    dentistId?: string | null,
  ) {
    if (professionalMembershipId) {
      const membership = await this.clinicMembershipRepository.findOne({
        where: { id: professionalMembershipId, clinicId, isActive: true },
        select: { id: true, userId: true },
      });

      if (!membership) {
        throw new BadRequestException(
          apiMessage(
            'api.messages.professional_membership_does_not_belong_to_the_requested_clinic',
          ),
        );
      }

      if (dentistId && membership.userId !== dentistId) {
        throw new BadRequestException(
          apiMessage(
            'api.messages.dentistid_does_not_match_professionalmembershipid',
          ),
        );
      }

      return membership.id;
    }

    if (dentistId) {
      const membership = await this.clinicMembershipRepository.findOne({
        where: { userId: dentistId, clinicId, isActive: true },
        select: { id: true },
      });

      if (!membership) {
        throw new BadRequestException(
          apiMessage(
            'api.messages.dentist_user_does_not_have_an_active_membership_in_the_requested_clinic',
          ),
        );
      }

      return membership.id;
    }

    throw new BadRequestException(
      apiMessage(
        'api.messages.professionalmembershipid_or_dentistid_is_required_to_validate_availability',
      ),
    );
  }

  private async assertNoOverlap(
    clinicId: string,
    startTime: Date,
    endTime: Date,
    professionalMembershipId?: string,
    dentistId?: string,
    excludeAppointmentId?: string,
  ) {
    if (!professionalMembershipId && !dentistId) {
      return;
    }

    const overlapQuery = this.appointmentRepository
      .createQueryBuilder('appointment')
      .where('appointment.clinicId = :clinicId', { clinicId })
      .andWhere('appointment.startTime < :endTime', { endTime })
      .andWhere('appointment.endTime > :startTime', { startTime })
      .andWhere('appointment.status != :cancelled', {
        cancelled: AppointmentStatus.CANCELLED,
      });

    if (excludeAppointmentId) {
      overlapQuery.andWhere('appointment.id != :excludeAppointmentId', {
        excludeAppointmentId,
      });
    }

    if (professionalMembershipId && dentistId) {
      overlapQuery.andWhere(
        '(appointment.professionalMembershipId = :professionalMembershipId OR appointment.dentistId = :dentistId)',
        { professionalMembershipId, dentistId },
      );
    } else if (professionalMembershipId) {
      overlapQuery.andWhere(
        'appointment.professionalMembershipId = :professionalMembershipId',
        { professionalMembershipId },
      );
    } else if (dentistId) {
      overlapQuery.andWhere('appointment.dentistId = :dentistId', {
        dentistId,
      });
    }

    const overlap = await overlapQuery.getOne();

    if (overlap) {
      throw new BadRequestException(
        apiMessage('api.messages.appointment_overlaps_with_an_existing_slot'),
      );
    }
  }

  private handleDBErrors(error: unknown): never {
    const databaseError = this.databaseError(error);

    if (databaseError.code === '23P01') {
      throw new BadRequestException(
        apiMessage('api.messages.appointment_overlaps_with_an_existing_slot'),
      );
    }

    if (databaseError.code === '23505') {
      throw new BadRequestException(
        apiMessage('api.messages.duplicate_record'),
      );
    }

    throw new InternalServerErrorException(
      apiMessage('api.messages.please_check_server_logs'),
    );
  }

  private databaseError(error: unknown): {
    code?: string;
    detail?: string;
  } {
    if (!error || typeof error !== 'object') return {};

    const candidate = error as {
      code?: unknown;
      detail?: unknown;
      driverError?: { code?: unknown; detail?: unknown };
    };
    const driverError = candidate.driverError;

    return {
      code:
        typeof candidate.code === 'string'
          ? candidate.code
          : typeof driverError?.code === 'string'
            ? driverError.code
            : undefined,
      detail:
        typeof candidate.detail === 'string'
          ? candidate.detail
          : typeof driverError?.detail === 'string'
            ? driverError.detail
            : undefined,
    };
  }
}
