import {
  ClinicalChannel,
  connectionFields,
  ContactPreference,
  MessagingNotFoundError,
  MessagingProvider,
  ProviderConnection,
  StringFields,
  validateConnection,
} from '../domain/messaging';

import {
  ConnectionsRepository,
  ConnectionVerifier,
  CredentialsCipher,
} from './connections.port';

export class MessagingConnections {
  constructor(
    private readonly repository: ConnectionsRepository,
    private readonly cipher: CredentialsCipher,
    private readonly verifier: ConnectionVerifier,
  ) {}

  private publicView(connection: ProviderConnection) {
    return {
      id: connection.id,
      provider: connection.provider,
      settings: connection.settings,
      state: connection.state,
      verifiedAt: connection.verifiedAt,
      dispatchEnabled: connection.dispatchEnabled,
      hasCredentials: Boolean(connection.encryptedCredentials),
    };
  }

  async list(clinicId: string) {
    return (await this.repository.list(clinicId)).map((connection) =>
      this.publicView(connection),
    );
  }

  async configure(
    clinicId: string,
    provider: MessagingProvider,
    input: StringFields,
  ) {
    const existing = await this.repository.find(clinicId, provider);
    const fields = connectionFields(provider, input);
    const settings = { ...existing?.settings, ...fields.settings };
    const credentials = {
      ...(existing?.encryptedCredentials
        ? this.cipher.decrypt(existing.encryptedCredentials)
        : {}),
      ...fields.credentials,
    };

    validateConnection(provider, settings, credentials);

    return this.publicView(
      await this.repository.save({
        id: existing?.id,
        clinicId,
        provider,
        settings,
        encryptedCredentials: this.cipher.encrypt(credentials),
        state: 'unverified',
        verifiedAt: null,
        dispatchEnabled: false,
      }),
    );
  }

  async verify(clinicId: string, provider: MessagingProvider) {
    const connection = await this.requireConnection(clinicId, provider);
    const valid = await this.verifier.verify(
      provider,
      connection.settings,
      this.cipher.decrypt(connection.encryptedCredentials),
    );

    return this.publicView(
      await this.repository.save({
        ...connection,
        state: valid ? 'ready' : 'invalid',
        verifiedAt: valid ? new Date() : null,
        dispatchEnabled: false,
      }),
    );
  }

  async disconnect(clinicId: string, provider: MessagingProvider) {
    const connection = await this.requireConnection(clinicId, provider);

    return this.publicView(
      await this.repository.save({
        ...connection,
        encryptedCredentials: '',
        state: 'disconnected',
        verifiedAt: null,
        dispatchEnabled: false,
      }),
    );
  }

  async preferences(clinicId: string, patientId: string) {
    await this.requirePatient(clinicId, patientId);

    return this.repository.preferences(clinicId, patientId);
  }

  async setPreference(
    clinicId: string,
    patientId: string,
    channel: ClinicalChannel,
    consent: ContactPreference['consent'],
  ) {
    await this.requirePatient(clinicId, patientId);

    return this.repository.savePreference(
      clinicId,
      patientId,
      channel,
      consent,
    );
  }

  private async requireConnection(
    clinicId: string,
    provider: MessagingProvider,
  ) {
    const connection = await this.repository.find(clinicId, provider);

    if (!connection || !connection.encryptedCredentials)
      throw new MessagingNotFoundError();

    return connection;
  }

  private async requirePatient(clinicId: string, patientId: string) {
    if (!(await this.repository.patientExists(clinicId, patientId)))
      throw new MessagingNotFoundError();
  }
}
