import {
  ConflictException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { OAuth2Client } from 'google-auth-library';
import { drive_v3, google } from 'googleapis';
import { Repository } from 'typeorm';

import { type ApiMessage, apiMessage } from '../../common/i18n/api-message';
import { DriveAuthorization } from '../domain/personal-drive';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';
import { StorageIntegrationStatus } from '../interfaces/storage-integration-status.enum';
import { TokenEncryptionService } from '../token-encryption.service';

import { GoogleTokenVerifier } from './google-identity-verifier';

@Injectable()
export class PersonalDriveClient {
  constructor(
    @InjectRepository(UserStorageIntegration)
    private readonly integrations: Repository<UserStorageIntegration>,
    private readonly tokens: TokenEncryptionService,
    private readonly verifier: GoogleTokenVerifier,
  ) {}

  private oauth() {
    if (
      !process.env.GOOGLE_DRIVE_CLIENT_ID ||
      !process.env.GOOGLE_DRIVE_CLIENT_SECRET
    )
      throw this.error(
        'GOOGLE_NOT_CONFIGURED',
        apiMessage('api.messages.google_drive_is_not_configured'),
      );

    return new OAuth2Client(
      process.env.GOOGLE_DRIVE_CLIENT_ID,
      process.env.GOOGLE_DRIVE_CLIENT_SECRET,
      '',
    );
  }

  async exchangeCode(
    code: string,
    idToken?: string,
  ): Promise<DriveAuthorization> {
    const { tokens } = await this.oauth()
      .getToken(code)
      .catch((error: unknown) => {
        if (error instanceof ConflictException) throw error;

        throw this.error(
          'DRIVE_RECONNECT_REQUIRED',
          apiMessage(
            'api.messages.drive_authorization_expired_sign_in_to_google_again_and_allow_drive_access',
          ),
        );
      });
    const accessToken = tokens.access_token?.trim();

    if (!accessToken)
      throw this.error(
        'DRIVE_RECONNECT_REQUIRED',
        apiMessage(
          'api.messages.sign_in_to_google_again_and_allow_drive_access',
        ),
      );

    const suppliedIdToken = idToken?.trim();
    const exchangeIdToken = tokens.id_token?.trim();
    const suppliedIdentity = suppliedIdToken
      ? await this.verifier.verify(suppliedIdToken)
      : undefined;
    const exchangeIdentity = exchangeIdToken
      ? await this.verifier.verify(exchangeIdToken)
      : undefined;

    if (!suppliedIdentity && !exchangeIdentity)
      throw this.error(
        'DRIVE_RECONNECT_REQUIRED',
        apiMessage(
          'api.messages.sign_in_to_google_again_and_allow_drive_access',
        ),
      );

    if (
      suppliedIdentity &&
      exchangeIdentity &&
      suppliedIdentity.subject !== exchangeIdentity.subject
    )
      throw this.error(
        'DRIVE_ACCOUNT_MISMATCH',
        apiMessage(
          'api.messages.reconnect_the_original_google_account_to_preserve_access_to_your_files',
        ),
      );

    const identity = suppliedIdentity ?? exchangeIdentity;

    if (!identity)
      throw this.error(
        'DRIVE_RECONNECT_REQUIRED',
        apiMessage(
          'api.messages.sign_in_to_google_again_and_allow_drive_access',
        ),
      );

    return {
      subject: identity.subject,
      email: identity.email,
      accessToken,
      refreshToken: tokens.refresh_token?.trim() || undefined,
      expiresAt: tokens.expiry_date ?? undefined,
      scope: tokens.scope ?? '',
    };
  }

  credentialsByUser(userId: string) {
    return this.integrations
      .createQueryBuilder('integration')
      .addSelect([
        'integration.encryptedAccessToken',
        'integration.encryptedRefreshToken',
      ])
      .where('integration.userId = :userId', { userId })
      .getOne();
  }

  async requireUserIntegration(userId: string) {
    const integration = await this.credentialsByUser(userId);

    if (
      !integration ||
      integration.status !== StorageIntegrationStatus.CONNECTED ||
      !integration.encryptedRefreshToken
    )
      throw this.error(
        'DRIVE_CONNECTION_REQUIRED',
        apiMessage(
          'api.messages.connect_your_google_drive_before_uploading_patient_files',
        ),
      );

    return integration;
  }

  async requireIntegration(id: string) {
    const integration = await this.integrations
      .createQueryBuilder('integration')
      .addSelect([
        'integration.encryptedAccessToken',
        'integration.encryptedRefreshToken',
      ])
      .innerJoin('integration.user', 'owner')
      .where('integration.id = :id', { id })
      .andWhere('owner.isActive = true')
      .getOne();

    if (
      !integration ||
      integration.status !== StorageIntegrationStatus.CONNECTED ||
      !integration.encryptedRefreshToken
    )
      throw this.error(
        'DRIVE_RECONNECT_REQUIRED',
        apiMessage(
          'api.messages.the_file_owner_needs_to_reconnect_google_drive',
        ),
      );

    return integration;
  }

  async drive(integration: UserStorageIntegration) {
    const client = this.oauth();

    client.setCredentials({
      access_token: integration.encryptedAccessToken
        ? this.tokens.decrypt(integration.encryptedAccessToken)
        : undefined,
      refresh_token: integration.encryptedRefreshToken
        ? this.tokens.decrypt(integration.encryptedRefreshToken)
        : undefined,
      expiry_date: integration.tokenExpiresAt?.getTime(),
    });
    // Await refresh persistence before returning an API client; don't create unhandled promises in an SDK event listener.
    await client.getAccessToken();

    if (integration.id && client.credentials.access_token) {
      integration.encryptedAccessToken = this.tokens.encrypt(
        client.credentials.access_token,
      );
      integration.tokenExpiresAt = client.credentials.expiry_date
        ? new Date(client.credentials.expiry_date)
        : null;
      await this.integrations.update(integration.id, {
        encryptedAccessToken: integration.encryptedAccessToken,
        tokenExpiresAt: integration.tokenExpiresAt,
      });
    }

    return google.drive({ version: 'v3', auth: client });
  }

  async withDrive<T>(
    integration: UserStorageIntegration,
    action: (drive: drive_v3.Drive) => Promise<T>,
  ): Promise<T> {
    try {
      return await action(await this.drive(integration));
    } catch (error) {
      if (
        error instanceof ConflictException ||
        error instanceof NotFoundException
      )
        throw error;

      const status = this.statusCode(error);
      const data =
        typeof error === 'object' && error !== null && 'response' in error
          ? JSON.stringify(
              (error as { response?: { data?: unknown } }).response?.data ?? {},
            )
          : '';

      if (
        status === HttpStatus.UNAUTHORIZED ||
        data.includes('invalid_grant')
      ) {
        await this.integrations.update(integration.id, {
          status: StorageIntegrationStatus.ERROR,
        });

        throw this.error(
          'DRIVE_RECONNECT_REQUIRED',
          apiMessage(
            'api.messages.the_file_owner_needs_to_reconnect_google_drive',
          ),
        );
      }

      if (status === HttpStatus.NOT_FOUND)
        throw new NotFoundException(
          apiMessage('api.messages.this_drive_file_is_unavailable'),
        );

      if (status === HttpStatus.FORBIDDEN)
        throw this.error(
          'DRIVE_ACCESS_DENIED',
          apiMessage(
            'api.messages.drive_access_or_storage_quota_is_unavailable_check_your_google_account_and',
          ),
        );

      throw this.error(
        'DRIVE_UNAVAILABLE',
        apiMessage(
          'api.messages.google_drive_is_temporarily_unavailable_retry_when_your_connection_is_restored',
        ),
      );
    }
  }

  statusCode(error: unknown): number | undefined {
    if (typeof error !== 'object' || error === null) return undefined;

    const value = error as {
      code?: string | number;
      response?: { status?: number };
    };

    return (
      value.response?.status ??
      (typeof value.code === 'number' ? value.code : undefined)
    );
  }

  error(code: string, message: ApiMessage) {
    return new ConflictException({ code, message });
  }
}
