import { useMemo, useState } from 'react';
import { DataTable, Progress, type Col } from '../components/DataTable';
import { kg, shortVolume, ton } from '../components/common';
import { Badge, Button, Drawer, State } from '../components/ui';
import { num, qty } from '../lib/format';
import { kitKey, kitLabel, lackText, useCross, type Cross, type Kit } from '../lib/logistics';
import { useTowers, useVolumes, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';
import { useTowerFilter } from './composition';
import { Prepare } from './prepare';
import { TowerSheet } from './tower';

/** "Dá montagem", "Não dá" com o motivo, ou o que impede o cálculo. */
export const verdict = (t: Tower, r: Cross | undefined): ['ok' | 'no' | 'none', string] => { const f = r?.fits.get(t.id); return !f ? ['none', t.reasons?.[0] ?? 'Sem cálculo'] : f.lack.length ? ['no', lackText(f)] : ['ok', 'Dá montagem']; };
const CELL = { ok: 'bg-brand-dark border-brand-dark text-white', no: 'bg-slate-200 border-slate-300 text-ink', none: 'bg-white border-dashed border-slate-400 text-muted' };

/** Mapa da linha: todas as torres em ordem, com o resumo Necessário x Aptas x Falta por tipo. */
export function AssemblyMap({ p }: { p: Project }) {
  const T = useTowers(p.id), X = useCross(p.id); const [type, setType] = useState(''); const [open, setOpen] = useState<string | null>(null); const [gap, setGap] = useState<string | null>(null);
  const towers = T.data ?? [], r = X.data; const ready = (list: Tower[]) => list.filter((t) => r?.ready.has(t.id)).length;
  const rows = [...new Set(towers.map((t) => t.type))].map((t) => { const list = towers.filter((x) => x.type === t); return { type: t, all: list.length, ok: ready(list) }; }).sort((a, b) => b.all - a.all); const total = ready(towers); const cur = towers.find((t) => t.id === open);
  const none = towers.filter((t) => !r?.fits.has(t.id)).length; const pick = (t: string) => setType(type === t ? '' : t);
  return <State loading={T.isLoading || X.isLoading} error={T.error ?? X.error} retry={X.refetch} empty={T.data && !T.data.length && 'Importe a lista de construção para ver as torres.'}><Prepare p={p} /><div className="grid xl:grid-cols-[430px_1fr] gap-4 items-start">
    <section className="panel" aria-label="Resumo por tipo"><div className="px-4 pt-3 pb-4 border-b border-line"><p className="text-muted">Torres aptas à montagem</p><p className="mb-2"><span className="text-3xl font-semibold">{num(total)}</span><span className="text-lg text-muted"> de {num(towers.length)}</span></p><Progress value={total} total={towers.length} /></div>
      <table className="w-full"><thead><tr>{['Tipo', 'Necessário', 'Aptas', 'Falta', 'Avanço'].map((h, i) => <th key={h} className={`th ${i && i < 4 ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{rows.map((x) => <tr key={x.type} className={`cursor-pointer hover:bg-canvas ${type === x.type ? 'bg-teal-50' : ''}`} onClick={() => pick(x.type)}><td className="td"><button type="button" aria-pressed={type === x.type} className="font-semibold text-brand-dark">{x.type}</button></td><td className="td text-right">{num(x.all)}</td><td className="td text-right font-semibold">{num(x.ok)}</td><td className={`td text-right ${x.all > x.ok ? 'text-amber-800 font-semibold' : ''}`}>{num(x.all - x.ok)}</td><td className="td"><Progress value={x.ok} total={x.all} /></td></tr>)}</tbody>
        <tfoot><tr className="font-semibold"><td className="td">Total</td><td className="td text-right">{num(towers.length)}</td><td className="td text-right">{num(total)}</td><td className="td text-right">{num(towers.length - total)}</td><td className="td"><Progress value={total} total={towers.length} /></td></tr></tfoot></table></section>
    <section className="panel" aria-label="Mapa da linha"><div className="flex flex-wrap items-center gap-x-5 gap-y-2 px-3 py-2 border-b border-line min-h-13"><h2 className="font-semibold">{type ? `Torres ${type}` : 'Todas as torres, na ordem da linha'}</h2>{(r?.gaps.get(type)?.length ?? 0) > 0 && <Button onClick={() => setGap(type)}>O que falta para {type}</Button>}{type && <Button variant="ghost" onClick={() => setType('')}>Ver todas</Button>}
      <ul className="ml-auto flex flex-wrap gap-4">{([['ok', 'Dá montagem', total], ['no', 'Não dá', towers.length - total - none], ['none', 'Sem cálculo', none]] as const).filter(([, , n]) => n > 0).map(([k, l, n]) => <li key={k} className="flex items-center gap-1.5"><span className={`size-3.5 rounded-sm border ${CELL[k]}`} />{l} <span className="text-muted">{num(n)}</span></li>)}</ul></div>
      <div className="p-3 grid gap-1 grid-cols-[repeat(auto-fill,minmax(50px,1fr))]">{towers.filter((t) => !type || t.type === type).map((t) => { const [k, text] = verdict(t, r); return <button key={t.id} type="button" onClick={() => setOpen(t.id)} title={`${t.number} · ${t.type} · ${text}`} aria-label={`Torre ${t.number}, ${t.type}, ${text}`} className={`h-7 rounded-sm border text-[13px] tabular-nums hover:ring-2 hover:ring-brand ${CELL[k]}`}>{t.number}</button>; })}</div></section></div>
    {gap && r && <Gaps p={p} type={gap} r={r} onClose={() => setGap(null)} />}{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</State>;
}
function Gaps({ p, type, r, onClose }: { p: Project; type: string; r: Cross; onClose: () => void }) {
  const { data: volumes = [] } = useVolumes(p.id); const by = new Map(volumes.map((v) => [v.id, v])); const list = r.gaps.get(type) ?? [];
  return <Drawer title={`O que falta para completar ${type}`} width="620px" onClose={onClose}><table className="w-full"><thead><tr>{['Volume', 'Falta', 'Torres que usam', 'Peso'].map((h, i) => <th key={h} className={`th ${i ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{list.map((g) => <tr key={g.volume}><td className="td">{g.volume === 'PINO' ? 'Pino' : shortVolume(by.get(g.volume)?.label ?? '')}</td><td className="td text-right font-semibold text-amber-800">{num(g.missing)}</td><td className="td text-right">{num(g.towers)}</td><td className="td text-right whitespace-nowrap">{by.has(g.volume) && kg(Math.round(g.missing * by.get(g.volume)!.weight))}</td></tr>)}</tbody></table><p className="mt-3 text-muted">Para completar todas as torres, sem contar o que já está nas aptas. {ton(list.reduce((a, g) => a + g.missing * (by.get(g.volume)?.weight ?? 0), 0))} a receber em volumes.</p></Drawer>;
}

/** Tabela torre a torre no formato do mapa de composição: o que cada uma pede, por medida, e se dá montagem. */
export function TowerStatus({ p }: { p: Project }) {
  const T = useTowers(p.id), X = useCross(p.id), r = X.data; const { list, bar } = useTowerFilter(T.data, r); const [open, setOpen] = useState<string | null>(null); const item = useMemo(() => new Map(T.data?.map((t, i) => [t.id, i + 1])), [T.data]);
  const cols = useMemo<Col<Tower>[]>(() => {
    const used = new Map<string, Kit>(); const rank = ['base', 'pin', 'extension', 'mast', 'leg', 'other']; list.forEach((t) => r?.fits.get(t.id)?.kits.forEach((k) => used.set(kitKey(k[0], k[1]), k))); const n = (key: string, label: string, value: Col<Tower>['value'], render?: Col<Tower>['render']): Col<Tower> => ({ key, label, value, render, num: true, slim: true });
    const guyed = list.some((t) => t.family === 'guyed'), self = list.some((t) => t.family !== 'guyed');
    return [n('item', 'Item', (t) => item.get(t.id)), { key: 'number', label: 'Torre', value: (t) => t.number, slim: true, render: (t) => <button type="button" className="font-semibold text-brand-dark">{t.number}</button> }, { key: 'type', label: 'Tipo', value: (t) => t.type, slim: true },
      { key: 'ok', label: 'Montagem?', value: (t) => { const [k, x] = verdict(t, r); return k === 'no' ? `Não dá | ${x}` : x; }, slim: true, className: 'min-w-40', render: (t) => { const [k, x] = verdict(t, r); return k === 'ok' ? <Badge color="green">Dá montagem</Badge> : k === 'no' ? <span className="text-red-700 font-semibold">{x}</span> : <span className="text-muted">{x}</span>; } },
      n('height', 'Altura', (t) => t.height), ...(self ? [n('ext', 'Ext.', (t) => t.ext), ...['A', 'B', 'C', 'D'].map((l, i) => n(`leg${l}`, l, (t) => t.legs?.[i]))] : []), ...(guyed ? ['E', 'F'].map((l, i) => n(`mast${l}`, `Mastro ${l}`, (t) => t.masts?.[i])) : []),
      ...[...used.values()].sort((a, b) => rank.indexOf(a[0]) - rank.indexOf(b[0]) || (a[1] ?? 0) - (b[1] ?? 0)).map(([stage, measure]) => { const key = kitKey(stage, measure); const q = (t: Tower) => r?.fits.get(t.id)?.kits.find((k) => kitKey(k[0], k[1]) === key)?.[2]; return n(key, kitLabel(stage, measure), q, (t) => { const v = q(t); return v ? <span className={`inline-block min-w-7 px-1 rounded text-center font-semibold ${r?.fits.get(t.id)?.lack.some((l) => l.key === key) ? 'bg-red-100 text-red-800' : 'bg-teal-50 text-brand-dark'}`}>{num(v)}</span> : ''; }); })];
  }, [list, r, item]);
  const cur = T.data?.find((t) => t.id === open); const ok = list.filter((t) => r?.ready.has(t.id)).length;
  return <><Prepare p={p} /><div className="panel"><div className="flex flex-wrap gap-3 p-3 border-b border-line items-center">{bar}<span className="ml-auto flex gap-4 text-muted"><span><span className="inline-block size-3 rounded-sm bg-teal-50 border border-teal-200 mr-1.5" />necessário</span><span><span className="inline-block size-3 rounded-sm bg-red-100 border border-red-200 mr-1.5" />falta no estoque</span></span></div>
    <State loading={T.isLoading || X.isLoading} error={T.error ?? X.error} retry={X.refetch} empty={T.data && !T.data.length && 'Importe a lista de construção em Projetos e Engenharia para ver as torres.'}><DataTable rows={list} cols={cols} onRow={(t) => setOpen(t.id)} exportName={`${p.code} status por torre`} footer={`${qty(list.length, 'torre', 'torres')} · ${num(ok)} dão montagem · ${num(list.length - ok)} não dão · ${ton(list.reduce((a, t) => a + (t.weight ?? 0), 0))} previstas`} /></State></div>{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</>;
}
