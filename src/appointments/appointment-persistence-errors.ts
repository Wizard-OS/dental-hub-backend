import {
  BadRequestException,
  InternalServerErrorException,
} from '@nestjs/common';

import { apiMessage } from '../common/i18n/api-message';

export function throwAppointmentPersistenceError(error: unknown): never {
  const databaseError = readAppointmentDatabaseError(error);

  if (databaseError.code === '23P01') {
    throw new BadRequestException(
      apiMessage('api.messages.appointment_overlaps_with_an_existing_slot'),
    );
  }

  if (databaseError.code === '23505') {
    throw new BadRequestException(apiMessage('api.messages.duplicate_record'));
  }

  throw new InternalServerErrorException(
    apiMessage('api.messages.please_check_server_logs'),
  );
}

function readAppointmentDatabaseError(error: unknown): {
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
