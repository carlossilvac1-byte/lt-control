export type Issue = { level: 'error' | 'warning' | 'info'; where: string; text: string };

export type Structure = {
  row: number; order: number; number: string; type: string;
  height: number | null; usefulHeight: number | null; extension: number | null;
  legA: number | null; legB: number | null; legC: number | null; legD: number | null; mastE: number | null; mastF: number | null;
  elevation: number | null; utmX: number | null; utmY: number | null;
  foundation: Record<string, string | number>; technical: Record<string, string | number>;
  issues: Issue[];
};
export type Column = { index: number; path: string; samples: string[] };
export type ConstructionList = {
  sheet: string; sheets: string[]; documentCode: string; revision: string; title: string;
  columns: Column[]; map: Record<string, number>; structures: Structure[]; skipped: { row: number; text: string }[]; issues: Issue[];
};

export type MatrixItem = { code: string; description: string; lengthMm: number | null; quantity: number; unitWeight: number; totalWeight: number; page: number };
export type MatrixVolume = {
  label: string; configuration: string; category: 'base' | 'extension' | 'leg' | 'mast' | 'stub' | 'pin' | 'hardware' | 'other';
  measure: number | null; index: number; total: number; weight: number | null; blackWeight: number | null; pieces: number | null; items: MatrixItem[];
};
export type PackagingMatrix = { towerType: string; family: 'self_supporting' | 'guyed' | 'other' | ''; issuedAt: string; totalWeight: number | null; volumes: MatrixVolume[]; issues: Issue[] };
