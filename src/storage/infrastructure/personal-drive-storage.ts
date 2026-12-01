import { Readable } from 'stream';

import { Injectable } from '@nestjs/common';

import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import { PatientFileType } from '../../patient-files/interfaces/patient-file-type.enum';
import { Patient } from '../../patients/entities/patient.entity';
import { PersonalDrivePort } from '../application/personal-drive';
import {
  DriveAuthorization,
  DriveMigrationProgress,
  PersonalDriveContext,
  PersonalDriveStatus,
} from '../domain/personal-drive';
import { PatientFileDriveImport } from '../interfaces/patient-file-drive-import.interface';
import {
  StorageUploadInput,
  StorageUploadResult,
} from '../interfaces/storage-provider.interface';

import { PersonalDriveClient } from './personal-drive-client';
import { PersonalDriveConnections } from './personal-drive-connections';
import { PersonalDriveFiles } from './personal-drive-files';
import { PersonalDriveMigration } from './personal-drive-migration';
import { PersonalDriveSynchronization } from './personal-drive-synchronization';
import { PersonalDriveTransfers } from './personal-drive-transfers';

@Injectable()
export class PersonalDriveStorage implements PersonalDrivePort {
  constructor(
    private readonly client: PersonalDriveClient,
    private readonly connections: PersonalDriveConnections,
    private readonly fileOperations: PersonalDriveFiles,
    private readonly transfers: PersonalDriveTransfers,
    private readonly migration: PersonalDriveMigration,
    private readonly synchronization: PersonalDriveSynchronization,
  ) {}

  exchangeCode(code: string, idToken?: string): Promise<DriveAuthorization> {
    return this.client.exchangeCode(code, idToken);
  }

  connect(
    userId: string,
    authorization: DriveAuthorization,
  ): Promise<PersonalDriveStatus> {
    return this.connections.connect(userId, authorization);
  }

  status(userId: string): Promise<PersonalDriveStatus> {
    return this.connections.status(userId);
  }

  disconnect(userId: string, confirmFilesBackedUp = false) {
    return this.connections.disconnect(userId, confirmFilesBackedUp);
  }

  updateMetadata(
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
    return this.fileOperations.updateMetadata(file, input);
  }

  restore(file: PatientFile): Promise<StorageUploadResult> {
    return this.fileOperations.restore(file);
  }

  listRevisions(file: PatientFile) {
    return this.fileOperations.listRevisions(file);
  }

  downloadRevision(file: PatientFile, revisionId: string) {
    return this.fileOperations.downloadRevision(file, revisionId);
  }

  upload(
    input: StorageUploadInput,
    userId: string,
  ): Promise<StorageUploadResult> {
    return this.transfers.upload(input, userId);
  }

  importFromDrive(
    input: PatientFileDriveImport,
    userId: string,
  ): Promise<StorageUploadResult> {
    return this.transfers.importFromDrive(input, userId);
  }

  rollbackImport(result: StorageUploadResult): Promise<void> {
    return this.transfers.rollbackImport(result);
  }

  download(file: PatientFile, clinicId: string): Promise<Readable> {
    return this.fileOperations.download(file, clinicId);
  }

  trash(integrationId: string, fileId: string) {
    return this.fileOperations.trash(integrationId, fileId);
  }

  migrationStatus(
    userId: string,
    context: PersonalDriveContext,
  ): Promise<DriveMigrationProgress> {
    return this.migration.migrationStatus(userId, context);
  }

  migrate(
    userId: string,
    context: PersonalDriveContext,
    retry: boolean,
  ): Promise<DriveMigrationProgress> {
    return this.migration.migrate(userId, context, retry);
  }

  sync(userId: string, context: PersonalDriveContext) {
    return this.synchronization.sync(userId, context);
  }

  syncConnectedIntegrations(): Promise<void> {
    return this.synchronization.syncConnectedIntegrations();
  }

  handleDriveNotification(
    channelId: string,
    channelToken: string,
  ): Promise<boolean> {
    return this.synchronization.handleDriveNotification(
      channelId,
      channelToken,
    );
  }
}
