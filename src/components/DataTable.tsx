import { useMemo, useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, Download } from 'lucide-react';
import { Button } from './ui';

export type Col<T> = { key: string; label: string; value: (r: T) => string | number | null | undefined; render?: (r: T) => ReactNode; num?: boolean; className?: string; /** Coluna estreita, com título em até duas linhas. */ slim?: boolean };
const PAGE = 100;

/** Tabela padrão: ordenação, seleção, páginas e exportação do que está filtrado (CSV que abre direto no Excel). */
export function DataTable<T extends { id: string }>({ rows, cols, onRow, selected, onSelect, exportName, empty = 'Nenhum registro corresponde ao filtro.', footer }:
  { rows: T[]; cols: Col<T>[]; onRow?: (r: T) => void; selected?: Set<string>; onSelect?: (s: Set<string>) => void; exportName?: string; empty?: ReactNode; footer?: ReactNode }) {
  const [sort, setSort] = useState<{ key: string; desc: boolean } | null>(null);
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => {
    const col = cols.find((c) => c.key === sort?.key);
    if (!col) return rows;
    const cmp = (a: T, b: T) => { const x = col.value(a), y = col.value(b); if (x == null || x === '') return 1; if (y == null || y === '') return -1; return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR', { numeric: true })) * (sort!.desc ? -1 : 1); };
    return [...rows].sort(cmp);
  }, [rows, sort, cols]);
  const last = Math.max(0, Math.ceil(sorted.length / PAGE) - 1), at = Math.min(page, last);
  const all = rows.length > 0 && rows.every((r) => selected?.has(r.id));
  function download() {
    const cell = (v: unknown) => { let s = v == null ? '' : typeof v === 'number' ? String(v).replace('.', ',') : String(v); if (/^[=+@]/.test(s)) s = `'${s}`; return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const text = [cols.map((c) => cell(c.label)), ...sorted.map((r) => cols.map((c) => cell(c.value(r))))].map((l) => l.join(';')).join('\r\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' })); a.download = `${exportName}.csv`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  return (
    <>
      <div className="overflow-x-auto"><table className="w-full">
        <thead><tr>{onSelect && <th className="th w-8"><input type="checkbox" aria-label="Selecionar todos os filtrados" checked={all} onChange={() => onSelect(all ? new Set() : new Set(rows.map((r) => r.id)))} /></th>}
          {cols.map((c) => <th key={c.key} className={`th ${c.slim ? 'px-1.5! whitespace-normal! leading-tight align-bottom' : ''}`} aria-sort={sort?.key === c.key ? (sort.desc ? 'descending' : 'ascending') : undefined}><button type="button" className={`font-semibold inline-flex items-center gap-1 ${c.num ? 'w-full justify-end' : ''}`}
            onClick={() => setSort(sort?.key === c.key ? (sort.desc ? null : { key: c.key, desc: true }) : { key: c.key, desc: false })}>{c.label}{sort?.key === c.key && (sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}</button></th>)}</tr></thead>
        <tbody>{sorted.slice(at * PAGE, (at + 1) * PAGE).map((r) => (
          <tr key={r.id} className={`${onRow ? 'cursor-pointer hover:bg-canvas' : ''} ${selected?.has(r.id) ? 'bg-teal-50/60' : ''}`} onClick={() => onRow?.(r)}>
            {onSelect && <td className="td" onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label="Selecionar linha" checked={selected?.has(r.id) ?? false} onChange={() => { const s = new Set(selected); if (!s.delete(r.id)) s.add(r.id); onSelect(s); }} /></td>}
            {cols.map((c, i) => <td key={c.key} className={`td ${c.slim ? 'px-1.5! py-1.5!' : ''} ${c.num ? 'text-right whitespace-nowrap' : ''} ${c.className ?? ''}`}>{i === 0 && onRow ? <button type="button" className="font-semibold text-brand-dark text-left whitespace-nowrap">{c.render?.(r) ?? c.value(r)}</button> : c.render ? c.render(r) : typeof c.value(r) === 'number' ? (c.value(r) as number).toLocaleString('pt-BR') : c.value(r)}</td>)}
          </tr>))}
          {!rows.length && <tr><td colSpan={cols.length + 1} className="p-10 text-center text-muted">{empty}</td></tr>}</tbody>
      </table></div>
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 text-muted">
        <span>{footer ?? `${rows.length.toLocaleString('pt-BR')} ${rows.length === 1 ? 'registro' : 'registros'}`}</span>
        <div className="flex items-center gap-2">{last > 0 && <><Button disabled={!at} onClick={() => setPage(at - 1)}>Anterior</Button><span>{at + 1} de {last + 1}</span><Button disabled={at === last} onClick={() => setPage(at + 1)}>Próxima</Button></>}
          {exportName && rows.length > 0 && <Button onClick={download}><Download size={15} />Exportar</Button>}</div>
      </div>
    </>
  );
}
export const Progress = ({ value, total, color = 'bg-brand' }: { value: number; total: number; color?: string }) => {
  const p = total ? Math.floor((value / total) * 100) : 0;
  return <span className="flex items-center gap-2 min-w-28"><span className="h-1.5 grow rounded bg-slate-200 overflow-hidden" role="img" aria-label={`${p}%`}><span className={`block h-full ${color}`} style={{ width: `${p}%` }} /></span><span className="w-9 text-right">{p}%</span></span>;
};
