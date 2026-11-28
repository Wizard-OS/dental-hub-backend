export interface MessageCategory {
  id: string;
  clinicId: string;
  name: string;
  archivedAt: Date | null;
}

export class CategoryNotFoundError extends Error {}
export class CategoryArchivedError extends Error {}
