import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { ClinicMembership } from '../clinic-memberships/entities/clinic-membership.entity';
import { apiMessage } from '../common/i18n/api-message';
import { Patient } from '../patients/entities/patient.entity';

import { Appointment } from './entities/appointment.entity';
import { AppointmentType } from './entities/appointment-type.entity';
import { AppointmentStatus } from './interfaces/AppointmentStatus.enum';

@Injectable()
export class AppointmentScopeService {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    @InjectRepository(AppointmentType)
    private readonly appointmentTypeRepository: Repository<AppointmentType>,
    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,
    @InjectRepository(ClinicMembership)
    private readonly clinicMembershipRepository: Repository<ClinicMembership>,
  ) {}

  async assertPatientInClinic(patientId: string, clinicId: string) {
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

  async assertMembershipInClinic(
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

  async assertUserMembershipInClinic(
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

  async assertAppointmentTypeInClinic(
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

  async resolveProfessionalMembershipId(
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

  async assertNoOverlap(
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
}
