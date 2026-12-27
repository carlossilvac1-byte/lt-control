// Matriz de embalagem em PDF (layout Brametal): capa, resumo por volume e detalhe de peças com rodapé de conferência.
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { normalize } from './xlsx.ts';
import type { Issue, MatrixItem, MatrixVolume, PackagingMatrix } from './types.ts';

type Cell = { x0: number; x1: number; text: string };
export type Line = { y: number; cells: Cell[] };

/** Junta os fragmentos do PDF em células e linhas, com as mesmas coordenadas em pontos da página. */
export async function pageLines(doc: PDFDocumentProxy, n: number): Promise<Line[]> {
  const page = await doc.getPage(n);
  const height = page.getViewport({ scale: 1 }).height;
  const parts = (await page.getTextContent()).items.flatMap((i) => ('str' in i && i.str.trim()
    ? [{ x0: i.transform[4], x1: i.transform[4] + i.width, y: height - i.transform[5], size: Math.abs(i.transform[3]) || 8, text: i.str }] : []));
  page.cleanup();
  parts.sort((a, b) => a.y - b.y || a.x0 - b.x0);
  const rows: (typeof parts)[] = [];
  for (const p of parts) { const row = rows.at(-1); if (row && Math.abs(p.y - row[0].y) <= 2.5) row.push(p); else rows.push([p]); }
  return rows.map((row) => {
    row.sort((a, b) => a.x0 - b.x0);
    const cells: Cell[] = [];
    for (const p of row) {
      const last = cells.at(-1);
      const gap = last ? p.x0 - last.x1 : 99;
      if (last && gap < p.size * 0.6) { last.text += (gap > p.size * 0.15 && !/\s$/.test(last.text) && !/^\s/.test(p.text) ? ' ' : '') + p.text; last.x1 = p.x1; } else cells.push({ x0: p.x0, x1: p.x1, text: p.text });
    }
    return { y: row[0].y, cells: cells.map((c) => ({ ...c, text: c.text.replace(/\s+/g, ' ').trim() })) };
  });
}

const VOLUME = /^EMB\s+(\S+)\s+\((.+)\)\s+\(VOL\.\s*(\d+)\s*\/\s*(\d+)\)$/;
const MODULE = /^(TORRE|PARTE|CABECA|MESA|EXT|PERNA|STUB|PINO|MASTRO|FERRAGE|GABARITO)[A-Z]*(?:\s+(\d+(?:[.,]\d+)?)\s*M\b)?/;
const KIND: Record<string, MatrixVolume['category']> = { TORRE: 'base', PARTE: 'base', CABECA: 'base', MESA: 'base', EXT: 'extension', PERNA: 'leg', STUB: 'stub', PINO: 'pin', MASTRO: 'mast', FERRAGE: 'hardware', GABARITO: 'other' };
const FOOTER: Record<string, 'pieces' | 'blackWeight' | 'weight'> = { QUANTIDADE: 'pieces', 'PESO MATERIAL PRETO': 'blackWeight', 'PESO MATERIAL GALVANIZADO': 'weight' };
// Borda direita das colunas numéricas do detalhe, em pontos.
const COLUMNS = { length: 406, quantity: 452, unit: 523, total: 574 };

export function numberBR(t: string): number {
  const s = t.replace(/\s|KG|UN/gi, '').replace(/\./g, '').replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`número ilegível "${t}"`);
  return Number(s);
}
export const kg = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const sum = (l: number[]) => Math.round(l.reduce((a, b) => a + b, 0) * 1000) / 1000;

export function classify(configuration: string): Pick<MatrixVolume, 'category' | 'measure'> {
  const m = normalize(configuration).match(MODULE);
  return { category: m ? KIND[m[1]] : 'other', measure: m?.[2] ? Number(m[2].replace(',', '.')) : null };
}

export const readMatrixPdf = (doc: PDFDocumentProxy, progress?: (done: number, total: number) => void) =>
  parseMatrix(doc.numPages, (p) => pageLines(doc, p), progress);

export async function parseMatrix(numPages: number, getPage: (p: number) => Promise<Line[]> | Line[], progress?: (done: number, total: number) => void): Promise<PackagingMatrix> {
  const out: PackagingMatrix = { towerType: '', family: '', issuedAt: '', totalWeight: null, volumes: [], issues: [] };
  const issue = (level: Issue['level'], where: string, text: string) => out.issues.push({ level, where, text });
  const summary = new Map<string, { black: number; galv: number; qty: number; total: number }>();
  const volumes = new Map<string, MatrixVolume>();
  let current: MatrixVolume | null = null;
  let characters = 0;
  let footer: (typeof FOOTER)[string] | null = null;
  let welded: { item: MatrixItem; x0: number } | null = null;

  for (let p = 1; p <= numPages; p++) {
    const lines = await getPage(p);
    progress?.(p, numPages);
    characters += lines.reduce((a, l) => a + l.cells.length, 0);
    if (p === 1) {
      const all = lines.flatMap((l) => l.cells.map((c) => c.text));
      const fam = normalize(all.find((t) => /^TORRE /i.test(t)));
      out.family = /ESTAIADA|CROSS/.test(fam) ? 'guyed' : fam.includes('AUTOPORTANTE') ? 'self_supporting' : '';
      out.towerType = all.find((t) => /^[A-Z][A-Z0-9-]{1,9}$/.test(t) && /\d|^[A-Z]{3}$/.test(t)) ?? '';
      out.issuedAt = all.find((t) => /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(t)) ?? '';
      continue;
    }
    for (const { cells } of lines) {
      const first = cells[0].text;
      const n = normalize(first);
      if (n === 'MATRIZ DE EMBALAGEM' || n === 'PESO' || n.startsWith('PAGINA') || /^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}/.test(first)) continue;
      const page = `Página ${p}`;
      if (n.startsWith('EMB ') && cells.length >= 5) {
        try { const [black, galv, qty, total] = cells.slice(1, 5).map((c) => numberBR(c.text)); summary.set(first, { black, galv, qty, total }); }
        catch (e) { issue('error', `Resumo, página ${p}`, (e as Error).message); }
        continue;
      }
      if (cells.length === 1 && /^[\d.]+,\d{2}$/.test(first) && !volumes.size) { out.totalWeight = numberBR(first); continue; }
      if (n.startsWith('EMB ') && cells.length === 1) {
        const m = first.match(VOLUME);
        footer = null; welded = null;
        if (!m) { current = null; issue('error', page, `Nome de volume fora do padrão: "${first}"`); continue; }
        if (volumes.has(first)) issue('error', page, `Volume repetido no detalhe: ${first}`);
        const c = classify(m[2]);
        current = { label: first, configuration: m[2].trim(), ...c, index: Number(m[3]), total: Number(m[4]), weight: null, blackWeight: null, pieces: null, items: [] };
        if (out.towerType && m[1] !== out.towerType) issue('error', first, `O volume é do tipo ${m[1]}, mas a capa indica ${out.towerType}.`);
        volumes.set(first, current);
        continue;
      }
      let value = first;
      if (FOOTER[n]) { footer = FOOTER[n]; if (cells.length === 1) continue; value = cells[1].text; }
      if (footer && current) {
        try { current[footer] = numberBR(value); } catch (e) { issue('error', `${current.label}, página ${p}`, `Rodapé: ${(e as Error).message}`); }
        footer = null;
        continue;
      }
      if (current && cells[0].x0 < 60 && cells.length >= 4) {
        const where = `${current.label}, posição ${first}, página ${p}`;
        const v: Partial<Record<keyof typeof COLUMNS, string>> = {};
        const description = cells.slice(1).filter((c) => c.x1 < 375).map((c) => c.text).join(' ');
        for (const c of cells.slice(1)) if (c.x1 >= 375) v[(Object.keys(COLUMNS) as (keyof typeof COLUMNS)[]).reduce((a, b) => (Math.abs(COLUMNS[a] - c.x1) <= Math.abs(COLUMNS[b] - c.x1) ? a : b))] = c.text;
        if (!v.quantity || !v.unit || !v.total) { issue('error', where, 'Linha sem quantidade ou peso.'); continue; }
        try {
          const item: MatrixItem = { code: first, description, lengthMm: v.length ? numberBR(v.length) : null, quantity: numberBR(v.quantity), unitWeight: numberBR(v.unit), totalWeight: numberBR(v.total), page: p };
          if (Math.abs(item.quantity * item.unitWeight - item.totalWeight) > 0.05 + item.quantity * 0.0006) issue('warning', where, `${item.quantity} × ${kg(item.unitWeight)} kg difere do peso total informado (${kg(item.totalWeight)} kg).`);
          // Subpeças recuadas de um conjunto soldado são informativas: peso e quantidade já estão no conjunto.
          if (welded && cells[0].x0 > welded.x0 + 4) { welded.item.description += `${welded.item.description.includes(':') ? ',' : ':'} ${first}`; continue; }
          welded = /^CONJUNTO/i.test(description) ? { item, x0: cells[0].x0 } : null;
          current.items.push(item);
        } catch (e) { issue('error', where, (e as Error).message); }
        continue;
      }
      issue('warning', page, `Linha não interpretada: ${cells.map((c) => c.text).join(' | ').slice(0, 160)}`);
    }
  }
  if (!characters) { issue('error', 'Arquivo', 'Este PDF é uma imagem, sem texto para leitura. Peça o arquivo original à fábrica ou use o modelo em Excel.'); return out; }
  out.volumes = [...volumes.values()];
  for (const v of out.volumes) {
    const s = summary.get(v.label);
    if (!s) issue('error', v.label, 'Volume detalhado que não aparece no resumo.');
    else if (v.weight !== null && Math.abs(s.galv - v.weight) > 0.011) issue('error', v.label, `Peso do resumo (${kg(s.galv)} kg) difere do rodapé (${kg(v.weight)} kg).`);
  }
  for (const label of summary.keys()) if (!volumes.has(label)) issue('error', label, 'Volume do resumo sem detalhe de peças.');
  if (out.totalWeight !== null) { const s = sum([...summary.values()].map((x) => x.total)); if (Math.abs(s - out.totalWeight) > 0.05) issue('error', 'Resumo', `A soma dos volumes (${kg(s)} kg) difere do total geral (${kg(out.totalWeight)} kg).`); }
  checkMatrix(out);
  return out;
}

/** Conferências válidas para qualquer origem (PDF ou Excel). */
export function checkMatrix(m: PackagingMatrix) {
  const issue = (level: Issue['level'], where: string, text: string) => m.issues.push({ level, where, text });
  if (!m.towerType) issue('error', 'Capa', 'Tipo de torre não identificado.');
  if (!m.volumes.length) issue('error', 'Arquivo', 'Nenhum volume encontrado. Confira se o arquivo é uma matriz de embalagem.');
  const byConfig = new Map<string, MatrixVolume[]>();
  const pieces = new Map<string, MatrixItem>();
  for (const v of m.volumes) {
    byConfig.set(v.configuration, [...(byConfig.get(v.configuration) ?? []), v]);
    if (!v.items.length) issue('error', v.label, 'Volume sem peças.');
    if (v.category === 'other') issue('warning', v.label, 'Grupo de material não reconhecido. O volume fica fora do cálculo até haver regra manual.');
    const w = sum(v.items.map((i) => i.totalWeight)), q = sum(v.items.map((i) => i.quantity));
    if (v.weight === null) v.weight = w;
    else if (Math.abs(w - v.weight) > 0.1) issue('error', v.label, `A soma das peças (${kg(w)} kg) difere do peso do volume (${kg(v.weight)} kg).`);
    if (v.pieces === null) v.pieces = q;
    else if (q !== v.pieces) issue('error', v.label, `A soma das quantidades (${q}) difere do rodapé (${v.pieces} peças).`);
    for (const i of v.items) {
      const o = pieces.get(i.code);
      if (!o) pieces.set(i.code, i);
      else if (o.description !== i.description || o.lengthMm !== i.lengthMm) issue('warning', `Posição ${i.code}`, `Mesmo código com descrições diferentes: "${o.description}" e "${i.description}".`);
    }
  }
  for (const [c, vols] of byConfig) {
    const totals = [...new Set(vols.map((v) => v.total))];
    if (totals.length > 1) issue('error', c, `Total de volumes divergente: ${totals.join(' e ')}.`);
    const missing = Array.from({ length: Math.max(...totals) }, (_, i) => i + 1).filter((i) => !vols.some((v) => v.index === i));
    if (missing.length) issue('error', c, `Volumes faltando na matriz: ${missing.join(', ')}.`);
  }
}
