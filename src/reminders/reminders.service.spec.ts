import { BadRequestException } from '@nestjs/common';

import { validate } from 'class-validator';
import { Repository } from 'typeorm';

import { Appointment } from '../appointments/entities/appointment.entity';
import { NotificationChannel } from '../common/interfaces/notification-channel.enum';
import { MessageTemplate } from '../message-templates/entities/message-template.entity';

import { CreateReminderDto } from './dto/create-reminder.dto';
import { Reminder } from './entities/reminder.entity';
import { ReminderStatus } from './interfaces/reminder-status.enum';
import { ReminderType } from './interfaces/reminder-type.enum';
import { RemindersService } from './reminders.service';

const appointmentId = '6825a83d-90b2-4d14-9d4b-b973f30e7597';
const reminderId = '9e8d1bb5-8bae-46b2-8da7-63a70e4f9811';

function setup() {
  const existing = Object.assign(new Reminder(), {
    id: reminderId,
    appointmentId,
    channel: NotificationChannel.EMAIL,
    type: ReminderType.EMAIL,
    status: ReminderStatus.SCHEDULED,
  });
  const save = jest.fn((reminder: Reminder) => Promise.resolve(reminder));
  const query = {
    innerJoinAndSelect: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    andWhere: jest.fn().mockReturnThis(),
    getOne: jest.fn(() => Promise.resolve(existing)),
  };
  const reminders = {
    create: (data: Partial<Reminder>) => Object.assign(new Reminder(), data),
    save,
    createQueryBuilder: () => query,
  } as unknown as Repository<Reminder>;
  const appointments = {
    findOne: jest.fn(() => Promise.resolve({ id: appointmentId })),
  } as unknown as Repository<Appointment>;
  const templates = {} as Repository<MessageTemplate>;

  return {
    service: new RemindersService(reminders, appointments, templates),
    save,
    existing,
  };
}

function draft(channel: NotificationChannel, type?: ReminderType) {
  return Object.assign(new CreateReminderDto(), {
    appointmentId,
    channel,
    type,
    scheduledAt: '2027-01-02T14:30:00-03:00',
  });
}

describe('Reminder channel/type contract', () => {
  const pairs = [
    [NotificationChannel.EMAIL, ReminderType.EMAIL],
    [NotificationChannel.SMS, ReminderType.SMS],
    [NotificationChannel.WHATSAPP, ReminderType.WHATSAPP],
    [NotificationChannel.PUSH_NOTIFICATION, ReminderType.PUSH_NOTIFICATION],
  ] as const;

  test.each(pairs)(
    '%s accepts explicit and omitted matching types and preserves the instant',
    async (channel, type) => {
      const { service } = setup();

      for (const input of [draft(channel), draft(channel, type)]) {
        expect(await validate(input)).toHaveLength(0);
        const saved = await service.create('clinic', input);

        expect(saved.type).toBe(type);
        expect(saved.scheduledAt.toISOString()).toBe(
          '2027-01-02T17:30:00.000Z',
        );
      }
    },
  );

  test.each(pairs)(
    '%s rejects conflicting types before persistence',
    async (channel, type) => {
      const { service, save } = setup();
      const conflict =
        type === ReminderType.EMAIL ? ReminderType.SMS : ReminderType.EMAIL;

      await expect(
        service.create('clinic', draft(channel, conflict)),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(save).not.toHaveBeenCalled();
    },
  );

  test('channel-only patch derives type; unrelated patch repairs a legacy mismatch', async () => {
    const { service, existing } = setup();

    await service.update('clinic', reminderId, {
      channel: NotificationChannel.WHATSAPP,
    });
    expect(existing.type).toBe(ReminderType.WHATSAPP);
    existing.type = ReminderType.EMAIL;
    await service.update('clinic', reminderId, {});
    expect(existing.type).toBe(ReminderType.WHATSAPP);
  });

  test('type-only conflicting patch is rejected without changing the record', async () => {
    const { service, save, existing } = setup();

    await expect(
      service.update('clinic', reminderId, { type: ReminderType.SMS }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(save).not.toHaveBeenCalled();
    expect(existing.channel).toBe(NotificationChannel.EMAIL);
    expect(existing.type).toBe(ReminderType.EMAIL);
  });
});
