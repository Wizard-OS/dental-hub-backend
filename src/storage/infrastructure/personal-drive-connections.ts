import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { apiMessage } from '../../common/i18n/api-message';
import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import {
  DriveAuthorization,
  PersonalDriveStatus,
} from '../domain/personal-drive';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';
import { StorageIntegrationStatus } from '../interfaces/storage-integration-status.enum';
import { GoogleDriveStorageProvider } from '../providers/google-drive-storage.provider';
import { TokenEncryptionService } from '../token-encryption.service';

import { PersonalDriveClient } from './personal-drive-client';
import { PersonalDriveWatches } from './personal-drive-watches';

@Injectable()
export class PersonalDriveConnections {
  constructor(
    @InjectRepository(UserStorageIntegration)
    private readonly integrations: Repository<UserStorageIntegration>,
    @InjectRepository(PatientFile)
    private readonly files: Repository<PatientFile>,
    private readonly tokens: TokenEncryptionService,
    private readonly legacyDrive: GoogleDriveStorageProvider,
    private readonly client: PersonalDriveClient,
    private readonly watches: PersonalDriveWatches,
  ) {}

  async connect(
    userId: string,
    authorization: DriveAuthorization,
  ): Promise<PersonalDriveStatus> {
    const existing = await this.client.credentialsByUser(userId);

    if (existing && existing.googleSubject !== authorization.subject)
      throw this.client.error(
        'DRIVE_ACCOUNT_MISMATCH',
        apiMessage(
          'api.messages.reconnect_the_original_google_account_to_preserve_access_to_your_files',
        ),
      );

    if (!authorization.refreshToken && !existing?.encryptedRefreshToken)
      throw this.client.error(
        'DRIVE_RECONNECT_REQUIRED',
        apiMessage(
          'api.messages.offline_drive_permission_is_missing_sign_in_to_google_again_and_allow',
        ),
      );

    const integration =
      existing ??
      this.integrations.create({
        userId,
        googleSubject: authorization.subject,
        rootFolderId: null,
      });

    integration.googleEmail = authorization.email;
    integration.encryptedAccessToken = this.tokens.encrypt(
      authorization.accessToken,
    );

    if (authorization.refreshToken)
      integration.encryptedRefreshToken = this.tokens.encrypt(
        authorization.refreshToken,
      );

    integration.tokenExpiresAt = authorization.expiresAt
      ? new Date(authorization.expiresAt)
      : null;
    integration.status = StorageIntegrationStatus.CONNECTED;
    // Create/validate folders before committing a connected status.
    const drive = await this.client.drive(integration);

    if (integration.rootFolderId) {
      const root = await drive.files
        .get({ fileId: integration.rootFolderId, fields: 'id,trashed' })
        .catch(() => null);

      if (!root || root.data.trashed)
        throw this.client.error(
          'DRIVE_FOLDER_UNAVAILABLE',
          apiMessage(
            'api.messages.your_dentalhub_drive_folder_is_unavailable_restore_it_in_google_drive_and',
          ),
        );
    } else {
      integration.rootFolderId = await this.legacyDrive.findOrCreateFolder(
        drive,
        'DentalHub',
        'root',
      );
    }

    integration.metadataJson = {
      ...integration.metadataJson,
      connectedAt: new Date().toISOString(),
      scope: authorization.scope,
    };
    const startToken = await drive.changes.getStartPageToken({
      fields: 'startPageToken',
    });

    integration.driveStartPageToken =
      startToken.data.startPageToken ?? integration.driveStartPageToken;
    await this.integrations.save(integration);
    await this.watches
      .ensureChangeWatch(integration, drive)
      .catch(() => undefined);

    return this.status(userId);
  }

  async status(userId: string): Promise<PersonalDriveStatus> {
    const integration = await this.integrations.findOneBy({ userId });

    return {
      provider: 'google_drive',
      connected: integration?.status === StorageIntegrationStatus.CONNECTED,
      status: integration?.status ?? StorageIntegrationStatus.DISCONNECTED,
      googleEmail: integration?.googleEmail ?? null,
      rootFolderId: integration?.rootFolderId ?? null,
      tokenExpiresAt: integration?.tokenExpiresAt ?? null,
      metadataJson: integration?.metadataJson ?? {},
    };
  }

  async disconnect(userId: string, confirmFilesBackedUp = false) {
    const integration = await this.client.credentialsByUser(userId);

    if (!integration) return;

    const attachedFiles = await this.files.count({
      where: { storageIntegrationId: integration.id },
    });

    if (attachedFiles > 0 && !confirmFilesBackedUp)
      throw this.client.error(
        'DRIVE_FILES_BACKUP_CONFIRMATION_REQUIRED',
        apiMessage(
          'api.messages.this_drive_account_owns_patient_file_s_back_them_up_or_transfer',
          { attachedFiles: attachedFiles },
        ),
      );

    if (integration.driveWatchChannelId && integration.driveWatchResourceId) {
      const drive = await this.client.drive(integration).catch(() => null);

      await drive?.channels
        .stop({
          requestBody: {
            id: integration.driveWatchChannelId,
            resourceId: integration.driveWatchResourceId,
          },
        })
        .catch(() => undefined);
    }

    await this.integrations.update(
      { userId },
      {
        status: StorageIntegrationStatus.DISCONNECTED,
        encryptedAccessToken: null,
        encryptedRefreshToken: null,
        tokenExpiresAt: null,
        driveWatchChannelId: null,
        driveWatchResourceId: null,
        driveWatchTokenHash: null,
        driveWatchExpiresAt: null,
      },
    );
  }
}
