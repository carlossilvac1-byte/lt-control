import { useMemo, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { Trash2 } from 'lucide-react';
import { DataTable, type Col } from '../components/DataTable';
import { WithProject, kg, shortVolume, ton } from '../components/common';
import { Badge, Button, Drawer, Field, FormError, PageTitle, State, useFeedback } from '../components/ui';
import { useSave } from '../lib/api';
import { message } from '../lib/errors';
import { num, parseDecimal, plain, qty } from '../lib/format';
import { useLine, type Line } from '../lib/logistics';
import { rpc, useDetail, useEngineering, useVolumes, type Tower, type TowerType, type Volume } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { SHAPE_FIELDS, type Shape } from '../three/tower';
import { Board } from './board';
import { calcText } from './engineering';
import { TowerStatus } from './mountable';

export function Composition() {
  const { tab = '' } = useParams(); const [params] = useSearchParams();
  if (tab === 'lista' || tab === 'matrizes') return <Navigate to={`/projetos/${tab}`} replace />;
  return <><PageTitle title="Composição de Torres" text="O que cada torre precisa, o que já existe para ela e o que ainda falta." base="/composicao" tabs={[['', 'Status por torre'], ['quadro', 'Quadro da linha'], ['volumes', 'Volumes do projeto'], ['regras', 'Regras por tipo']]} />
    <WithProject>{(p) => tab === 'quadro' ? <Board key={p.id} p={p} /> : tab === 'volumes' ? <Volumes key={p.id} p={p} /> : tab === 'regras' ? <Rules key={p.id} p={p} /> : <TowerStatus key={`${p.id}${params.get('filtro') ?? ''}`} p={p} />}</WithProject></>;
}

const FILTERS: Record<string, [string, (t: Tower, r?: Line) => boolean]> = { aptas: ['Dá montagem', (t, r) => Boolean(r?.by.get(t.id)?.apt)], faltam: ['Não dá montagem', (t, r) => !r?.by.get(t.id)?.apt], pendencia: ['Sem cálculo', (t) => t.status !== 'calculated'], atencao: ['Com aviso da engenharia', (t) => t.issues > 0] };
export function useTowerFilter(rows: Tower[] | undefined, r?: Line) {
  const [params] = useSearchParams();
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [f, setF] = useState(params.get('filtro') ?? '');
  const types = useMemo(() => [...new Set((rows ?? []).map((t) => t.type))].sort(), [rows]);
  const list = useMemo(() => (rows ?? []).filter((t) => (!type || t.type === type) && (!f || !FILTERS[f] || FILTERS[f][1](t, r)) && plain(`${t.number} ${t.type}`).includes(plain(q.trim()))), [rows, r, type, f, q]);
  const bar = <><input className="input max-w-56" aria-label="Filtrar por torre" placeholder="Número da torre" value={q} onChange={(e) => setQ(e.target.value)} />
    <select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{types.map((t) => <option key={t}>{t}</option>)}</select>
    <select className="input max-w-60" aria-label="Situação" value={f} onChange={(e) => setF(e.target.value)}><option value="">Todas as situações</option>{Object.entries(FILTERS).map(([k, [l]]) => <option key={k} value={k}>{l}</option>)}</select></>;
  return { list, bar };
}

export function volumeCols(): Col<Volume>[] {
  return [{ key: 'label', label: 'Volume', value: (v) => shortVolume(v.label) }, { key: 'type', label: 'Tipo', value: (v) => v.type }, { key: 'group', label: 'Grupo', value: (v) => v.group }, { key: 'weight', label: 'Peso unitário', value: (v) => v.weight, num: true, render: (v) => kg(v.weight) },
    { key: 'needed', label: 'Necessário', value: (v) => v.needed, num: true }, { key: 'received', label: 'Recebido', value: (v) => v.received, num: true }, { key: 'missing', label: 'Falta', value: (v) => Math.max(0, v.needed - v.received), num: true, render: (v) => { const n = Math.max(0, v.needed - v.received); return n ? <strong className="text-amber-800">{num(n)}</strong> : '0'; } },
    { key: 'free', label: 'Livre', value: (v) => v.free, num: true }, { key: 'reserved', label: 'Reservado', value: (v) => v.reserved, num: true }, { key: 'transit', label: 'Em trânsito', value: (v) => v.shipped - v.delivered, num: true }, { key: 'site', label: 'No canteiro', value: (v) => v.delivered - v.consumed, num: true }, { key: 'consumed', label: 'Consumido', value: (v) => v.consumed, num: true }];
}
function Volumes({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useVolumes(p.id);
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [miss, setMiss] = useState(false);
  const [open, setOpen] = useState<Volume | null>(null);
  const cols = useMemo(volumeCols, []);
  const rows = (data ?? []).filter((v) => (!type || v.type === type) && (!miss || v.received < v.needed) && plain(v.label).includes(plain(q.trim())));
  return <div className="panel"><div className="bar"><input className="input max-w-72" aria-label="Filtrar volumes" placeholder="Extensão, perna, volume" value={q} onChange={(e) => setQ(e.target.value)} />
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
  const t = data?.types.find((x) => x.id === open); const rule = (x: TowerType): [string, 'amber' | 'green' | 'slate'] => (x.family === 'guyed' && x.mast_base == null ? ['Falta altura do mastro', 'amber'] : x.rules?.some((r) => !r.approved) ? ['Aguardando aprovação', 'amber'] : x.rules?.length ? ['Aprovadas', 'green'] : ['', 'slate']);
  return <><p className="text-muted mb-3">A regra liga cada medida da lista de construção aos volumes da matriz. O sistema sugere quando tipo e medida coincidem. O cálculo só usa regra aprovada.</p>
    <div className="panel"><State loading={isLoading} error={error} retry={refetch} empty={data && !data.types.length && 'Os tipos aparecem ao importar a lista de construção ou uma matriz.'}><DataTable rows={data?.types ?? []} exportName={`${p.code} regras por tipo`} cols={[{ key: 'c', label: 'Tipo', value: (x) => x.code, render: (x) => <strong>{x.code}</strong> }, { key: 'f', label: 'Família', value: (x) => FAMILY[x.family] }, { key: 'n', label: 'Torres', num: true, value: (x) => x.towers }, { key: 'k', label: 'Calculadas', num: true, value: (x) => x.calculated }, { key: 'm', label: 'Matriz', value: (x) => x.matrices?.find((q) => q.status === 'effective')?.revision ?? 'Falta', render: (x) => { const m = x.matrices?.find((q) => q.status === 'effective'); return m ? <Badge color="green">{m.revision}</Badge> : <Badge color="red">Falta</Badge>; } }, { key: 'r', label: 'Regras', value: (x) => rule(x)[0], render: (x) => { const [l, c] = rule(x); return l && <Badge color={c}>{l}</Badge>; } }]}
      actions={(x) => { const go = rule(x)[1] === 'amber'; return <Button variant={go ? 'primary' : 'secondary'} onClick={() => setOpen(x.id)}>{go ? 'Revisar regras' : 'Ver regras'}</Button>; }} /></State></div>
    {t && <TypeRules key={t.id} t={t} p={p} onClose={() => setOpen(null)} />}</>;
}
/** Larguras do tipo, tiradas do desenho da fábrica. Só mudam o desenho 3D, nunca o cálculo. */
function ShapeForm({ t, p, can }: { t: TowerType; p: Project; can: boolean }) {
  const saved = useLine(p.id).types.find((x) => x.type === t.code)?.shape ?? {}; const fields = SHAPE_FIELDS[t.family === 'guyed' ? 'guyed' : 'self_supporting']; const [f, setF] = useState<Partial<Record<keyof Shape, string>>>({}); const { notify } = useFeedback(); const value = (k: keyof Shape) => f[k] ?? (saved[k] == null ? '' : num(saved[k]!));
  const save = useSave(() => rpc('set_tower_shape', { p_type: t.id, p_shape: Object.fromEntries(fields.flatMap(([k]) => { const v = parseDecimal(value(k)); return v ? [[k, Number(v)]] : []; })) }), ['ops']);
  return <form className="mt-6 pt-4 border-t border-line" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => notify('Medidas do desenho salvas.') }); }}><h3 className="font-semibold">Medidas para o modelo 3D</h3><p className="text-muted mb-3">Copie do desenho da fábrica. Não entram no cálculo de material.</p><FormError error={save.error} /><div className="grid sm:grid-cols-3 gap-3 items-end">{fields.map(([k, l]) => <Field key={k} label={l}>{(id) => <input id={id} disabled={!can} inputMode="decimal" className="input" value={value(k)} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}</Field>)}</div>{can && <Button type="submit" className="mt-3" busy={save.isPending} disabled={fields.some(([k]) => parseDecimal(value(k)) === null)}>Salvar medidas</Button>}</form>;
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
    {t.family !== 'other' && <ShapeForm t={t} p={p} can={can} />}
    {can && t.configurations && <form className="mt-6 pt-4 border-t border-line" onSubmit={(e) => { e.preventDefault(); run('save_rule', { p_type: t.id, p_field: n.field, p_value: n.field === 'always' ? null : Number(parseDecimal(n.value)), p_configuration: n.configuration, p_multiplier: Number(n.multiplier) }, 'Regra salva.'); }}><h3 className="font-semibold mb-3">Criar ou alterar regra</h3><div className="grid sm:grid-cols-[1fr_90px_2fr_90px_auto] gap-3 items-end">
      <Field label="Campo">{(id) => <select id={id} className="input" value={n.field} onChange={(e) => setN({ ...n, field: e.target.value })}>{Object.entries(SOURCE).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
      <Field label="Medida">{(id) => <input id={id} className="input" disabled={n.field === 'always'} required={n.field !== 'always'} inputMode="decimal" value={n.value} onChange={(e) => setN({ ...n, value: e.target.value })} />}</Field>
      <Field label="Configuração">{(id) => <select id={id} required className="input" value={n.configuration} onChange={(e) => setN({ ...n, configuration: e.target.value })}><option value="">Selecione</option>{t.configurations!.map((c) => <option key={c.configuration}>{c.configuration}</option>)}</select>}</Field>
      <Field label="Quant.">{(id) => <input id={id} type="number" min={1} required className="input" value={n.multiplier} onChange={(e) => setN({ ...n, multiplier: e.target.value })} />}</Field><Button type="submit" busy={act.isPending} disabled={n.field !== 'always' && !parseDecimal(n.value)}>Salvar regra</Button></div></form>}
  </Drawer>;
}
