import { TokenEncryptionService } from '../../storage/token-encryption.service';
import {
  ContactPreference,
  MessagingNotFoundError,
  ProviderConnection,
} from '../domain/messaging';
import { MessagingCredentialsCipher } from '../infrastructure/messaging-credentials-cipher';
import { ProviderConnectionVerifier } from '../infrastructure/provider-connection-verifier';

import { ConnectionsRepository } from './connections.port';
import { MessagingConnections } from './connections.use-cases';

function setup() {
  const rows: ProviderConnection[] = [];
  const contacts: ContactPreference[] = [];
  const repository: ConnectionsRepository = {
    list: (clinic) =>
      Promise.resolve(rows.filter((c) => c.clinicId === clinic)),
    find: (clinic, provider) =>
      Promise.resolve(
        rows.find((c) => c.clinicId === clinic && c.provider === provider) ??
          null,
      ),
    save: (connection) => {
      const saved = { ...connection, id: connection.id ?? String(rows.length) };
      const index = rows.findIndex(
        (c) =>
          c.clinicId === connection.clinicId &&
          c.provider === connection.provider,
      );

      if (index < 0) rows.push(saved);
      else rows[index] = saved;

      return Promise.resolve(saved);
    },
    patientExists: (clinic, patient) =>
      Promise.resolve(clinic === 'a' && patient === 'patient'),
    preferences: (clinic, patient) =>
      Promise.resolve(
        contacts.filter(
          (c) => c.clinicId === clinic && c.patientId === patient,
        ),
      ),
    savePreference: (clinicId, patientId, channel, consent) => {
      const saved = {
        clinicId,
        patientId,
        channel,
        consent,
        updatedAt: new Date(),
      };

      contacts.splice(0, contacts.length, saved);

      return Promise.resolve(saved);
    },
  };
  const cipher = new MessagingCredentialsCipher(new TokenEncryptionService());
  const verify = jest.fn(() => Promise.resolve(true));

  return {
    rows,
    cipher,
    verify,
    connections: new MessagingConnections(repository, cipher, { verify }),
  };
}

const fields = {
  accountSid: `AC${'a'.repeat(32)}`,
  authToken: 'secret-token',
  smsFrom: '+59899000000',
};

describe('Clinical messaging connections', () => {
  const originalKey = process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = 'a'.repeat(64);
  });
  afterEach(() => {
    if (originalKey === undefined)
      delete process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY;
    else process.env.INTEGRATION_TOKEN_ENCRYPTION_KEY = originalKey;
  });

  test('credentials are encrypted and never included in public responses', async () => {
    const { connections, rows, cipher } = setup();
    const configured = await connections.configure('a', 'twilio', fields);

    expect(JSON.stringify(configured)).not.toContain('secret-token');
    expect(rows[0].encryptedCredentials).not.toContain('secret-token');
    expect(cipher.decrypt(rows[0].encryptedCredentials).authToken).toBe(
      'secret-token',
    );
    expect(configured.dispatchEnabled).toBe(false);
    expect(await connections.list('b')).toEqual([]);
    await expect(connections.verify('b', 'twilio')).rejects.toBeInstanceOf(
      MessagingNotFoundError,
    );
  });

  test('verification, credential-preserving edits and disconnect never enable delivery', async () => {
    const { connections, cipher, rows, verify } = setup();

    await connections.configure('a', 'twilio', fields);
    expect((await connections.verify('a', 'twilio')).state).toBe('ready');
    await connections.configure('a', 'twilio', { smsFrom: '+59899111111' });
    expect(rows[0].state).toBe('unverified');
    expect(cipher.decrypt(rows[0].encryptedCredentials).authToken).toBe(
      'secret-token',
    );
    verify.mockResolvedValueOnce(false);
    expect((await connections.verify('a', 'twilio')).state).toBe('invalid');
    const disconnected = await connections.disconnect('a', 'twilio');

    expect(disconnected.hasCredentials).toBe(false);
    expect(disconnected.dispatchEnabled).toBe(false);
    await expect(connections.verify('a', 'twilio')).rejects.toBeInstanceOf(
      MessagingNotFoundError,
    );
  });

  test('contact defaults are unknown and foreign patients cannot be changed', async () => {
    const { connections } = setup();

    expect(await connections.preferences('a', 'patient')).toEqual([]);
    await connections.setPreference('a', 'patient', 'whatsapp', 'opted_in');
    expect((await connections.preferences('a', 'patient'))[0].consent).toBe(
      'opted_in',
    );
    await expect(
      connections.setPreference('b', 'patient', 'whatsapp', 'opted_in'),
    ).rejects.toBeInstanceOf(MessagingNotFoundError);
  });

  test('invalid credentials, malformed responses and network failures do not report readiness', async () => {
    const verifier = new ProviderConnectionVerifier(() =>
      Promise.resolve(new Response('{}', { status: 401 })),
    );

    expect(await verifier.verify('twilio', fields, fields)).toBe(false);
    const malformed = new ProviderConnectionVerifier(() =>
      Promise.resolve(new Response('null')),
    );

    expect(
      await malformed.verify(
        'resend',
        {
          fromEmail: 'clinic@example.com',
          receivingDomain: 'reply.example.com',
        },
        { apiKey: 'test' },
      ),
    ).toBe(false);
    const failing = new ProviderConnectionVerifier(() =>
      Promise.reject(new Error('network')),
    );

    expect(await failing.verify('twilio', fields, fields)).toBe(false);
  });
});
