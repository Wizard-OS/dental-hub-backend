import { Module } from '@nestjs/common';

import { TokenEncryptionService } from './token-encryption.service';

// Shared without importing storage's controllers, workers, or Drive providers.
@Module({
  providers: [TokenEncryptionService],
  exports: [TokenEncryptionService],
})
export class TokenEncryptionModule {}
