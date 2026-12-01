import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Appointment } from '../appointments/entities/appointment.entity';
import { PatientProfessionalAssignment } from '../patient-assignments/entities/patient-professional-assignment.entity';

import { Patient } from './entities/patient.entity';
import { PatientsController } from './patients.controller';
import { PatientsService } from './patients.service';
import { PatientAccessQueries } from './services/patient-access.queries';
import { PatientAccessService } from './services/patient-access.service';
import { PatientContactRedactor } from './services/patient-contact.redactor';
import { PatientPermissionsPolicy } from './services/patient-permissions.policy';

@Module({
  controllers: [PatientsController],
  providers: [
    PatientPermissionsPolicy,
    PatientAccessQueries,
    PatientContactRedactor,
    PatientsService,
    PatientAccessService,
  ],
  imports: [
    TypeOrmModule.forFeature([
      Patient,
      Appointment,
      PatientProfessionalAssignment,
    ]),
  ],
  exports: [PatientAccessService],
})
export class PatientsModule {}
