import { createHash, randomBytes } from 'crypto';

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { drive_v3 } from 'googleapis';
import { Repository } from 'typeorm';

import { getEnv } from '../../config/env';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';

@Injectable()
export class PersonalDriveWatches {
  constructor(
    @InjectRepository(UserStorageIntegration)
    private readonly integrations: Repository<UserStorageIntegration>,
  ) {}

  async ensureChangeWatch(
    integration: UserStorageIntegration,
    drive: drive_v3.Drive,
  ) {
    const address = getEnv('GOOGLE_DRIVE_WEBHOOK_URL');

    if (!address || !integration.driveStartPageToken) return;

    if (
      integration.driveWatchChannelId &&
      integration.driveWatchExpiresAt &&
      integration.driveWatchExpiresAt.getTime() > Date.now() + 60 * 60 * 1000
    )
      return;

    const channelId = randomBytes(16).toString('hex');
    const channelToken = randomBytes(32).toString('base64url');
    const requestedExpiration = Date.now() + 24 * 60 * 60 * 1000;
    const response = await drive.changes.watch({
      pageToken: integration.driveStartPageToken,
      requestBody: {
        id: channelId,
        type: 'web_hook',
        address,
        token: channelToken,
        expiration: String(requestedExpiration),
      },
    });

    integration.driveWatchChannelId = channelId;
    integration.driveWatchResourceId = response.data.resourceId ?? null;
    integration.driveWatchTokenHash = createHash('sha256')
      .update(channelToken)
      .digest('hex');
    integration.driveWatchExpiresAt = response.data.expiration
      ? new Date(Number(response.data.expiration))
      : new Date(requestedExpiration);
    await this.integrations.save(integration);
  }
}
