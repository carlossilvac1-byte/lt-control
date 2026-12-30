import { useState } from 'react';
import { Progress } from '../components/DataTable';
import { State } from '../components/ui';
import { num } from '../lib/format';
import { SITUATION, SITUATIONS, isLacking, lackText, useLine, type Situation } from '../lib/logistics';
import { useTowers, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';
import { useTrecho } from '../lib/trecho';
import { TowerSheet } from './tower';
import { NoList } from './trechos';

/** Todas as torres na ordem da linha, como o mapa visual da planilha, com o resumo por tipo. */
export function Board({ p }: { p: Project }) {
  const lot = useTrecho(p); const T = useTowers(p.id), L = useLine(p.id); const [type, setType] = useState(''); const [open, setOpen] = useState<string | null>(null); const all = T.data ?? [], towers = all.filter((t) => (!type || t.type === type) && (!lot || t.lot === lot)), now = L.data?.by; const sit = (t: Tower): Situation => now?.get(t.id)?.s ?? 'none', cur = all.find((t) => t.id === open);
  const text = (t: Tower) => { const x = now?.get(t.id), s = sit(t); return `${SITUATION[s].label}${isLacking(s) && lackText(x) ? `: ${lackText(x)}` : ''}`; }; const onPick = setOpen;
  const types = [...new Set(towers.map((t) => t.type))].map((type) => { const l = towers.filter((t) => t.type === type); const n = (s: Situation) => l.filter((t) => sit(t) === s).length; return { type, all: l.length, ok: n('apt') + n('shipped') }; }).sort((a, b) => b.all - a.all); const sum = types.reduce((a, t) => a + t.ok, 0);
  const cls: Record<Situation, string> = { apt: 'bg-green-700 border-green-700 text-white', partial: 'bg-amber-100 border-amber-400 text-amber-950', pending: 'bg-red-100 border-red-300 text-red-900', shipped: 'bg-sky-600 border-sky-600 text-white', none: 'bg-slate-100 border-slate-300 text-slate-700' };
  if (lot && all.length && !all.some((t) => t.lot === lot)) return <NoList p={p} lot={lot} />;
  return <State loading={T.isLoading || L.isLoading} error={T.error ?? L.error} retry={() => { T.refetch(); L.refetch(); }} empty={T.data && !all.length && 'Importe a lista de construção para ver o quadro.'}>
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mb-3"><select className="input w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set(all.map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select>{SITUATIONS.map((s) => <span key={s} className="inline-flex items-center gap-1.5"><span className="size-3 rounded-full" style={{ background: SITUATION[s].hex }} />{SITUATION[s].plural} <strong>{num(towers.filter((t) => sit(t) === s).length)}</strong></span>)}</div>
    <div className="grid gap-1 grid-cols-[repeat(auto-fill,minmax(50px,1fr))]">{towers.map((t) => { const s = sit(t); return <button key={t.id} type="button" onClick={() => onPick(t.id)} title={`${t.number} · ${t.type} · ${text(t)}`} aria-label={`Torre ${t.number}, ${t.type}, ${text(t)}`} aria-pressed={open === t.id} className={`h-7 rounded-sm border text-[13px] tabular-nums hover:ring-2 hover:ring-brand ${cls[s]} ${open === t.id ? 'ring-2 ring-navy' : ''}`}>{t.short}</button>; })}</div>
    <div className="panel mt-4 max-w-2xl"><table className="w-full" aria-label="Resumo por tipo"><thead><tr>{['Tipo', 'Necessário', 'Aptas', 'Falta', 'Avanço'].map((h, i) => <th key={h} className={`th ${i && i < 4 ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{[...types, { type: 'Total', all: towers.length, ok: sum }].map((x) => <tr key={x.type} className={x.type === 'Total' ? 'font-semibold' : ''}><td className="td">{x.type}</td><td className="td text-right">{num(x.all)}</td><td className="td text-right">{num(x.ok)}</td><td className="td text-right">{num(x.all - x.ok)}</td><td className="td"><Progress value={x.ok} total={x.all} /></td></tr>)}</tbody></table></div>{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</State>;
}
