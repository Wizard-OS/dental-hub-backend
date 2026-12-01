import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { apiMessage } from '../common/i18n/api-message';
import { Patient } from '../patients/entities/patient.entity';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';
import { StorageProviderType } from '../storage/interfaces/storage-provider-type.enum';
import { StorageService } from '../storage/storage.service';

import { UpdatePatientFileDto } from './dto/update-patient-file.dto';
import { PatientFile } from './entities/patient-file.entity';
import { PatientFileStorageStatus } from './interfaces/patient-file-storage-status.enum';
import { PatientFileSyncSource } from './interfaces/patient-file-sync-source.enum';
import { PatientFileAccessService } from './patient-file-access.service';
import { PatientFileScopeService } from './services/patient-file-scope.service';
import { appendPatientFileSyncAudit } from './utils/patient-file-sync-audit.util';

@Injectable()
export class PatientFileMaintenanceService {
  constructor(
    @InjectRepository(PatientFile)
    private readonly patientFileRepository: Repository<PatientFile>,
    private readonly patientAccessService: PatientAccessService,
    private readonly storageService: StorageService,
    private readonly patientFileScope: PatientFileScopeService,
    private readonly fileAccess: PatientFileAccessService,
  ) {}

  async updateMetadata(
    context: ClinicAccessContext,
    id: string,
    dto: UpdatePatientFileDto,
  ) {
    this.patientAccessService.assertCanManageClinical(context);
    const patientFile = await this.fileAccess.findOne(context, id);
    const before = {
      name: patientFile.originalName,
      description: patientFile.description,
      type: patientFile.type,
    };
    const originalName = dto.originalName?.trim();

    if (originalName && /[\\/]/.test(originalName)) {
      throw new BadRequestException(
        apiMessage('api.messages.file_name_must_not_contain_a_path'),
      );
    }

    if (patientFile.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
      const patient = await this.patientFileScope.findPatientInClinic(
        patientFile.patientId,
        context.clinicId,
      );
      const updated = await this.storageService.updateDriveMetadata(
        patientFile,
        {
          name: originalName,
          description: dto.description,
          type: dto.type,
          clinicId: context.clinicId,
          clinicName: patient.clinic.name,
          patient,
        },
      );

      patientFile.storedName = updated.storedName;
      patientFile.driveFolderId = updated.driveFolderId ?? null;
      patientFile.driveModifiedAt = updated.driveModifiedAt ?? null;
      patientFile.externalMetadataJson = updated.externalMetadataJson ?? {};
    }

    if (dto.type) patientFile.type = dto.type;

    if (originalName) patientFile.originalName = originalName;

    if (dto.description !== undefined)
      patientFile.description = dto.description;

    patientFile.externalMetadataJson = appendPatientFileSyncAudit(
      patientFile.externalMetadataJson,
      {
        event: 'patient_file_metadata_updated',
        source: 'app',
        details: {
          membershipId: context.membershipId,
          before,
          after: {
            name: patientFile.originalName,
            description: patientFile.description,
            type: patientFile.type,
          },
        },
      },
    );
    delete patientFile.externalMetadataJson.syncConflict;
    patientFile.syncSource = PatientFileSyncSource.APP;
    patientFile.syncReviewRequired = false;
    patientFile.syncReviewReason = null;

    return this.patientFileRepository.save(patientFile);
  }

  async restoreFromDrive(context: ClinicAccessContext, id: string) {
    this.patientAccessService.assertCanManageClinical(context);
    const patientFile = await this.fileAccess.findOne(context, id);

    if (patientFile.storageProvider !== StorageProviderType.GOOGLE_DRIVE) {
      throw new BadRequestException(
        apiMessage('api.messages.only_google_drive_files_can_be_restored'),
      );
    }

    const updated = await this.storageService.restoreDriveFile(patientFile);

    patientFile.storageStatus = PatientFileStorageStatus.AVAILABLE;
    patientFile.syncSource = PatientFileSyncSource.APP;
    patientFile.syncReviewRequired = false;
    patientFile.syncReviewReason = null;
    patientFile.originalName = updated.storedName;
    patientFile.storedName = updated.storedName;
    patientFile.size = updated.size;
    patientFile.mimeType = updated.mimeType;
    patientFile.driveFolderId =
      updated.driveFolderId ?? patientFile.driveFolderId;
    patientFile.driveModifiedAt = updated.driveModifiedAt ?? null;
    patientFile.externalMetadataJson = updated.externalMetadataJson ?? {};
    patientFile.externalMetadataJson = appendPatientFileSyncAudit(
      patientFile.externalMetadataJson,
      {
        event: 'patient_file_restored_from_drive_trash',
        source: 'app',
        details: { membershipId: context.membershipId },
      },
    );

    return this.patientFileRepository.save(patientFile);
  }

  async remove(
    context: ClinicAccessContext,
    id: string,
    confirmDriveTrash = false,
  ) {
    this.patientAccessService.assertCanManageClinical(context);
    const patientFile = await this.fileAccess.findOne(context, id);

    if (
      patientFile.storageProvider === StorageProviderType.GOOGLE_DRIVE &&
      !confirmDriveTrash
    )
      throw new ConflictException({
        code: 'DRIVE_TRASH_CONFIRMATION_REQUIRED',
        message: apiMessage(
          'api.messages.confirm_that_this_file_should_be_moved_to_google_drive_trash',
        ),
      });

    await this.storageService.markUnavailable(patientFile.storageProvider, {
      clinicId: context.clinicId,
      storedName: patientFile.storedName,
      driveFileId: patientFile.driveFileId,
      storageIntegrationId: patientFile.storageIntegrationId,
    });

    patientFile.storageStatus = PatientFileStorageStatus.UNAVAILABLE;

    if (patientFile.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
      patientFile.externalMetadataJson = appendPatientFileSyncAudit(
        patientFile.externalMetadataJson,
        {
          event: 'patient_file_moved_to_drive_trash',
          source: 'app',
          details: { membershipId: context.membershipId },
        },
      );
      patientFile.syncSource = PatientFileSyncSource.APP;
      patientFile.syncReviewRequired = false;
      patientFile.syncReviewReason = null;
    }

    await this.patientFileRepository.manager.transaction(async (manager) => {
      await manager.getRepository(PatientFile).save(patientFile);
      await manager
        .getRepository(Patient)
        .update(
          { id: patientFile.patientId, profilePhotoFileId: patientFile.id },
          { profilePhotoFileId: null, profilePhotoUrl: null },
        );
    });

    if (patientFile.storageProvider === StorageProviderType.LOCAL) {
      await this.patientFileRepository.softRemove(patientFile);
    }

    return {
      message: apiMessage('api.messages.patient_file_deleted', { id: id }),
    };
  }
}
