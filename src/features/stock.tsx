import { useDeferredValue, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Camera, Plus } from 'lucide-react';
import { DataTable, type Col } from '../components/DataTable';
import { STATE, Tabs, WithProject, kg, shortVolume } from '../components/common';
import { Badge, Button, Drawer, Field, FormError, Modal, PageTitle, State, useFeedback } from '../components/ui';
import { useOptions, useSave } from '../lib/api';
import { date, dateTime, num, qty as count } from '../lib/format';
import { rpc, useDetail, useLabels, useLocations, useTowers, useVolumes, type Label, type Location } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { volumeCols } from './composition';
import { Scanner } from './receiving';

export function Stock() {
  const { tab = '' } = useParams();
  return <><PageTitle title="Estoque e Pátio" /><Tabs base="/estoque" items={[['', 'Volumes'], ['saldo', 'Saldo disponível'], ['locais', 'Locais do pátio']]} />
    <WithProject>{(p) => tab === 'locais' ? <Locations key={p.id} p={p} /> : tab === 'saldo' ? <Balance key={p.id} p={p} /> : <div className="panel"><Labels key={p.id} p={p} /></div>}</WithProject></>;
}
export const locationName = (l: Location, all: Location[]): string => { const parent = all.find((x) => x.id === l.parent_id); return `${parent ? `${locationName(parent, all.filter((x) => x.id !== l.id))} / ` : ''}${l.code}`; };
export const locationOptions = (all: Location[]) => all.filter((l) => l.is_active).map((l) => ({ id: l.id, n: locationName(l, all) })).sort((a, b) => a.n.localeCompare(b.n, 'pt-BR', { numeric: true })).map((l) => <option key={l.id} value={l.id}>{l.n}</option>);
const VIEWS: [string, string][] = [['', 'Todas as situações'], ['yard', 'No pátio'], ['free', 'Livres'], ['reserved', 'Reservados'], ['out', 'Expedidos e entregues'], ['no_location', 'Sem localização'], ['unidentified', 'Não identificados'], ['divergent', 'Com divergência']];

export function Labels({ p, fixed }: { p: Project; fixed?: Record<string, string> }) {
  const [params] = useSearchParams();
  const [f, setF] = useState({ q: '', view: fixed ? '' : params.get('filtro') ?? 'yard', group: '', location: '' });
  const q = useDeferredValue(f.q);
  const { data, isLoading, error, refetch } = useLabels(p.id, { ...f, q, ...fixed });
  const { data: options = [] } = useOptions(); const { data: locations = [] } = useLocations(p.id);
  const [sel, setSel] = useState(new Set<string>()); const [open, setOpen] = useState<string | null>(null); const [act, setAct] = useState<'move' | 'reserve' | 'release' | null>(null); const [scan, setScan] = useState(false);
  const can = useCan();
  const rows = data?.rows ?? [];
  const cols = useMemo<Col<Label>[]>(() => [{ key: 'code', label: 'Etiqueta', value: (l) => l.code }, { key: 'vol', label: 'Volume', value: (l) => (l.volume ? shortVolume(l.volume) : l.description || l.group), render: (l) => (l.volume ? shortVolume(l.volume) : l.description || l.group || <Badge color="red">Não identificado</Badge>) },
    { key: 'qty', label: 'Quantidade', value: (l) => (l.unit === 'VOL' ? '' : `${num(l.quantity)} ${l.unit}`) }, { key: 'w', label: 'Peso', value: (l) => l.weight, num: true, render: (l) => kg(l.weight) },
    { key: 'loc', label: 'Local', value: (l) => l.location, render: (l) => l.location ?? (['received', 'picked'].includes(l.state) ? <span className="text-amber-800">Sem local</span> : '') }, { key: 'tower', label: 'Torre', value: (l) => l.tower ?? l.destination },
    { key: 'state', label: 'Situação', value: (l) => STATE[l.state][0], render: (l) => <span className="flex gap-1"><Badge color={STATE[l.state][1]}>{STATE[l.state][0]}</Badge>{(l.divergence || l.inner_check === 'divergent') && <Badge color="red">Divergência</Badge>}</span> }, { key: 'nf', label: 'NF', value: (l) => l.invoice }, { key: 'on', label: 'Recebido em', value: (l) => l.received_on, render: (l) => date(l.received_on) }], []);
  const label = rows.find((l) => l.id === open);
  const ids = rows.filter((l) => sel.has(l.id)).map((l) => l.id);
  return <><div className="flex flex-wrap gap-3 p-3 border-b border-line items-center">
      <div className="flex gap-1 grow max-w-md"><input className="input min-w-0" aria-label="Localizar volume" placeholder="Etiqueta, volume, torre, NF ou código da peça" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} /><Button aria-label="Ler etiqueta com a câmera" className="px-2!" onClick={() => setScan(true)}><Camera size={16} /></Button></div>
      {!fixed && <><select className="input max-w-52" aria-label="Situação" value={f.view} onChange={(e) => setF({ ...f, view: e.target.value })}>{VIEWS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select><select className="input max-w-44" aria-label="Grupo de material" value={f.group} onChange={(e) => setF({ ...f, group: e.target.value })}><option value="">Todos os grupos</option>{options.filter((o) => o.domain === 'material_category').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>
        <select className="input max-w-44" aria-label="Local" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })}><option value="">Todos os locais</option>{locationOptions(locations)}</select></>}
      {ids.length > 0 && <div className="flex gap-2 ml-auto">{can('stock.move', p.id) && <Button variant="primary" onClick={() => setAct('move')}>Mover ({ids.length})</Button>}{can('stock.reserve', p.id) && <><Button onClick={() => setAct('reserve')}>Reservar</Button><Button onClick={() => setAct('release')}>Liberar reserva</Button></>}</div>}</div>
    <State loading={isLoading} error={error} retry={refetch}><DataTable rows={rows} cols={cols} onRow={(l) => setOpen(l.id)} selected={sel} onSelect={setSel} exportName={`${p.code} estoque`} empty="Nenhum volume corresponde ao filtro." footer={data && (data.total > rows.length ? `Mostrando ${num(rows.length)} de ${num(data.total)} volumes. Refine a busca para ver os demais.` : count(data.total, 'volume', 'volumes'))} /></State>
    {scan && <Scanner onClose={() => setScan(false)} onRead={(c) => { setF({ ...f, q: c, view: '' }); setScan(false); }} />}
    {act && <Batch p={p} act={act} ids={ids} onClose={(ok) => { setAct(null); if (ok) setSel(new Set()); }} />}
    {label && <LabelSheet l={label} p={p} onClose={() => setOpen(null)} />}</>;
}
function Batch({ p, act, ids, onClose }: { p: Project; act: 'move' | 'reserve' | 'release'; ids: string[]; onClose: (ok: boolean) => void }) {
  const { data: locations = [] } = useLocations(p.id); const { data: towers = [] } = useTowers(p.id);
  const [to, setTo] = useState(''); const [reason, setReason] = useState('');
  const { notify } = useFeedback();
  const save = useSave(() => act === 'move' ? rpc<number>('move_volumes', { p_labels: ids, p_to: to, p_reason: reason }) : act === 'reserve' ? rpc<number>('reserve_volumes', { p_tower: to, p_labels: ids }) : rpc<number>('release_volumes', { p_labels: ids, p_reason: reason }), ['ops']);
  const title = { move: 'Mover volumes', reserve: 'Reservar para uma torre', release: 'Liberar reservas' }[act];
  return <Modal title={title} width="460px" onClose={() => onClose(false)} footer={<><Button onClick={() => onClose(false)}>Cancelar</Button><Button variant="primary" type="submit" form="batch" busy={save.isPending}>Confirmar</Button></>}><form id="batch" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: (n) => { notify(`${count(n, 'volume atualizado', 'volumes atualizados')}.`); onClose(true); } }); }}><FormError error={save.error} /><p>{ids.length === 1 ? '1 volume selecionado.' : `${ids.length} volumes selecionados.`}</p>
    {act !== 'release' && <Field label={act === 'move' ? 'Novo local' : 'Torre'}>{(id) => <select id={id} required className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Selecione</option>{act === 'move' ? locationOptions(locations) : towers.filter((t) => t.status === 'calculated' && t.received < t.needed).map((t) => <option key={t.id} value={t.id}>{t.number} · {t.type} ({t.needed - t.received} faltando)</option>)}</select>}</Field>}
    {act !== 'reserve' && <Field label={act === 'move' ? 'Observação' : 'Motivo'}>{(id) => <input id={id} required={act === 'release'} maxLength={200} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>}</form></Modal>;
}

type LSheet = { movements: { kind: string; at: string; by: string; from: string | null; to: string | null; tower: string | null; shipment: string | null; reason: string }[]; items: { material_id: string; code: string; description: string; length: number | null; expected: number; counted: number | null }[] };
export const MOVE: Record<string, string> = { receipt: 'Recebimento', storage: 'Armazenamento', transfer: 'Transferência', picking: 'Separação', reservation: 'Reserva', reservation_release: 'Reserva liberada', shipment: 'Saída', return: 'Devolução', adjustment: 'Ajuste' };
function LabelSheet({ l, p, onClose }: { l: Label; p: Project; onClose: () => void }) {
  const { data, isLoading, error } = useDetail<LSheet>('label_sheet', { p_label: l.id });
  const can = useCan();
  const [form, setForm] = useState<'check' | 'adjust' | 'identify' | null>(null);
  const yard = ['received', 'stored', 'picked'].includes(l.state);
  return <Drawer title={l.code} width="600px" onClose={onClose} footer={<>{can('stock.adjust', p.id) && <Button onClick={() => setForm('adjust')}>Ajustar</Button>}{can('receipt.create', p.id) && yard && !l.tower && <Button variant={l.divergence || (!l.volume_id && !l.group_id) ? 'primary' : 'secondary'} onClick={() => setForm('identify')}>Identificar</Button>}{can('volume.check', p.id) && yard && l.volume_id && <Button variant="primary" onClick={() => setForm('check')}>Conferir peças</Button>}</>}>
    <p className="text-base font-semibold">{l.volume ? shortVolume(l.volume) : l.description || l.group || 'Volume não identificado'}</p><p className="text-muted mb-2">{[l.type, l.group, kg(l.weight), l.unit !== 'VOL' && `${num(l.quantity)} ${l.unit}`].filter(Boolean).join(' · ')}</p>
    <div className="flex flex-wrap gap-2"><Badge color={STATE[l.state][1]}>{STATE[l.state][0]}</Badge>{l.location && <Badge color="slate">{l.location}</Badge>}{l.tower && <Badge color="blue">Torre {l.tower}</Badge>}{l.shipment && <Badge color="violet">{l.shipment}</Badge>}{l.inner_check === 'matched' && <Badge color="green">Peças conferidas</Badge>}{l.inner_check === 'divergent' && <Badge color="red">Peças divergentes</Badge>}</div>
    {l.divergence && <p className="mt-3 p-3 rounded bg-red-50 text-red-800">{l.divergence}</p>}
    <State loading={isLoading} error={error}><h3 className="font-semibold mt-5 mb-1">Histórico</h3><ol className="divide-y divide-line">{data?.movements.map((v, i) => <li key={i} className="py-2"><strong>{MOVE[v.kind]}</strong> {[v.from && v.to ? `de ${v.from} para ${v.to}` : v.to ? `em ${v.to}` : v.from && `de ${v.from}`, v.tower && `torre ${v.tower}`, v.shipment].filter(Boolean).join(' · ')}{v.reason && <span className="block">{v.reason}</span>}<span className="block text-muted">{dateTime(v.at)} por {v.by}</span></li>)}</ol></State>
    {form === 'check' && data && <Check l={l} items={data.items} onClose={() => setForm(null)} />}{form === 'adjust' && <Adjust l={l} p={p} onClose={() => setForm(null)} />}{form === 'identify' && <Identify l={l} p={p} onClose={() => setForm(null)} />}</Drawer>;
}
function Check({ l, items, onClose }: { l: Label; items: LSheet['items']; onClose: () => void }) {
  const [q, setQ] = useState<Record<string, string>>(() => Object.fromEntries(items.map((i) => [i.material_id, i.counted == null ? '' : String(i.counted)])));
  const { notify } = useFeedback();
  const save = useSave(() => rpc<string>('check_volume', { p_label: l.id, p_items: items.map((i) => ({ material_id: i.material_id, quantity: Number(q[i.material_id] || 0) })) }), ['ops']);
  return <Modal title={`Conferir peças de ${l.code}`} width="720px" onClose={onClose} footer={<><Button className="mr-auto" onClick={() => setQ(Object.fromEntries(items.map((i) => [i.material_id, String(i.expected)])))}>Preencher com o previsto</Button><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={items.some((i) => q[i.material_id] === '')} onClick={() => save.mutate(undefined, { onSuccess: (r) => { notify(r === 'matched' ? 'Conteúdo confere com a matriz.' : 'Divergência registrada. O volume saiu do saldo disponível.', r !== 'matched'); onClose(); } })}>Salvar conferência</Button></>}><FormError error={save.error} />
    <table className="w-full"><thead><tr>{['Peça', 'Descrição', 'Previsto', 'Contado'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{items.map((i) => <tr key={i.material_id}><td className="td font-semibold">{i.code}</td><td className="td">{i.description}{i.length && ` · ${num(i.length)} mm`}</td><td className="td">{num(i.expected)}</td><td className="td w-28"><input type="number" min={0} aria-label={`Contado de ${i.code}`} className={`input ${q[i.material_id] !== '' && Number(q[i.material_id]) !== i.expected ? 'border-red-600' : ''}`} value={q[i.material_id]} onChange={(e) => setQ({ ...q, [i.material_id]: e.target.value })} /></td></tr>)}</tbody></table></Modal>;
}
function Adjust({ l, p, onClose }: { l: Label; p: Project; onClose: () => void }) {
  const { data: locations = [] } = useLocations(p.id);
  const list = ([['write_off', 'Dar baixa no volume', ['received', 'stored', 'picked']], ['quantity', 'Corrigir a quantidade', ['received', 'stored', 'picked']], ['return', 'Registrar devolução ao pátio', ['shipped', 'delivered']], ['restore', 'Estornar a baixa', ['written_off']]] as [string, string, string[]][]).filter(([k, , s]) => s.includes(l.state) && (k !== 'quantity' || l.unit !== 'VOL'));
  const [a, setA] = useState(list[0]?.[0] ?? ''); const [qty, setQty] = useState(String(l.quantity)); const [to, setTo] = useState(''); const [reason, setReason] = useState('');
  const { notify } = useFeedback();
  const save = useSave(() => rpc('adjust_volume', { p_label: l.id, p_action: a, p_quantity: a === 'quantity' ? Number(qty.replace(',', '.')) : null, p_to: to || null, p_reason: reason }), ['ops']);
  return <Modal title={`Ajustar ${l.code}`} width="460px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="adjust" busy={save.isPending}>Lançar ajuste</Button></>}><form id="adjust" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { notify('Ajuste lançado.'); onClose(); } }); }}><FormError error={save.error} /><p className="text-muted">O lançamento original é mantido. O ajuste entra no histórico com o seu nome.</p>
    <Field label="Ajuste">{(id) => <select id={id} className="input" value={a} onChange={(e) => setA(e.target.value)}>{list.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>}</Field>{a === 'quantity' && <Field label={`Quantidade contada (${l.unit})`}>{(id) => <input id={id} inputMode="decimal" required className="input" value={qty} onChange={(e) => setQty(e.target.value)} />}</Field>}{['return', 'restore'].includes(a) && <Field label="Local no pátio">{(id) => <select id={id} className="input" value={to} onChange={(e) => setTo(e.target.value)}><option value="">Definir depois</option>{locationOptions(locations)}</select>}</Field>}
    <Field label="Justificativa">{(id) => <textarea id={id} rows={2} required className="input" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field></form></Modal>;
}
function Identify({ l, p, onClose }: { l: Label; p: Project; onClose: () => void }) {
  const { data: volumes = [] } = useVolumes(p.id); const { data: options = [] } = useOptions();
  const [f, setF] = useState({ type: l.type ?? '', volume: l.volume_id ?? '', category: l.group_id ?? '', reason: '' });
  const { notify } = useFeedback();
  const save = useSave(() => rpc('identify_volume', { p_label: l.id, p_volume: f.volume || null, p_category: f.category || null, p_tower: null, p_reason: f.reason }), ['ops']);
  return <Modal title={`Identificar ${l.code}`} width="560px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="identify" busy={save.isPending}>Salvar identificação</Button></>}><form id="identify" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { notify('Volume identificado e disponível.'); onClose(); } }); }}><FormError error={save.error} />
    <div className="grid grid-cols-[120px_1fr] gap-3"><Field label="Tipo">{(id) => <select id={id} className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value, volume: '' })}><option value="">Nenhum</option>{[...new Set(volumes.map((v) => v.type))].map((t) => <option key={t}>{t}</option>)}</select>}</Field><Field label="Volume da matriz">{(id) => <select id={id} required={Boolean(f.type)} disabled={!f.type} className="input" value={f.volume} onChange={(e) => setF({ ...f, volume: e.target.value })}><option value="">Selecione</option>{volumes.filter((v) => v.type === f.type).map((v) => <option key={v.id} value={v.id}>{shortVolume(v.label)}</option>)}</select>}</Field></div>
    {!f.type && <Field label="Grupo de material">{(id) => <select id={id} required className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">Selecione</option>{options.filter((o) => o.domain === 'material_category').map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</Field>}
    <Field label="Justificativa" hint="Encerra a divergência registrada, se houver">{(id) => <textarea id={id} rows={2} required className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} />}</Field></form></Modal>;
}
function Balance({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useVolumes(p.id);
  const [type, setType] = useState('');
  const cols = useMemo(() => volumeCols().filter((c) => !['needed', 'missing', 'received'].includes(c.key)), []);
  const rows = (data ?? []).filter((v) => v.received > 0 && (!type || v.type === type));
  return <><p className="text-muted mb-3">Livre é o que está no pátio, sem reserva e sem divergência.</p><div className="panel"><div className="p-3 border-b border-line"><select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set((data ?? []).map((v) => v.type))].map((t) => <option key={t}>{t}</option>)}</select></div><State loading={isLoading} error={error} retry={refetch}><DataTable rows={rows} cols={cols} exportName={`${p.code} saldo`} empty="Nenhum volume de torre recebido." footer={`${num(rows.reduce((a, v) => a + v.free, 0))} livres no pátio · ${num(rows.reduce((a, v) => a + v.reserved, 0))} reservados no pátio`} /></State></div></>;
}

// ------------------------------------------------------------ locais
function Locations({ p }: { p: Project }) {
  const { data = [], isLoading, error, refetch } = useLocations(p.id); const { data: options = [] } = useOptions();
  const [form, setForm] = useState<Location | 'new' | 'many' | null>(null);
  const can = useCan()('yard.manage', p.id);
  const cols: Col<Location>[] = [{ key: 'n', label: 'Local', value: (l) => locationName(l, data) }, { key: 'k', label: 'Tipo', value: (l) => options.find((o) => o.id === l.kind_id)?.label }, { key: 'd', label: 'Descrição', value: (l) => l.name }, { key: 'dim', label: 'Dimensões', value: (l) => (l.length_m ? `${num(l.length_m)} × ${num(l.width_m)} m` : '') }, { key: 's', label: 'Situação', value: (l) => (l.is_active ? 'Em uso' : 'Desativado') }];
  return <div className="panel"><div className="flex justify-end gap-2 p-3 border-b border-line">{can && <><Button onClick={() => setForm('many')}>Criar vários</Button><Button variant="primary" onClick={() => setForm('new')}><Plus size={16} />Novo local</Button></>}</div>
    <State loading={isLoading} error={error} retry={refetch}><DataTable rows={data} cols={cols} onRow={can ? setForm : undefined} exportName={`${p.code} locais`} empty="Nenhum local cadastrado. Crie as ruas, quadras e posições do pátio." /></State>
    {form && <LocationForm key={typeof form === 'string' ? form : form.id} p={p} l={form} all={data} onClose={() => setForm(null)} />}</div>;
}
function LocationForm({ p, l, all, onClose }: { p: Project; l: Location | 'new' | 'many'; all: Location[]; onClose: () => void }) {
  const { data: options = [] } = useOptions(); const { notify } = useFeedback();
  const x = typeof l === 'string' ? null : l; const many = l === 'many';
  const t = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));
  const [f, setF] = useState({ code: x?.code ?? '', name: x?.name ?? '', kind_id: x?.kind_id ?? '', parent_id: x?.parent_id ?? '', x: t(x?.pos_x_m), y: t(x?.pos_y_m), length: t(x?.length_m), width: t(x?.width_m), is_active: x?.is_active ?? true, from: '1', to: '10', gap: '0', axis: 'y' });
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useSave(() => { const d = (v: string) => v.replace(',', '.'); const step = Number(d(f.axis === 'y' ? f.width : f.length)) + Number(d(f.gap || '0')); const along = (i: number) => (f.x && f.y && f.length && f.width ? { [f.axis]: String(Math.round((Number(d(f.axis === 'y' ? f.y : f.x)) + i * step) * 100) / 100) } : {}); const base = { ...f, id: x?.id ?? '', x: d(f.x), y: d(f.y), length: d(f.length), width: d(f.width) }; const a = Number(f.from), b = Number(f.to), w = String(b).length;
    return rpc<number>('save_locations', { p_project: p.id, p_items: many ? Array.from({ length: b - a + 1 }, (_, i) => ({ ...base, ...along(i), code: `${f.code}${String(a + i).padStart(w, '0')}` })) : [base] }); }, ['ops']);
  const bad = many && !(Number(f.to) >= Number(f.from) && Number(f.to) - Number(f.from) < 200);
  return <Modal title={many ? 'Criar vários locais' : x ? 'Editar local' : 'Novo local'} width="560px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="loc" disabled={bad} busy={save.isPending}>Salvar</Button></>}><form id="loc" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: (n) => { notify(n === 1 ? 'Local salvo.' : `${n} locais criados.`); onClose(); } }); }}><FormError error={save.error} />
    <div className="grid grid-cols-2 gap-4"><Field label="Tipo">{(id) => <select id={id} required className="input" value={f.kind_id} onChange={set('kind_id')}><option value="">Selecione</option>{options.filter((o) => o.domain === 'location_kind' && (o.is_active || o.id === f.kind_id)).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</Field>
      <Field label="Dentro de">{(id) => <select id={id} className="input" value={f.parent_id} onChange={set('parent_id')}><option value="">Nenhum</option>{locationOptions(all.filter((y) => y.id !== x?.id && y.parent_id !== x?.id))}</select>}</Field>
      <Field label={many ? 'Início do código' : 'Código'} hint={many ? `Cria ${f.code}${f.from} até ${f.code}${f.to}` : undefined}>{(id) => <input id={id} required maxLength={20} className="input" value={f.code} onChange={set('code')} />}</Field>
      {many ? <div className="grid grid-cols-2 gap-2"><Field label="De">{(id) => <input id={id} type="number" min={0} className="input" value={f.from} onChange={set('from')} />}</Field><Field label="Até">{(id) => <input id={id} type="number" min={0} className="input" value={f.to} onChange={set('to')} />}</Field></div> : <Field label="Descrição">{(id) => <input id={id} maxLength={80} className="input" value={f.name} onChange={set('name')} />}</Field>}
      {([['x', many ? 'Posição X do primeiro (m)' : 'Posição X (m)'], ['y', many ? 'Posição Y do primeiro (m)' : 'Posição Y (m)'], ['length', 'Comprimento (m)'], ['width', 'Largura (m)']] as const).map(([k, n]) => <Field key={k} label={n}>{(id) => <input id={id} inputMode="decimal" pattern="-?[0-9]+([.,][0-9]+)?" className="input" value={f[k]} onChange={set(k)} />}</Field>)}
      {many && <><Field label="Sequência ao longo de">{(id) => <select id={id} className="input" value={f.axis} onChange={set('axis')}><option value="y">Y (um ao lado do outro)</option><option value="x">X (um após o outro)</option></select>}</Field><Field label="Espaço entre eles (m)">{(id) => <input id={id} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" className="input" value={f.gap} onChange={set('gap')} />}</Field></>}</div>
    <p className="mt-2 text-muted">Posição e dimensões desenham o pátio 3D. X e Y partem de um canto do pátio à sua escolha. X acompanha o comprimento e Y, a largura.</p>{x && <label className="flex gap-2 mt-4"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Local em uso</label>}</form></Modal>;
}
