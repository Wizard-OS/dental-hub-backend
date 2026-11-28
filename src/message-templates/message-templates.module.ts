import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';

import { MessageCategoriesModule } from '../message-categories/message-categories.module';

import { MessageTemplate } from './entities/message-template.entity';
import { MessageTemplatesController } from './message-templates.controller';
import { MessageTemplatesService } from './message-templates.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([MessageTemplate]),
    MessageCategoriesModule,
  ],
  controllers: [MessageTemplatesController],
  providers: [MessageTemplatesService],
  exports: [TypeOrmModule, MessageTemplatesService],
})
export class MessageTemplatesModule {}
