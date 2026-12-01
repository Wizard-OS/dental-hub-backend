import { Injectable } from '@nestjs/common';

import { Patient } from '../entities/patient.entity';

import type { ClinicAccessContext } from './patient-access.service';
import { PatientPermissionsPolicy } from './patient-permissions.policy';

@Injectable()
export class PatientContactRedactor {
  constructor(private readonly permissions: PatientPermissionsPolicy) {}

  sanitizePatient<T extends Patient | null | undefined>(
    patient: T,
    context: ClinicAccessContext,
  ): T {
    if (!patient || this.permissions.canViewPatientContact(context))
      return patient;

    const sanitized = patient as unknown as Record<string, unknown>;

    sanitized.email = null;
    sanitized.phone = null;
    sanitized.address = null;
    sanitized.streetAddress = null;
    sanitized.addressNumber = null;
    sanitized.neighborhood = null;
    sanitized.city = null;
    sanitized.postalCode = null;
    sanitized.emergencyContact = null;

    return patient;
  }

  sanitizePatients<T extends Patient>(
    patients: T[],
    context: ClinicAccessContext,
  ): T[] {
    return patients.map((patient) => this.sanitizePatient(patient, context));
  }
}
