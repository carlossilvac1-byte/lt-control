// Leitor mínimo de .xlsx/.xlsm: valores já calculados, células mescladas e abas. Ignora macros, gráficos e imagens.
import { strFromU8, unzipSync } from 'fflate';

export type Cell = string | number | boolean | null;
export type Sheet = { name: string; rows: Map<number, Map<number, Cell>>; merges: [number, number, number, number][]; maxCol: number; maxRow: number };
export type Workbook = { sheets: string[]; read: (name: string) => Sheet };

const ENT: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const unescape = (s: string) => s.replace(/&(#x?[0-9a-f]+|\w+);/gi, (_, e: string) =>
  e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? '')
  .replace(/_x000D_/g, '');
const attr = (tag: string, name: string) => tag.match(new RegExp(`(?:^|\\s)${name}="([^"]*)"`))?.[1];
const texts = (xml: string) => [...xml.replace(/<rPh[\s\S]*?<\/rPh>/g, '').matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => unescape(m[1])).join('');

export function colNumber(ref: string) {
  let n = 0;
  for (const ch of ref) { const c = ch.charCodeAt(0); if (c < 65 || c > 90) break; n = n * 26 + c - 64; }
  return n;
}
export function colName(n: number) { let s = ''; while (n > 0) { s = String.fromCharCode(65 + ((n - 1) % 26)) + s; n = Math.floor((n - 1) / 26); } return s; }

export function openWorkbook(data: Uint8Array): Workbook {
  let zip: Record<string, Uint8Array>;
  try { zip = unzipSync(data, { filter: (f) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(f.name) }); }
  catch { throw new Error('Não foi possível abrir o arquivo. Envie a planilha em .xlsx ou .xlsm, sem senha.'); }
  const xml = (p: string) => (zip[p] ? strFromU8(zip[p]) : '');
  const book = xml('xl/workbook.xml');
  if (!book) throw new Error('O arquivo não é uma planilha do Excel (.xlsx ou .xlsm).');
  const rels = new Map([...xml('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\s[^>]*>/g)].map((m) => [attr(m[0], 'Id'), attr(m[0], 'Target')!.replace(/^\/?(xl\/)?/, 'xl/')]));
  const list = [...book.matchAll(/<sheet\s[^>]*>/g)].map((m) => ({ name: unescape(attr(m[0], 'name') ?? ''), path: rels.get(attr(m[0], 'r:id')) }))
    .filter((s): s is { name: string; path: string } => Boolean(s.path && zip[s.path]));
  let shared: string[] | null = null;
  return {
    sheets: list.map((s) => s.name),
    read(name) {
      const path = list.find((s) => s.name === name)?.path;
      if (!path) throw new Error(`Aba não encontrada: ${name}`);
      shared ??= [...xml('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => texts(m[1] ?? ''));
      const s = xml(path);
      const sheet: Sheet = { name, rows: new Map(), merges: [], maxCol: 0, maxRow: 0 };
      for (const m of s.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        if (!m[2]) continue;
        const ref = attr(m[1], 'r'), type = attr(m[1], 't');
        if (!ref) continue;
        const raw = m[2].match(/<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/)?.[1];
        let v: Cell = null;
        if (type === 'inlineStr') v = texts(m[2]);
        else if (raw === undefined || type === 'e') v = null;
        else if (type === 's') v = shared[Number(raw)] ?? null;
        else if (type === 'str') v = unescape(raw);
        else if (type === 'b') v = raw === '1';
        else v = Number(raw);
        if (v === null || v === '') continue;
        const c = colNumber(ref), r = Number(ref.replace(/^[A-Z]+/, ''));
        let row = sheet.rows.get(r); if (!row) sheet.rows.set(r, (row = new Map()));
        row.set(c, v);
        if (c > sheet.maxCol) sheet.maxCol = c;
        if (r > sheet.maxRow) sheet.maxRow = r;
      }
      for (const m of s.matchAll(/<mergeCell\s[^>]*ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) sheet.merges.push([Number(m[2]), colNumber(m[1]), Number(m[4]), colNumber(m[3])]);
      return sheet;
    },
  };
}

export const normalize = (v: unknown) => String(v ?? '').normalize('NFKD').replace(/[^\x20-\x7e\n]/g, '').replace(/\s+/g, ' ').trim().toUpperCase();

/** Aceita 9, "9,00", "1.374,48", "7.5". Vazio vira null; texto ilegível gera erro, nunca um valor estimado. */
export function toNumber(v: Cell | undefined): number | null {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Math.round(v * 1e6) / 1e6;
  let t = String(v).trim().replace(/\s/g, '');
  if (!t || t === '-') return null;
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(t) || /^-?\d{1,3}(\.\d{3}){2,}$/.test(t)) t = t.replace(/\./g, '');
  t = t.replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(t)) throw new Error(`valor ilegível "${v}"`);
  return Number(t);
}
