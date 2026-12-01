import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';

import { Appointment } from '../../appointments/entities/appointment.entity';
import { AppointmentStatus } from '../../appointments/interfaces/AppointmentStatus.enum';
import { ClinicMembershipRole } from '../../clinic-memberships/interfaces/clinic-membership-role.enum';
import { PatientProfessionalAssignment } from '../../patient-assignments/entities/patient-professional-assignment.entity';
import { Patient } from '../entities/patient.entity';

import { PatientAccessQueries } from './patient-access.queries';
import {
  type ClinicAccessContext,
  PatientAccessService,
} from './patient-access.service';
import { PatientContactRedactor } from './patient-contact.redactor';
import { PatientPermissionsPolicy } from './patient-permissions.policy';

describe('Patient access compatibility', () => {
  const context = (
    role: ClinicMembershipRole,
    permissionsJson = {},
  ): ClinicAccessContext => ({
    clinicId: 'clinic',
    membershipId: 'member',
    role,
    permissionsJson,
  });
  const patients = { findOne: jest.fn() };
  const assignments = { findOne: jest.fn() };
  const query = {
    select: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn(),
  };
  let service: PatientAccessService;

  beforeEach(async () => {
    jest.clearAllMocks();
    patients.findOne.mockResolvedValue({ id: 'patient' });
    assignments.findOne.mockResolvedValue(null);
    query.getOne.mockResolvedValue(null);
    const module = await Test.createTestingModule({
      providers: [
        PatientPermissionsPolicy,
        PatientAccessQueries,
        PatientContactRedactor,
        PatientAccessService,
        { provide: getRepositoryToken(Patient), useValue: patients },
        {
          provide: getRepositoryToken(Appointment),
          useValue: { createQueryBuilder: () => query },
        },
        {
          provide: getRepositoryToken(PatientProfessionalAssignment),
          useValue: assignments,
        },
      ],
    }).compile();

    service = module.get(PatientAccessService);
  });

  it.each([
    [ClinicMembershipRole.owner, true, true],
    [ClinicMembershipRole.admin, true, true],
    [ClinicMembershipRole.receptionist, true, true],
    [ClinicMembershipRole.odontologist, true, false],
    [ClinicMembershipRole.specialist, false, false],
    [ClinicMembershipRole.assistant, false, false],
  ])('preserves defaults for %s', (role, allPatients, contact) => {
    expect(service.canViewAllPatients(context(role))).toBe(allPatients);
    expect(service.canViewPatientContact(context(role))).toBe(contact);
  });

  it('keeps primary-role list access even with an explicit managePatients denial', () => {
    const owner = context(ClinicMembershipRole.owner, {
      canManagePatients: false,
    });

    expect(service.canViewAllPatients(owner)).toBe(true);
    expect(service.canManagePatients(owner)).toBe(false);
  });

  it('checks clinic existence before assignment permissions', async () => {
    patients.findOne.mockResolvedValue(null);
    await expect(
      service.assertPatientAccessible(
        context(ClinicMembershipRole.owner),
        'patient',
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(assignments.findOne).not.toHaveBeenCalled();
  });

  it.each(['permanent', 'appointment'])(
    'allows secondary-role %s assignment',
    async (source) => {
      if (source === 'permanent')
        assignments.findOne.mockResolvedValue({ id: 'assignment' });
      else query.getOne.mockResolvedValue({ id: 'appointment' });

      await expect(
        service.assertPatientAccessible(
          context(ClinicMembershipRole.specialist),
          'patient',
        ),
      ).resolves.toBeUndefined();
      expect(query.andWhere).toHaveBeenCalledWith(
        'appointment.status != :cancelled',
        { cancelled: AppointmentStatus.CANCELLED },
      );
    },
  );

  it('denies an unassigned secondary profile', async () => {
    await expect(
      service.assertPatientAccessible(
        context(ClinicMembershipRole.assistant),
        'patient',
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('redacts all contact fields in place while retaining clinical fields', () => {
    const contact = {
      email: 'mail',
      phone: 'phone',
      address: 'address',
      streetAddress: 'street',
      addressNumber: '1',
      neighborhood: 'area',
      city: 'city',
      postalCode: 'zip',
      emergencyContact: 'contact',
    };
    const patient = Object.assign(new Patient(), contact, {
      firstName: 'Patient',
    });

    expect(
      service.sanitizePatient(
        patient,
        context(ClinicMembershipRole.specialist),
      ),
    ).toBe(patient);
    expect(patient.firstName).toBe('Patient');
    for (const field of Object.keys(contact))
      expect(Reflect.get(patient, field)).toBeNull();
    expect(
      service.sanitizePatient(null, context(ClinicMembershipRole.specialist)),
    ).toBeNull();
  });
});
