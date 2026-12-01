import { promises as fs } from 'fs';
import * as path from 'path';

import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { apiMessage } from '../common/i18n/api-message';
import {
  ClinicAccessContext,
  PatientAccessService,
} from '../patients/services/patient-access.service';
import { StorageProviderType } from '../storage/interfaces/storage-provider-type.enum';
import { StorageService } from '../storage/storage.service';

import { PatientFile } from './entities/patient-file.entity';
import { PatientFileStorageStatus } from './interfaces/patient-file-storage-status.enum';

@Injectable()
export class PatientFileAccessService {
  constructor(
    @InjectRepository(PatientFile)
    private readonly patientFileRepository: Repository<PatientFile>,
    private readonly patientAccessService: PatientAccessService,
    private readonly storageService: StorageService,
  ) {}

  async findAllByPatient(context: ClinicAccessContext, patientId: string) {
    await this.patientAccessService.assertPatientAccessible(context, patientId);

    return await this.patientFileRepository.find({
      where: { patientId },
      order: { createdAt: 'DESC' },
    });
  }

  async findOne(context: ClinicAccessContext, id: string) {
    const patientFile = await this.patientFileRepository
      .createQueryBuilder('file')
      .innerJoin('file.patient', 'patient')
      .where('file.id = :id', { id })
      .andWhere('patient.clinicId = :clinicId', {
        clinicId: context.clinicId,
      })
      .getOne();

    if (!patientFile) {
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_not_found', { id: id }),
      );
    }

    await this.patientAccessService.assertPatientAccessible(
      context,
      patientFile.patientId,
    );

    return patientFile;
  }

  async listDriveRevisions(context: ClinicAccessContext, id: string) {
    const patientFile = await this.findOne(context, id);

    if (patientFile.storageProvider !== StorageProviderType.GOOGLE_DRIVE)
      throw new BadRequestException(
        apiMessage('api.messages.only_google_drive_files_have_revisions'),
      );

    return this.storageService.listDriveRevisions(patientFile);
  }

  async downloadDriveRevision(
    context: ClinicAccessContext,
    id: string,
    revisionId: string,
  ) {
    const patientFile = await this.findOne(context, id);

    if (patientFile.storageProvider !== StorageProviderType.GOOGLE_DRIVE)
      throw new BadRequestException(
        apiMessage('api.messages.only_google_drive_files_have_revisions'),
      );

    return {
      stream: await this.storageService.downloadDriveRevision(
        patientFile,
        revisionId,
      ),
      mimeType: patientFile.mimeType,
      originalName: patientFile.originalName,
    };
  }

  async getDownload(context: ClinicAccessContext, id: string) {
    const patientFile = await this.findOne(context, id);

    if (patientFile.storageStatus !== PatientFileStorageStatus.AVAILABLE) {
      throw new BadRequestException(
        apiMessage('api.messages.patient_file_is_not_available'),
      );
    }

    if (patientFile.storageProvider === StorageProviderType.GOOGLE_DRIVE) {
      return {
        stream: await this.storageService.downloadDrive(
          patientFile,
          context.clinicId,
        ),
        path: undefined,
        mimeType: patientFile.mimeType,
        originalName: patientFile.originalName,
      };
    }

    const uploadDir = path.resolve(process.cwd(), 'uploads', 'patient-files');
    const filePath = path.resolve(uploadDir, patientFile.storedName);

    if (!filePath.startsWith(`${uploadDir}${path.sep}`)) {
      throw new BadRequestException(
        apiMessage('api.messages.invalid_stored_file_path'),
      );
    }

    await fs.access(filePath).catch(() => {
      throw new NotFoundException(
        apiMessage('api.messages.patient_file_not_found', { id: id }),
      );
    });

    return {
      path: filePath,
      stream: undefined,
      mimeType: patientFile.mimeType,
      originalName: patientFile.originalName,
    };
  }
}
