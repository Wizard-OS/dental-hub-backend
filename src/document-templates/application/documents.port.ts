import type {
  ConsentConfiguration,
  DocumentTemplate,
  TemplateInput,
} from '../domain/documents';
export interface DocumentsPort {
  list(clinicId: string): Promise<DocumentTemplate[]>;
  find(clinicId: string, id: string): Promise<DocumentTemplate | null>;
  create(
    clinicId: string,
    authorId: string,
    input: TemplateInput,
  ): Promise<DocumentTemplate>;
  consent(clinicId: string): Promise<ConsentConfiguration>;
  saveConsent(
    clinicId: string,
    authorId: string,
    input: ConsentConfiguration,
  ): Promise<ConsentConfiguration>;
}
