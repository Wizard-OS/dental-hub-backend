import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import { IsIn, IsOptional, IsUUID } from 'class-validator';

import {
  AuthClinic,
  ClinicPermissions,
  GetClinicId,
  GetUser,
} from '../../auth/decorators';
import { ClinicPermission } from '../../auth/interfaces';
import { PaginationDto } from '../../common/dtos/pagination.dto';
import { MessagingConversations } from '../application/conversations.use-cases';

import { messagingHttpResult } from './messaging-connections.controller';

class ConversationQuery extends PaginationDto {
  @ApiPropertyOptional({ enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  unmatched?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() patientId?: string;
}
class AssociatePatientDto {
  @ApiProperty() @IsUUID() patientId: string;
}
class ReadConversationDto {
  @ApiProperty() @IsUUID() messageId: string;
}

@ApiTags('Clinical Conversations')
@ApiBearerAuth()
@ApiSecurity('x-clinic-id')
@AuthClinic()
@ClinicPermissions(ClinicPermission.viewPatientContact)
@Controller('messenger/conversations')
export class MessagingConversationsController {
  constructor(private readonly conversations: MessagingConversations) {}

  @Get() list(
    @GetClinicId() clinicId: string,
    @GetUser('id') userId: string,
    @Query() query: ConversationQuery,
  ) {
    return this.conversations.list(clinicId, userId, {
      offset: query.offset ?? 0,
      limit: query.limit ?? 50,
      unmatched: query.unmatched === 'true',
      patientId: query.patientId,
    });
  }

  @Get(':id') find(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return messagingHttpResult(() => this.conversations.find(clinicId, id));
  }

  @Get(':id/messages') messages(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Query() query: PaginationDto,
  ) {
    return messagingHttpResult(() =>
      this.conversations.messages(
        clinicId,
        id,
        query.offset ?? 0,
        query.limit ?? 50,
      ),
    );
  }

  @Post(':id/read') read(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @GetUser('id') userId: string,
    @Body() dto: ReadConversationDto,
  ) {
    return messagingHttpResult(() =>
      this.conversations.markRead(clinicId, id, userId, dto.messageId),
    );
  }

  @Patch(':id/patient') associate(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssociatePatientDto,
  ) {
    return messagingHttpResult(() =>
      this.conversations.associate(clinicId, id, dto.patientId),
    );
  }
}
