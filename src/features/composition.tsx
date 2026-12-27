import { useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { DataTable, Progress, type Col } from '../components/DataTable';
import { Tabs, WithProject, kg, shortVolume, ton } from '../components/common';
import { Badge, Button, Drawer, Field, FormError, PageTitle, State, useFeedback } from '../components/ui';
import { useSave } from '../lib/api';
import { message } from '../lib/errors';
import { num, parseDecimal, plain, qty } from '../lib/format';
import { mountable, usePotential } from '../lib/logistics';
import { rpc, useDetail, useEngineering, useTowers, useVolumes, type Tower, type TowerType, type Volume } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { calcText } from './engineering';
import { Mountable } from './mountable';
import { TowerSheet, geometry, logistic } from './tower';

export function Composition() {
  const { tab = '' } = useParams();
  return <><PageTitle title="Composição de Torres" /><Tabs base="/composicao" items={[['', 'Torres'], ['montaveis', 'Torres montáveis'], ['volumes', 'Volumes do projeto'], ['regras', 'Regras por tipo']]} />
    <WithProject>{(p) => tab === 'montaveis' ? <Mountable key={p.id} p={p} /> : tab === 'volumes' ? <Volumes key={p.id} p={p} /> : tab === 'regras' ? <Rules key={p.id} p={p} /> : <Towers key={p.id} p={p} />}</WithProject></>;
}

const FILTERS: Record<string, [string, (t: Tower) => boolean]> = { completas: ['Completas', (t) => t.needed > 0 && t.received >= t.needed], incompletas: ['Incompletas', (t) => t.status === 'calculated' && t.received < t.needed], pendencia: ['Com pendência de cálculo', (t) => t.status !== 'calculated'], atencao: ['Com aviso da engenharia', (t) => t.issues > 0] };
export function useTowerFilter(rows: Tower[] | undefined) {
  const [params] = useSearchParams();
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [f, setF] = useState(params.get('filtro') ?? '');
  const types = useMemo(() => [...new Set((rows ?? []).map((t) => t.type))].sort(), [rows]);
  const list = (rows ?? []).filter((t) => (!type || t.type === type) && (!f || !FILTERS[f] || FILTERS[f][1](t)) && plain(`${t.number} ${t.type}`).includes(plain(q.trim())));
  const bar = <><input className="input max-w-56" aria-label="Filtrar por torre" placeholder="Número da torre" value={q} onChange={(e) => setQ(e.target.value)} />
    <select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
    <select className="input max-w-60" aria-label="Situação do material" value={f} onChange={(e) => setF(e.target.value)}><option value="">Todas as situações</option>{Object.entries(FILTERS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></>;
  return { list, bar };
}
function Towers({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useTowers(p.id); const { data: potential } = usePotential(p.id); const can1 = useMemo(() => new Set(potential && data ? mountable(potential, new Map(data.map((t) => [t.id, t.type]))).ready : []), [potential, data]);
  const { list, bar } = useTowerFilter(data);
  const [open, setOpen] = useState<string | null>(null);
  const [sel, setSel] = useState(new Set<string>());
  const can = useCan(); const { notify } = useFeedback();
  const allocate = useSave((full: boolean) => rpc<{ volumes: number; towers: number }>('allocate_towers', { p_project: p.id, p_towers: list.filter((t) => sel.has(t.id)).map((t) => t.id), p_full: full }), ['ops']);
  const state = (t: Tower): ReturnType<typeof logistic> => (can1.has(t.id) ? ['Montável', 'green'] : logistic(t)); const cols: Col<Tower>[] = [
    { key: 'number', label: 'Torre', value: (t) => t.number }, { key: 'type', label: 'Tipo', value: (t) => t.type }, { key: 'height', label: 'Altura útil', value: (t) => t.height, num: true, render: (t) => t.height && `${num(t.height)} m` },
    { key: 'geo', label: 'Extensão e apoio', value: geometry }, { key: 'state', label: 'Material', value: (t) => state(t)[0], render: (t) => { const [l, c] = state(t); return <Badge color={c}>{l}</Badge>; } },
    { key: 'received', label: 'Volumes', value: (t) => t.received, num: true, render: (t) => (t.status === 'calculated' ? `${t.received} de ${t.needed}` : '') }, { key: 'pct', label: 'Composição', value: (t) => (t.needed ? Math.floor((t.received / t.needed) * 100) : null), render: (t) => (t.needed ? <Progress value={t.received} total={t.needed} /> : <span className="text-muted">{t.reasons?.[0]}</span>), className: 'max-w-72' },
    { key: 'weight', label: 'Peso previsto', value: (t) => t.weight, num: true, render: (t) => kg(t.weight) }];
  const tower = data?.find((t) => t.id === open);
  const run = (full: boolean) => allocate.mutate(full, { onSuccess: (r) => { notify(r.volumes ? `${qty(r.volumes, 'volume reservado', 'volumes reservados')} para ${qty(r.towers, 'torre', 'torres')}.` : full ? 'Nenhuma das torres fecha o kit com o estoque livre.' : 'Não há volume livre para estas torres.'); setSel(new Set()); }, onError: (e) => notify(message(e), true) });
  return (
    <div className="panel"><div className="flex flex-wrap gap-3 p-3 border-b border-line items-center">{bar}
      {sel.size > 0 && can('stock.reserve', p.id) && <div className="ml-auto flex gap-2"><Button busy={allocate.isPending} onClick={() => run(false)}>Reservar o que houver</Button><Button variant="primary" busy={allocate.isPending} onClick={() => run(true)}>Reservar só kits completos ({num(sel.size)})</Button></div>}</div>
      <State loading={isLoading} error={error} retry={refetch} empty={data && !data.length && 'Importe a lista de construção em Projetos e Engenharia para ver as torres.'}>
        <DataTable rows={list} cols={cols} onRow={(t) => setOpen(t.id)} selected={can('stock.reserve', p.id) ? sel : undefined} onSelect={can('stock.reserve', p.id) ? setSel : undefined} exportName={`${p.code} composicao por torre`} footer={`${qty(list.length, 'torre', 'torres')} · ${ton(list.reduce((a, t) => a + (t.weight ?? 0), 0))} previstas · ${ton(list.reduce((a, t) => a + t.wr, 0))} recebidas`} /></State>
      {tower && <TowerSheet tower={tower} p={p} onClose={() => setOpen(null)} />}</div>
  );
}

export function volumeCols(): Col<Volume>[] {
  return [{ key: 'label', label: 'Volume', value: (v) => shortVolume(v.label) }, { key: 'type', label: 'Tipo', value: (v) => v.type }, { key: 'group', label: 'Grupo', value: (v) => v.group }, { key: 'weight', label: 'Peso unitário', value: (v) => v.weight, num: true, render: (v) => kg(v.weight) },
    { key: 'needed', label: 'Necessário', value: (v) => v.needed, num: true }, { key: 'received', label: 'Recebido', value: (v) => v.received, num: true }, { key: 'missing', label: 'Falta', value: (v) => Math.max(0, v.needed - v.received), num: true, render: (v) => { const n = Math.max(0, v.needed - v.received); return n ? <strong className="text-amber-800">{num(n)}</strong> : '0'; } },
    { key: 'free', label: 'Livre', value: (v) => v.free, num: true }, { key: 'reserved', label: 'Reservado', value: (v) => v.reserved, num: true }, { key: 'shipped', label: 'Expedido', value: (v) => v.shipped, num: true }];
}
function Volumes({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useVolumes(p.id);
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [miss, setMiss] = useState(false);
  const [open, setOpen] = useState<Volume | null>(null);
  const cols = useMemo(volumeCols, []);
  const rows = (data ?? []).filter((v) => (!type || v.type === type) && (!miss || v.received < v.needed) && plain(v.label).includes(plain(q.trim())));
  return <div className="panel"><div className="flex flex-wrap gap-3 p-3 border-b border-line items-center"><input className="input max-w-72" aria-label="Filtrar volumes" placeholder="Extensão, perna, volume" value={q} onChange={(e) => setQ(e.target.value)} />
    <select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set((data ?? []).map((v) => v.type))].map((t) => <option key={t}>{t}</option>)}</select><label className="flex gap-2"><input type="checkbox" checked={miss} onChange={(e) => setMiss(e.target.checked)} />Só o que falta receber</label></div>
    <State loading={isLoading} error={error} retry={refetch} empty={data && !data.length && 'Aprove ao menos uma matriz de embalagem para ver os volumes.'}><DataTable rows={rows} cols={cols} onRow={setOpen} exportName={`${p.code} volumes`} footer={`${num(rows.reduce((a, v) => a + v.needed, 0))} necessários · ${num(rows.reduce((a, v) => a + v.received, 0))} recebidos · ${ton(rows.reduce((a, v) => a + Math.max(0, v.needed - v.received) * v.weight, 0))} a receber`} /></State>
    {open && <VolumeItems v={open} onClose={() => setOpen(null)} />}</div>;
}
export function VolumeItems({ v, onClose }: { v: Pick<Volume, 'id' | 'label'>; onClose: () => void }) {
  const { data, isLoading, error } = useDetail<{ code: string; description: string; length: number | null; quantity: number; weight: number }[]>('volume_items', { p_volume: v.id });
  return <Drawer title={shortVolume(v.label)} width="620px" onClose={onClose}><State loading={isLoading} error={error}><table className="w-full"><thead><tr>{['Peça', 'Descrição', 'Comprimento', 'Quantidade', 'Peso'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{data?.map((i, n) => <tr key={n}><td className="td font-semibold">{i.code}</td><td className="td">{i.description}</td><td className="td whitespace-nowrap">{i.length && `${num(i.length)} mm`}</td><td className="td">{num(i.quantity)}</td><td className="td whitespace-nowrap">{kg(i.weight)}</td></tr>)}</tbody></table></State></Drawer>;
}

// ------------------------------------------------------------ regras
const FAMILY: Record<string, string> = { self_supporting: 'Autoportante', guyed: 'Estaiada', other: 'Outra' };
const SOURCE: Record<string, string> = { always: 'Toda torre', extension_m: 'Extensão', leg_a_m: 'Perna A', leg_b_m: 'Perna B', leg_c_m: 'Perna C', leg_d_m: 'Perna D', mast_e_m: 'Mastro E', mast_f_m: 'Mastro F' };
function Rules({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useEngineering(p.id);
  const [open, setOpen] = useState<string | null>(null);
  const t = data?.types.find((x) => x.id === open);
  return <><p className="text-muted mb-3">A regra liga cada medida da lista de construção aos volumes da matriz. O sistema sugere quando tipo e medida coincidem. O cálculo só usa regra aprovada.</p>
    <div className="panel"><State loading={isLoading} error={error} retry={refetch} empty={data && !data.types.length && 'Os tipos aparecem ao importar a lista de construção ou uma matriz.'}><div className="overflow-x-auto"><table className="w-full"><thead><tr>{['Tipo', 'Família', 'Torres', 'Calculadas', 'Matriz', 'Regras', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{data?.types.map((x) => {
      const wait = x.rules?.filter((r) => !r.approved).length ?? 0, mx = x.matrices?.find((q) => q.status === 'effective');
      const mast = x.family === 'guyed' && x.mast_base == null;
      return <tr key={x.id}><td className="td font-semibold">{x.code}</td><td className="td">{FAMILY[x.family]}</td><td className="td">{num(x.towers)}</td><td className="td">{num(x.calculated)}</td><td className="td">{mx ? <Badge color="green">{mx.revision}</Badge> : <Badge color="red">Falta</Badge>}</td><td className="td">{mast ? <Badge color="amber">Falta altura do mastro</Badge> : wait ? <Badge color="amber">Aguardando aprovação</Badge> : x.rules?.length ? <Badge color="green">Aprovadas</Badge> : ''}</td><td className="td text-right"><Button variant={wait || mast ? 'primary' : 'secondary'} onClick={() => setOpen(x.id)}>{wait || mast ? 'Revisar regras' : 'Ver regras'}</Button></td></tr>; })}</tbody></table></div></State></div>
    {t && <TypeRules key={t.id} t={t} p={p} onClose={() => setOpen(null)} />}</>;
}
function TypeRules({ t, p, onClose }: { t: TowerType; p: Project; onClose: () => void }) {
  const can = useCan()('engineering.approve', p.id);
  const { notify, confirm } = useFeedback();
  const [family, setFamily] = useState(t.family); const [mast, setMast] = useState(t.mast_base == null ? '' : String(t.mast_base).replace('.', ','));
  const [n, setN] = useState({ field: 'always', value: '', configuration: '', multiplier: '1' });
  const act = useSave(([fn, args]: [string, object]) => rpc<Record<string, number>>(fn, args), ['ops']);
  const run = (fn: string, args: object, ok: string) => act.mutate([fn, args], { onSuccess: (r) => notify(`${ok} ${calcText(r)}`), onError: (e) => notify(message(e), true) });
  const groups = Object.entries((t.rules ?? []).reduce<Record<string, NonNullable<TowerType['rules']>>>((a, r) => { const f = r.field.startsWith('leg') ? 'Cada perna' : SOURCE[r.field]; const k = `${f}|${r.value ?? ''}|${r.configuration}|${r.multiplier}`; (a[k] ??= []).push(r); return a; }, {}))
    .sort((a, b) => a[1][0].field.localeCompare(b[1][0].field) || (a[1][0].value ?? 0) - (b[1][0].value ?? 0));
  const wait = t.rules?.filter((r) => !r.approved).length ?? 0;
  return <Drawer title={`Regras do tipo ${t.code}`} width="720px" onClose={onClose} footer={can && wait > 0 && <Button variant="primary" busy={act.isPending} onClick={() => run('approve_rules', { p_type: t.id }, 'Regras aprovadas.')}>Aprovar {qty(wait, 'regra', 'regras')}</Button>}>
    <FormError error={act.error} />
    <div className="flex flex-wrap items-end gap-3 mb-5"><Field label="Família">{(id) => <select id={id} disabled={!can} className="input w-44" value={family} onChange={(e) => setFamily(e.target.value as TowerType['family'])}>{Object.entries(FAMILY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      {family === 'guyed' && <Field label="Altura do mastro sem extensão (m)">{(id) => <input id={id} disabled={!can} inputMode="decimal" className="input w-52" value={mast} onChange={(e) => setMast(e.target.value)} />}</Field>}
      {can && <Button busy={act.isPending} disabled={parseDecimal(mast) === null} onClick={() => run('set_tower_type', { p_type: t.id, p_family: family, p_mast_base: family === 'guyed' && mast ? Number(parseDecimal(mast)) : null }, 'Parâmetros salvos.')}>Salvar parâmetros</Button>}</div>
    {!t.configurations ? <p className="text-muted">Aprove a matriz de embalagem do tipo {t.code} para o sistema sugerir as regras.</p> : <table className="w-full"><thead><tr>{['Quando a torre tem', 'Entra a configuração', 'Quantidade', 'Situação', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{groups.map(([k, rs]) => { const [f, v, c, q] = k.split('|'); return <tr key={k}><td className="td">{f}{v && ` de ${num(Number(v))} m`}</td><td className="td">{c}</td><td className="td">{q}</td><td className="td"><Badge color={rs.every((r) => r.approved) ? 'green' : 'amber'}>{rs.every((r) => r.approved) ? 'Aprovada' : 'Sugerida'}</Badge></td>
      <td className="td text-right">{can && rs.length === 1 && <Button variant="ghost" aria-label={`Excluir regra ${f} ${c}`} onClick={async () => { if (await confirm('Excluir esta regra?', 'As torres que dependem dela ficam com pendência até haver outra regra.', 'Excluir')) run('delete_rule', { p_rule: rs[0].id }, 'Regra excluída.'); }}><Trash2 size={15} /></Button>}</td></tr>; })}{!groups.length && <tr><td colSpan={5} className="td text-muted">Nenhuma regra. {t.family === 'guyed' && t.mast_base == null && 'Informe a altura do mastro sem extensão.'}</td></tr>}</tbody></table>}
    {can && t.configurations && <form className="mt-6 pt-4 border-t border-line" onSubmit={(e) => { e.preventDefault(); run('save_rule', { p_type: t.id, p_field: n.field, p_value: n.field === 'always' ? null : Number(parseDecimal(n.value)), p_configuration: n.configuration, p_multiplier: Number(n.multiplier) }, 'Regra salva.'); }}><h3 className="font-semibold mb-3">Criar ou alterar regra</h3><div className="grid sm:grid-cols-[1fr_90px_2fr_90px_auto] gap-3 items-end">
      <Field label="Campo">{(id) => <select id={id} className="input" value={n.field} onChange={(e) => setN({ ...n, field: e.target.value })}>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      <Field label="Medida">{(id) => <input id={id} className="input" disabled={n.field === 'always'} required={n.field !== 'always'} inputMode="decimal" value={n.value} onChange={(e) => setN({ ...n, value: e.target.value })} />}</Field>
      <Field label="Configuração">{(id) => <select id={id} required className="input" value={n.configuration} onChange={(e) => setN({ ...n, configuration: e.target.value })}><option value="">Selecione</option>{t.configurations!.map((c) => <option key={c.configuration}>{c.configuration}</option>)}</select>}</Field>
      <Field label="Quant.">{(id) => <input id={id} type="number" min={1} required className="input" value={n.multiplier} onChange={(e) => setN({ ...n, multiplier: e.target.value })} />}</Field><Button type="submit" busy={act.isPending} disabled={n.field !== 'always' && !parseDecimal(n.value)}>Salvar regra</Button></div></form>}
  </Drawer>;
}
