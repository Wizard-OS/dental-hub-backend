import {
  DocumentNotFoundError,
  DocumentValidationError,
  emptyConsent,
  validateConsent,
} from '../domain/documents';

import type { DocumentsPort } from './documents.port';
import { Documents } from './documents.use-cases';
describe('Document catalog rules', () => {
  it('starts with seven empty independent procedures', () => {
    const initial = emptyConsent();

    expect(initial.baseText).toBe('');
    expect(initial.revision).toBe(0);
    expect(initial.procedures).toHaveLength(7);
    initial.procedures[0].content = 'Modified';
    expect(emptyConsent().procedures[0].content).toBe('');
  });
  it('rejects missing and duplicate procedures', () => {
    const config = emptyConsent();

    expect(() => validateConsent(config)).not.toThrow();
    expect(() =>
      validateConsent({ ...config, procedures: config.procedures.slice(1) }),
    ).toThrow(DocumentValidationError);
    expect(() =>
      validateConsent({
        ...config,
        procedures: config.procedures.map(() => config.procedures[0]),
      }),
    ).toThrow(DocumentValidationError);
  });
  it('passes clinic scope through to reads and writes and conceals missing resources', async () => {
    const find = jest.fn(() => Promise.resolve(null));
    const saveConsent = jest.fn(
      (
        _clinic: string,
        _author: string,
        config: ReturnType<typeof emptyConsent>,
      ) => Promise.resolve(config),
    );
    const repository: DocumentsPort = {
      list: jest.fn(() => Promise.resolve([])),
      find,
      create: jest.fn(),
      consent: jest.fn(),
      saveConsent,
    };
    const documents = new Documents(repository);

    await expect(documents.find('clinic-a', 'id')).rejects.toBeInstanceOf(
      DocumentNotFoundError,
    );
    expect(find).toHaveBeenCalledWith('clinic-a', 'id');
    await documents.saveConsent('clinic-b', 'author', emptyConsent());
    expect(saveConsent).toHaveBeenCalledWith(
      'clinic-b',
      'author',
      emptyConsent(),
    );
    expect(() =>
      documents.saveConsent('clinic-b', 'author', {
        ...emptyConsent(),
        procedures: [],
      }),
    ).toThrow(DocumentValidationError);
    expect(saveConsent).toHaveBeenCalledTimes(1);
  });
});
