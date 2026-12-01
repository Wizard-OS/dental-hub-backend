import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

import { deleteUploadedFile } from '../common/files/upload-cleanup';
import type { UploadedFile } from '../common/files/uploaded-file.interface';

import { PatientFileType } from './interfaces/patient-file-type.enum';
import type { GeneratedPatientFileInput } from './patient-files.service';

export async function withUploadCleanup<T>(
  getFilePath: () => string,
  action: () => Promise<T>,
): Promise<T> {
  try {
    return await action();
  } catch (error) {
    await deleteUploadedFile(getFilePath());

    throw error;
  }
}

export function inferFileType(mimeType: string): PatientFileType {
  if (mimeType.startsWith('image/')) return PatientFileType.IMAGE;

  if (mimeType === 'application/pdf') return PatientFileType.PDF;

  return PatientFileType.OTHER;
}

export async function calculateChecksum(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  const content = await fs.readFile(filePath);

  hash.update(content);

  return hash.digest('hex');
}

export function toGeneratedUploadFile(
  input: GeneratedPatientFileInput,
): UploadedFile {
  return {
    originalname: input.originalName,
    mimetype: input.mimeType,
    size: input.size,
    destination: path.dirname(input.path),
    filename: path.basename(input.path),
    path: input.path,
  };
}
