import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import {
  MESSAGE_CATEGORIES,
  MessageCategoriesPort,
} from './application/message-categories.port';
import { MessageCategoriesUseCases } from './application/message-categories.use-cases';
import { MessageCategoryEntity } from './infrastructure/message-category.entity';
import { TypeOrmMessageCategoriesRepository } from './infrastructure/typeorm-message-categories.repository';
import { MessageCategoriesController } from './presentation/message-categories.controller';

@Module({
  imports: [TypeOrmModule.forFeature([MessageCategoryEntity])],
  controllers: [MessageCategoriesController],
  providers: [
    {
      provide: MESSAGE_CATEGORIES,
      useClass: TypeOrmMessageCategoriesRepository,
    },
    {
      provide: MessageCategoriesUseCases,
      useFactory: (repository: MessageCategoriesPort) =>
        new MessageCategoriesUseCases(repository),
      inject: [MESSAGE_CATEGORIES],
    },
  ],
  exports: [MessageCategoriesUseCases],
})
export class MessageCategoriesModule {}
