import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { isUUID } from 'class-validator';
import { Repository } from 'typeorm';

import { AppointmentAvailabilityService } from '../clinics/appointment-availability.service';
import { ListQueryDto } from '../common/dtos/list-query.dto';
import { apiMessage } from '../common/i18n/api-message';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';

import { AppointmentScopeService } from './appointment-scope.service';
import { validateTimeWindow } from './appointment-validation';
import { QueryAgendaAppointmentsDto } from './dto/query-agenda-appointments.dto';
import { Appointment } from './entities/appointment.entity';

@Injectable()
export class AppointmentQueriesService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    private readonly patientAccessService: PatientAccessService,
    private readonly appointmentAvailabilityService: AppointmentAvailabilityService,
    private readonly scope: AppointmentScopeService,
  ) {}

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

    validateTimeWindow(from, to);

    if (
      !this.patientAccessService.canViewAllPatients(context) &&
      queryDto.professionalMembershipId !== context.membershipId
    ) {
      throw new ForbiddenException(
        apiMessage('api.messages.cannot_view_this_professional_agenda'),
      );
    }

    await this.scope.assertMembershipInClinic(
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
}
