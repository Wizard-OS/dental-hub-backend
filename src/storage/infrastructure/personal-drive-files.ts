import { Readable } from 'stream';

import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { apiMessage } from '../../common/i18n/api-message';
import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import { PatientFileType } from '../../patient-files/interfaces/patient-file-type.enum';
import { appendPatientFileSyncAudit } from '../../patient-files/utils/patient-file-sync-audit.util';
import { Patient } from '../../patients/entities/patient.entity';
import { ClinicStorageIntegration } from '../entities/clinic-storage-integration.entity';
import { StorageIntegrationStatus } from '../interfaces/storage-integration-status.enum';
import { StorageUploadResult } from '../interfaces/storage-provider.interface';
import { StorageProviderType } from '../interfaces/storage-provider-type.enum';
import { GoogleDriveStorageProvider } from '../providers/google-drive-storage.provider';
import {
  buildClinicRootFolderName,
  buildPatientFolderName,
  folderForPatientFileType,
} from '../utils/drive-naming.util';

import { PersonalDriveClient } from './personal-drive-client';

@Injectable()
export class PersonalDriveFiles {
  constructor(
    @InjectRepository(PatientFile)
    private readonly files: Repository<PatientFile>,
    @InjectRepository(ClinicStorageIntegration)
    private readonly legacyIntegrations: Repository<ClinicStorageIntegration>,
    private readonly legacyDrive: GoogleDriveStorageProvider,
    private readonly client: PersonalDriveClient,
  ) {}

  async updateMetadata(
    file: PatientFile,
    input: {
      name?: string;
      description?: string | null;
      type?: PatientFileType;
      clinicId: string;
      clinicName: string;
      patient: Patient;
    },
  ): Promise<StorageUploadResult> {
    if (!file.driveFileId || !file.storageIntegrationId)
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_is_not_stored_in_drive'),
      );

    const integration = await this.client.requireIntegration(
      file.storageIntegrationId,
    );
    const drive = await this.client.drive(integration);
    const current = await drive.files.get({
      fileId: file.driveFileId,
      fields:
        'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,parents,description,appProperties',
    });
    const currentModifiedAt = current.data.modifiedTime
      ? new Date(current.data.modifiedTime)
      : null;

    if (
      !currentModifiedAt ||
      !file.driveModifiedAt ||
      currentModifiedAt.getTime() !== file.driveModifiedAt.getTime()
    ) {
      const externalMetadataJson = appendPatientFileSyncAudit(
        {
          ...file.externalMetadataJson,
          syncConflict: {
            observedDriveModifiedAt: currentModifiedAt?.toISOString() ?? null,
            pendingAppMetadata: {
              ...(input.name !== undefined ? { name: input.name } : {}),
              ...(input.description !== undefined
                ? { description: input.description }
                : {}),
              ...(input.type !== undefined ? { type: input.type } : {}),
            },
          },
        },
        {
          event: 'sync_conflict_detected',
          source: 'app',
          details: {
            observedDriveModifiedAt: currentModifiedAt?.toISOString() ?? null,
            expectedDriveModifiedAt:
              file.driveModifiedAt?.toISOString() ?? null,
          },
        },
      );

      await this.files.save(
        this.files.create({
          ...file,
          syncReviewRequired: true,
          syncReviewReason: 'concurrent_drive_change',
          externalMetadataJson,
        }),
      );

      throw this.client.error(
        'DRIVE_SYNC_CONFLICT',
        apiMessage(
          'api.messages.this_file_changed_in_google_drive_review_the_drive_version_before_applying',
        ),
      );
    }

    const nextType = input.type ?? file.type;
    const nextCategory = folderForPatientFileType(nextType);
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
      buildPatientFolderName(input.patient.id),
      patientsFolder,
    );
    const nextFolder = await this.legacyDrive.findOrCreateFolder(
      drive,
      nextCategory,
      patientFolder,
    );
    const parentIds = current.data.parents ?? [];
    const response = await drive.files.update({
      fileId: file.driveFileId,
      addParents: parentIds.includes(nextFolder) ? undefined : nextFolder,
      removeParents:
        parentIds.filter((parent) => parent !== nextFolder).join(',') ||
        undefined,
      requestBody: {
        name: input.name ?? current.data.name ?? file.storedName,
        description:
          input.description === undefined
            ? (current.data.description ?? undefined)
            : (input.description ?? ''),
        appProperties: {
          ...(current.data.appProperties ?? {}),
          fileId: file.id,
          patientId: input.patient.id,
          tenantId: input.clinicId,
          uploaderUserId: file.uploadedByUserId ?? integration.userId,
          category: nextCategory,
        },
      },
      fields:
        'id,name,mimeType,size,md5Checksum,modifiedTime,parents,description,appProperties',
    });
    const metadata = response.data;

    return {
      storageProvider: StorageProviderType.GOOGLE_DRIVE,
      storageIntegrationId: integration.id,
      uploadedByUserId: file.uploadedByUserId ?? integration.userId,
      storedName: metadata.name ?? file.storedName,
      path: `google-drive://${file.driveFileId}`,
      url: file.url,
      mimeType: metadata.mimeType ?? file.mimeType,
      size: Number(metadata.size ?? file.size),
      driveFileId: file.driveFileId,
      driveFolderId: nextFolder,
      driveModifiedAt: metadata.modifiedTime
        ? new Date(metadata.modifiedTime)
        : null,
      externalMetadataJson: {
        ...file.externalMetadataJson,
        md5Checksum: metadata.md5Checksum ?? null,
        headRevisionId: metadata.headRevisionId ?? null,
      },
    };
  }

  async restore(file: PatientFile): Promise<StorageUploadResult> {
    if (!file.driveFileId || !file.storageIntegrationId)
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_is_not_stored_in_drive'),
      );

    const integration = await this.client.requireIntegration(
      file.storageIntegrationId,
    );
    const drive = await this.client.drive(integration);
    let metadata = (
      await drive.files.update({
        fileId: file.driveFileId,
        requestBody: { trashed: false },
        fields:
          'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,parents,description,appProperties',
      })
    ).data;

    if (file.driveFolderId && !metadata.parents?.includes(file.driveFolderId)) {
      metadata = (
        await drive.files.update({
          fileId: file.driveFileId,
          addParents: file.driveFolderId,
          removeParents:
            metadata.parents
              ?.filter((parent) => parent !== file.driveFolderId)
              .join(',') || undefined,
          fields:
            'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,parents,description,appProperties',
        })
      ).data;
    }

    return {
      storageProvider: StorageProviderType.GOOGLE_DRIVE,
      storageIntegrationId: integration.id,
      uploadedByUserId: file.uploadedByUserId ?? integration.userId,
      storedName: metadata.name ?? file.storedName,
      path: `google-drive://${file.driveFileId}`,
      url: file.url,
      mimeType: metadata.mimeType ?? file.mimeType,
      size: Number(metadata.size ?? file.size),
      driveFileId: file.driveFileId,
      driveFolderId: metadata.parents?.[0] ?? file.driveFolderId ?? undefined,
      driveModifiedAt: metadata.modifiedTime
        ? new Date(metadata.modifiedTime)
        : null,
      externalMetadataJson: {
        ...file.externalMetadataJson,
        md5Checksum: metadata.md5Checksum ?? null,
        headRevisionId: metadata.headRevisionId ?? null,
      },
    };
  }

  async listRevisions(file: PatientFile) {
    if (!file.driveFileId || !file.storageIntegrationId)
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_is_not_stored_in_drive'),
      );

    const integration = await this.client.requireIntegration(
      file.storageIntegrationId,
    );
    const drive = await this.client.drive(integration);
    const response = await drive.revisions.list({
      fileId: file.driveFileId,
      fields: 'revisions(id,modifiedTime,keepForever,size)',
    });

    return (response.data.revisions ?? []).flatMap((revision) =>
      revision.id
        ? [
            {
              id: revision.id,
              modifiedTime: revision.modifiedTime ?? null,
              keepForever: revision.keepForever ?? false,
              size: revision.size ? Number(revision.size) : null,
            },
          ]
        : [],
    );
  }

  async downloadRevision(file: PatientFile, revisionId: string) {
    if (!file.driveFileId || !file.storageIntegrationId)
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_is_not_stored_in_drive'),
      );

    const integration = await this.client.requireIntegration(
      file.storageIntegrationId,
    );
    const drive = await this.client.drive(integration);
    const response = await drive.revisions.get(
      { fileId: file.driveFileId, revisionId, alt: 'media' },
      { responseType: 'stream' },
    );

    return response.data;
  }

  async download(file: PatientFile, clinicId: string): Promise<Readable> {
    if (!file.driveFileId)
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_is_unavailable'),
      );

    if (!file.storageIntegrationId) {
      const legacy = await this.legacyIntegrations.findOneBy({
        clinicId,
        provider: StorageProviderType.GOOGLE_DRIVE,
        status: StorageIntegrationStatus.CONNECTED,
      });

      if (!legacy)
        throw this.client.error(
          'DRIVE_RECONNECT_REQUIRED',
          apiMessage(
            'api.messages.the_original_clinic_drive_connection_is_unavailable',
          ),
        );

      try {
        const drive = await this.legacyDrive.getDrive(legacy);

        return (
          await drive.files.get(
            { fileId: file.driveFileId, alt: 'media' },
            { responseType: 'stream' },
          )
        ).data;
      } catch (error) {
        if (this.client.statusCode(error) === HttpStatus.NOT_FOUND)
          throw new NotFoundException(
            apiMessage('api.messages.this_drive_file_is_unavailable'),
          );

        throw this.client.error(
          'LEGACY_DRIVE_UNAVAILABLE',
          apiMessage(
            'api.messages.the_original_clinic_drive_connection_is_unavailable_ask_the_clinic_administrator_to',
          ),
        );
      }
    }

    const integration = await this.client.requireIntegration(
      file.storageIntegrationId,
    );

    return this.client.withDrive(
      integration,
      async (drive) =>
        (
          await drive.files.get(
            { fileId: file.driveFileId!, alt: 'media' },
            { responseType: 'stream' },
          )
        ).data,
    );
  }

  async trash(integrationId: string, fileId: string) {
    const integration = await this.client.requireIntegration(integrationId);

    await this.client.withDrive(integration, async (drive) => {
      await drive.files.update({
        fileId,
        requestBody: { trashed: true },
        fields: 'id',
      });
    });
  }
}
