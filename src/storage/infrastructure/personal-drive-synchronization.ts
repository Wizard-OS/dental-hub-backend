import { createHash, timingSafeEqual } from 'crypto';

import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { drive_v3 } from 'googleapis';
import { Repository } from 'typeorm';

import { PersonalDriveContext } from '../domain/personal-drive';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';
import { StorageIntegrationStatus } from '../interfaces/storage-integration-status.enum';

import { PersonalDriveChangeReconciler } from './personal-drive-change-reconciler';
import { PersonalDriveClient } from './personal-drive-client';
import { PersonalDriveWatches } from './personal-drive-watches';

@Injectable()
export class PersonalDriveSynchronization {
  private readonly integrationSyncLocks = new Map<string, Promise<void>>();

  constructor(
    @InjectRepository(UserStorageIntegration)
    private readonly integrations: Repository<UserStorageIntegration>,
    private readonly client: PersonalDriveClient,
    private readonly watches: PersonalDriveWatches,
    private readonly reconciler: PersonalDriveChangeReconciler,
  ) {}

  async sync(userId: string, context: PersonalDriveContext) {
    const integration = await this.client.requireUserIntegration(userId);

    return {
      provider: 'google_drive' as const,
      ...(await this.syncIntegration(
        integration,
        undefined,
        context.clinicId,
        false,
      )),
    };
  }

  async syncConnectedIntegrations(): Promise<void> {
    const integrations = await this.integrations
      .createQueryBuilder('integration')
      .addSelect([
        'integration.encryptedAccessToken',
        'integration.encryptedRefreshToken',
      ])
      .where('integration.status = :status', {
        status: StorageIntegrationStatus.CONNECTED,
      })
      .getMany();

    for (const integration of integrations) {
      try {
        const drive = await this.client.drive(integration);

        await this.watches.ensureChangeWatch(integration, drive);
        await this.syncIntegration(integration, drive);
      } catch {
        // A later worker tick retries this integration without exposing Drive data.
      }
    }
  }

  async handleDriveNotification(
    channelId: string,
    channelToken: string,
  ): Promise<boolean> {
    const integration = await this.integrations
      .createQueryBuilder('integration')
      .addSelect([
        'integration.encryptedAccessToken',
        'integration.encryptedRefreshToken',
        'integration.driveWatchTokenHash',
      ])
      .where('integration.driveWatchChannelId = :channelId', { channelId })
      .andWhere('integration.status = :status', {
        status: StorageIntegrationStatus.CONNECTED,
      })
      .getOne();

    if (!integration?.driveWatchTokenHash) return false;

    const receivedHash = createHash('sha256').update(channelToken).digest();
    const expectedHash = Buffer.from(integration.driveWatchTokenHash, 'hex');

    if (
      expectedHash.length !== receivedHash.length ||
      !timingSafeEqual(receivedHash, expectedHash)
    )
      return false;

    const drive = await this.client.drive(integration);

    await this.syncIntegration(integration, drive);

    return true;
  }

  private async syncIntegration(
    integration: UserStorageIntegration,
    existingDrive?: drive_v3.Drive,
    clinicId?: string,
    advanceCursor = true,
  ) {
    while (this.integrationSyncLocks.has(integration.id))
      await this.integrationSyncLocks.get(integration.id);

    let release!: () => void;
    const lock = new Promise<void>((resolve) => {
      release = resolve;
    });

    this.integrationSyncLocks.set(integration.id, lock);
    try {
      return await this.syncIntegrationUnlocked(
        integration,
        existingDrive,
        clinicId,
        advanceCursor,
      );
    } finally {
      if (this.integrationSyncLocks.get(integration.id) === lock)
        this.integrationSyncLocks.delete(integration.id);

      release();
    }
  }

  private async syncIntegrationUnlocked(
    integration: UserStorageIntegration,
    existingDrive?: drive_v3.Drive,
    clinicId?: string,
    advanceCursor = true,
  ) {
    const drive = existingDrive ?? (await this.client.drive(integration));

    if (!integration.driveStartPageToken) {
      const startToken = await drive.changes.getStartPageToken({
        fields: 'startPageToken',
      });

      if (advanceCursor) {
        integration.driveStartPageToken =
          startToken.data.startPageToken ?? null;
        await this.integrations.save(integration);
      }

      return this.reconciler.reconcileKnownFiles(integration, drive, clinicId);
    }

    let pageToken: string | undefined = integration.driveStartPageToken;
    let scanned = 0;
    let updated = 0;
    let unavailable = 0;

    while (pageToken) {
      let response: { data: drive_v3.Schema$ChangeList };

      try {
        response = await drive.changes.list({
          pageToken,
          spaces: 'drive',
          fields:
            'nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,size,md5Checksum,modifiedTime,headRevisionId,trashed,parents,description,appProperties))',
        });
      } catch (error) {
        if (this.client.statusCode(error) !== HttpStatus.GONE) throw error;

        const startToken = await drive.changes.getStartPageToken({
          fields: 'startPageToken',
        });

        if (advanceCursor) {
          integration.driveStartPageToken =
            startToken.data.startPageToken ?? null;
          await this.integrations.save(integration);
        }

        const reconciled = await this.reconciler.reconcileKnownFiles(
          integration,
          drive,
          clinicId,
        );

        return { ...reconciled, scanned: reconciled.scanned + scanned };
      }

      for (const change of response.data.changes ?? []) {
        const result = await this.reconciler.applyDriveChange(
          integration,
          drive,
          change,
          clinicId,
        );

        scanned += result.scanned;
        updated += result.updated;
        unavailable += result.unavailable;
      }

      pageToken = response.data.nextPageToken ?? undefined;

      if (advanceCursor) {
        integration.driveStartPageToken =
          response.data.newStartPageToken ??
          pageToken ??
          integration.driveStartPageToken;
        await this.integrations.save(integration);
      }
    }

    const syncedAt = new Date().toISOString();

    integration.metadataJson = advanceCursor
      ? { ...integration.metadataJson, lastSyncAt: syncedAt }
      : {
          ...integration.metadataJson,
          clinicSyncAt: {
            ...(typeof integration.metadataJson.clinicSyncAt === 'object' &&
            integration.metadataJson.clinicSyncAt !== null
              ? integration.metadataJson.clinicSyncAt
              : {}),
            [clinicId ?? 'unknown']: syncedAt,
          },
        };
    await this.integrations.save(integration);

    return { scanned, updated, unavailable };
  }
}
