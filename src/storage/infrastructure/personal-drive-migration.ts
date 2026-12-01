import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';
import { pipeline } from 'stream/promises';

import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { IsNull, Repository } from 'typeorm';

import { ClinicMembershipRole } from '../../clinic-memberships/interfaces/clinic-membership-role.enum';
import { PatientFile } from '../../patient-files/entities/patient-file.entity';
import { PatientFileStorageStatus } from '../../patient-files/interfaces/patient-file-storage-status.enum';
import { PatientFileType } from '../../patient-files/interfaces/patient-file-type.enum';
import { Patient } from '../../patients/entities/patient.entity';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../../patients/services/patient-access.service';
import {
  DriveMigrationProgress,
  PersonalDriveContext,
} from '../domain/personal-drive';
import { DriveMigrationItem } from '../entities/drive-migration-item.entity';
import { UserStorageIntegration } from '../entities/user-storage-integration.entity';
import { StorageProviderType } from '../interfaces/storage-provider-type.enum';

import { PersonalDriveClient } from './personal-drive-client';
import { PersonalDriveFiles } from './personal-drive-files';
import { PersonalDriveTransfers } from './personal-drive-transfers';

@Injectable()
export class PersonalDriveMigration {
  constructor(
    @InjectRepository(UserStorageIntegration)
    private readonly integrations: Repository<UserStorageIntegration>,
    @InjectRepository(PatientFile)
    private readonly files: Repository<PatientFile>,
    @InjectRepository(DriveMigrationItem)
    private readonly migrations: Repository<DriveMigrationItem>,
    private readonly access: PatientAccessService,
    private readonly client: PersonalDriveClient,
    private readonly fileOperations: PersonalDriveFiles,
    private readonly transfers: PersonalDriveTransfers,
  ) {}

  async migrationStatus(
    userId: string,
    context: PersonalDriveContext,
  ): Promise<DriveMigrationProgress> {
    const integration = await this.integrations.findOneBy({ userId });
    const candidates = await this.migrationCandidates(userId, context.clinicId);
    const items = integration
      ? await this.migrations
          .createQueryBuilder('item')
          .innerJoin(PatientFile, 'file', 'file.id = item."fileId"')
          .innerJoin(Patient, 'patient', 'patient.id = file."patientId"')
          .where('item."integrationId" = :id', { id: integration.id })
          .andWhere('patient."clinicId" = :clinicId', {
            clinicId: context.clinicId,
          })
          .getMany()
      : [];
    const complete = items.filter((item) => item.status === 'complete').length;
    const failed = items.filter((item) => item.status === 'failed').length;
    const skipped = items.filter((item) => item.status === 'skipped').length;
    const excluded = new Set(
      items
        .filter((item) =>
          ['failed', 'skipped', 'complete'].includes(item.status),
        )
        .map((item) => item.fileId),
    );
    const remaining = candidates.filter(
      (file) => !excluded.has(file.id),
    ).length;
    // Count unassigned records without exposing their names or patient details.
    const unassigned = this.access.canViewAllPatients(this.context(context))
      ? await this.files
          .createQueryBuilder('file')
          .innerJoin('file.patient', 'patient')
          .where('patient.clinicId = :clinicId', { clinicId: context.clinicId })
          .andWhere('file."uploadedByUserId" IS NULL')
          .andWhere('file."storageIntegrationId" IS NULL')
          .getCount()
      : 0;

    return {
      total: complete + candidates.length,
      migrated: complete,
      failed,
      skipped,
      unassigned,
      remaining,
      hasMore: remaining > 0,
    };
  }

  async migrate(
    userId: string,
    context: PersonalDriveContext,
    retry: boolean,
  ): Promise<DriveMigrationProgress> {
    const integration = await this.client.requireUserIntegration(userId);
    const candidates = await this.migrationCandidates(userId, context.clinicId);
    let attempted = 0;

    for (const file of candidates) {
      if (attempted >= 10) break;

      await this.migrations
        .createQueryBuilder()
        .insert()
        .values({
          integrationId: integration.id,
          fileId: file.id,
          status: 'pending',
        })
        .orIgnore()
        .execute();
      const now = new Date();
      const claim = await this.migrations
        .createQueryBuilder()
        .update(DriveMigrationItem)
        .set({
          status: 'running',
          leaseUntil: new Date(now.getTime() + 600_000),
          error: null,
        })
        .where('"integrationId" = :id AND "fileId" = :fileId', {
          id: integration.id,
          fileId: file.id,
        })
        .andWhere(
          '(status = :pending OR (status = :running AND "leaseUntil" < :now) OR (:retry = true AND status IN (:...retryStatuses)))',
          {
            pending: 'pending',
            running: 'running',
            now,
            retry,
            retryStatuses: ['failed', 'skipped'],
          },
        )
        .execute();

      if (!claim.affected) continue;

      attempted++;
      let patientAccessAvailable: boolean;

      try {
        await this.access.assertPatientAccessible(
          this.context(context),
          file.patientId,
        );
        patientAccessAvailable =
          this.access.canManageClinical(this.context(context)) ||
          (file.type === PatientFileType.PROFILE_PHOTO &&
            this.access.canManagePatients(this.context(context)));
      } catch {
        patientAccessAvailable = false;
      }

      if (!patientAccessAvailable) {
        await this.finishMigration(
          integration.id,
          file.id,
          'skipped',
          'Patient access is unavailable.',
        );
        continue;
      }

      const directory = path.resolve(process.cwd(), 'uploads', 'patient-files');
      const localSource = path.resolve(directory, file.storedName);

      if (
        file.storageProvider === StorageProviderType.LOCAL &&
        !localSource.startsWith(directory + path.sep)
      ) {
        await this.finishMigration(
          integration.id,
          file.id,
          'failed',
          'The file could not be migrated. The original reference was retained.',
        );
        continue;
      }

      let temporary: string | undefined;

      try {
        let source = file.path;

        if (file.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
          temporary = await fs.mkdtemp(
            path.join(os.tmpdir(), 'dental-drive-migrate-'),
          );
          source = path.join(temporary, 'source');
          const stream = await this.fileOperations.download(
            file,
            context.clinicId,
          );
          const { createWriteStream } = await import('fs');

          await pipeline(stream, createWriteStream(source));
        } else {
          source = localSource;
        }

        const content = await fs.readFile(source);
        const checksum = createHash('sha256').update(content).digest('hex');

        if (file.checksum && file.checksum !== checksum) {
          await this.finishMigration(
            integration.id,
            file.id,
            'failed',
            'The file could not be migrated. The original reference was retained.',
          );
          continue;
        }

        const result = await this.transfers.upload(
          {
            clinicId: context.clinicId,
            clinicName: file.patient.clinic.name,
            patient: file.patient,
            fileId: file.id,
            file: {
              originalname: file.originalName,
              mimetype: file.mimeType,
              size: content.length,
              destination: path.dirname(source),
              filename: path.basename(source),
              path: source,
            },
            type: file.type,
            checksum,
            baseUrl: '',
            uploadedByMembershipId: file.uploadedByMembershipId!,
            relation: {
              appointmentId: file.appointmentId,
              treatmentId: file.treatmentId,
              clinicalNoteId: file.clinicalNoteId,
            },
          },
          userId,
        );

        await this.files.manager.transaction(async (manager) => {
          const update = await manager
            .getRepository(PatientFile)
            .createQueryBuilder()
            .update(PatientFile)
            .set({
              ...result,
              externalMetadataJson: () => ':metadata',
              checksum,
              storageStatus: PatientFileStorageStatus.AVAILABLE,
            })
            .setParameter(
              'metadata',
              JSON.stringify(result.externalMetadataJson ?? {}),
            )
            .where(
              'id = :id AND "storageIntegrationId" IS NULL AND "deletedAt" IS NULL',
              {
                id: file.id,
              },
            )
            .execute();

          if (update.affected !== 1)
            throw new Error('File was changed during migration');

          await manager
            .getRepository(Patient)
            .update(
              { profilePhotoFileId: file.id },
              { profilePhotoUrl: result.url },
            );
          await manager
            .getRepository(DriveMigrationItem)
            .update(
              { integrationId: integration.id, fileId: file.id },
              { status: 'complete', error: null, leaseUntil: null },
            );
        });

        if (file.storageProvider === StorageProviderType.LOCAL)
          await fs.unlink(source).catch(() => undefined);
      } catch {
        await this.finishMigration(
          integration.id,
          file.id,
          'failed',
          'The file could not be migrated. The original reference was retained.',
        );
      } finally {
        if (temporary) await fs.rm(temporary, { recursive: true, force: true });
      }
    }

    return this.migrationStatus(userId, context);
  }

  private migrationCandidates(userId: string, clinicId: string) {
    return this.files.find({
      where: {
        uploadedByUserId: userId,
        storageIntegrationId: IsNull(),
        storageStatus: PatientFileStorageStatus.AVAILABLE,
        patient: { clinicId },
      },
      relations: { patient: { clinic: true } },
      order: { createdAt: 'ASC' },
    });
  }

  private finishMigration(
    integrationId: string,
    fileId: string,
    status: 'failed' | 'skipped',
    error: string,
  ) {
    return this.migrations.update(
      { integrationId, fileId },
      { status, error, leaseUntil: null },
    );
  }

  private context(value: PersonalDriveContext): ClinicAccessContext {
    return { ...value, role: value.role as ClinicMembershipRole };
  }
}
