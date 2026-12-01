import { createHash } from 'crypto';
import { createReadStream, createWriteStream, promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { Transform } from 'stream';
import { pipeline } from 'stream/promises';

import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { validateAndNormalizeUploadedFile } from '../../common/files/upload-validation';
import type { UploadedFile } from '../../common/files/uploaded-file.interface';
import { apiMessage } from '../../common/i18n/api-message';
import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import { Patient } from '../../patients/entities/patient.entity';
import { PatientFileDriveImport } from '../interfaces/patient-file-drive-import.interface';
import {
  StorageUploadInput,
  StorageUploadResult,
} from '../interfaces/storage-provider.interface';
import { StorageProviderType } from '../interfaces/storage-provider-type.enum';
import { GoogleDriveStorageProvider } from '../providers/google-drive-storage.provider';
import {
  buildClinicRootFolderName,
  buildDriveFileName,
  buildPatientFolderName,
  folderForPatientFileType,
} from '../utils/drive-naming.util';

import { PersonalDriveClient } from './personal-drive-client';

@Injectable()
export class PersonalDriveTransfers {
  constructor(
    @InjectRepository(PatientFile)
    private readonly files: Repository<PatientFile>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    private readonly legacyDrive: GoogleDriveStorageProvider,
    private readonly client: PersonalDriveClient,
  ) {}

  async upload(
    input: StorageUploadInput,
    userId: string,
  ): Promise<StorageUploadResult> {
    const integration = await this.client.requireUserIntegration(userId);

    return this.client.withDrive(integration, async (drive) => {
      const clinic = await this.legacyDrive.findOrCreateFolder(
        drive,
        buildClinicRootFolderName(input.clinicId, input.clinicName),
        integration.rootFolderId!,
      );
      const patients = await this.legacyDrive.findOrCreateFolder(
        drive,
        'patients',
        clinic,
      );
      const patient = await this.legacyDrive.findOrCreateFolder(
        drive,
        buildPatientFolderName(input.patient.id),
        patients,
      );
      const category = folderForPatientFileType(input.type);
      const folder = await this.legacyDrive.findOrCreateFolder(
        drive,
        category,
        patient,
      );
      // Recovery after a successful upload followed by a DB/process failure.
      const existing = await drive.files.list({
        q: `trashed = false and '${folder}' in parents and appProperties has { key='fileId' and value='${input.fileId}' }`,
        fields:
          'files(id,name,size,md5Checksum,mimeType,modifiedTime,headRevisionId)',
        pageSize: 2,
      });

      if ((existing.data.files?.length ?? 0) > 1)
        throw this.client.error(
          'DRIVE_DUPLICATE_FILE',
          apiMessage(
            'api.messages.duplicate_drive_files_need_attention_before_migration_can_continue',
          ),
        );

      const metadata =
        existing.data.files?.[0] ??
        (
          await drive.files.create({
            requestBody: {
              name: buildDriveFileName(
                input.type,
                input.file.originalname,
                input.fileId,
              ),
              description: input.description ?? undefined,
              parents: [folder],
              appProperties: {
                fileId: input.fileId,
                patientId: input.patient.id,
                tenantId: input.clinicId,
                uploaderUserId: userId,
                category,
              },
            },
            media: {
              mimeType: input.file.mimetype,
              body: createReadStream(input.file.path),
            },
            fields:
              'id,name,size,md5Checksum,mimeType,modifiedTime,headRevisionId',
          })
        ).data;
      const content = await fs.readFile(input.file.path);

      if (
        !metadata.id ||
        Number(metadata.size) !== content.length ||
        metadata.md5Checksum !== createHash('md5').update(content).digest('hex')
      )
        throw this.client.error(
          'DRIVE_UPLOAD_VERIFICATION_FAILED',
          apiMessage(
            'api.messages.drive_upload_could_not_be_verified_retry_the_upload',
          ),
        );

      return {
        storageProvider: StorageProviderType.GOOGLE_DRIVE,
        storageIntegrationId: integration.id,
        uploadedByUserId: userId,
        storedName: metadata.name ?? input.file.originalname,
        path: `google-drive://${metadata.id}`,
        url: `/patient-files/${input.fileId}/download`,
        mimeType: metadata.mimeType ?? input.file.mimetype,
        size: content.length,
        driveFileId: metadata.id,
        driveFolderId: folder,
        driveModifiedAt: metadata.modifiedTime
          ? new Date(metadata.modifiedTime)
          : null,
        externalMetadataJson: {
          md5Checksum: metadata.md5Checksum,
          headRevisionId: metadata.headRevisionId ?? null,
          originalName: input.file.originalname,
        },
      };
    });
  }

  async importFromDrive(
    input: PatientFileDriveImport,
    userId: string,
  ): Promise<StorageUploadResult> {
    const integration = await this.client.requireUserIntegration(userId);
    const patient = await this.patients.findOne({
      where: { id: input.patientId, clinicId: input.clinicId },
      relations: { clinic: true },
    });

    if (!patient)
      throw new NotFoundException(apiMessage('api.messages.patient_missing'));

    const drive = await this.client.drive(integration);
    const source = await drive.files.get({
      fileId: input.sourceDriveFileId,
      fields:
        'id,name,mimeType,size,trashed,parents,description,modifiedTime,md5Checksum,headRevisionId,appProperties',
    });
    const alreadyImported = await this.files.findOne({
      where: {
        storageIntegrationId: integration.id,
        driveFileId: input.sourceDriveFileId,
      },
      select: { id: true },
    });

    if (alreadyImported)
      throw this.client.error(
        'DRIVE_FILE_ALREADY_IMPORTED',
        apiMessage(
          'api.messages.this_drive_file_is_already_attached_to_a_patient_record',
        ),
      );

    const allowedMimeTypes = new Set([
      'application/msword',
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
      'text/plain',
    ]);

    if (
      !source.data.id ||
      source.data.trashed ||
      !source.data.mimeType ||
      !allowedMimeTypes.has(source.data.mimeType) ||
      Number(source.data.size ?? 0) > 10 * 1024 * 1024
    ) {
      throw this.client.error(
        'DRIVE_IMPORT_FILE_UNSUPPORTED',
        apiMessage(
          'api.messages.select_an_untrashed_image_or_document_smaller_than_10_mb',
        ),
      );
    }

    const temporaryDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'dentalhub-drive-import-'),
    );
    const originalName = source.data.name || input.patientFileId;
    const safeName = path.basename(originalName).replace(/[\\/\0]/g, '_');
    const temporaryPath = path.join(temporaryDirectory, safeName);

    try {
      const media = await drive.files.get(
        { fileId: input.sourceDriveFileId, alt: 'media' },
        { responseType: 'stream' },
      );
      let bytesRead = 0;
      const contentHash = createHash('md5');
      const enforceSizeLimit = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          bytesRead += chunk.length;
          contentHash.update(chunk);

          if (bytesRead > 10 * 1024 * 1024) {
            callback(new Error('Drive import exceeded the file size limit'));

            return;
          }

          callback(null, chunk);
        },
      });

      await pipeline(
        media.data,
        enforceSizeLimit,
        createWriteStream(temporaryPath, { flags: 'wx' }),
      ).catch(() => {
        throw this.client.error(
          'DRIVE_IMPORT_DOWNLOAD_FAILED',
          apiMessage(
            'api.messages.the_selected_drive_file_could_not_be_imported',
          ),
        );
      });

      if (
        (source.data.size && Number(source.data.size) !== bytesRead) ||
        (source.data.md5Checksum &&
          contentHash.digest('hex') !== source.data.md5Checksum)
      )
        throw this.client.error(
          'DRIVE_IMPORT_VERIFICATION_FAILED',
          apiMessage(
            'api.messages.the_selected_drive_file_changed_or_failed_integrity_verification_try_importing_it',
          ),
        );

      const file: UploadedFile = {
        originalname: originalName,
        mimetype: source.data.mimeType,
        size: bytesRead,
        destination: temporaryDirectory,
        filename: path.basename(temporaryPath),
        path: temporaryPath,
      };

      await validateAndNormalizeUploadedFile(file, [
        'image',
        'pdf',
        'text',
        'word',
      ]);
      const clinicFolder = await this.legacyDrive.findOrCreateFolder(
        drive,
        buildClinicRootFolderName(input.clinicId, input.clinicName),
        integration.rootFolderId!,
      );
      const patientsFolder = await this.legacyDrive.findOrCreateFolder(
        drive,
        'patients',
        clinicFolder,
      );
      const patientFolder = await this.legacyDrive.findOrCreateFolder(
        drive,
        buildPatientFolderName(patient.id),
        patientsFolder,
      );
      const category = folderForPatientFileType(input.type);
      const targetFolder = await this.legacyDrive.findOrCreateFolder(
        drive,
        category,
        patientFolder,
      );
      const sourceParents = source.data.parents ?? [];
      const sourceAppProperties = source.data.appProperties ?? {};
      const moved = (
        await drive.files.update({
          fileId: input.sourceDriveFileId,
          addParents: sourceParents.includes(targetFolder)
            ? undefined
            : targetFolder,
          removeParents:
            sourceParents
              .filter((parent) => parent !== targetFolder)
              .join(',') || undefined,
          requestBody: {
            description:
              input.description === undefined
                ? (source.data.description ?? undefined)
                : (input.description ?? ''),
            appProperties: {
              ...sourceAppProperties,
              fileId: input.patientFileId,
              patientId: patient.id,
              tenantId: input.clinicId,
              uploaderUserId: userId,
              category,
            },
          },
          fields:
            'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,parents,description,appProperties',
        })
      ).data;

      if (!moved.id)
        throw this.client.error(
          'DRIVE_IMPORT_MOVE_FAILED',
          apiMessage(
            'api.messages.the_selected_drive_file_could_not_be_moved_into_the_patient_folder',
          ),
        );

      return {
        storageProvider: StorageProviderType.GOOGLE_DRIVE,
        storageIntegrationId: integration.id,
        uploadedByUserId: userId,
        storedName: moved.name ?? originalName,
        path: `google-drive://${moved.id}`,
        url: `/patient-files/${input.patientFileId}/download`,
        mimeType: moved.mimeType ?? source.data.mimeType,
        size: bytesRead,
        driveFileId: moved.id,
        driveFolderId: targetFolder,
        driveModifiedAt: moved.modifiedTime
          ? new Date(moved.modifiedTime)
          : null,
        externalMetadataJson: {
          md5Checksum: moved.md5Checksum ?? null,
          headRevisionId: moved.headRevisionId ?? null,
          originalName,
          driveImportSourceParents: sourceParents,
          driveImportSourceAppProperties: sourceAppProperties,
          driveImportManagedFolderId: targetFolder,
        },
      };
    } finally {
      await fs.rm(temporaryDirectory, { recursive: true, force: true });
    }
  }

  async rollbackImport(result: StorageUploadResult): Promise<void> {
    const driveFileId = result.driveFileId;
    const integrationId = result.storageIntegrationId;
    const metadata = result.externalMetadataJson ?? {};
    const previousParents = metadata.driveImportSourceParents;
    const previousProperties = metadata.driveImportSourceAppProperties;
    const managedFolderId = metadata.driveImportManagedFolderId;

    if (
      !driveFileId ||
      !integrationId ||
      !Array.isArray(previousParents) ||
      typeof managedFolderId !== 'string'
    )
      return;

    const integration = await this.client.requireIntegration(integrationId);
    const drive = await this.client.drive(integration);

    await drive.files.update({
      fileId: driveFileId,
      addParents:
        previousParents
          .filter((parent): parent is string => typeof parent === 'string')
          .join(',') || undefined,
      removeParents: managedFolderId,
      requestBody: {
        appProperties:
          previousProperties && typeof previousProperties === 'object'
            ? (previousProperties as Record<string, string>)
            : {},
      },
      fields: 'id',
    });
  }
}
