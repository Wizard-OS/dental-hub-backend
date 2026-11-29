import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';

import type { INestApplication } from '@nestjs/common';
import { HttpStatus } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import request from 'supertest';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { PushDevice } from '../src/notifications/entities/push-device.entity';

import { readJsonString } from './support/json-response';
import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('Push device delivery targets (e2e)', () => {
  let app: INestApplication;
  let dataSource: DataSource;
  let token: string;
  let userId: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = module.createNestApplication();
    configureTestApplication(app);
    await app.init();
    await seedTestDatabase(app);
    dataSource = app.get(DataSource);

    const login = await request(app.getHttpServer() as Server)
      .post('/auth/login')
      .send({ email: 'test1@google.com', password: 'Abc123' })
      .expect(HttpStatus.CREATED);

    token = readJsonString(login.body, 'token');
    userId = readJsonString(login.body, 'id');
  });

  afterAll(async () => {
    await app?.close();
  });

  it('backfills existing tokens as fcm and applies the migration idempotently', async () => {
    await dataSource.query('ALTER TABLE push_devices DROP COLUMN "tokenType"');
    await dataSource.query(
      'INSERT INTO push_devices (token, "userId", platform) VALUES ($1, $2, $3)',
      ['pre-migration-token', userId, 'android'],
    );
    const migration = readFileSync(
      join(
        process.cwd(),
        'src/migrations/202611280001_push_device_token_type.sql',
      ),
      'utf8',
    );

    await dataSource.query(migration);
    await dataSource.query(migration);

    expect(
      await dataSource
        .getRepository(PushDevice)
        .findOneByOrFail({ token: 'pre-migration-token' }),
    ).toMatchObject({ tokenType: 'fcm', userId });
  });

  it('keeps old clients compatible and persists an explicit fid target type', async () => {
    await request(app.getHttpServer() as Server)
      .put('/push-devices')
      .auth(token, { type: 'bearer' })
      .send({ token: 'legacy-token', platform: 'android' })
      .expect(HttpStatus.OK);
    await request(app.getHttpServer() as Server)
      .put('/push-devices')
      .auth(token, { type: 'bearer' })
      .send({ token: 'installation-id', platform: 'ios', tokenType: 'fid' })
      .expect(HttpStatus.OK);

    const devices = await dataSource
      .getRepository(PushDevice)
      .find({ where: { userId } });

    expect(devices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ token: 'legacy-token', tokenType: 'fcm' }),
        expect.objectContaining({ token: 'installation-id', tokenType: 'fid' }),
      ]),
    );
  });

  it('rejects unknown target types', async () => {
    await request(app.getHttpServer() as Server)
      .put('/push-devices')
      .auth(token, { type: 'bearer' })
      .send({ token: 'bad-device', platform: 'android', tokenType: 'unknown' })
      .expect(HttpStatus.BAD_REQUEST);
    expect(
      await dataSource
        .getRepository(PushDevice)
        .findOneBy({ token: 'bad-device' }),
    ).toBeNull();
  });

  it('unregisters an installation ID through the existing endpoint', async () => {
    await request(app.getHttpServer() as Server)
      .delete('/push-devices')
      .auth(token, { type: 'bearer' })
      .send({ token: 'installation-id' })
      .expect(HttpStatus.OK);
    expect(
      await dataSource
        .getRepository(PushDevice)
        .findOneBy({ token: 'installation-id' }),
    ).toBeNull();
  });
});
