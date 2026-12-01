import { randomUUID } from 'crypto';

import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { User } from '../auth/entities/user.entity';
import { deleteUploadedFile } from '../common/files/upload-cleanup';
import { validateAndNormalizeUploadedFile } from '../common/files/upload-validation';
import type { UploadedFile } from '../common/files/uploaded-file.interface';
import { apiMessage } from '../common/i18n/api-message';
import { MembershipService } from '../membership/membership.service';
import { Patient } from '../patients/entities/patient.entity';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';
import { StorageService } from '../storage/storage.service';

import { CreatePatientFileDto } from './dto/create-patient-file.dto';
import { ImportPatientFileFromDriveDto } from './dto/import-patient-file-from-drive.dto';
import { UpdatePatientFileDto } from './dto/update-patient-file.dto';
import { PatientFile } from './entities/patient-file.entity';
import { PatientFileStorageStatus } from './interfaces/patient-file-storage-status.enum';
import { PatientFileSyncSource } from './interfaces/patient-file-sync-source.enum';
import { PatientFileType } from './interfaces/patient-file-type.enum';
import { PatientFileAccessService } from './patient-file-access.service';
import { PatientFileMaintenanceService } from './patient-file-maintenance.service';
import {
  calculateChecksum,
  inferFileType,
  toGeneratedUploadFile,
  withUploadCleanup,
} from './patient-file-upload';
import { PatientFileUploadService } from './patient-file-upload.service';
import { PatientFileScopeService } from './services/patient-file-scope.service';
import { appendPatientFileSyncAudit } from './utils/patient-file-sync-audit.util';

export interface GeneratedPatientFileInput {
  originalName: string;
  path: string;
  mimeType: string;
  size: number;
  type: PatientFileType;
  description?: string;
  appointmentId?: string | null;
  clinicalNoteId?: string | null;
  treatmentId?: string | null;
}

@Injectable()
export class PatientFilesService {
  constructor(
    @InjectRepository(PatientFile)
    private readonly patientFileRepository: Repository<PatientFile>,
    @InjectRepository(Patient)
    private readonly patientRepository: Repository<Patient>,
    private readonly patientAccessService: PatientAccessService,
    private readonly membershipService: MembershipService,
    private readonly storageService: StorageService,
    private readonly patientFileScope: PatientFileScopeService,
    private readonly patientFileUploadService: PatientFileUploadService,
    private readonly fileAccess: PatientFileAccessService,
    private readonly maintenance: PatientFileMaintenanceService,
  ) {}

  async create(
    context: ClinicAccessContext,
    patientId: string,
    uploadedByMembershipId: string,
    file: UploadedFile,
    baseUrl: string,
    dto: CreatePatientFileDto,
  ) {
    if (!file) {
      throw new BadRequestException(
        apiMessage('api.messages.no_file_uploaded'),
      );
    }

    return withUploadCleanup(
      () => file.path,
      async () => {
        await validateAndNormalizeUploadedFile(file, [
          'image',
          'pdf',
          'text',
          'word',
        ]);
        this.patientAccessService.assertCanManageClinical(context);
        await this.patientAccessService.assertPatientAccessible(
          context,
          patientId,
        );
        const patient = await this.patientFileScope.findPatientInClinic(
          patientId,
          context.clinicId,
        );

        const save = async () => {
          await this.membershipService.assertCanStoreFile(
            context.clinicId,
            file.size,
          );
          await this.patientFileScope.assertRelationsForPatient({
            patientId,
            clinicId: context.clinicId,
            appointmentId: dto.appointmentId,
            clinicalNoteId: dto.clinicalNoteId,
            treatmentId: dto.treatmentId,
          });

          const fileType = dto.type ?? inferFileType(file.mimetype);

          return this.patientFileUploadService.uploadAndSaveFile({
            context,
            patient,
            patientId,
            uploadedByMembershipId,
            file,
            baseUrl,
            type: fileType,
            description: dto.description,
            appointmentId: dto.appointmentId,
            clinicalNoteId: dto.clinicalNoteId,
            treatmentId: dto.treatmentId,
            generatedDocumentId: dto.generatedDocumentId,
          });
        };

        if (!dto.generatedDocumentId) return save();

        if (
          file.mimetype !== 'application/pdf' ||
          (dto.type && dto.type !== PatientFileType.PDF)
        ) {
          throw new BadRequestException(
            'Generated documents must be PDF files',
          );
        }

        const generatedDocumentId = dto.generatedDocumentId;
        const checksum = await calculateChecksum(file.path);

        // Serialize retries across all API instances before uploading to storage.
        return this.patientFileRepository.manager.transaction(
          async (manager) => {
            await manager.query(
              'SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',
              [`${context.clinicId}:${patientId}:${generatedDocumentId}`],
            );
            const existing = await manager.getRepository(PatientFile).findOne({
              where: { patientId, generatedDocumentId },
              withDeleted: true,
            });

            if (existing) {
              if (existing.deletedAt || existing.checksum !== checksum) {
                throw new ConflictException(
                  'Generated document identifier already used for different or deleted content',
                );
              }

              await deleteUploadedFile(file.path);

              return existing;
            }

            return save();
          },
        );
      },
    );
  }

  async importFromDrive(
    context: ClinicAccessContext,
    patientId: string,
    uploadedByMembershipId: string,
    user: User,
    dto: ImportPatientFileFromDriveDto,
  ) {
    this.patientAccessService.assertCanManageClinical(context);
    await this.patientAccessService.assertPatientAccessible(context, patientId);
    const patient = await this.patientFileScope.findPatientInClinic(
      patientId,
      context.clinicId,
    );

    await this.patientFileScope.assertRelationsForPatient({
      patientId,
      clinicId: context.clinicId,
      appointmentId: dto.appointmentId,
      clinicalNoteId: dto.clinicalNoteId,
      treatmentId: dto.treatmentId,
    });

    const patientFileId = randomUUID();
    const storageResult = await this.storageService.importFromDrive({
      clinicId: context.clinicId,
      clinicName: patient.clinic.name,
      patientId,
      patientFileId,
      uploadedByMembershipId,
      sourceDriveFileId: dto.driveFileId,
      type: dto.type,
      description: dto.description,
      relation: {
        appointmentId: dto.appointmentId ?? null,
        clinicalNoteId: dto.clinicalNoteId ?? null,
        treatmentId: dto.treatmentId ?? null,
      },
    });

    try {
      await this.membershipService.assertCanStoreFile(
        context.clinicId,
        storageResult.size,
      );
      const sourceName = storageResult.externalMetadataJson?.originalName;
      const externalMetadataJson = {
        ...(storageResult.externalMetadataJson ?? {}),
      };

      delete externalMetadataJson.driveImportSourceParents;
      delete externalMetadataJson.driveImportSourceAppProperties;
      delete externalMetadataJson.driveImportManagedFolderId;
      const patientFile = this.patientFileRepository.create({
        id: patientFileId,
        patientId,
        appointmentId: dto.appointmentId ?? null,
        clinicalNoteId: dto.clinicalNoteId ?? null,
        treatmentId: dto.treatmentId ?? null,
        uploadedByMembershipId,
        uploadedByUserId: user.id,
        storageIntegrationId: storageResult.storageIntegrationId ?? null,
        type: dto.type,
        description: dto.description ?? null,
        originalName:
          typeof sourceName === 'string'
            ? sourceName
            : storageResult.storedName,
        storedName: storageResult.storedName,
        path: storageResult.path,
        url: storageResult.url,
        mimeType: storageResult.mimeType,
        size: storageResult.size,
        storageProvider: storageResult.storageProvider,
        storageStatus: PatientFileStorageStatus.AVAILABLE,
        syncSource: PatientFileSyncSource.DRIVE_IMPORT,
        driveFileId: storageResult.driveFileId ?? null,
        driveFolderId: storageResult.driveFolderId ?? null,
        checksum: null,
        driveModifiedAt: storageResult.driveModifiedAt ?? null,
        externalMetadataJson,
      });

      patientFile.externalMetadataJson = appendPatientFileSyncAudit(
        patientFile.externalMetadataJson,
        {
          event: 'patient_file_imported',
          source: 'app',
          details: {
            userId: user.id,
            driveFileId: storageResult.driveFileId,
            patientId,
            type: dto.type,
          },
        },
      );

      return await this.patientFileRepository.save(patientFile);
    } catch (error) {
      await this.storageService.rollbackDriveImport(storageResult);

      throw error;
    }
  }

  async createProfilePhoto(
    context: ClinicAccessContext,
    patientId: string,
    uploadedByMembershipId: string,
    file: UploadedFile,
    baseUrl: string,
  ) {
    if (!file) {
      throw new BadRequestException(
        apiMessage('api.messages.no_file_uploaded'),
      );
    }

    return withUploadCleanup(
      () => file.path,
      async () => {
        await validateAndNormalizeUploadedFile(file, ['image']);
        this.patientAccessService.assertCanManagePatients(context);
        await this.patientAccessService.assertPatientAccessible(
          context,
          patientId,
        );
        const patient = await this.patientFileScope.findPatientInClinic(
          patientId,
          context.clinicId,
        );

        await this.membershipService.assertCanStoreFile(
          context.clinicId,
          file.size,
        );
        const savedFile = await this.patientFileUploadService.uploadAndSaveFile(
          {
            context,
            patient,
            patientId,
            uploadedByMembershipId,
            file,
            baseUrl,
            type: PatientFileType.PROFILE_PHOTO,
            description: 'Foto de perfil',
          },
        );

        const result = await this.patientRepository
          .update(
            { id: patientId, clinicId: context.clinicId },
            {
              profilePhotoFileId: savedFile.id,
              profilePhotoUrl: savedFile.url,
            },
          )
          .catch(async (error: unknown) => {
            await this.patientFileUploadService.compensateStoredFile(
              savedFile,
              context.clinicId,
            );

            throw error;
          });

        if (!result.affected) {
          await this.patientFileUploadService.compensateStoredFile(
            savedFile,
            context.clinicId,
          );

          throw new NotFoundException(
            apiMessage('api.messages.patient_not_found', {
              patientId: patientId,
            }),
          );
        }

        return savedFile;
      },
    );
  }

  async createGenerated(
    context: ClinicAccessContext,
    patientId: string,
    uploadedByMembershipId: string,
    baseUrl: string,
    input: GeneratedPatientFileInput,
  ) {
    return withUploadCleanup(
      () => input.path,
      async () => {
        this.patientAccessService.assertCanManageClinical(context);
        await this.patientAccessService.assertPatientAccessible(
          context,
          patientId,
        );
        const patient = await this.patientFileScope.findPatientInClinic(
          patientId,
          context.clinicId,
        );

        await this.membershipService.assertCanStoreFile(
          context.clinicId,
          input.size,
        );

        await this.patientFileScope.assertRelationsForPatient({
          patientId,
          clinicId: context.clinicId,
          appointmentId: input.appointmentId,
          clinicalNoteId: input.clinicalNoteId,
          treatmentId: input.treatmentId,
        });

        const file = toGeneratedUploadFile(input);

        return this.patientFileUploadService.uploadAndSaveFile({
          context,
          patient,
          patientId,
          uploadedByMembershipId,
          file,
          baseUrl,
          type: input.type,
          description: input.description ?? null,
          appointmentId: input.appointmentId,
          clinicalNoteId: input.clinicalNoteId,
          treatmentId: input.treatmentId,
        });
      },
    );
  }

  findAllByPatient(context: ClinicAccessContext, patientId: string) {
    return this.fileAccess.findAllByPatient(context, patientId);
  }

  findOne(context: ClinicAccessContext, id: string) {
    return this.fileAccess.findOne(context, id);
  }

  updateMetadata(
    context: ClinicAccessContext,
    id: string,
    dto: UpdatePatientFileDto,
  ) {
    return this.maintenance.updateMetadata(context, id, dto);
  }

  restoreFromDrive(context: ClinicAccessContext, id: string) {
    return this.maintenance.restoreFromDrive(context, id);
  }

  listDriveRevisions(context: ClinicAccessContext, id: string) {
    return this.fileAccess.listDriveRevisions(context, id);
  }

  downloadDriveRevision(
    context: ClinicAccessContext,
    id: string,
    revisionId: string,
  ) {
    return this.fileAccess.downloadDriveRevision(context, id, revisionId);
  }

  getDownload(context: ClinicAccessContext, id: string) {
    return this.fileAccess.getDownload(context, id);
  }

  remove(context: ClinicAccessContext, id: string, confirmDriveTrash = false) {
    return this.maintenance.remove(context, id, confirmDriveTrash);
  }
}
