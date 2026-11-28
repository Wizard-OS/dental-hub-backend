import { HttpStatus, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';

import { readJsonString, readJsonValue } from './support/json-response';
import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('Messaging, reminders, and expenses (e2e)', () => {
  let app: INestApplication<App>;
  let adminToken: string;
  let clinicMainId: string;
  let clinicEastId: string;

  let patientAnaId: string;
  let appointmentId: string;
  let templateId: string;
  let reminderId: string;
  let outboundMessageId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    configureTestApplication(app);
    await app.init();

    const seedResponse = await seedTestDatabase(app);

    clinicMainId = readJsonString(
      seedResponse.body,
      'clinicIds',
      'clinic-main',
    );

    clinicEastId = readJsonString(
      seedResponse.body,
      'clinicIds',
      'clinic-east',
    );

    const loginResponse = await request(app.getHttpServer())
      .post('/auth/login')
      .send({
        email: 'test1@google.com',
        password: 'Abc123',
      })
      .expect(HttpStatus.CREATED);

    adminToken = readJsonString(loginResponse.body, 'token');

    const patientAna = await request(app.getHttpServer())
      .get('/patients/ana.perez@example.com')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .expect(HttpStatus.OK);

    patientAnaId = readJsonString(patientAna.body, 'id');

    const appointments = await request(app.getHttpServer())
      .get('/appointments')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .expect(HttpStatus.OK);

    appointmentId = readJsonString(appointments.body, 'items', 0, 'id');
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('persists categories, rejects foreign assignments, and preserves templates on archive/restore', async () => {
    const headers = {
      Authorization: `Bearer ${adminToken}`,
      'x-clinic-id': clinicMainId,
    };
    const created = await request(app.getHttpServer())
      .post('/message-categories')
      .set(headers)
      .send({ name: '  Recall  ' })
      .expect(201);
    const categoryId = readJsonString(created.body, 'id');

    expect(readJsonString(created.body, 'name')).toBe('Recall');
    const template = await request(app.getHttpServer())
      .post('/message-templates')
      .set(headers)
      .send({
        name: 'Recall template',
        channel: 'whatsapp',
        body: 'Hello patient',
        categoryId,
      })
      .expect(201);
    const id = readJsonString(template.body, 'id');

    await request(app.getHttpServer())
      .patch(`/message-categories/${categoryId}`)
      .set(headers)
      .send({ name: 'Annual recall' })
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/message-categories/${categoryId}`)
      .set(headers)
      .expect(200);
    const reloaded = await request(app.getHttpServer())
      .get(`/message-templates/${id}`)
      .set(headers)
      .expect(200);

    expect(readJsonString(reloaded.body, 'categoryId')).toBe(categoryId);
    await request(app.getHttpServer())
      .patch(`/message-templates/${id}`)
      .set(headers)
      .send({ name: 'Updated template', categoryId })
      .expect(200);
    await request(app.getHttpServer())
      .post('/message-templates')
      .set(headers)
      .send({
        name: 'New assignment',
        channel: 'email',
        body: 'Hello patient',
        categoryId,
      })
      .expect(400);
    await request(app.getHttpServer())
      .post(`/message-categories/${categoryId}/restore`)
      .set(headers)
      .expect(201);
    const otherLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'test3@google.com', password: 'Abc123' })
      .expect(201);
    const otherHeaders = {
      Authorization: `Bearer ${readJsonString(otherLogin.body, 'token')}`,
      'x-clinic-id': clinicEastId,
    };

    await request(app.getHttpServer())
      .patch(`/message-categories/${categoryId}`)
      .set(otherHeaders)
      .send({ name: 'Foreign edit' })
      .expect(404);
    await request(app.getHttpServer())
      .post('/message-templates')
      .set(otherHeaders)
      .send({
        name: 'Foreign category',
        channel: 'email',
        body: 'Hello patient',
        categoryId,
      })
      .expect(400);
  });

  it('creates message template and reminder for appointment', async () => {
    const templateResponse = await request(app.getHttpServer())
      .post('/message-templates')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .send({
        clinicId: clinicMainId,
        channel: 'email',
        name: 'Recordatorio 24h',
        body: 'Hola {{firstName}}, te recordamos tu cita para mañana.',
      })
      .expect(HttpStatus.CREATED);

    templateId = readJsonString(templateResponse.body, 'id');

    const reminderResponse = await request(app.getHttpServer())
      .post('/reminders')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .send({
        appointmentId,
        templateId,
        channel: 'email',
        scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      })
      .expect(HttpStatus.CREATED);

    reminderId = readJsonString(reminderResponse.body, 'id');

    expect(readJsonValue(reminderResponse.body, 'status')).toBe('scheduled');
  });

  it('creates outbound message and marks sent', async () => {
    const outboundResponse = await request(app.getHttpServer())
      .post('/outbound-messages')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .send({
        clinicId: clinicMainId,
        patientId: patientAnaId,
        appointmentId,
        templateId,
        channel: 'email',
        payloadJson: {
          firstName: 'Ana',
          appointmentDate: '2026-03-10',
        },
      })
      .expect(HttpStatus.CREATED);

    outboundMessageId = readJsonString(outboundResponse.body, 'id');

    const updated = await request(app.getHttpServer())
      .patch(`/outbound-messages/${outboundMessageId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .send({
        status: 'sent',
      })
      .expect(HttpStatus.OK);

    expect(readJsonValue(updated.body, 'status')).toBe('sent');
    expect(readJsonValue(updated.body, 'providerMessageId')).toBeNull();
  });

  it('creates expense and returns totals + dashboard summary', async () => {
    await request(app.getHttpServer())
      .post('/expenses')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .send({
        clinicId: clinicMainId,
        category: 'supplies',
        amount: '35.50',
        spentAt: new Date().toISOString(),
        notes: 'Guantes y mascarillas',
      })
      .expect(HttpStatus.CREATED);

    const totals = await request(app.getHttpServer())
      .get('/expenses/totals')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .expect(HttpStatus.OK);

    expect(Number(totals.text)).toBeGreaterThan(0);

    const dashboard = await request(app.getHttpServer())
      .get('/common/dashboard')
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', clinicMainId)
      .expect(HttpStatus.OK);

    expect(
      Number(readJsonString(dashboard.body, 'financial', 'expenseTotal')),
    ).toBeGreaterThan(0);
    expect(
      readJsonValue(dashboard.body, 'operations', 'reminders'),
    ).toBeGreaterThanOrEqual(1);
  });

  it('enforces clinic scope for reminders', async () => {
    await request(app.getHttpServer())
      .patch(`/reminders/${reminderId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .set('x-clinic-id', '00000000-0000-0000-0000-000000000000')
      .send({
        status: 'sent',
      })
      .expect(HttpStatus.UNAUTHORIZED);
  });
});
