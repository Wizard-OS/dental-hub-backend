import { ConflictException, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { ClinicMembership } from '../clinic-memberships/entities/clinic-membership.entity';
import { apiMessage } from '../common/i18n/api-message';
import { PatientFile } from '../patient-files/entities/patient-file.entity';
import { PatientFileType } from '../patient-files/interfaces/patient-file-type.enum';
import { Patient } from '../patients/entities/patient.entity';

import { PersonalDriveStorage } from './infrastructure/personal-drive-storage';
import { PatientFileDriveImport } from './interfaces/patient-file-drive-import.interface';
import {
  StorageUploadInput,
  StorageUploadResult,
} from './interfaces/storage-provider.interface';
import { StorageProviderType } from './interfaces/storage-provider-type.enum';
import { StorageProviderRegistry } from './storage-provider-registry.service';

@Injectable()
export class StorageService {
  constructor(
    @InjectRepository(ClinicMembership)
    private readonly memberships: Repository<ClinicMembership>,
    private readonly providerRegistry: StorageProviderRegistry,
    private readonly personalDrive: PersonalDriveStorage,
  ) {}

  async upload(input: StorageUploadInput): Promise<StorageUploadResult> {
    const uploader = await this.memberships.findOneBy({
      id: input.uploadedByMembershipId,
      clinicId: input.clinicId,
      isActive: true,
    });

    if (!uploader)
      throw new ConflictException({
        code: 'UPLOAD_IDENTITY_REQUIRED',
        message: apiMessage(
          'api.messages.the_uploader_membership_is_unavailable',
        ),
      });

    return this.personalDrive.upload(input, uploader.userId);
  }

  async importFromDrive(
    input: PatientFileDriveImport,
  ): Promise<StorageUploadResult> {
    const uploader = await this.memberships.findOneBy({
      id: input.uploadedByMembershipId,
      clinicId: input.clinicId,
      isActive: true,
    });

    if (!uploader)
      throw new ConflictException({
        code: 'UPLOAD_IDENTITY_REQUIRED',
        message: apiMessage(
          'api.messages.the_uploader_membership_is_unavailable',
        ),
      });

    return this.personalDrive.importFromDrive(input, uploader.userId);
  }

  rollbackDriveImport(result: StorageUploadResult) {
    return this.personalDrive.rollbackImport(result);
  }

  updateDriveMetadata(
    file: PatientFile,
    input: {
      name?: string;
      description?: string | null;
      type?: PatientFileType;
      clinicId: string;
      clinicName: string;
      patient: Patient;
    },
  ) {
    return this.personalDrive.updateMetadata(file, input);
  }

  restoreDriveFile(file: PatientFile) {
    return this.personalDrive.restore(file);
  }

  listDriveRevisions(file: PatientFile) {
    return this.personalDrive.listRevisions(file);
  }

  downloadDriveRevision(file: PatientFile, revisionId: string) {
    return this.personalDrive.downloadRevision(file, revisionId);
  }

  async markUnavailable(
    providerType: StorageProviderType,
    file: {
      clinicId: string;
      storedName: string;
      driveFileId?: string | null;
      storageIntegrationId?: string | null;
    },
  ): Promise<void> {
    if (file.storageIntegrationId && file.driveFileId)
      return this.personalDrive.trash(
        file.storageIntegrationId,
        file.driveFileId,
      );

    await this.providerRegistry.get(providerType).markUnavailable(file);
  }

  downloadDrive(file: PatientFile, clinicId: string) {
    return this.personalDrive.download(file, clinicId);
  }
}
