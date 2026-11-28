import {
  Body,
  Controller,
  Delete,
  Get,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';

import {
  Auth,
  AuthClinic,
  ClinicPermissions,
  ClinicRoles,
  GetClinicId,
  GetClinicMembershipId,
  GetClinicMembershipRole,
  GetClinicPermissions,
  GetUser,
} from '../auth/decorators';
import { ClinicPermission } from '../auth/interfaces';
import { ClinicMembershipRole } from '../clinic-memberships/interfaces/clinic-membership-role.enum';

import { ClinicsService } from './clinics.service';
import { CreateClinicDto } from './dto/create-clinic.dto';
import { UpdateAppointmentSettingsDto } from './dto/update-appointment-settings.dto';
import { UpdateClinicDto } from './dto/update-clinic.dto';

@ApiTags('Clinics')
@ApiBearerAuth()
@Controller('clinics')
@Auth()
export class ClinicsController {
  constructor(private readonly clinicsService: ClinicsService) {}

  @Post()
  @ApiOperation({ summary: 'Crear clínica' })
  @ApiResponse({ status: HttpStatus.CREATED, description: 'Clínica creada' })
  create(
    @GetUser('id') userId: string,
    @Body() createClinicDto: CreateClinicDto,
  ) {
    return this.clinicsService.create(userId, createClinicDto);
  }

  @Get()
  @ApiOperation({ summary: 'Listar clínicas del usuario autenticado' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Lista de clínicas' })
  findAll(@GetUser('id') userId: string) {
    return this.clinicsService.findAllForUser(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtener clínica por ID' })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Clínica encontrada' })
  @ApiResponse({
    status: HttpStatus.NOT_FOUND,
    description: 'Clínica no encontrada',
  })
  findOne(@GetUser('id') userId: string, @Param('id') id: string) {
    return this.clinicsService.findOneForUser(userId, id);
  }

  @Get(':id/appointment-settings')
  @AuthClinic()
  @ApiSecurity('x-clinic-id')
  @ApiOperation({ summary: 'Obtener configuración de agenda de la clínica' })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Configuración de agenda',
  })
  getAppointmentSettings(
    @GetClinicId() clinicId: string,
    @Param('id') id: string,
  ) {
    return this.clinicsService.getAppointmentSettings(clinicId, id);
  }

  @Patch(':id/appointment-settings')
  @AuthClinic()
  @ClinicPermissions(ClinicPermission.manageSchedule)
  @ApiSecurity('x-clinic-id')
  @ApiOperation({ summary: 'Actualizar configuración de agenda de la clínica' })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Configuración de agenda guardada',
  })
  updateAppointmentSettings(
    @GetClinicId() clinicId: string,
    @Param('id') id: string,
    @Body() dto: UpdateAppointmentSettingsDto,
  ) {
    return this.clinicsService.updateAppointmentSettings(clinicId, id, dto);
  }

  @Get(':id/professionals/:membershipId/appointment-settings')
  @AuthClinic()
  @ApiSecurity('x-clinic-id')
  @ApiOperation({
    summary: 'Obtener configuración de agenda de un profesional',
  })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiParam({
    name: 'membershipId',
    description: 'UUID de la membresía del profesional',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Configuración de agenda combinada con herencia de clínica',
  })
  getProfessionalAppointmentSettings(
    @GetClinicId() clinicId: string,
    @GetClinicMembershipId() requesterMembershipId: string,
    @GetClinicMembershipRole() role: ClinicMembershipRole,
    @GetClinicPermissions() permissionsJson: Record<string, boolean>,
    @Param('id') id: string,
    @Param('membershipId') membershipId: string,
  ) {
    return this.clinicsService.getProfessionalAppointmentSettings(
      { clinicId, membershipId: requesterMembershipId, role, permissionsJson },
      id,
      membershipId,
    );
  }

  @Patch(':id/professionals/:membershipId/appointment-settings')
  @AuthClinic()
  @ApiSecurity('x-clinic-id')
  @ApiOperation({
    summary: 'Actualizar configuración de agenda de un profesional',
  })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiParam({
    name: 'membershipId',
    description: 'UUID de la membresía del profesional',
  })
  @ApiResponse({
    status: HttpStatus.OK,
    description: 'Configuración de agenda del profesional guardada',
  })
  updateProfessionalAppointmentSettings(
    @GetClinicId() clinicId: string,
    @GetClinicMembershipId() requesterMembershipId: string,
    @GetClinicMembershipRole() role: ClinicMembershipRole,
    @GetClinicPermissions() permissionsJson: Record<string, boolean>,
    @Param('id') id: string,
    @Param('membershipId') membershipId: string,
    @Body() dto: UpdateAppointmentSettingsDto,
  ) {
    return this.clinicsService.updateProfessionalAppointmentSettings(
      { clinicId, membershipId: requesterMembershipId, role, permissionsJson },
      id,
      membershipId,
      dto,
    );
  }

  @Patch(':id')
  @AuthClinic()
  @ClinicRoles(ClinicMembershipRole.owner, ClinicMembershipRole.admin)
  @ApiSecurity('x-clinic-id')
  @ApiOperation({ summary: 'Actualizar clínica' })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Clínica actualizada' })
  update(
    @GetClinicId() clinicId: string,
    @Param('id') id: string,
    @Body() updateClinicDto: UpdateClinicDto,
  ) {
    return this.clinicsService.update(clinicId, id, updateClinicDto);
  }

  @Delete(':id')
  @AuthClinic()
  @ClinicRoles(ClinicMembershipRole.owner)
  @ApiSecurity('x-clinic-id')
  @ApiOperation({ summary: 'Eliminar clínica' })
  @ApiParam({ name: 'id', description: 'UUID de la clínica' })
  @ApiResponse({ status: HttpStatus.OK, description: 'Clínica eliminada' })
  remove(@GetClinicId() clinicId: string, @Param('id') id: string) {
    return this.clinicsService.remove(clinicId, id);
  }
}
