import { Injectable } from '@nestjs/common';

import { ClinicPermission } from '../../auth/interfaces';
import {
  hasClinicPermission,
  isPrimaryClinicRole,
} from '../../auth/utils/clinic-permissions';
import { ClinicMembershipRole } from '../../clinic-memberships/interfaces/clinic-membership-role.enum';

import type { ClinicAccessContext } from './patient-access.service';

@Injectable()
export class PatientPermissionsPolicy {
  constructor() {}

  canViewAllPatients(context: ClinicAccessContext): boolean {
    return (
      isPrimaryClinicRole(context.role) ||
      context.role === ClinicMembershipRole.receptionist ||
      hasClinicPermission(
        context.role,
        context.permissionsJson,
        ClinicPermission.managePatients,
      )
    );
  }

  canViewPatientContact(context: ClinicAccessContext): boolean {
    return hasClinicPermission(
      context.role,
      context.permissionsJson,
      ClinicPermission.viewPatientContact,
    );
  }

  canManagePatients(context: ClinicAccessContext): boolean {
    return hasClinicPermission(
      context.role,
      context.permissionsJson,
      ClinicPermission.managePatients,
    );
  }

  canManageClinical(context: ClinicAccessContext): boolean {
    return hasClinicPermission(
      context.role,
      context.permissionsJson,
      ClinicPermission.manageClinical,
    );
  }

  canManageFinancial(context: ClinicAccessContext): boolean {
    return hasClinicPermission(
      context.role,
      context.permissionsJson,
      ClinicPermission.manageFinancial,
    );
  }
}
