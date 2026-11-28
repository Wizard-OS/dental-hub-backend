import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import {
  AuthClinic,
  ClinicRoles,
  GetClinicId,
  GetClinicMembershipId,
} from '../../auth/decorators';
import { ClinicMembershipRole } from '../../clinic-memberships/interfaces/clinic-membership-role.enum';
import { Documents } from '../application/documents.use-cases';
import type { DocumentCategory, ProcedureKey } from '../domain/documents';
import {
  documentCategories,
  DocumentConflictError,
  DocumentNotFoundError,
  DocumentValidationError,
  procedureKeys,
} from '../domain/documents';

import { DocumentsAccessGuard } from './documents-access.guard';

export class CreateDocumentTemplateDto {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(200) title: string;
  @ApiProperty({ enum: documentCategories })
  @IsIn(documentCategories)
  category: DocumentCategory;
  @ApiProperty() @IsString() @MaxLength(2000) description: string;
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(100000) content: string;
}
class ConsentProcedureDto {
  @ApiProperty({ enum: procedureKeys }) @IsIn(procedureKeys) key: ProcedureKey;
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(200) title: string;
  @ApiProperty() @IsString() @MaxLength(100000) content: string;
}
export class SaveConsentDto {
  @ApiProperty() @IsInt() @Min(0) revision: number;
  @ApiProperty() @IsString() @MaxLength(100000) baseText: string;
  @ApiProperty({ type: [ConsentProcedureDto] })
  @IsArray()
  @ArrayMinSize(7)
  @ArrayMaxSize(7)
  @ValidateNested({ each: true })
  @Type(() => ConsentProcedureDto)
  procedures: ConsentProcedureDto[];
}

async function httpResult<T>(action: () => Promise<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof DocumentNotFoundError)
      throw new NotFoundException('Document template not found');

    if (error instanceof DocumentConflictError)
      throw new ConflictException(error.message);

    if (error instanceof DocumentValidationError)
      throw new BadRequestException(error.message);

    throw error;
  }
}

@ApiTags('Document Templates')
@ApiBearerAuth()
@ApiSecurity('x-clinic-id')
@AuthClinic()
@Controller('document-templates')
export class DocumentsController {
  constructor(private readonly documents: Documents) {}

  @Get()
  @UseGuards(DocumentsAccessGuard)
  list(@GetClinicId() clinicId: string) {
    return this.documents.list(clinicId);
  }

  @Get('consent-config')
  @UseGuards(DocumentsAccessGuard)
  consent(@GetClinicId() clinicId: string) {
    return this.documents.consent(clinicId);
  }

  @Put('consent-config')
  @ClinicRoles(ClinicMembershipRole.owner, ClinicMembershipRole.admin)
  saveConsent(
    @GetClinicId() clinicId: string,
    @GetClinicMembershipId() authorId: string,
    @Body() dto: SaveConsentDto,
  ) {
    return httpResult(() =>
      this.documents.saveConsent(clinicId, authorId, dto),
    );
  }

  @Get(':id')
  @UseGuards(DocumentsAccessGuard)
  find(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return httpResult(() => this.documents.find(clinicId, id));
  }

  @Post()
  @ClinicRoles(ClinicMembershipRole.owner, ClinicMembershipRole.admin)
  create(
    @GetClinicId() clinicId: string,
    @GetClinicMembershipId() authorId: string,
    @Body() dto: CreateDocumentTemplateDto,
  ) {
    return this.documents.create(clinicId, authorId, dto);
  }
}
