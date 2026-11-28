import {
  ClinicalChannel,
  ContactPreference,
  MessagingProvider,
  ProviderConnection,
  StringFields,
} from '../domain/messaging';

export interface ConnectionsRepository {
  list(clinicId: string): Promise<ProviderConnection[]>;
  find(
    clinicId: string,
    provider: MessagingProvider,
  ): Promise<ProviderConnection | null>;
  save(
    connection: Omit<ProviderConnection, 'id'> & { id?: string },
  ): Promise<ProviderConnection>;
  patientExists(clinicId: string, patientId: string): Promise<boolean>;
  preferences(
    clinicId: string,
    patientId: string,
  ): Promise<ContactPreference[]>;
  savePreference(
    clinicId: string,
    patientId: string,
    channel: ClinicalChannel,
    consent: ContactPreference['consent'],
  ): Promise<ContactPreference>;
}
export interface CredentialsCipher {
  encrypt(value: StringFields): string;
  decrypt(value: string): StringFields;
}
export interface ConnectionVerifier {
  verify(
    provider: MessagingProvider,
    settings: StringFields,
    credentials: StringFields,
  ): Promise<boolean>;
}
