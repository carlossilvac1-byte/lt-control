import { normalize, openWorkbook, toNumber, type Cell, type Sheet } from './xlsx.ts';
import type { Column, ConstructionList, Issue, Structure } from './types.ts';

type Kind = 'text' | 'number';
export type FieldDef = { key: string; label: string; kind: Kind; required?: boolean; rule: (path: string) => boolean };
const has = (c: string, ...t: string[]) => t.every((x) => c.includes(x));
const not = (c: string, ...t: string[]) => !t.some((x) => c.includes(x));

// Reconhecimento por nome de cabeçalho. O usuário confere e pode trocar qualquer coluna antes de confirmar.
export const FIELDS: FieldDef[] = [
  { key: 'number', label: 'Número da torre', kind: 'text', required: true, rule: (c) => has(c, 'NUMERO DAS ESTRUTURAS', 'PROJETO') || ['ESTRUTURA', 'TORRE', 'NUMERO', 'NUMERO DA TORRE'].includes(c) },
  { key: 'type', label: 'Tipo da torre', kind: 'text', required: true, rule: (c) => (/> TIPO( DA (TORRE|ESTRUTURA))?$/.test(c) && has(c, 'ESTRUTURA') && not(c, 'FUNDAC')) || ['TIPO', 'TIPO DA TORRE'].includes(c) },
  { key: 'usefulHeight', label: 'Altura útil (m)', kind: 'number', rule: (c) => has(c, 'ALTURA UTIL') },
  { key: 'height', label: 'Altura total (m)', kind: 'number', rule: (c) => has(c, 'ALTURA TOTAL') || c === 'ALTURA' },
  { key: 'mastE', label: 'Altura do mastro E (m)', kind: 'number', rule: (c) => has(c, 'ALTURA DO MASTRO', '"E"') },
  { key: 'mastF', label: 'Altura do mastro F (m)', kind: 'number', rule: (c) => has(c, 'ALTURA DO MASTRO', '"F"') },
  { key: 'extension', label: 'Extensão (m)', kind: 'number', rule: (c) => has(c, 'EXTENSAO') && (has(c, 'ESTRUTURAS') || c.startsWith('EXTENSAO')) },
  { key: 'legA', label: 'Perna A (m)', kind: 'number', rule: (c) => (has(c, 'PERNAS') && c.endsWith('> A')) || c === 'PERNA A' },
  { key: 'legB', label: 'Perna B (m)', kind: 'number', rule: (c) => (has(c, 'PERNAS') && c.endsWith('> B')) || c === 'PERNA B' },
  { key: 'legC', label: 'Perna C (m)', kind: 'number', rule: (c) => (has(c, 'PERNAS') && c.endsWith('> C')) || c === 'PERNA C' },
  { key: 'legD', label: 'Perna D (m)', kind: 'number', rule: (c) => (has(c, 'PERNAS') && c.endsWith('> D')) || c === 'PERNA D' },
  { key: 'elevation', label: 'Cota do terreno (m)', kind: 'number', rule: (c) => (has(c, 'COTA', 'LOCACAO') && not(c, 'PONTOS CRITICOS', 'FIXACAO', 'TOPO', 'FUNDACAO')) || c === 'COTA' },
  { key: 'utmX', label: 'Coordenada UTM X', kind: 'number', rule: (c) => (has(c, 'COORDENADAS UTM') && c.endsWith('> X') && not(c, 'PONTOS CRITICOS')) || c === 'UTM X' },
  { key: 'utmY', label: 'Coordenada UTM Y', kind: 'number', rule: (c) => (has(c, 'COORDENADAS UTM') && c.endsWith('> Y') && not(c, 'PONTOS CRITICOS')) || c === 'UTM Y' },
  { key: 't:progressiva', label: 'Distância progressiva', kind: 'text', rule: (c) => has(c, 'DISTANCIA', 'PROGRESSIVA') && not(c, 'PONTOS CRITICOS') },
  { key: 't:operacao', label: 'Número de operação', kind: 'text', rule: (c) => has(c, 'NUMERO DAS ESTRUTURAS', 'OPERACAO') },
  { key: 't:deflexao', label: 'Deflexão', kind: 'text', rule: (c) => has(c, 'DEFLEXAO') },
  { key: 't:vao_vante', label: 'Vão a vante (m)', kind: 'text', rule: (c) => has(c, 'VAO A VANTE') && not(c, 'AMORTECEDOR', 'ESFERA') },
  { key: 't:pe_referencia', label: 'Pé de referência', kind: 'text', rule: (c) => has(c, 'PE DE REFERENCIA') && not(c, 'COTA') },
  { key: 't:mastro_referencia', label: 'Mastro de referência', kind: 'text', rule: (c) => has(c, 'MASTRO DE REFERENCIA') },
  { key: 't:arranjo_condutor', label: 'Arranjo do condutor', kind: 'text', rule: (c) => has(c, 'ARRANJO DE FERRAGENS') && c.endsWith('> CONDUTOR') },
  { key: 't:arranjo_para_raios', label: 'Arranjo do para-raios', kind: 'text', rule: (c) => has(c, 'ARRANJO DE FERRAGENS') && c.endsWith('> PARA-RAIOS CONVENCIONAL') },
  { key: 't:arranjo_opgw', label: 'Arranjo do OPGW', kind: 'text', rule: (c) => has(c, 'ARRANJO DE FERRAGENS') && c.endsWith('> PARA-RAIOS OPGW') },
  { key: 't:aterramento', label: 'Fase de aterramento', kind: 'text', rule: (c) => has(c, 'FASE DE ATERRAMENTO') },
  { key: 't:observacoes', label: 'Observações', kind: 'text', rule: (c) => has(c, 'OBSERVAC') },
  { key: 'f:cota_topo', label: 'Cota no topo da fundação (m)', kind: 'text', rule: (c) => has(c, 'COTA NO TOPO DA FUNDACAO') },
  { key: 'f:delta_h', label: 'Delta H (m)', kind: 'text', rule: (c) => has(c, 'DELTA H') },
  { key: 'f:tipo', label: 'Tipo de fundação', kind: 'text', rule: (c) => has(c, 'FUNDAC') && c.endsWith('> TIPO') },
];

const NUMBER = /^\d+\/\d+[A-Z]?$/;
const MAX_COL = 80;
const text = (v: Cell | undefined) => (v === null || v === undefined ? '' : String(v).replace(/\n\s*\n+/g, '\n').trim());

function header(sheet: Sheet) {
  let first = 0;
  search: for (let r = 1; r <= Math.min(sheet.maxRow, 100); r++) for (let c = 1; c <= 6; c++) {
    const v = sheet.rows.get(r)?.get(c);
    if (v !== undefined && (NUMBER.test(String(v).trim()) || normalize(v) === 'PORTICO')) { first = r; break search; }
  }
  if (!first) return null;
  // Pórtico ou subestação com nome próprio na primeira linha: a linha de cima já é dado se traz várias medidas.
  const measures = (r: number) => [...(sheet.rows.get(r)?.values() ?? [])].filter((v) => typeof v === 'number' || /^-?\d+[.,]\d+$/.test(String(v).trim())).length;
  while (first > 2 && measures(first - 1) >= 5) first--;
  const width = Math.min(sheet.maxCol, MAX_COL);
  let start = 0;
  for (let r = 1; r < first && !start; r++) for (let c = 1; c <= width; c++) {
    const t = normalize(sheet.rows.get(r)?.get(c));
    if (t === 'TIPO' || t.includes('LOCACAO DAS ESTRUTURAS') || t.includes('NUMERO DAS ESTRUTURAS')) { start = r; break; }
  }
  return { first, start: start || Math.max(1, first - 4), width };
}

function columns(sheet: Sheet, h: { first: number; start: number; width: number }): Column[] {
  const origin = new Map<string, [number, number]>();
  for (const [r1, c1, r2, c2] of sheet.merges) if (r1 < h.first) for (let r = r1; r <= Math.min(r2, h.first); r++) for (let c = c1; c <= Math.min(c2, MAX_COL); c++) origin.set(`${r},${c}`, [r1, c1]);
  const out: Column[] = [];
  for (let c = 1; c <= h.width; c++) {
    const parts: string[] = [];
    for (let r = h.start; r < h.first; r++) {
      const [or, oc] = origin.get(`${r},${c}`) ?? [r, c];
      const t = normalize(sheet.rows.get(or)?.get(oc));
      if (t && parts.at(-1) !== t) parts.push(t);
    }
    if (!parts.length) continue;
    const samples: string[] = [];
    for (let r = h.first; r <= Math.min(sheet.maxRow, h.first + 60) && samples.length < 3; r++) { const v = text(sheet.rows.get(r)?.get(c)); if (v) samples.push(v.slice(0, 30)); }
    out.push({ index: c, path: parts.join(' > '), samples });
  }
  return out;
}

export function readConstructionList(data: Uint8Array, sheetName?: string, manualMap?: Record<string, number>): ConstructionList {
  const wb = openWorkbook(data);
  // Havendo mais de uma aba de lista (ex.: com sufixo 0T), abre a de revisão maior e avisa: a escolha é do usuário.
  const lists = wb.sheets.filter((s) => normalize(s).includes('LISTA DE CONSTRUCAO')).sort((a, b) => normalize(b).localeCompare(normalize(a)));
  const pick = sheetName ?? lists[0] ?? wb.sheets.find((s) => header(wb.read(s))) ?? wb.sheets[0];
  const sheet = wb.read(pick);
  const base: ConstructionList = { sheet: pick, sheets: wb.sheets, documentCode: '', revision: '', title: '', columns: [], map: {}, structures: [], skipped: [], issues: [] };
  const h = header(sheet);
  if (!h) { base.issues.push({ level: 'error', where: `Aba ${pick}`, text: 'Não há linhas de torres nesta aba (número no formato 57/1). Escolha outra aba.' }); return base; }

  for (let r = 1; r < h.start; r++) for (const v of sheet.rows.get(r)?.values() ?? []) {
    const t = text(v);
    if (/^REVIS/i.test(t)) base.revision ||= t.split(':').slice(1).join(':').trim();
    else if (/^[A-Z0-9]+(-[A-Z0-9]+){3,}$/.test(t)) base.documentCode ||= t;
    else if (/ KV /.test(` ${normalize(t)} `)) base.title ||= t;
  }
  const suffix = normalize(pick).match(/LISTA DE CONSTRUCAO.*?\b(\d+[A-Z]+)$/)?.[1];
  if (suffix && base.revision && suffix !== normalize(base.revision)) {
    base.issues.push({ level: 'warning', where: `Aba ${pick}`, text: `A aba indica revisão ${suffix}, mas o cabeçalho do documento diz ${base.revision}. Confirme a revisão antes de gravar.` });
    base.revision = suffix;
  }
  if (lists.length > 1) base.issues.push({ level: 'warning', where: 'Arquivo', text: `Há ${lists.length} abas de lista de construção: ${lists.join(' e ')}. Confirme se a aba escolhida é a vigente.` });
  base.columns = columns(sheet, h);
  const used = new Set<number>();
  if (manualMap) base.map = manualMap;
  else for (const f of FIELDS) { const col = base.columns.find((c) => !used.has(c.index) && f.rule(c.path)); if (col) { base.map[f.key] = col.index; used.add(col.index); } }
  for (const f of FIELDS) if (f.required && !base.map[f.key]) base.issues.push({ level: 'error', where: 'Colunas', text: `Indique a coluna de "${f.label}".` });
  if (base.map.type && base.map.type === base.map.number) base.issues.push({ level: 'error', where: 'Colunas', text: 'O tipo está na mesma coluna do número da torre. Escolha a coluna do tipo.' });
  if (base.issues.some((i) => i.level === 'error')) return base;

  const seen = new Map<string, number>();
  let order = 0;
  for (let r = h.first; r <= sheet.maxRow; r++) {
    const row = sheet.rows.get(r);
    if (!row) continue;
    const number = text(row.get(base.map.number)).toUpperCase();
    if (!number) continue;
    if (!NUMBER.test(number)) { base.skipped.push({ row: r, text: number.slice(0, 80) }); continue; }
    const s: Structure = { row: r, order: ++order, number, type: text(row.get(base.map.type)).toUpperCase(), height: null, usefulHeight: null, extension: null, legA: null, legB: null, legC: null, legD: null,
      mastE: null, mastF: null, elevation: null, utmX: null, utmY: null, foundation: {}, technical: {}, issues: [] };
    const where = `Torre ${number} (linha ${r})`;
    for (const f of FIELDS) {
      const col = base.map[f.key];
      if (!col || f.key === 'number' || f.key === 'type') continue;
      const raw = row.get(col);
      if (f.kind === 'number') {
        try { (s as unknown as Record<string, number | null>)[f.key] = toNumber(raw); }
        catch (e) { s.issues.push({ level: 'warning', where, text: `${f.label}: ${(e as Error).message}` }); }
      } else if (text(raw)) (f.key[0] === 't' ? s.technical : s.foundation)[f.key.slice(2)] = typeof raw === 'number' ? Math.round(raw * 1e4) / 1e4 : text(raw).slice(0, 500);
    }
    if (!s.type) s.issues.push({ level: 'error', where, text: 'Tipo da torre não informado.' });
    const dup = seen.get(number);
    if (dup) s.issues.push({ level: 'error', where, text: `Torre repetida: também está na linha ${dup}.` });
    seen.set(number, r);
    base.structures.push(s);
  }
  outliers(base.structures);
  return base;
}

/** Aponta medida muito acima do maior valor usual da própria lista (ex.: 75 no lugar de 7,5). Só avisa, não corrige. */
function outliers(list: Structure[]) {
  const groups: [string, (keyof Structure)[]][] = [['Perna', ['legA', 'legB', 'legC', 'legD']], ['Extensão', ['extension']], ['Mastro', ['mastE', 'mastF']]];
  for (const [label, keys] of groups) {
    const all = list.flatMap((s) => keys.map((k) => s[k] as number | null)).filter((v): v is number => v !== null && v > 0).sort((a, b) => a - b);
    if (all.length < 20) continue;
    const limit = all[Math.floor(all.length * 0.99) - 1] * 2;
    for (const s of list) for (const k of keys) {
      const v = s[k] as number | null;
      if (v !== null && v > limit) s.issues.push({ level: 'warning', where: `Torre ${s.number} (linha ${s.row})`, text: `${label}${label === 'Perna' ? ` ${String(k).at(-1)}` : ''} de ${String(v).replace('.', ',')} m está fora do padrão da lista. Confira com a engenharia.` } satisfies Issue);
    }
  }
}
