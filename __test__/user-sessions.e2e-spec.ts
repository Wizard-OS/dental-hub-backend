import { HttpStatus, INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';

import request from 'supertest';
import { App } from 'supertest/types';

import { AppModule } from '../src/app.module';

import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('User sessions by device (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ bodyParser: false });
    configureTestApplication(app);
    await app.init();

    await seedTestDatabase(app);
  });

  afterAll(async () => {
    if (app) {
      await app.close();
    }
  });

  it('lists devices, marks the current session and revokes a selected token', async () => {
    const server = app.getHttpServer();
    const credentials = {
      email: 'test1@google.com',
      password: 'Abc123',
    };

    const desktopLogin = await request(server)
      .post('/auth/login')
      .set('x-device-name', 'MacBook Pro 16"')
      .set(
        'User-Agent',
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/118 Safari/537.36',
      )
      .send(credentials)
      .expect(HttpStatus.CREATED);

    const mobileLogin = await request(server)
      .post('/auth/login')
      .set('x-device-name', 'iPhone 15 Pro')
      .set(
        'User-Agent',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      )
      .send(credentials)
      .expect(HttpStatus.CREATED);
    const desktopToken = (desktopLogin.body as { token: string }).token;
    const mobileToken = (mobileLogin.body as { token: string }).token;

    const sessionsResponse = await request(server)
      .get('/user-sessions')
      .set('Authorization', `Bearer ${mobileToken}`)
      .expect(HttpStatus.OK);

    expect(sessionsResponse.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          deviceName: 'MacBook Pro 16"',
          browserName: 'Chrome',
          osName: 'macOS',
          isCurrent: false,
        }),
        expect.objectContaining({
          deviceName: 'iPhone 15 Pro',
          deviceType: 'mobile',
          browserName: 'Safari',
          osName: 'iOS',
          isCurrent: true,
        }),
      ]),
    );

    const sessions = sessionsResponse.body as {
      deviceName: string;
      id: string;
    }[];
    const desktopSession = sessions.find(
      (session) => session.deviceName === 'MacBook Pro 16"',
    );

    if (!desktopSession) {
      throw new Error('Expected desktop session to be present');
    }

    await request(server)
      .delete(`/user-sessions/${desktopSession.id}`)
      .set('Authorization', `Bearer ${mobileToken}`)
      .expect(HttpStatus.OK);

    await request(server)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${desktopToken}`)
      .expect(HttpStatus.UNAUTHORIZED);

    await request(server)
      .get('/auth/profile')
      .set('Authorization', `Bearer ${mobileToken}`)
      .expect(HttpStatus.OK);
  });
});
