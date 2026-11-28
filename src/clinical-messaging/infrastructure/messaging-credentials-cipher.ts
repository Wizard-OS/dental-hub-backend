import { TokenEncryptionService } from '../../storage/token-encryption.service';
import { CredentialsCipher } from '../application/connections.port';
import { StringFields } from '../domain/messaging';

export class MessagingCredentialsCipher implements CredentialsCipher {
  constructor(private readonly encryption: TokenEncryptionService) {}

  encrypt(value: StringFields) {
    return this.encryption.encrypt(JSON.stringify(value));
  }

  decrypt(value: string): StringFields {
    const decoded: unknown = JSON.parse(this.encryption.decrypt(value));

    if (
      !decoded ||
      typeof decoded !== 'object' ||
      Array.isArray(decoded) ||
      !Object.values(decoded).every((v) => typeof v === 'string')
    )
      throw new Error('Invalid stored credentials');

    return Object.fromEntries(
      Object.entries(decoded).map(([key, value]) => [key, String(value)]),
    );
  }
}
