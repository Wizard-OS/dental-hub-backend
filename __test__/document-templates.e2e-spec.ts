import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';

import request from 'supertest';
import type { App } from 'supertest/types';
import { DataSource } from 'typeorm';

import { AppModule } from '../src/app.module';
import { emptyConsent } from '../src/document-templates/domain/documents';
import { PersonalDriveStorage } from '../src/storage/infrastructure/personal-drive-storage';
import type { StorageUploadInput } from '../src/storage/interfaces/storage-provider.interface';
import { LocalStorageProvider } from '../src/storage/providers/local-storage.provider';

import { readJsonString } from './support/json-response';
import {
  configureTestApplication,
  seedTestDatabase,
} from './support/test-application';

describe('Document templates and generated patient PDFs', () => {
  let app: INestApplication<App>;
  let admin: Record<string, string>;
  let clinician: Record<string, string>;
  let other: Record<string, string>;
  let patientId: string;

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PersonalDriveStorage)
      .useValue({
        upload: (input: StorageUploadInput) =>
          new LocalStorageProvider().upload(input),
      })
      .compile();

    app = module.createNestApplication({ bodyParser: false });
    configureTestApplication(app);
    await app.init();
    const seed = await seedTestDatabase(app);
    const main = readJsonString(seed.body, 'clinicIds', 'clinic-main');
    const east = readJsonString(seed.body, 'clinicIds', 'clinic-east');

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

    admin = await login('test1@google.com', main);
    clinician = await login('test2@google.com', main);
    other = await login('test3@google.com', east);
    const patient = await request(app.getHttpServer())
      .get('/patients/ana.perez@example.com')
      .set(admin)
      .expect(200);

    patientId = readJsonString(patient.body, 'id');
  });
  afterAll(async () => {
    if (app) await app.close();
  });
  it('persists complete text and isolates clinics while clinical members cannot create shared templates', async () => {
    await request(app.getHttpServer())
      .get('/document-templates')
      .set(admin)
      .expect(200, []);
    const input = {
      title: 'Certificado',
      category: 'certificado',
      description: 'Asistencia',
      content: 'Paciente {{nombre_paciente}}\nTexto completo: áéíóú ñ €.',
    };
    const created = await request(app.getHttpServer())
      .post('/document-templates')
      .set(admin)
      .send(input)
      .expect(201);
    const id = readJsonString(created.body, 'id');
    const retrieved = await request(app.getHttpServer())
      .get(`/document-templates/${id}`)
      .set(clinician)
      .expect(200);

    expect(retrieved.body).toMatchObject({ ...input, revision: 1 });
    await request(app.getHttpServer())
      .get('/document-templates')
      .set(other)
      .expect(200, []);
    await request(app.getHttpServer())
      .get(`/document-templates/${id}`)
      .set(other)
      .expect(404);
    await request(app.getHttpServer())
      .post('/document-templates')
      .set(clinician)
      .send(input)
      .expect(403);
    await request(app.getHttpServer())
      .post('/document-templates')
      .set(admin)
      .send({ ...input, content: '  ' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/document-templates')
      .set(admin)
      .send({ ...input, category: 'invalid' })
      .expect(400);
    await request(app.getHttpServer())
      .post('/document-templates')
      .set(admin)
      .send({ ...input, clinicId: randomUUID() })
      .expect(400);
    await request(app.getHttpServer()).get('/document-templates').expect(401);
  });
  it('starts empty, persists edits, detects concurrent edits and restores empty text', async () => {
    await request(app.getHttpServer())
      .get('/document-templates/consent-config')
      .set(admin)
      .expect(200, emptyConsent());
    const input = {
      ...emptyConsent(),
      baseText: 'Base legal',
      procedures: emptyConsent().procedures.map((p) => ({
        ...p,
        content: `Texto de ${p.title}`,
      })),
    };

    await request(app.getHttpServer())
      .put('/document-templates/consent-config')
      .set(clinician)
      .send(input)
      .expect(403);
    const results = await Promise.all([
      request(app.getHttpServer())
        .put('/document-templates/consent-config')
        .set(admin)
        .send(input),
      request(app.getHttpServer())
        .put('/document-templates/consent-config')
        .set(admin)
        .send(input),
    ]);

    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    await request(app.getHttpServer())
      .get('/document-templates/consent-config')
      .set(clinician)
      .expect(200, { ...input, revision: 1 });
    await request(app.getHttpServer())
      .get('/document-templates/consent-config')
      .set(other)
      .expect(200, emptyConsent());
    await request(app.getHttpServer())
      .put('/document-templates/consent-config')
      .set(admin)
      .send({
        ...input,
        revision: 1,
        procedures: input.procedures.map(() => input.procedures[0]),
      })
      .expect(400);
    await request(app.getHttpServer())
      .put('/document-templates/consent-config')
      .set(admin)
      .send({ ...emptyConsent(), revision: 1 })
      .expect(200, { ...emptyConsent(), revision: 2 });
  });
  it('denies catalog reads after clinical permission is revoked', async () => {
    const source = app.get(DataSource);

    await source.query(
      `UPDATE clinic_memberships SET "permissionsJson" = '{"canManageClinical":false}'::jsonb WHERE "clinicId" = $1 AND "userId" = (SELECT id FROM users WHERE email = $2)`,
      [admin['x-clinic-id'], 'test2@google.com'],
    );
    try {
      await request(app.getHttpServer())
        .get('/document-templates')
        .set(clinician)
        .expect(403);
      await request(app.getHttpServer())
        .get('/document-templates/consent-config')
        .set(clinician)
        .expect(403);
    } finally {
      await source.query(
        `UPDATE clinic_memberships SET "permissionsJson" = '{}'::jsonb WHERE "clinicId" = $1 AND "userId" = (SELECT id FROM users WHERE email = $2)`,
        [admin['x-clinic-id'], 'test2@google.com'],
      );
    }
  });
  it('applies the SQL migration to an existing schema without requiring synchronization', async () => {
    const runner = app.get(DataSource).createQueryRunner();

    await runner.connect();
    await runner.startTransaction();
    try {
      await runner.query('CREATE SCHEMA document_migration_test');
      await runner.query(
        'SET LOCAL search_path TO document_migration_test, public',
      );
      await runner.query(
        'CREATE TABLE document_migration_test.clinics (id uuid PRIMARY KEY); CREATE TABLE document_migration_test.patients (id uuid PRIMARY KEY); CREATE TABLE document_migration_test.patient_files (id uuid PRIMARY KEY, "patientId" uuid NOT NULL)',
      );
      await runner.query(
        await readFile(
          'src/migrations/202611280001_document_templates.sql',
          'utf8',
        ),
      );
      await runner.query(`INSERT INTO clinics (id) VALUES ($1);`, [
        admin['x-clinic-id'],
      ]);
      await runner.query(
        'INSERT INTO document_consent_configurations ("clinicId", procedures) VALUES ($1, $2)',
        [admin['x-clinic-id'], JSON.stringify(emptyConsent().procedures)],
      );
      await runner.query(
        'INSERT INTO document_templates ("clinicId", title, category, description, content, "createdByMembershipId") VALUES ($1, $2, $3, $4, $5, $6)',
        [
          admin['x-clinic-id'],
          'Test',
          'formulario',
          '',
          'Complete text',
          randomUUID(),
        ],
      );
    } finally {
      await runner.rollbackTransaction();
      await runner.release();
    }
  });
  it('serializes generated document retries, rejects changed bytes and retains normal file access', async () => {
    const key = randomUUID();
    const bytes = Buffer.from('%PDF-1.4 immutable-patient-document');
    const upload = (body: Buffer, headers = admin) =>
      request(app.getHttpServer())
        .post(`/patients/${patientId}/files`)
        .set(headers)
        .field('type', 'pdf')
        .field('generatedDocumentId', key)
        .attach('file', body, {
          filename: 'consent.pdf',
          contentType: 'application/pdf',
        });
    const results = await Promise.all([upload(bytes), upload(bytes)]);

    expect(results.map((r) => r.status)).toEqual([201, 201]);
    const id = readJsonString(results[0].body, 'id');

    expect(readJsonString(results[1].body, 'id')).toBe(id);
    await upload(Buffer.from('%PDF-1.4 changed')).expect(409);
    const denied = await upload(bytes, other);

    expect([403, 404]).toContain(denied.status);
    const opened = await request(app.getHttpServer())
      .get(`/patient-files/${id}/download`)
      .set(admin);

    expect(opened.status).toBe(200);
    const listed = await request(app.getHttpServer())
      .get(`/patients/${patientId}/files`)
      .set(admin)
      .expect(200);

    expect(listed.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id, generatedDocumentId: key, type: 'pdf' }),
      ]),
    );
    await request(app.getHttpServer())
      .delete(`/patient-files/${id}`)
      .set(admin)
      .expect(200);
    await upload(bytes).expect(409);
  });
});
