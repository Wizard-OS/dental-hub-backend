import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { AppointmentAvailabilityService } from '../clinics/appointment-availability.service';
import { ListQueryDto } from '../common/dtos/list-query.dto';
import { apiMessage } from '../common/i18n/api-message';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';

import { throwAppointmentPersistenceError } from './appointment-persistence-errors';
import { AppointmentQueriesService } from './appointment-queries.service';
import { AppointmentScopeService } from './appointment-scope.service';
import { AppointmentTypesService } from './appointment-types.service';
import {
  ensureClinicScope,
  validateTimeWindow,
} from './appointment-validation';
import { CreateAppointmentDto } from './dto/create-appointment.dto';
import { CreateAppointmentTypeDto } from './dto/create-appointment-type.dto';
import { QueryAgendaAppointmentsDto } from './dto/query-agenda-appointments.dto';
import { UpdateAppointmentDto } from './dto/update-appointment.dto';
import { UpdateAppointmentTypeDto } from './dto/update-appointment-type.dto';
import { Appointment } from './entities/appointment.entity';
import { AppointmentConfirmationStatus } from './interfaces/appointment-confirmation-status.enum';
import { AppointmentStatus } from './interfaces/AppointmentStatus.enum';

@Injectable()
export class AppointmentsService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly patientAccessService: PatientAccessService,
    private readonly appointmentAvailabilityService: AppointmentAvailabilityService,
    private readonly scope: AppointmentScopeService,
    private readonly queries: AppointmentQueriesService,
    private readonly types: AppointmentTypesService,
  ) {}

  async create(context: ClinicAccessContext, dto: CreateAppointmentDto) {
    if (!this.patientAccessService.canManagePatients(context)) {
      this.patientAccessService.assertCanManageClinical(context);
      await this.patientAccessService.assertPatientAccessible(
        context,
        dto.patientId,
      );
    }

    ensureClinicScope(context.clinicId, dto.clinicId);
    validateTimeWindow(dto.startTime, dto.endTime);

    await this.scope.assertPatientInClinic(dto.patientId, context.clinicId);
    await this.scope.assertMembershipInClinic(
      dto.professionalMembershipId,
      context.clinicId,
    );
    await this.scope.assertUserMembershipInClinic(
      dto.dentistId,
      context.clinicId,
    );
    await this.scope.assertAppointmentTypeInClinic(
      dto.appointmentTypeId,
      context.clinicId,
    );

    const professionalMembershipId =
      await this.scope.resolveProfessionalMembershipId(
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

    await this.scope.assertNoOverlap(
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
      throwAppointmentPersistenceError(error);
    }
  }

  async update(
    context: ClinicAccessContext,
    id: string,
    dto: UpdateAppointmentDto,
  ) {
    if (!this.patientAccessService.canManagePatients(context)) {
      this.patientAccessService.assertCanManageClinical(context);
    }

    const appointment = await this.queries.findOne(context, id);

    const nextStart = dto.startTime ?? appointment.startTime;
    const nextEnd = dto.endTime ?? appointment.endTime;

    validateTimeWindow(nextStart, nextEnd);

    if (dto.patientId)
      await this.scope.assertPatientInClinic(dto.patientId, context.clinicId);

    if (dto.professionalMembershipId !== undefined) {
      await this.scope.assertMembershipInClinic(
        dto.professionalMembershipId,
        context.clinicId,
      );
    }

    if (dto.dentistId !== undefined) {
      await this.scope.assertUserMembershipInClinic(
        dto.dentistId,
        context.clinicId,
      );
    }

    if (dto.appointmentTypeId !== undefined) {
      await this.scope.assertAppointmentTypeInClinic(
        dto.appointmentTypeId,
        context.clinicId,
      );
    }

    const nextProfessionalMembershipId =
      await this.scope.resolveProfessionalMembershipId(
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

    await this.scope.assertNoOverlap(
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
      throwAppointmentPersistenceError(error);
    }
  }

  async remove(context: ClinicAccessContext, id: string) {
    this.patientAccessService.assertCanManagePatients(context);
    const appointment = await this.queries.findOne(context, id);

    await this.appointmentRepository.remove(appointment);

    return {
      message: apiMessage('api.messages.appointment_removed', { id: id }),
    };
  }

  findAll(context: ClinicAccessContext, pagination = new ListQueryDto()) {
    return this.queries.findAll(context, pagination);
  }

  findAgenda(
    context: ClinicAccessContext,
    queryDto: QueryAgendaAppointmentsDto,
  ) {
    return this.queries.findAgenda(context, queryDto);
  }

  findOne(context: ClinicAccessContext, id: string) {
    return this.queries.findOne(context, id);
  }

  createType(clinicId: string, dto: CreateAppointmentTypeDto) {
    return this.types.createType(clinicId, dto);
  }

  findTypes(clinicId: string, search?: string, includeInactive = false) {
    return this.types.findTypes(clinicId, search, includeInactive);
  }

  recentColors(clinicId: string) {
    return this.types.recentColors(clinicId);
  }

  findType(clinicId: string, id: string) {
    return this.types.findType(clinicId, id);
  }

  updateType(clinicId: string, id: string, dto: UpdateAppointmentTypeDto) {
    return this.types.updateType(clinicId, id, dto);
  }

  removeType(clinicId: string, id: string) {
    return this.types.removeType(clinicId, id);
  }
}
