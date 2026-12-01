import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { drive_v3 } from 'googleapis';
import { Repository } from 'typeorm';

import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import { PatientFileStorageStatus } from '../../patient-files/interfaces/patient-file-storage-status.enum';
import { PatientFileSyncSource } from '../../patient-files/interfaces/patient-file-sync-source.enum';
import { PatientFileType } from '../../patient-files/interfaces/patient-file-type.enum';
import { appendPatientFileSyncAudit } from '../../patient-files/utils/patient-file-sync-audit.util';
import { Patient } from '../../patients/entities/patient.entity';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';
import {
  buildPatientFolderName,
  patientFileTypeFromDriveFolder,
  shortId,
} from '../utils/drive-naming.util';

import { PersonalDriveClient } from './personal-drive-client';

@Injectable()
export class PersonalDriveChangeReconciler {
  constructor(
    @InjectRepository(PatientFile)
    private readonly files: Repository<PatientFile>,
    @InjectRepository(Patient)
    private readonly patients: Repository<Patient>,
    private readonly client: PersonalDriveClient,
  ) {}

  async applyDriveChange(
    integration: UserStorageIntegration,
    drive: drive_v3.Drive,
    change: drive_v3.Schema$Change,
    clinicId?: string,
  ) {
    if (!change.fileId) return { scanned: 0, updated: 0, unavailable: 0 };

    const file = await this.files.findOne({
      where: {
        storageIntegrationId: integration.id,
        driveFileId: change.fileId,
        ...(clinicId ? { patient: { clinicId } } : {}),
      },
    });

    if (!file) return { scanned: 0, updated: 0, unavailable: 0 };

    if (change.removed || change.file?.trashed) {
      if (
        file.storageStatus === PatientFileStorageStatus.UNAVAILABLE &&
        file.syncSource === PatientFileSyncSource.APP
      )
        return { scanned: 1, updated: 0, unavailable: 1 };

      const externalMetadataJson = appendPatientFileSyncAudit(
        file.externalMetadataJson,
        {
          event: 'drive_file_unavailable',
          source: 'drive',
          details: {
            driveFileId: file.driveFileId,
            reason: change.removed ? 'removed' : 'trashed',
            lastKnownName: file.storedName,
            lastKnownHeadRevisionId:
              file.externalMetadataJson?.headRevisionId ?? null,
          },
        },
      );

      await this.files.save(
        this.files.create({
          ...file,
          storageStatus: PatientFileStorageStatus.UNAVAILABLE,
          syncSource: PatientFileSyncSource.DRIVE_UPDATE,
          syncReviewRequired: true,
          syncReviewReason: 'drive_file_removed',
          externalMetadataJson,
        }),
      );

      return { scanned: 1, updated: 0, unavailable: 1 };
    }

    const metadata = change.file?.id
      ? change.file
      : (
          await drive.files.get({
            fileId: change.fileId,
            fields:
              'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,trashed,parents,description,appProperties',
          })
        ).data;
    const appProperties = metadata.appProperties ?? {};
    const patient = await this.patients.findOneBy({ id: file.patientId });
    const associationChanged =
      (appProperties.fileId && appProperties.fileId !== file.id) ||
      (appProperties.patientId && appProperties.patientId !== file.patientId) ||
      (appProperties.tenantId && appProperties.tenantId !== patient?.clinicId);
    const managedFolder = patient
      ? await this.managedPatientFolder(
          integration,
          drive,
          file.patientId,
          patient.clinicId,
          metadata.parents ?? [],
        )
      : null;

    if (associationChanged || !managedFolder) {
      const reason = associationChanged
        ? 'drive_file_association_changed'
        : 'drive_file_moved_from_managed_folder';
      const externalMetadataJson = appendPatientFileSyncAudit(
        file.externalMetadataJson,
        {
          event: 'drive_file_review_required',
          source: 'drive',
          details: {
            reason,
            driveFileId: file.driveFileId,
            parents: metadata.parents ?? [],
            appProperties,
          },
        },
      );

      await this.files.save(
        this.files.create({
          ...file,
          storageStatus: managedFolder
            ? file.storageStatus
            : PatientFileStorageStatus.UNAVAILABLE,
          syncSource: PatientFileSyncSource.DRIVE_UPDATE,
          syncReviewRequired: true,
          syncReviewReason: reason,
          externalMetadataJson,
        }),
      );

      return {
        scanned: 1,
        updated: 0,
        unavailable: managedFolder ? 0 : 1,
      };
    }

    const before = {
      name: file.storedName,
      description: file.description,
      type: file.type,
      size: file.size,
      md5Checksum: file.externalMetadataJson?.md5Checksum ?? null,
      headRevisionId: file.externalMetadataJson?.headRevisionId ?? null,
      driveModifiedAt: file.driveModifiedAt?.toISOString() ?? null,
    };
    const after = {
      name: metadata.name ?? file.storedName,
      description: metadata.description ?? file.description,
      type:
        managedFolder?.type === PatientFileType.DOCUMENT &&
        file.type === PatientFileType.PDF
          ? PatientFileType.PDF
          : (managedFolder?.type ?? file.type),
      size: Number(metadata.size ?? file.size),
      md5Checksum: metadata.md5Checksum ?? null,
      headRevisionId: metadata.headRevisionId ?? null,
      driveModifiedAt: metadata.modifiedTime ?? null,
    };
    const changed = Object.keys(before).some(
      (key) =>
        before[key as keyof typeof before] !== after[key as keyof typeof after],
    );
    let externalMetadataJson: Record<string, unknown> = {
      ...file.externalMetadataJson,
      md5Checksum: metadata.md5Checksum ?? null,
      headRevisionId: metadata.headRevisionId ?? null,
    };

    if (changed) {
      const previousVersions = Array.isArray(
        file.externalMetadataJson?.driveVersionHistory,
      )
        ? file.externalMetadataJson.driveVersionHistory.filter(
            (item): item is Record<string, unknown> =>
              typeof item === 'object' && item !== null,
          )
        : [];
      const contentChanged =
        Boolean(file.externalMetadataJson?.md5Checksum) &&
        Boolean(metadata.md5Checksum) &&
        file.externalMetadataJson.md5Checksum !== metadata.md5Checksum;

      if (contentChanged) {
        externalMetadataJson = {
          ...externalMetadataJson,
          driveVersionHistory: [
            ...previousVersions,
            {
              revisionId: file.externalMetadataJson?.headRevisionId ?? null,
              md5Checksum: file.externalMetadataJson?.md5Checksum ?? null,
              modifiedAt: file.driveModifiedAt?.toISOString() ?? null,
              name: file.storedName,
              size: file.size,
            },
          ].slice(-50),
        };
      }

      externalMetadataJson = appendPatientFileSyncAudit(externalMetadataJson, {
        event: 'drive_file_changed',
        source: 'drive',
        details: { before, after },
      });
    }

    const pendingReview = file.syncReviewRequired;

    await this.files.save(
      this.files.create({
        ...file,
        originalName: metadata.name ?? file.originalName,
        storedName: metadata.name ?? file.storedName,
        description: metadata.description ?? file.description,
        type: after.type,
        size: Number(metadata.size ?? file.size),
        mimeType: metadata.mimeType ?? file.mimeType,
        driveModifiedAt: metadata.modifiedTime
          ? new Date(metadata.modifiedTime)
          : file.driveModifiedAt,
        storageStatus: metadata.trashed
          ? PatientFileStorageStatus.UNAVAILABLE
          : PatientFileStorageStatus.AVAILABLE,
        syncSource: PatientFileSyncSource.DRIVE_UPDATE,
        syncReviewRequired: pendingReview || Boolean(metadata.trashed),
        syncReviewReason: file.syncReviewReason,
        driveFolderId: managedFolder?.folderId ?? file.driveFolderId,
        externalMetadataJson,
      }),
    );

    return {
      scanned: 1,
      updated: 1,
      unavailable: metadata.trashed ? 1 : 0,
    };
  }

  private async managedPatientFolder(
    integration: UserStorageIntegration,
    drive: drive_v3.Drive,
    patientId: string,
    clinicId: string,
    possibleCategoryFolderIds: string[],
  ): Promise<{ folderId: string; type: PatientFileType } | null> {
    for (const folderId of possibleCategoryFolderIds) {
      const categoryFolder = await drive.files
        .get({ fileId: folderId, fields: 'id,name,mimeType,parents' })
        .then((response) => response.data)
        .catch(() => null);
      const categoryName = categoryFolder?.name;

      if (
        !categoryFolder ||
        !categoryName ||
        ![
          'avatar',
          'radiographs',
          'clinical-images',
          'documents',
          'misc',
        ].includes(categoryName)
      )
        continue;

      const patientFolderId = categoryFolder.parents?.[0];

      if (!patientFolderId) continue;

      const patientFolder = await drive.files
        .get({ fileId: patientFolderId, fields: 'id,name,parents' })
        .then((response) => response.data)
        .catch(() => null);

      if (
        patientFolder?.name !== buildPatientFolderName(patientId) ||
        !patientFolder.parents?.[0]
      )
        continue;

      const patientsFolder = await drive.files
        .get({ fileId: patientFolder.parents[0], fields: 'id,name,parents' })
        .then((response) => response.data)
        .catch(() => null);

      if (patientsFolder?.name !== 'patients' || !patientsFolder.parents?.[0])
        continue;

      const clinicFolder = await drive.files
        .get({ fileId: patientsFolder.parents[0], fields: 'id,name,parents' })
        .then((response) => response.data)
        .catch(() => null);

      if (
        !clinicFolder?.parents?.includes(integration.rootFolderId ?? '') ||
        !clinicFolder.name?.startsWith(
          `DentalHub__tenant-${shortId(clinicId)}__`,
        )
      )
        continue;

      return {
        folderId,
        type: patientFileTypeFromDriveFolder(categoryName),
      };
    }

    return null;
  }

  async reconcileKnownFiles(
    integration: UserStorageIntegration,
    drive: drive_v3.Drive,
    clinicId?: string,
  ) {
    const files = await this.files.find({
      where: {
        storageIntegrationId: integration.id,
        ...(clinicId ? { patient: { clinicId } } : {}),
      },
    });
    let updated = 0;
    let unavailable = 0;

    for (const file of files) {
      if (!file.driveFileId) continue;

      try {
        const metadata = await drive.files.get({
          fileId: file.driveFileId,
          fields:
            'id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,trashed,parents,description,appProperties',
        });
        const result = await this.applyDriveChange(
          integration,
          drive,
          {
            fileId: file.driveFileId,
            file: metadata.data,
          },
          clinicId,
        );

        updated += result.updated;
        unavailable += result.unavailable;
      } catch (error) {
        if (this.client.statusCode(error) !== HttpStatus.NOT_FOUND) throw error;

        await this.files.save(
          this.files.create({
            ...file,
            storageStatus: PatientFileStorageStatus.UNAVAILABLE,
            syncSource: PatientFileSyncSource.DRIVE_UPDATE,
            syncReviewRequired: true,
            syncReviewReason: 'drive_file_removed',
            externalMetadataJson: appendPatientFileSyncAudit(
              file.externalMetadataJson,
              {
                event: 'drive_file_unavailable',
                source: 'drive',
                details: {
                  driveFileId: file.driveFileId,
                  reason: 'not_found',
                  lastKnownName: file.storedName,
                  lastKnownHeadRevisionId:
                    file.externalMetadataJson?.headRevisionId ?? null,
                },
              },
            ),
          }),
        );
        unavailable++;
      }
    }

    return { scanned: files.length, updated, unavailable };
  }
}
