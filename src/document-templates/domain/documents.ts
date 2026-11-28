export const documentCategories = [
  'certificado',
  'prescripcion',
  'contrato',
  'formulario',
] as const;
export type DocumentCategory = (typeof documentCategories)[number];
export const procedureKeys = [
  'operatoria',
  'cirugia',
  'implantes',
  'endodoncia',
  'protesis',
  'ortodoncia',
  'carillas',
] as const;
export type ProcedureKey = (typeof procedureKeys)[number];
export interface ConsentProcedure {
  key: ProcedureKey;
  title: string;
  content: string;
}
export interface ConsentConfiguration {
  revision: number;
  baseText: string;
  procedures: ConsentProcedure[];
}
export interface TemplateInput {
  title: string;
  category: DocumentCategory;
  description: string;
  content: string;
}
export interface DocumentTemplate extends TemplateInput {
  id: string;
  revision: number;
  createdAt: Date;
  createdByMembershipId: string;
}
export class DocumentNotFoundError extends Error {}
export class DocumentConflictError extends Error {}
export class DocumentValidationError extends Error {}
export function emptyConsent(): ConsentConfiguration {
  const titles = [
    'Operatoria dental',
    'Cirugía oral',
    'Implantes',
    'Endodoncia',
    'Prótesis',
    'Ortodoncia',
    'Carillas',
  ];

  return {
    revision: 0,
    baseText: '',
    procedures: procedureKeys.map((key, index) => ({
      key,
      title: titles[index],
      content: '',
    })),
  };
}
export function validateConsent(config: ConsentConfiguration): void {
  if (
    config.procedures.length !== procedureKeys.length ||
    procedureKeys.some(
      (key) => config.procedures.filter((p) => p.key === key).length !== 1,
    )
  ) {
    throw new DocumentValidationError(
      'Include each of the seven procedures exactly once',
    );
  }
}
