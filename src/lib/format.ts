export const date = (v: string | null) => (v ? v.slice(0, 10).split('-').reverse().join('/') : '');
export const dateTime = (v: string) => new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
export const num = (v: number | null, digits = 0) =>
  v == null ? '' : v.toLocaleString('pt-BR', { maximumFractionDigits: 3, minimumFractionDigits: digits });
export const cnpj = (v: string | null) => (v ? v.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5') : '');
export const plain = (v: string) => v.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Aceita "258,4" e "1.258,4". Devolve texto numérico, ou null quando inválido. */
export function parseDecimal(v: string): string | null {
  const t = v.trim();
  if (!t) return '';
  const n = t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t;
  return /^\d+(\.\d+)?$/.test(n) ? n : null;
}

const zones = (base: number, name: string, from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => ({ epsg: base + from + i, label: `${name} / UTM ${from + i}S (EPSG:${base + from + i})` }));
export const CRS = [
  ...zones(31960, 'SIRGAS 2000', 18, 25),
  ...zones(29170, 'SAD 69', 21, 25),
  ...zones(32700, 'WGS 84', 21, 25),
];
export const crsLabel = (epsg: number | null) => CRS.find((c) => c.epsg === epsg)?.label ?? (epsg ? `EPSG:${epsg}` : '');

/** Quantidade com o substantivo no número certo: "1 volume", "7 volumes". */
export const qty = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;
