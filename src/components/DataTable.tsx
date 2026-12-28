import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, FileSpreadsheet, FileText, ListFilter, SquareArrowOutUpRight, X } from 'lucide-react';
import { message } from '../lib/errors';
import { num, plain } from '../lib/format';
import { useCurrentProject, useMe } from '../lib/session';
import type { Kind, RCol, Report, Row } from '../reports/types';
import { Button, useFeedback } from './ui';

export type Col<T> = { key: string; label: string; value: (r: T) => string | number | null | undefined; render?: (r: T) => ReactNode; num?: boolean; className?: string; /** Coluna estreita, com título em até duas linhas. */ slim?: boolean };
const SIZES = [25, 50, 100, 250]; const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:/;
const shown = (v: unknown) => (v == null ? '' : typeof v === 'number' ? v.toLocaleString('pt-BR') : DAY.test(String(v)) ? String(v).split('-').reverse().join('/') : TIME.test(String(v)) ? new Date(String(v)).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : String(v));
/** Texto procura em qualquer parte. Número aceita também >10, <5 e =3. */
function passes(v: unknown, f: string) {
  const m = typeof v === 'number' || v == null ? f.trim().match(/^([<>=]=?)\s*(-?[\d.,]+)$/) : null;
  if (m) { const n = Number(m[2].replace(/\./g, '').replace(',', '.')), x = Number(v ?? 0); return m[1] === '>' ? x > n : m[1] === '<' ? x < n : m[1] === '>=' ? x >= n : m[1] === '<=' ? x <= n : x === n; }
  return plain(shown(v)).includes(plain(f.trim()));
}
export const saveFile = (data: BlobPart, type: string, name: string) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000); };

/** Tabela padrão do sistema: cabeçalho fixo, ordenação, filtro por coluna, páginas, seleção, exportação em Excel e PDF e ações por linha. */
export function DataTable<T extends { id: string }>({ rows, cols, onRow, selected, onSelect, exportName, empty = 'Nenhum registro corresponde ao filtro.', footer, actions }:
  { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; selected?: Set<string>; onSelect?: (s: Set<string>) => void; exportName?: string; empty?: ReactNode; footer?: ReactNode; /** Botões extras de cada linha. */ actions?: (r: T) => ReactNode }) {
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null); const [page, setPage] = useState(0); const [size, setSize] = useState(50);
  const [filters, setFilters] = useState<Record<string, string> | null>(null); const [own, setOwn] = useState(new Set<string>()); const [busy, setBusy] = useState(''); const { project } = useCurrentProject(); const { data: me } = useMe(); const { notify } = useFeedback();
  const pick = onSelect ? selected ?? own : own, setPick = onSelect ?? setOwn; const choose = Boolean(onSelect || exportName);
  /* Coluna com poucos valores diferentes vira lista; as demais, texto. */
  const lists = useMemo(() => (filters ? new Map(cols.flatMap((c) => { const s = new Set<string>(); for (const r of rows) { const v = c.value(r); if (typeof v === 'number') return []; if (v) s.add(shown(v)); if (s.size > 14) return []; } return s.size > 1 ? [[c.key, [...s].sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true }))] as const] : []; })) : new Map<string, string[]>()), [Boolean(filters), rows, cols]); // eslint-disable-line react-hooks/exhaustive-deps
  const live = Object.entries(filters ?? {}).filter(([, v]) => v.trim());
  const kept = useMemo(() => (live.length ? rows.filter((r) => live.every(([k, f]) => { const c = cols.find((x) => x.key === k); return !c || (lists.has(k) ? shown(c.value(r)) === f : passes(c.value(r), f)); })) : rows), [rows, cols, JSON.stringify(live), lists]); // eslint-disable-line react-hooks/exhaustive-deps
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort?.key); if (!col) return kept;
    const cmp = (a: T, b: T) => { const x = col.value(a), y = col.value(b); if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true })) * (sort!.desc ? -1 : 1); };
    return [...kept].sort(cmp);
  }, [kept, sort, cols]);
  const last = Math.max(0, Math.ceil(sorted.length / size) - 1), at = Math.min(page, last); const all = kept.length > 0 && kept.every((r) => pick.has(r.id)); const chosen = sorted.filter((r) => pick.has(r.id)); const side = Boolean(onRow || actions);
  async function save(kind: 'xlsx' | 'pdf') {
    setBusy(kind); await new Promise((r) => setTimeout(r, 30));
    try {
      const list = chosen.length ? chosen : sorted; const now = new Date(); const type = (c: Col<T>): Kind => { const v = list.map((r) => c.value(r)).find((x) => x != null && x !== ''); return typeof v === 'number' ? 'num' : typeof v === 'string' && DAY.test(v) ? 'date' : typeof v === 'string' && TIME.test(v) ? 'datetime' : 'text'; };
      const out: RCol[] = cols.map((c) => { const k = type(c); return { key: c.key, label: c.label, kind: k, width: Math.min(44, Math.max(k === 'text' ? 8 : 10, c.label.length + 2, ...list.slice(0, 300).map((r) => shown(c.value(r)).length + 2))) }; });
      const r: Report = { title: (exportName ?? '').replace(new RegExp(`^${project?.code}\\s+`), '').replace(/^./, (x) => x.toUpperCase()), project: project ? `${project.code} · ${project.name}` : '', filters: [chosen.length && `${num(chosen.length)} linhas selecionadas`, ...live.map(([k, v]) => `${cols.find((c) => c.key === k)?.label}: ${v}`)].filter(Boolean).join(' · '), at: now.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }), by: me?.full_name ?? '', cols: out, rows: list.map((x) => Object.fromEntries(cols.map((c) => [c.key, c.value(x)])) as Row), notes: [] };
      const data = kind === 'xlsx' ? (await import('../reports/excel')).toExcel(r) : (await import('../reports/pdf')).toPdf(r); saveFile(data as BlobPart, kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', `${exportName} ${now.toLocaleDateString('sv-SE')}.${kind}`);
    } catch (e) { notify(message(e), true); } finally { setBusy(''); }
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 px-3 py-1.5 border-b border-line text-muted min-h-11"><span>{footer ?? `${num(rows.length)} ${rows.length === 1 ? 'registro' : 'registros'}`}{live.length > 0 && <strong className="text-ink"> · {num(kept.length)} com os filtros de coluna</strong>}</span>
        {chosen.length > 0 && <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-sm bg-teal-50 text-brand-dark font-semibold">{num(chosen.length)} {chosen.length === 1 ? 'selecionada' : 'selecionadas'}<button type="button" aria-label="Limpar seleção" onClick={() => setPick(new Set())}><X size={14} /></button></span>}
        <div className="ml-auto flex gap-1.5"><Button variant="ghost" aria-pressed={Boolean(filters)} onClick={() => { setFilters(filters ? null : {}); setPage(0); }}><ListFilter size={15} />{filters ? 'Tirar filtros' : 'Filtrar colunas'}</Button>
          {exportName && rows.length > 0 && <><Button variant="ghost" busy={busy === 'xlsx'} title={chosen.length ? 'Exportar as linhas selecionadas' : 'Exportar o que está filtrado'} onClick={() => save('xlsx')}><FileSpreadsheet size={15} />Excel</Button><Button variant="ghost" busy={busy === 'pdf'} title={chosen.length ? 'Exportar as linhas selecionadas' : 'Exportar o que está filtrado'} onClick={() => save('pdf')}><FileText size={15} />PDF</Button></>}</div></div>
      <div className="overflow-auto max-h-[max(340px,calc(100dvh-19rem))]"><table className="w-full border-separate border-spacing-0">
        <thead className="sticky top-0 z-[2]"><tr>{choose && <th className="th w-9 px-2.5!"><input type="checkbox" aria-label="Selecionar todos os filtrados" checked={all} onChange={() => setPick(all ? new Set() : new Set(kept.map((r) => r.id)))} /></th>}
          {cols.map((c) => <th key={c.key} className={`th ${c.slim ? 'px-1.5! whitespace-normal! leading-tight align-bottom' : ''}`} aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}><button type="button" className={`group font-semibold inline-flex items-center gap-1 ${c.num ? 'w-full justify-end text-right' : 'text-left'}`}
            onClick={() => setSort(sort?.key === c.key ? (sort.desc ? null : { key: c.key, desc: true }) : { key: c.key, desc: false })}>{c.label}{sort?.key === c.key ? (sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />) : !c.slim && <ChevronsUpDown size={12} className="text-[#a3afbb] opacity-0 group-hover:opacity-100" />}</button></th>)}{side && <th className="th w-10"><span className="sr-only">Ações</span></th>}</tr>
          {filters && <tr>{choose && <th className="th" />}{cols.map((c) => <th key={c.key} className={`th py-1! ${c.slim ? 'px-1!' : 'px-1.5!'}`}>{lists.has(c.key) ? <select aria-label={`Filtrar ${c.label}`} className="input h-7! px-1! font-normal min-w-20" value={filters[c.key] ?? ''} onChange={(e) => { setFilters({ ...filters, [c.key]: e.target.value }); setPage(0); }}><option value="">Todos</option>{lists.get(c.key)!.map((v) => <option key={v}>{v}</option>)}</select> : <input aria-label={`Filtrar ${c.label}`} title={c.num ? 'Aceita >10, <5 e =3' : undefined} className="input h-7! px-1.5! font-normal min-w-14" value={filters[c.key] ?? ''} onChange={(e) => { setFilters({ ...filters, [c.key]: e.target.value }); setPage(0); }} />}</th>)}{side && <th className="th" />}</tr>}</thead>
        <tbody>{sorted.slice(at * size, (at + 1) * size).map((r) => (
          <tr key={r.id} className={`${onRow ? 'cursor-pointer' : ''} ${pick.has(r.id) ? 'bg-teal-50' : 'hover:bg-[#f7f9fb]'}`} onClick={() => onRow?.(r)}>
            {choose && <td className="td px-2.5!" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label="Selecionar linha" checked={pick.has(r.id)} onChange={() => { const s = new Set(pick); if (!s.delete(r.id)) s.add(r.id); setPick(s); }} /></td>}
            {cols.map((c, i) => <td key={c.key} className={`td ${c.slim ? 'px-1.5!' : ''} ${c.num ? 'text-right whitespace-nowrap' : ''} ${c.className ?? ''}`}>{i === 0 && onRow ? <button type="button" className="font-semibold text-brand-dark text-left whitespace-nowrap">{c.render?.(r) ?? shown(c.value(r))}</button> : c.render ? c.render(r) : shown(c.value(r))}</td>)}
            {side && <td className="td px-1.5! whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}><span className="flex items-center justify-end">{actions?.(r)}{onRow && <button type="button" aria-label="Abrir registro" title="Abrir" onClick={() => onRow(r)} className="p-1.5 rounded-sm text-muted hover:bg-head hover:text-ink"><SquareArrowOutUpRight size={15} /></button>}</span></td>}
          </tr>))}
          {!kept.length && <tr><td colSpan={cols.length + 2} className="p-10 text-center text-muted">{rows.length ? 'Nenhuma linha corresponde aos filtros de coluna.' : empty}</td></tr>}</tbody>
      </table></div>
      {rows.length > SIZES[0] && <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-t border-line text-muted"><label className="flex items-center gap-2">Linhas por página<select className="input w-20" value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}>{SIZES.map((n) => <option key={n}>{n}</option>)}</select></label>
        <div className="ml-auto flex items-center gap-2"><span>{num(at * size + 1)} a {num(Math.min(sorted.length, (at + 1) * size))} de {num(sorted.length)}</span><Button aria-label="Página anterior" className="px-1.5!" disabled={!at} onClick={() => setPage(at - 1)}><ChevronLeft size={16} /></Button><Button aria-label="Próxima página" className="px-1.5!" disabled={at === last} onClick={() => setPage(at + 1)}><ChevronRight size={16} /></Button></div></div>}
    </>
  );
}
export const Progress = ({ value, total, color = 'bg-brand-dark' }: { value: number; total: number; color?: string }) => {
  const p = total ? Math.floor((value / total) * 100) : 0;
  return <span className="flex items-center gap-2 min-w-28"><span className="h-1.5 grow rounded-sm bg-slate-200 overflow-hidden" role="img" aria-label={`${p}%`}><span className={`block h-full ${color}`} style={{ width: `${p}%` }} /></span><span className="w-9 text-right">{p}%</span></span>;
};
