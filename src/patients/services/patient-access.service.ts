import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { type ObjectLiteral, Repository, SelectQueryBuilder } from 'typeorm';

import { isSecondaryClinicRole } from '../../auth/utils/clinic-permissions';
import { ClinicMembershipRole } from '../../clinic-memberships/interfaces/clinic-membership-role.enum';
import { apiMessage } from '../../common/i18n/api-message';
import { Patient } from '../entities/patient.entity';

import { PatientAccessQueries } from './patient-access.queries';
import { PatientContactRedactor } from './patient-contact.redactor';
import { PatientPermissionsPolicy } from './patient-permissions.policy';

export interface ClinicAccessContext {
  clinicId: string;
  membershipId: string;
  role: ClinicMembershipRole;
  permissionsJson?: Record<string, boolean>;
}

@Injectable()
export class PatientAccessService {
  constructor(
    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,
    private readonly permissions: PatientPermissionsPolicy,
    private readonly queries: PatientAccessQueries,
    private readonly redactor: PatientContactRedactor,
  ) {}

  assertCanManagePatients(context: ClinicAccessContext) {
    if (!this.permissions.canManagePatients(context)) {
      throw new ForbiddenException(
        apiMessage('api.messages.user_cannot_manage_patients'),
      );
    }
  }

  assertCanManageClinical(context: ClinicAccessContext) {
    if (!this.permissions.canManageClinical(context)) {
      throw new ForbiddenException(
        apiMessage('api.messages.user_cannot_edit_clinical_records'),
      );
    }
  }

  assertCanManageFinancial(context: ClinicAccessContext) {
    if (!this.permissions.canManageFinancial(context)) {
      throw new ForbiddenException(
        apiMessage('api.messages.user_cannot_access_financial_data'),
      );
    }
  }

  async assertPatientAccessible(
    context: ClinicAccessContext,
    patientId: string,
  ) {
    const patient = await this.patientRepository.findOne({
      where: { id: patientId, clinicId: context.clinicId },
      select: { id: true },
    });

    if (!patient) {
      throw new NotFoundException(
        apiMessage('api.messages.patient_by_id_does_not_belong_to_clinic', {
          patientId: patientId,
        }),
      );
    }

    if (this.permissions.canViewAllPatients(context)) return;

    if (
      isSecondaryClinicRole(context.role) &&
      (await this.queries.hasAssignedPatientAccess(context, patientId))
    ) {
      return;
    }

    throw new ForbiddenException(
      apiMessage('api.messages.patient_is_not_assigned_to_this_profile'),
    );
  }

  canViewAllPatients(context: ClinicAccessContext): boolean {
    return this.permissions.canViewAllPatients(context);
  }

  canViewPatientContact(context: ClinicAccessContext): boolean {
    return this.permissions.canViewPatientContact(context);
  }

  canManagePatients(context: ClinicAccessContext): boolean {
    return this.permissions.canManagePatients(context);
  }

  canManageClinical(context: ClinicAccessContext): boolean {
    return this.permissions.canManageClinical(context);
  }

  canManageFinancial(context: ClinicAccessContext): boolean {
    return this.permissions.canManageFinancial(context);
  }

  hasAssignedPatientAccess(
    context: ClinicAccessContext,
    patientId: string,
  ): Promise<boolean> {
    return this.queries.hasAssignedPatientAccess(context, patientId);
  }

  applyPatientAccessFilter<T extends ObjectLiteral>(
    query: SelectQueryBuilder<T>,
    alias: string,
    context: ClinicAccessContext,
  ): SelectQueryBuilder<T> {
    return this.queries.applyPatientAccessFilter(query, alias, context);
  }

  sanitizePatient<T extends Patient | null | undefined>(
    patient: T,
    context: ClinicAccessContext,
  ): T {
    return this.redactor.sanitizePatient(patient, context);
  }

  sanitizePatients<T extends Patient>(
    patients: T[],
    context: ClinicAccessContext,
  ): T[] {
    return this.redactor.sanitizePatients(patients, context);
  }
}
