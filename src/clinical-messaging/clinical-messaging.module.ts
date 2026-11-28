import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { Patient } from '../patients/entities/patient.entity';
import { TokenEncryptionService } from '../storage/token-encryption.service';

import { MessagingConnections } from './application/connections.use-cases';
import { MessagingConversations } from './application/conversations.use-cases';
import { ClinicalMessageEntity } from './infrastructure/clinical-message.entity';
import { ContactPreferenceEntity } from './infrastructure/contact-preference.entity';
import { ConversationEntity } from './infrastructure/conversation.entity';
import { ConversationReadEntity } from './infrastructure/conversation-read.entity';
import { MessagingConnectionEntity } from './infrastructure/messaging-connection.entity';
import { MessagingCredentialsCipher } from './infrastructure/messaging-credentials-cipher';
import { ProviderConnectionVerifier } from './infrastructure/provider-connection-verifier';
import { TypeOrmConnectionsRepository } from './infrastructure/typeorm-connections.repository';
import { TypeOrmConversationsRepository } from './infrastructure/typeorm-conversations.repository';
import {
  MessagingConnectionsController,
  MessagingPreferencesController,
} from './presentation/messaging-connections.controller';
import { MessagingConversationsController } from './presentation/messaging-conversations.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      MessagingConnectionEntity,
      ContactPreferenceEntity,
      Patient,
      ConversationEntity,
      ClinicalMessageEntity,
      ConversationReadEntity,
    ]),
  ],
  controllers: [
    MessagingConnectionsController,
    MessagingPreferencesController,
    MessagingConversationsController,
  ],
  providers: [
    TypeOrmConnectionsRepository,
    TypeOrmConversationsRepository,
    {
      provide: MessagingConversations,
      useFactory: (
        repository: TypeOrmConversationsRepository,
        patients: TypeOrmConnectionsRepository,
      ) => new MessagingConversations(repository, patients),
      inject: [TypeOrmConversationsRepository, TypeOrmConnectionsRepository],
    },
    TokenEncryptionService,
    {
      provide: MessagingCredentialsCipher,
      useFactory: (encryption: TokenEncryptionService) =>
        new MessagingCredentialsCipher(encryption),
      inject: [TokenEncryptionService],
    },
    {
      provide: ProviderConnectionVerifier,
      useFactory: () => new ProviderConnectionVerifier(),
    },
    {
      provide: MessagingConnections,
      useFactory: (
        repository: TypeOrmConnectionsRepository,
        cipher: MessagingCredentialsCipher,
        verifier: ProviderConnectionVerifier,
      ) => new MessagingConnections(repository, cipher, verifier),
      inject: [
        TypeOrmConnectionsRepository,
        MessagingCredentialsCipher,
        ProviderConnectionVerifier,
      ],
    },
  ],
  exports: [
    MessagingConnections,
    TypeOrmConnectionsRepository,
    MessagingCredentialsCipher,
  ],
})
export class ClinicalMessagingModule {}
