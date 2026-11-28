import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import { IsIn, IsObject } from 'class-validator';

import {
  AuthClinic,
  ClinicPermissions,
  GetClinicId,
} from '../../auth/decorators';
import { ClinicPermission } from '../../auth/interfaces';
import { MessagingConnections } from '../application/connections.use-cases';
import {
  type ClinicalChannel,
  type ContactPreference,
  MessagingNotFoundError,
  type MessagingProvider,
  MessagingValidationError,
  type StringFields,
} from '../domain/messaging';

class ConnectionDto {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  fields: StringFields;
}
class PreferenceDto {
  @ApiProperty({ enum: ['opted_in', 'opted_out', 'unknown'] })
  @IsIn(['opted_in', 'opted_out', 'unknown'])
  consent: ContactPreference['consent'];
}
export async function messagingHttpResult<T>(
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof MessagingNotFoundError)
      throw new NotFoundException('Messaging resource not found');

    if (error instanceof MessagingValidationError)
      throw new BadRequestException(error.message);

    throw error;
  }
}

function provider(value: string): MessagingProvider {
  if (value !== 'twilio' && value !== 'resend')
    throw new BadRequestException('Invalid provider');

  return value;
}

function channel(value: string): ClinicalChannel {
  if (value !== 'whatsapp' && value !== 'sms' && value !== 'email')
    throw new BadRequestException('Invalid channel');

  return value;
}

@ApiTags('Clinical Messaging Connections')
@ApiBearerAuth()
@ApiSecurity('x-clinic-id')
@AuthClinic()
@ClinicPermissions(ClinicPermission.manageClinic)
@Controller('messenger/connections')
export class MessagingConnectionsController {
  constructor(private readonly connections: MessagingConnections) {}

  @Get() list(@GetClinicId() clinicId: string) {
    return this.connections.list(clinicId);
  }

  @Put(':provider') configure(
    @GetClinicId() clinicId: string,
    @Param('provider') name: string,
    @Body() dto: ConnectionDto,
  ) {
    if (
      Object.keys(dto.fields).length > 12 ||
      Object.values(dto.fields).some(
        (v) => typeof v !== 'string' || v.length > 2048,
      )
    )
      throw new BadRequestException('Invalid provider fields');

    return messagingHttpResult(() =>
      this.connections.configure(clinicId, provider(name), dto.fields),
    );
  }

  @Post(':provider/verify') verify(
    @GetClinicId() clinicId: string,
    @Param('provider') name: string,
  ) {
    return messagingHttpResult(() =>
      this.connections.verify(clinicId, provider(name)),
    );
  }

  @Delete(':provider') disconnect(
    @GetClinicId() clinicId: string,
    @Param('provider') name: string,
  ) {
    return messagingHttpResult(() =>
      this.connections.disconnect(clinicId, provider(name)),
    );
  }
}
@ApiTags('Clinical Contact Preferences')
@ApiBearerAuth()
@ApiSecurity('x-clinic-id')
@AuthClinic()
@ClinicPermissions(ClinicPermission.viewPatientContact)
@Controller('messenger/patients/:patientId/preferences')
export class MessagingPreferencesController {
  constructor(private readonly connections: MessagingConnections) {}

  @Get() list(
    @GetClinicId() clinicId: string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
  ) {
    return messagingHttpResult(() =>
      this.connections.preferences(clinicId, patientId),
    );
  }

  @Put(':channel') set(
    @GetClinicId() clinicId: string,
    @Param('patientId', ParseUUIDPipe) patientId: string,
    @Param('channel') name: string,
    @Body() dto: PreferenceDto,
  ) {
    return messagingHttpResult(() =>
      this.connections.setPreference(
        clinicId,
        patientId,
        channel(name),
        dto.consent,
      ),
    );
  }
}
