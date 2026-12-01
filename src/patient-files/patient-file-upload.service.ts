import { randomUUID } from 'crypto';

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { deleteUploadedFile } from '../common/files/upload-cleanup';
import type { UploadedFile } from '../common/files/uploaded-file.interface';
import { Patient } from '../patients/entities/patient.entity';
import { ClinicAccessContext } from '../patients/services/patient-access.service';
import { StorageProviderType } from '../storage/interfaces/storage-provider-type.enum';
import { StorageService } from '../storage/storage.service';

import { PatientFile } from './entities/patient-file.entity';
import { PatientFileStorageStatus } from './interfaces/patient-file-storage-status.enum';
import { PatientFileSyncSource } from './interfaces/patient-file-sync-source.enum';
import { PatientFileType } from './interfaces/patient-file-type.enum';
import { calculateChecksum } from './patient-file-upload';
import { appendPatientFileSyncAudit } from './utils/patient-file-sync-audit.util';

@Injectable()
export class PatientFileUploadService {
  constructor(
    @InjectRepository(PatientFile)
    private readonly patientFileRepository: Repository<PatientFile>,
    private readonly storageService: StorageService,
  ) {}

  async uploadAndSaveFile(input: {
    context: ClinicAccessContext;
    patient: Patient;
    patientId: string;
    uploadedByMembershipId: string;
    file: UploadedFile;
    baseUrl: string;
    type: PatientFileType;
    description?: string | null;
    appointmentId?: string | null;
    clinicalNoteId?: string | null;
    treatmentId?: string | null;
    generatedDocumentId?: string;
  }) {
    const id = randomUUID();
    const checksum = await calculateChecksum(input.file.path);
    const storageResult = await this.storageService.upload({
      uploadedByMembershipId: input.uploadedByMembershipId,
      clinicId: input.context.clinicId,
      clinicName: input.patient.clinic.name,
      patient: input.patient,
      fileId: id,
      file: input.file,
      type: input.type,
      description: input.description ?? null,
      checksum,
      baseUrl: input.baseUrl,
      relation: {
        appointmentId: input.appointmentId ?? null,
        clinicalNoteId: input.clinicalNoteId ?? null,
        treatmentId: input.treatmentId ?? null,
      },
    });

    try {
      const patientFile = this.patientFileRepository.create({
        id,
        patientId: input.patientId,
        generatedDocumentId: input.generatedDocumentId ?? null,
        appointmentId: input.appointmentId ?? null,
        clinicalNoteId: input.clinicalNoteId ?? null,
        treatmentId: input.treatmentId ?? null,
        uploadedByMembershipId: input.uploadedByMembershipId,
        uploadedByUserId: storageResult.uploadedByUserId ?? null,
        storageIntegrationId: storageResult.storageIntegrationId ?? null,
        type: input.type,
        description: input.description ?? null,
        originalName: input.file.originalname,
        storedName: storageResult.storedName,
        path: storageResult.path,
        url: storageResult.url,
        mimeType: storageResult.mimeType,
        size: storageResult.size,
        storageProvider: storageResult.storageProvider,
        storageStatus: PatientFileStorageStatus.AVAILABLE,
        syncSource: PatientFileSyncSource.APP,
        driveFileId: storageResult.driveFileId ?? null,
        driveFolderId: storageResult.driveFolderId ?? null,
        checksum,
        driveModifiedAt: storageResult.driveModifiedAt ?? null,
        externalMetadataJson: appendPatientFileSyncAudit(
          storageResult.externalMetadataJson,
          {
            event: 'patient_file_uploaded',
            source: 'app',
            details: {
              membershipId: input.uploadedByMembershipId,
              patientId: input.patientId,
              type: input.type,
            },
          },
        ),
      });
      const saved = await this.patientFileRepository.save(patientFile);

      if (storageResult.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
        await deleteUploadedFile(input.file.path);
      }

      return saved;
    } catch (error) {
      try {
        await this.storageService.markUnavailable(
          storageResult.storageProvider,
          {
            clinicId: input.context.clinicId,
            storedName: storageResult.storedName,
            driveFileId: storageResult.driveFileId,
            storageIntegrationId: storageResult.storageIntegrationId,
          },
        );
      } catch (compensationError) {
        throw new AggregateError(
          [error, compensationError],
          'Patient file metadata persistence and storage compensation both failed',
          { cause: compensationError },
        );
      }

      throw error;
    }
  }

  async compensateStoredFile(patientFile: PatientFile, clinicId: string) {
    patientFile.storageStatus = PatientFileStorageStatus.UNAVAILABLE;

    if (patientFile.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
      patientFile.syncSource = PatientFileSyncSource.DRIVE_UPDATE;
    }

    await this.patientFileRepository.save(patientFile);
    await this.storageService.markUnavailable(patientFile.storageProvider, {
      clinicId,
      storedName: patientFile.storedName,
      driveFileId: patientFile.driveFileId,
      storageIntegrationId: patientFile.storageIntegrationId,
    });

    if (patientFile.storageProvider === StorageProviderType.LOCAL) {
      await this.patientFileRepository.softRemove(patientFile);
    }
  }
}
