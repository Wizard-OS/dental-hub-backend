import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

import type { AuthenticatedRequest } from '../../auth/interfaces';
import { ClinicPermission } from '../../auth/interfaces';
import {
  hasClinicPermission,
  isPrimaryClinicRole,
} from '../../auth/utils/clinic-permissions';
@Injectable()
export class DocumentsAccessGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    if (
      isPrimaryClinicRole(request.clinicMembershipRole) ||
      hasClinicPermission(
        request.clinicMembershipRole,
        request.clinicPermissions,
        ClinicPermission.manageClinical,
      )
    )
      return true;

    throw new ForbiddenException(
      'Clinical permission is required to access documents',
    );
  }
}
