import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { ProviderConnectionVerifier } from '../src/clinical-messaging/infrastructure/provider-connection-verifier';

import { readJsonString } from './support/json-response';
import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('Clinical connections and contact preferences', () => {
  let app: INestApplication<App>;
  let headers: Record<string, string>;
  let otherHeaders: Record<string, string>;
  let restrictedHeaders: Record<string, string>;
  let patient: string;
  const verify = jest.fn(() => Promise.resolve(false));

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(ProviderConnectionVerifier)
      .useValue({ verify })
      .compile();

    app = module.createNestApplication({ bodyParser: false });
    configureTestApplication(app);
    await app.init();
    const seed = await seedTestDatabase(app);
    const main = readJsonString(seed.body, 'clinicIds', 'clinic-main');
    const east = readJsonString(seed.body, 'clinicIds', 'clinic-east');

    async function login(email: string, clinicId: string) {
      const result = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password: 'Abc123' })
        .expect(201);

      return {
        Authorization: `Bearer ${readJsonString(result.body, 'token')}`,
        'x-clinic-id': clinicId,
      };
    }

    headers = await login('test1@google.com', main);
    otherHeaders = await login('test3@google.com', east);
    restrictedHeaders = await login('test2@google.com', main);
    const result = await request(app.getHttpServer())
      .get('/patients/ana.perez@example.com')
      .set(headers)
      .expect(200);

    patient = readJsonString(result.body, 'id');
  });
  afterAll(async () => {
    if (app) await app.close();
  });

  test('configure, verify and disconnect persist encrypted credentials without exposing them', async () => {
    const fields = {
      accountSid: `AC${'a'.repeat(32)}`,
      authToken: 'test-secret-token',
      smsFrom: '+59899000000',
    };
    const saved = await request(app.getHttpServer())
      .put('/messenger/connections/twilio')
      .set(headers)
      .send({ fields })
      .expect(200);

    expect(saved.text).not.toContain(fields.authToken);
    const stored: unknown = await app
      .get(DataSource)
      .query(
        'SELECT "encryptedCredentials" FROM clinical_messaging_connections',
      );

    expect(JSON.stringify(stored)).not.toContain(fields.authToken);
    const reloaded = await request(app.getHttpServer())
      .get('/messenger/connections')
      .set(headers)
      .expect(200);

    expect(reloaded.text).not.toContain('encryptedCredentials');
    expect(reloaded.body).toMatchObject([
      { hasCredentials: true, dispatchEnabled: false, state: 'unverified' },
    ]);
    const invalid = await request(app.getHttpServer())
      .post('/messenger/connections/twilio/verify')
      .set(headers)
      .expect(201);

    expect(invalid.body).toMatchObject({
      state: 'invalid',
      dispatchEnabled: false,
    });
    verify.mockResolvedValueOnce(true);
    const valid = await request(app.getHttpServer())
      .post('/messenger/connections/twilio/verify')
      .set(headers)
      .expect(201);

    expect(valid.body).toMatchObject({
      state: 'ready',
      dispatchEnabled: false,
    });
    const other = await request(app.getHttpServer())
      .get('/messenger/connections')
      .set(otherHeaders)
      .expect(200);

    expect(other.body).toEqual([]);
    await request(app.getHttpServer())
      .post('/messenger/connections/twilio/verify')
      .set(otherHeaders)
      .expect(404);
    await request(app.getHttpServer())
      .get('/messenger/connections')
      .set(restrictedHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .put('/messenger/connections/twilio')
      .set(headers)
      .send({ fields: { smsFrom: '+59899111111' } })
      .expect(200);
    const disconnected = await request(app.getHttpServer())
      .delete('/messenger/connections/twilio')
      .set(headers)
      .expect(200);

    expect(disconnected.body).toMatchObject({
      hasCredentials: false,
      dispatchEnabled: false,
      state: 'disconnected',
    });
  });

  test('preferences default to unknown and remain scoped to patient clinic', async () => {
    const path = `/messenger/patients/${patient}/preferences`;
    const before = await request(app.getHttpServer())
      .get(path)
      .set(headers)
      .expect(200);

    expect(before.body).toEqual([]);
    await request(app.getHttpServer())
      .put(`${path}/whatsapp`)
      .set(headers)
      .send({ consent: 'opted_in' })
      .expect(200);
    const after = await request(app.getHttpServer())
      .get(path)
      .set(headers)
      .expect(200);

    expect(after.body).toMatchObject([
      { channel: 'whatsapp', consent: 'opted_in' },
    ]);
    await request(app.getHttpServer())
      .put(`${path}/whatsapp`)
      .set(otherHeaders)
      .send({ consent: 'opted_in' })
      .expect(404);
    await request(app.getHttpServer())
      .get(path)
      .set(restrictedHeaders)
      .expect(403);
    await request(app.getHttpServer())
      .put(`${path}/push_notification`)
      .set(headers)
      .send({ consent: 'opted_in' })
      .expect(400);
  });
});
