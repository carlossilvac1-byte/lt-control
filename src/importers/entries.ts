// Lê a planilha de lançamentos (cabos, isoladores, fixadores, ferragem) e o detalhamento de stubs. Reconhece cada aba pelo cabeçalho, não pelo nome.
import { normalize, openWorkbook, type Cell, type Sheet } from './xlsx.ts';

export type Kind = 'steel' | 'cable' | 'insulator' | 'fastener' | 'stub' | 'other';
export type EntryLine = { line_key: string; description: string; quantity: number; unit?: string; weight?: number | null; unit_weight?: number | null; romaneio?: string; code?: string; type?: string; category?: string; reel?: string; reel_type?: string; site?: string; position?: string; volume_id?: string };
export type EntryRow = EntryLine & { kind: Kind; date: string; invoice: string; supplier: string; sheet: string; row: number };
export type RowIssue = { level: 'error' | 'warning'; where: string; text: string };
export type StubItem = { type: string; position: string; main: boolean; per_stub: number; stubs_per_tower: number; site: string; received: number };
export type MatrixRef = { id: string; type: string; configuration: string; index: number; total: number; weight: number };
export type EntriesFile = { rows: EntryRow[]; held: { type: string; rows: number }[]; waiting: EntryRow[]; issues: RowIssue[]; stubs: StubItem[] };

const compact = (v: string) => normalize(v).replace(/[^A-Z0-9]/g, '');
/** "EXT 52M", "EXT 52,0M" e "PERNA 7.5M" são medidas escritas de formas diferentes; compara em decímetros. */
const decimeters = (t: string) => t.replace(/(\d+)(?:[.,](\d+))?\s*M\b/g, (_, i, d) => `${Math.round(Number(`${i}.${d ?? 0}`) * 10)}M`);
/** "TORRE BASICA - CRL P/ MASTRO" e "TORRE BASICA - CRL" são a mesma configuração: vale o texto antes do tipo. */
export function configKey(text: string, type: string) {
  const t = normalize(text), at = t.search(new RegExp(`\\s*-?\\s*\\b${type.replace(/[^A-Z0-9]/gi, '')}\\b`));
  return compact(decimeters(at > 0 ? t.slice(0, at) : t).replace(/EXTENSAO/, 'EXT').replace(/(\d)[.,](\d)/g, '$1$2').replace(/\bMASTRO\b/, ''));
}
/** Aceita "(VOL.4/9)", "(VOL. 4/9)" e as grafias trocadas "(VOL10./24)" e "(5/VOL.24)". */
export const volumeText = (text: string) => normalize(text).match(/^(.*?)\(?\s*VOL\s*\.?\s*(\d+)\s*\.?\s*\/\s*(\d+)/) ?? normalize(text).match(/^(.*?)\(\s*(\d+)\s*\/\s*VOL\s*\.?\s*(\d+)/);
export function matchVolume(text: string, type: string, volumes: MatrixRef[]): MatrixRef | null {
  const m = volumeText(text); if (!m) return null;
  const key = configKey(m[1], type);
  return volumes.find((v) => v.type === type && v.index === Number(m[2]) && v.total === Number(m[3]) && configKey(v.configuration, v.type) === key) ?? null;
}
export const entryText = (v: MatrixRef) => { const t = normalize(v.configuration), at = t.indexOf(` - ${v.type}`); return `${at > 0 ? t.slice(0, at) : t} - ${v.type} (VOL.${v.index}/${v.total})`; };

export function toDate(v: Cell | undefined): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 864e5)).toISOString().slice(0, 10);
  const m = String(v ?? '').trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`; return Number.isNaN(Date.parse(iso)) ? null : iso;
}
export function toQty(v: Cell | undefined): number | null {
  if (typeof v === 'number') return v; const t = String(v ?? '').replace(/[^\d.,-]/g, ''); if (!t) return null;
  const n = Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '') : t); return Number.isFinite(n) ? n : null;
}
const RULES: Record<string, RegExp> = { date: /^DATA RECEB/, invoice: /^(NF|N\W*F|NOTA FISCAL)\b/, romaneio: /^ROMANEIO/, supplier: /^FORNECEDOR/, cable: /^TIPO DE CABO/, reel: /^(CARRETEL|BOBINA)/, length: /^LANCE/, reel_type: /^TIPO DE (CARRETEL|BOBINA)/, code: /^COD/, description: /^DESCRICAO/, category: /^CATEGORIA/, tower: /^TORRE/, type: /^TIPO$/, quantity: /^QUANTIDADE|^QTD/, unit_weight: /^PESO UNIT/, weight: /^PESO(?! UNIT)/, site: /^PREFIXO|^CANTEIRO/, unit: /^UNID/ };

function header(s: Sheet) {
  for (let r = 1; r <= Math.min(15, s.maxRow); r++) {
    const map: Record<string, number> = {}; s.rows.get(r)?.forEach((v, c) => { const t = normalize(v); for (const [k, re] of Object.entries(RULES)) if (map[k] === undefined && re.test(t)) { map[k] = c; break; } });
    if (map.date === undefined || map.invoice === undefined) continue;
    const kind: Kind | null = map.reel !== undefined && map.length !== undefined ? 'cable' : map.tower !== undefined && map.quantity !== undefined ? 'steel' : map.code !== undefined && map.type !== undefined && map.quantity !== undefined ? 'insulator' : map.category !== undefined && map.quantity !== undefined ? 'fastener' : null;
    if (kind) return { row: r, map, kind };
  }
  return null;
}

export function readEntries(data: Uint8Array, volumes: MatrixRef[]): EntriesFile {
  const book = openWorkbook(data); const out: EntriesFile = { rows: [], held: [], waiting: [], issues: [], stubs: [] }; const held = new Map<string, number>(); const count = new Map<string, number>(); const reels = new Map<string, string>(); const types = new Set(volumes.map((v) => v.type));
  const key = (e: EntryRow, kind: Kind) => { const base = [kind, e.date, e.invoice, e.romaneio, normalize(e.description), e.type ?? '', e.reel ?? '', e.quantity, e.weight ?? ''].join('|'); const n = (count.get(base) ?? 0) + 1; count.set(base, n); e.line_key = `${base}|${n}`; };
  for (const name of book.sheets) {
    const s = book.read(name); const h = header(s);
    if (!h) { if (!out.stubs.length) out.stubs = readStubs(s, out.issues); continue; }
    const get = (r: number, k: string) => (h.map[k] === undefined ? undefined : s.rows.get(r)?.get(h.map[k])); const text = (r: number, k: string) => String(get(r, k) ?? '').replace(/\s+/g, ' ').trim();
    for (let r = h.row + 1; r <= s.maxRow; r++) {
      const where = `${name}, linha ${r}`; const desc = text(r, h.kind === 'cable' ? 'cable' : 'description'), qty = toQty(get(r, h.kind === 'cable' ? 'length' : 'quantity')); if (!desc && qty === null) continue;
      const date = toDate(get(r, 'date')); if (!desc && !date) continue; // linha de total
      const bad = !desc ? 'sem descrição' : !date ? 'sem data de recebimento válida' : !qty || qty <= 0 ? 'sem quantidade' : ''; if (bad) { out.issues.push({ level: 'error', where, text: `Linha ${bad}${desc ? `: ${desc}` : ''}. Não será importada.` }); continue; }
      const type = normalize(text(r, 'tower')); let kind: Kind = h.kind; const unit = toQty(get(r, 'unit_weight')), total = toQty(get(r, 'weight'));
      const e: EntryRow = { line_key: '', kind, sheet: name, row: r, date: date!, invoice: text(r, 'invoice'), supplier: text(r, 'supplier'), romaneio: text(r, 'romaneio'), description: desc, quantity: qty!, unit_weight: unit || null, weight: total || (unit ? Math.round(unit * qty! * 1000) / 1000 : null), site: text(r, 'site') };
      if (unit && total && Math.abs(unit * qty! - total) > Math.max(1, total * 0.01)) out.issues.push({ level: 'warning', where, text: `Peso total ${total.toLocaleString('pt-BR')} kg não corresponde a ${qty} × ${unit.toLocaleString('pt-BR')} kg.` });
      if (kind === 'cable') { e.reel = text(r, 'reel'); e.reel_type = text(r, 'reel_type'); e.unit = 'M'; e.unit_weight = null; const k = e.reel.toUpperCase(); if (k && reels.has(k)) { out.issues.push({ level: 'error', where, text: `Carretel ${e.reel} repetido (já aparece em ${reels.get(k)}). Não será importado.` }); continue; } if (k) reels.set(k, where); }
      if (kind === 'insulator') { e.code = text(r, 'code'); e.type = text(r, 'type'); e.unit_weight = e.weight ? e.weight / qty! : null; e.unit = text(r, 'unit') || 'UN'; }
      if (kind === 'fastener') { e.category = text(r, 'category'); e.unit = text(r, 'unit') || 'UN'; }
      if (kind === 'steel') {
        e.type = type; const stub = normalize(desc).match(/^STUB\b.*?POSICAO\s+([A-Z0-9]+)/) ?? normalize(desc).match(/^(PINO\s+\w+)/);
        if (stub) { kind = e.kind = 'stub'; e.position = stub[1]; e.type = type || (normalize(desc).match(/\b(?:STUB|PINO \w+)\s*-\s*([A-Z]+\d?)\b/)?.[1] ?? ''); e.unit = 'UN'; }
        else if (volumeText(desc)) {
          if (!types.has(type)) { held.set(type || 'sem tipo', (held.get(type || 'sem tipo') ?? 0) + 1); key(e, kind); out.waiting.push(e); continue; }
          const v = matchVolume(desc, type, volumes); if (!v) { out.issues.push({ level: 'error', where, text: `${desc}: volume não encontrado na matriz ${type}. Não será importado.` }); continue; }
          if (qty! % 1 || qty! > 2000) { out.issues.push({ level: 'error', where, text: `${desc}: a quantidade de volumes deve ser um número inteiro, até 2.000 por linha.` }); continue; }
          const w = unit ?? (total ? total / qty! : null); if (w && Math.abs(w - v.weight) > Math.max(0.5, v.weight * 0.02)) out.issues.push({ level: 'warning', where, text: `${desc}: peso unitário ${w.toLocaleString('pt-BR')} kg, e a matriz diz ${v.weight.toLocaleString('pt-BR')} kg.` });
          e.volume_id = v.id;
        } else e.unit = 'PC';
      }
      key(e, kind); out.rows.push(e);
    }
  }
  out.held = [...held].map(([type, rows]) => ({ type, rows })); return out;
}

/** Aba de detalhamento: blocos "DETALHAMENTO STUBS - TORRE AT5 (14 torres)" e o bloco de pinos das estaiadas. */
function readStubs(s: Sheet, issues: RowIssue[]): StubItem[] {
  const list: StubItem[] = []; let type = '', towers = 0, map: Record<string, number> | null = null;
  for (let r = 1; r <= s.maxRow; r++) {
    const row = s.rows.get(r); if (!row) continue; const title = [...row.values()].map((v) => normalize(v)).find((t) => /^DETALHAMENTO/.test(t));
    if (title) { const m = title.match(/TORRE ([A-Z]+\d?)(?:.*?\((\d+)\s*TORRE)?/); type = m?.[1] ?? (/PINOS/.test(title) ? 'PINO' : ''); towers = Number(m?.[2] ?? 0); map = null; continue; }
    if (!type) continue;
    if ([...row.values()].some((v) => normalize(v) === 'RECEBIDO')) { map = {}; row.forEach((v, c) => { const t = normalize(v); const k = t === 'DESC.' ? 'desc' : /^POSICAO/.test(t) ? 'position' : t === 'RECEBIDO' ? 'received' : t === 'NECESSARIO' ? 'needed' : /^QTD/.test(t) ? 'per' : t === 'CANTEIRO' ? 'site' : ''; if (k) map![k] = c; }); continue; }
    if (!map) continue; const desc = normalize(row.get(map.desc)), raw = type === 'PINO' ? desc : normalize(row.get(map.position)); if (!raw || /SUBTOTAL/.test(`${desc}${raw}`)) continue;
    const received = toQty(row.get(map.received)) ?? 0, needed = toQty(row.get(map.needed)) ?? 0; let per = toQty(row.get(map.per)) ?? 1;
    if (type === 'PINO') { const t = raw.match(/-\s*([A-Z]+\d?)\s*$/)?.[1]; if (t) list.push({ type: t, position: raw.replace(/\s*-\s*[A-Z]+\d?\s*$/, ''), main: true, per_stub: 1, stubs_per_tower: per, site: '', received }); continue; }
    const position = raw.replace(/^.*POSICAO\s+/, '').trim(); const calc = towers ? needed / (towers * 4) : per;
    if (Math.abs(calc - per) > 0.001) { const ok = Number.isInteger(calc) && calc > 0; issues.push({ level: 'warning', where: `${s.name}, linha ${r}`, text: `${type} ${position}: a planilha diz ${per} por stub, mas o necessário (${needed}) corresponde a ${calc.toLocaleString('pt-BR', { maximumFractionDigits: 2 })}. ${ok ? `Usei ${calc}.` : `Mantive ${per}.`} Confira.` }); if (ok) per = calc; }
    list.push({ type, position, main: desc === 'STUB', per_stub: per, stubs_per_tower: 4, site: String(row.get(map.site) ?? '').trim(), received });
  }
  return list;
}
