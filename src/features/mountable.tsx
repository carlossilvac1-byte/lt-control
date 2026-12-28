import { useMemo, useState } from 'react';
import { DataTable, type Col } from '../components/DataTable';
import { ton } from '../components/common';
import { Badge, Facts, State } from '../components/ui';
import { num, qty } from '../lib/format';
import { SITUATION, kitKey, kitLabel, lackText, useLine, type Kit, type Lack, type Line } from '../lib/logistics';
import { useTowers, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';
import { useTowerFilter } from './composition';
import { Prepare } from './prepare';
import { TowerSheet } from './tower';

/** "Dá montagem", "Não dá" com o motivo, ou o que impede o cálculo. Torre em montagem ou concluída mostra a própria situação. */
export const verdict = (t: Tower, r: Line | undefined): ['ok' | 'no' | 'none', string] => { const f = r?.by.get(t.id); return !f || !f.need ? ['none', t.reasons?.[0] ?? 'Sem cálculo'] : f.s === 'assembly' || f.s === 'done' ? ['ok', SITUATION[f.s].label] : f.apt ? ['ok', 'Dá montagem'] : ['no', lackText(f)]; };

const tone = (l: Lack | undefined) => (!l ? 'ok' : l[3] ? 'lack' : 'taken'); const TONE = { ok: 'bg-teal-50 text-brand-dark', lack: 'bg-red-100 text-red-800', taken: 'bg-amber-100 text-amber-900' };
/** Tabela torre a torre no formato do mapa de composição: o que cada uma pede, por medida, e se dá montagem. */
export function TowerStatus({ p }: { p: Project }) {
  const T = useTowers(p.id), X = useLine(p.id), r = X.data; const { list, bar } = useTowerFilter(T.data, r); const [open, setOpen] = useState<string | null>(null); const item = useMemo(() => new Map(T.data?.map((t, i) => [t.id, i + 1])), [T.data]);
  const cols = useMemo<Col<Tower>[]>(() => {
    const used = new Map<string, Kit>(); const rank = ['base', 'pin', 'extension', 'mast', 'leg', 'other']; list.forEach((t) => r?.by.get(t.id)?.kits.forEach((k) => used.set(kitKey(k[0], k[1]), k))); const n = (key: string, label: string, value: Col<Tower>['value'], render?: Col<Tower>['render']): Col<Tower> => ({ key, label, value, render, num: true, slim: true });
    const guyed = list.some((t) => t.family === 'guyed'), self = list.some((t) => t.family !== 'guyed');
    return [n('item', 'Item', (t) => item.get(t.id)), { key: 'number', label: 'Torre', value: (t) => t.number, slim: true, render: (t) => <button type="button" className="font-semibold text-brand-dark">{t.number}</button> }, { key: 'type', label: 'Tipo', value: (t) => t.type, slim: true },
      { key: 'ok', label: 'Montagem?', value: (t) => { const [k, x] = verdict(t, r); return k === 'no' ? `Não dá | ${x}` : x; }, slim: true, className: 'min-w-40', render: (t) => { const [k, x] = verdict(t, r); return k === 'ok' ? <Badge color={x === 'Dá montagem' ? 'green' : 'blue'}>{x}</Badge> : k === 'no' ? <span className="text-red-700 font-semibold">{x}</span> : <span className="text-muted">{x}</span>; } },
      n('height', 'Altura', (t) => t.height), ...(self ? [n('ext', 'Ext.', (t) => t.ext), ...['A', 'B', 'C', 'D'].map((l, i) => n(`leg${l}`, l, (t) => t.legs?.[i]))] : []), ...(guyed ? ['E', 'F'].map((l, i) => n(`mast${l}`, `Mastro ${l}`, (t) => t.masts?.[i])) : []),
      ...[...used.values()].sort((a, b) => rank.indexOf(a[0]) - rank.indexOf(b[0]) || (a[1] ?? 0) - (b[1] ?? 0)).map(([stage, measure]) => { const key = kitKey(stage, measure); const q = (t: Tower) => r?.by.get(t.id)?.kits.find((k) => kitKey(k[0], k[1]) === key)?.[2]; return n(key, kitLabel(stage, measure), q, (t) => { const v = q(t); return v ? <span className={`inline-block min-w-7 px-1 rounded text-center font-semibold ${TONE[tone(r?.by.get(t.id)?.lack.find((l) => kitKey(l[0], l[1]) === key))]}`}>{num(v)}</span> : ''; }); })];
  }, [list, r, item]);
  const cur = T.data?.find((t) => t.id === open); const ok = list.filter((t) => r?.by.get(t.id)?.apt).length;
  const every = T.data ?? [], count = (s: string) => every.filter((t) => r?.by.get(t.id)?.s === s).length, out = every.filter((t) => !r?.by.get(t.id)?.need).length;
  return <>{every.length > 0 && <Facts items={[['Torres do projeto', num(every.length)], ['Aptas para montagem', num(count('apt') + count('shipped')), undefined, 'good'], ['Material parcial', num(count('partial')), undefined, count('partial') ? 'warn' : undefined], ['Pendentes de material', num(count('pending')), undefined, count('pending') ? 'bad' : undefined], ['Em montagem ou montadas', num(count('assembly') + count('done'))], ['Fora da conta', num(out), out ? 'sem composição calculada' : undefined, out ? 'warn' : undefined]]} />}<Prepare p={p} /><div className="panel"><div className="bar">{bar}<span className="ml-auto flex gap-4 text-muted"><span><span className="inline-block size-3 rounded-sm bg-teal-50 border border-teal-200 mr-1.5" />necessário</span><span><span className="inline-block size-3 rounded-sm bg-red-100 border border-red-200 mr-1.5" />falta no estoque</span><span><span className="inline-block size-3 rounded-sm bg-amber-100 border border-amber-300 mr-1.5" />destinado a outra torre</span></span></div>
    <State loading={T.isLoading || X.isLoading} error={T.error ?? X.error} retry={X.refetch} empty={T.data && !T.data.length && 'Importe a lista de construção em Administração para ver as torres.'}><DataTable rows={list} cols={cols} onRow={(t) => setOpen(t.id)} exportName={`${p.code} status por torre`} footer={`${qty(list.length, 'torre', 'torres')} · ${num(ok)} dão montagem · ${num(list.length - ok)} não dão · ${ton(list.reduce((a, t) => a + (t.weight ?? 0), 0))} previstas`} /></State></div>{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</>;
}
