import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import {
  Brackets,
  type ObjectLiteral,
  Repository,
  SelectQueryBuilder,
} from 'typeorm';

import { Appointment } from '../../appointments/entities/appointment.entity';
import { AppointmentStatus } from '../../appointments/interfaces/AppointmentStatus.enum';
import { isSecondaryClinicRole } from '../../auth/utils/clinic-permissions';
import { PatientProfessionalAssignment } from '../../patient-assignments/entities/patient-professional-assignment.entity';

import type { ClinicAccessContext } from './patient-access.service';
import { PatientPermissionsPolicy } from './patient-permissions.policy';

@Injectable()
export class PatientAccessQueries {
  constructor(
    @InjectRepository(Appointment)
    private readonly appointmentRepository: Repository<Appointment>,
    @InjectRepository(PatientProfessionalAssignment)
    private readonly assignmentRepository: Repository<PatientProfessionalAssignment>,
    private readonly permissions: PatientPermissionsPolicy,
  ) {}

  async hasAssignedPatientAccess(
    context: ClinicAccessContext,
    patientId: string,
  ): Promise<boolean> {
    const [permanent, temporary] = await Promise.all([
      this.assignmentRepository.findOne({
        where: {
          clinicId: context.clinicId,
          patientId,
          professionalMembershipId: context.membershipId,
          isActive: true,
        },
        select: { id: true },
      }),
      this.appointmentRepository
        .createQueryBuilder('appointment')
        .select('appointment.id')
        .where('appointment.clinicId = :clinicId', {
          clinicId: context.clinicId,
        })
        .andWhere('appointment.patientId = :patientId', { patientId })
        .andWhere(
          'appointment.professionalMembershipId = :professionalMembershipId',
          { professionalMembershipId: context.membershipId },
        )
        .andWhere('appointment.status != :cancelled', {
          cancelled: AppointmentStatus.CANCELLED,
        })
        .getOne(),
    ]);

    return permanent != null || temporary != null;
  }

  applyPatientAccessFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    alias: string,
    context: ClinicAccessContext,
  ): SelectQueryBuilder<T> {
    query.andWhere(`${alias}.clinicId = :clinicId`, {
      clinicId: context.clinicId,
    });

    if (this.permissions.canViewAllPatients(context)) return query;

    if (!isSecondaryClinicRole(context.role)) return query.andWhere('1 = 0');

    const permanentAccessSubQuery = query
      .subQuery()
      .select('assignment."patientId"')
      .from(PatientProfessionalAssignment, 'assignment')
      .where('assignment."clinicId" = :clinicId')
      .andWhere('assignment."professionalMembershipId" = :membershipId')
      .andWhere('assignment."isActive" = true')
      .getQuery();
    const temporaryAccessSubQuery = query
      .subQuery()
      .select('appointment."patientId"')
      .from(Appointment, 'appointment')
      .where('appointment."clinicId" = :clinicId')
      .andWhere('appointment."professionalMembershipId" = :membershipId')
      .andWhere('appointment.status != :cancelled')
      .getQuery();

    query.andWhere(
      new Brackets((qb) => {
        qb.where(`${alias}.id IN ${permanentAccessSubQuery}`).orWhere(
          `${alias}.id IN ${temporaryAccessSubQuery}`,
        );
      }),
    );
    query.setParameters({
      membershipId: context.membershipId,
      cancelled: AppointmentStatus.CANCELLED,
    });

    return query;
  }
}
