import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

import { DataSource } from 'typeorm';

describe('Messenger SQL migrations', () => {
  test.each(['sql', 'typeorm'])(
    'upgrade legacy WhatsApp reminders with %s enums and enforce category clinic ownership',
    async (enumSource) => {
      const client = new DataSource({
        type: 'postgres',
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT),
        database: process.env.DB_NAME,
        username: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
      });

      await client.initialize();
      try {
        await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public');
        await client.query(
          'CREATE TABLE users (id uuid PRIMARY KEY); CREATE TABLE clinics (id uuid PRIMARY KEY); CREATE TABLE patients (id uuid PRIMARY KEY); CREATE TABLE appointments (id uuid PRIMARY KEY)',
        );
        await client.query(
          await readFile(
            'src/migrations/202603050002_messaging_reminders_expenses.sql',
            'utf8',
          ),
        );

        if (enumSource === 'typeorm') {
          await client.query(`
          ALTER TYPE reminder_type_enum RENAME TO reminders_type_enum;
          CREATE TYPE reminder_type_enum AS ENUM ('email', 'sms', 'push_notification');
        `);
        }

        const clinic = randomUUID();
        const other = randomUUID();
        const appointment = randomUUID();
        const category = randomUUID();

        await client.query('INSERT INTO clinics VALUES ($1), ($2)', [
          clinic,
          other,
        ]);
        await client.query('INSERT INTO appointments VALUES ($1)', [
          appointment,
        ]);
        await client.query(
          `INSERT INTO reminders ("appointmentId", channel, type, "scheduledAt") VALUES ($1, 'whatsapp', 'email', '2027-01-02T14:30:00-03:00')`,
          [appointment],
        );
        for (const file of [
          '202611260001_whatsapp_reminder_type.sql',
          '202611260001a_normalize_reminder_type_enum.sql',
          '202611260002_align_reminder_types.sql',
          '202611260003_message_categories.sql',
          '202611260004_clinical_connections.sql',
          '202611260005_clinical_conversations.sql',
        ].sort((a, b) => a.localeCompare(b))) {
          await client.query('BEGIN');
          await client.query(await readFile(`src/migrations/${file}`, 'utf8'));
          await client.query('COMMIT');
        }
        const reminders = await client.query<
          Array<{
            type: string;
            status: string;
            scheduledAt: Date;
          }>
        >('SELECT type, status, "scheduledAt" FROM reminders');

        expect(reminders[0].type).toBe('whatsapp');
        expect(reminders[0].status).toBe('scheduled');
        expect(reminders[0].scheduledAt.toISOString()).toBe(
          '2027-01-02T17:30:00.000Z',
        );
        const columnTypes = await client.query<Array<{ type: string }>>(
          `SELECT atttypid::regtype::text AS type FROM pg_attribute
         WHERE attrelid = 'reminders'::regclass AND attname = 'type'`,
        );

        expect(columnTypes[0].type).toBe('reminder_type_enum');
        // A retry must preserve the default and already aligned reminder values.
        await client.query(
          await readFile(
            'src/migrations/202611260001a_normalize_reminder_type_enum.sql',
            'utf8',
          ),
        );
        const defaultReminders = await client.query<Array<{ type: string }>>(
          `INSERT INTO reminders ("appointmentId") VALUES ($1) RETURNING type`,
          [appointment],
        );

        expect(defaultReminders[0].type).toBe('email');
        await client.query(
          'INSERT INTO message_categories (id, "clinicId", name) VALUES ($1, $2, $3)',
          [category, clinic, 'Recall'],
        );
        await client.query(
          `INSERT INTO message_templates ("clinicId", channel, name, body, "categoryId") VALUES ($1, 'email', 'Recall', 'Hello patient', $2)`,
          [clinic, category],
        );
        await expect(
          client.query(
            `INSERT INTO message_templates ("clinicId", channel, name, body, "categoryId") VALUES ($1, 'email', 'Foreign', 'Hello patient', $2)`,
            [other, category],
          ),
        ).rejects.toMatchObject({ code: '23503' });
        await client.query(
          'UPDATE message_categories SET "archivedAt" = now() WHERE id = $1',
          [category],
        );
        const templates = await client.query<Array<{ categoryId: string }>>(
          'SELECT "categoryId" FROM message_templates',
        );

        expect(templates[0].categoryId).toBe(category);
      } finally {
        await client.destroy();
      }
    },
  );
});
