import { ApiPropertyOptional } from '@nestjs/swagger';

import {
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';

import type {
  PushPlatform,
  PushTokenType,
} from '../../application/notifications.port';

export class PushDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token: string;

  @IsIn(['android', 'ios'])
  platform: PushPlatform;

  @ApiPropertyOptional({
    enum: ['fcm', 'fid'],
    default: 'fcm',
    description:
      'Use fid for Firebase Installation IDs; omit for legacy FCM tokens.',
  })
  @IsOptional()
  @IsIn(['fcm', 'fid'])
  tokenType?: PushTokenType;
}

export class UnregisterPushDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  token: string;
}
