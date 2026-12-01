import { BadRequestException } from '@nestjs/common';

import { apiMessage } from '../common/i18n/api-message';

export function ensureClinicScope(
  headerClinicId: string,
  bodyClinicId?: string,
) {
  if (bodyClinicId && headerClinicId !== bodyClinicId) {
    throw new BadRequestException(
      apiMessage('api.messages.clinicid_does_not_match_x_clinic_id_scope'),
    );
  }
}

export function validateTimeWindow(startTime: Date, endTime: Date) {
  if (new Date(startTime) >= new Date(endTime)) {
    throw new BadRequestException(
      apiMessage('api.messages.starttime_must_be_before_endtime'),
    );
  }
}
