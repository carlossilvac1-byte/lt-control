export type Kind = 'text' | 'num' | 'date' | 'datetime';
export type RCol = { key: string; label: string; kind?: Kind; width: number; total?: boolean };
export type Row = Record<string, string | number | null | undefined>;
/** Relatório pronto para tela, Excel e PDF: as três saídas usam exatamente as mesmas linhas. */
export type Report = { title: string; project: string; filters: string; at: string; by: string; cols: RCol[]; rows: Row[]; notes: string[] };
export const totals = (r: Report) => Object.fromEntries(r.cols.filter((c) => c.total).map((c) => [c.key, r.rows.reduce((a, x) => a + (Number(x[c.key]) || 0), 0)]));
const two = (n: number) => String(n).padStart(2, '0');
export function cellText(c: RCol, v: Row[string]): string {
  if (v == null || v === '') return '';
  if (c.kind === 'num') return Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
  if (c.kind === 'date') return String(v).slice(0, 10).split('-').reverse().join('/');
  if (c.kind === 'datetime') { const d = new Date(String(v)); return `${two(d.getDate())}/${two(d.getMonth() + 1)}/${d.getFullYear()} ${two(d.getHours())}:${two(d.getMinutes())}`; }
  return String(v);
}
