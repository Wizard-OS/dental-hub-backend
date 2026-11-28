import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';

import { Repository } from 'typeorm';

import { Patient } from '../../patients/entities/patient.entity';
import { ConnectionsRepository } from '../application/connections.port';
import {
  ClinicalChannel,
  ContactPreference,
  MessagingProvider,
  ProviderConnection,
} from '../domain/messaging';

import { ContactPreferenceEntity } from './contact-preference.entity';
import { MessagingConnectionEntity } from './messaging-connection.entity';

@Injectable()
export class TypeOrmConnectionsRepository implements ConnectionsRepository {
  constructor(
    @InjectRepository(MessagingConnectionEntity)
    private readonly connections: Repository<MessagingConnectionEntity>,
    @InjectRepository(ContactPreferenceEntity)
    private readonly contacts: Repository<ContactPreferenceEntity>,
    @InjectRepository(Patient) private readonly patients: Repository<Patient>,
  ) {}

  list(clinicId: string) {
    return this.connections.find({
      where: { clinicId },
      select: {
        id: true,
        clinicId: true,
        provider: true,
        settings: true,
        encryptedCredentials: true,
        state: true,
        verifiedAt: true,
        dispatchEnabled: true,
      },
    });
  }

  find(clinicId: string, provider: MessagingProvider) {
    return this.connections.findOne({
      where: { clinicId, provider },
      select: {
        id: true,
        clinicId: true,
        provider: true,
        settings: true,
        encryptedCredentials: true,
        state: true,
        verifiedAt: true,
        dispatchEnabled: true,
      },
    });
  }

  async save(connection: Omit<ProviderConnection, 'id'> & { id?: string }) {
    await this.connections.upsert(connection, ['clinicId', 'provider']);

    return (await this.find(connection.clinicId, connection.provider))!;
  }

  patientExists(clinicId: string, patientId: string) {
    return this.patients.existsBy({ clinicId, id: patientId });
  }

  preferences(clinicId: string, patientId: string) {
    return this.contacts.findBy({ clinicId, patientId });
  }

  async savePreference(
    clinicId: string,
    patientId: string,
    channel: ClinicalChannel,
    consent: ContactPreference['consent'],
  ) {
    await this.contacts.upsert({ clinicId, patientId, channel, consent }, [
      'clinicId',
      'patientId',
      'channel',
    ]);

    return (await this.contacts.findOneBy({ clinicId, patientId, channel }))!;
  }
}
