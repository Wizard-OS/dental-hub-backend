import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { ClinicalMessageEntity } from '../src/clinical-messaging/infrastructure/clinical-message.entity';
import { ConversationEntity } from '../src/clinical-messaging/infrastructure/conversation.entity';

import { readJsonString } from './support/json-response';
import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('Clinical conversation inbox', () => {
  let app: INestApplication<App>;
  let headers: Record<string, string>;
  let otherHeaders: Record<string, string>;
  let clinicId: string;
  let patientId: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication({ bodyParser: false });
    configureTestApplication(app);
    await app.init();
    const seed = await seedTestDatabase(app);

    clinicId = readJsonString(seed.body, 'clinicIds', 'clinic-main');

    async function login(email: string, clinic: string) {
      const result = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: 'Abc123' })
        .expect(201);

      return {
        Authorization: `Bearer ${readJsonString(result.body, 'token')}`,
        'x-clinic-id': clinic,
      };
    }

    headers = await login('test1@google.com', clinicId);
    otherHeaders = await login(
      'test3@google.com',
      readJsonString(seed.body, 'clinicIds', 'clinic-east'),
    );
    const patient = await request(app.getHttpServer())
      .get('/patients/ana.perez@example.com')
      .set(headers)
      .expect(200);

    patientId = readJsonString(patient.body, 'id');
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  test('imports patient outbound history idempotently without membership messages', async () => {
    await request(app.getHttpServer())
      .post('/outbound-messages')
      .set(headers)
      .send({
        patientId,
        channel: 'whatsapp',
        payloadJson: { body: 'Legacy message' },
      })
      .expect(201);
    await request(app.getHttpServer())
      .post('/outbound-messages')
      .set(headers)
      .send({
        channel: 'email',
        payloadJson: {
          type: 'premium_license_issued',
          licenseKey: 'fake-license',
        },
      })
      .expect(201);
    const first = await request(app.getHttpServer())
      .get('/messenger/conversations')
      .set(headers)
      .expect(200);
    const conversationId = readJsonString(first.body, 'items', 0, 'id');
    const second = await request(app.getHttpServer())
      .get('/messenger/conversations')
      .set(headers)
      .expect(200);

    expect(second.body).toMatchObject({
      total: 1,
      items: [{ id: conversationId, unreadCount: 0 }],
    });
    const history = await request(app.getHttpServer())
      .get(`/messenger/conversations/${conversationId}/messages`)
      .set(headers)
      .expect(200);

    expect(history.body).toMatchObject({
      total: 1,
      items: [
        { body: 'Legacy message', direction: 'outbound', status: 'queued' },
      ],
    });
    expect(history.text).not.toContain('fake-license');
    await request(app.getHttpServer())
      .get(`/messenger/conversations/${conversationId}/messages`)
      .set(otherHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .patch(`/messenger/conversations/${conversationId}/patient`)
      .set(otherHeaders)
      .send({ patientId })
      .expect(404);
  });

  test('unmatched inbox, paging, read markers and patient association persist', async () => {
    const db = app.get(DataSource);
    const conversations = db.getRepository(ConversationEntity);
    const messages = db.getRepository(ClinicalMessageEntity);
    const conversation = await conversations.save(
      conversations.create({
        clinicId,
        patientId: null,
        channel: 'sms',
        sender: '+59899111111',
        recipient: '+59899222222',
        lastMessageAt: new Date(),
      }),
    );
    const older = await messages.save(
      messages.create({
        clinicId,
        conversationId: conversation.id,
        direction: 'inbound',
        body: 'Older reply',
        status: 'received',
        createdAt: new Date('2026-01-01T00:00:00Z'),
      }),
    );
    const newer = await messages.save(
      messages.create({
        clinicId,
        conversationId: conversation.id,
        direction: 'inbound',
        body: 'Newer reply',
        status: 'received',
        createdAt: new Date('2026-01-02T00:00:00Z'),
      }),
    );
    const unmatched = await request(app.getHttpServer())
      .get('/messenger/conversations?unmatched=true&limit=1')
      .set(headers)
      .expect(200);

    expect(unmatched.body).toMatchObject({
      total: 1,
      items: [{ id: conversation.id, unreadCount: 2 }],
    });
    const path = `/messenger/conversations/${conversation.id}`;
    const page = await request(app.getHttpServer())
      .get(`${path}/messages?limit=1&offset=1`)
      .set(headers)
      .expect(200);

    expect(page.body).toMatchObject({ total: 2, items: [{ id: older.id }] });
    await request(app.getHttpServer())
      .post(`${path}/read`)
      .set(headers)
      .send({ messageId: newer.id })
      .expect(201);
    await request(app.getHttpServer())
      .post(`${path}/read`)
      .set(headers)
      .send({ messageId: older.id })
      .expect(201);
    const read = await request(app.getHttpServer())
      .get('/messenger/conversations?unmatched=true')
      .set(headers)
      .expect(200);

    expect(read.body).toMatchObject({ items: [{ unreadCount: 0 }] });
    await request(app.getHttpServer())
      .patch(`${path}/patient`)
      .set(headers)
      .send({ patientId })
      .expect(200);
    const linked = await request(app.getHttpServer())
      .get(path)
      .set(headers)
      .expect(200);

    expect(linked.body).toMatchObject({ patientId });
    const noUnmatched = await request(app.getHttpServer())
      .get('/messenger/conversations?unmatched=true')
      .set(headers)
      .expect(200);

    expect(noUnmatched.body).toMatchObject({ total: 0, items: [] });
  });
});
