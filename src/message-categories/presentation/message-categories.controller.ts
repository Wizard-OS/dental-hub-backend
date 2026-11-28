import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import { Transform } from 'class-transformer';
import { IsString, MaxLength, MinLength } from 'class-validator';

import {
  AuthClinic,
  ClinicPermissions,
  GetClinicId,
} from '../../auth/decorators';
import { ClinicPermission } from '../../auth/interfaces';
import { MessageCategoriesUseCases } from '../application/message-categories.use-cases';
import {
  CategoryArchivedError,
  CategoryNotFoundError,
} from '../domain/message-category';

export class CategoryNameDto {
  @ApiProperty({ minLength: 2, maxLength: 100 })
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  name: string;
}

export async function categoryHttpResult<T>(
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof CategoryNotFoundError)
      throw new NotFoundException('Message category not found');

    if (error instanceof CategoryArchivedError)
      throw new BadRequestException('Message category is archived');

    throw error;
  }
}

@ApiTags('Message Categories')
@ApiBearerAuth()
@ApiSecurity('x-clinic-id')
@AuthClinic()
@ClinicPermissions(ClinicPermission.viewPatientContact)
@Controller('message-categories')
export class MessageCategoriesController {
  constructor(private readonly categories: MessageCategoriesUseCases) {}

  @Get()
  list(@GetClinicId() clinicId: string) {
    return this.categories.list(clinicId);
  }

  @Post()
  create(@GetClinicId() clinicId: string, @Body() dto: CategoryNameDto) {
    return this.categories.create(clinicId, dto.name);
  }

  @Patch(':id')
  rename(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: CategoryNameDto,
  ) {
    return categoryHttpResult(() =>
      this.categories.rename(clinicId, id, dto.name),
    );
  }

  @Delete(':id')
  archive(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return categoryHttpResult(() =>
      this.categories.setArchived(clinicId, id, true),
    );
  }

  @Post(':id/restore')
  restore(
    @GetClinicId() clinicId: string,
    @Param('id', ParseUUIDPipe) id: string,
  ) {
    return categoryHttpResult(() =>
      this.categories.setArchived(clinicId, id, false),
    );
  }
}
