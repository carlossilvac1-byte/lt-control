import { useMemo, useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { DataTable, type Col } from '../components/DataTable';
import { STATE, WithProject, shortVolume } from '../components/common';
import { Button, Field, PageTitle, State, useFeedback } from '../components/ui';
import { useOptions } from '../lib/api';
import { message } from '../lib/errors';
import { date, plain } from '../lib/format';
import { rpc, useEngineering, useShipments, useTowers, useVolumes, type TowerSheet } from '../lib/ops';
import { useCan, useMe } from '../lib/session';
import { useReport, type YardVolume } from '../lib/twin';
import type { Option, Project } from '../lib/types';
import { cellText, type RCol, type Report, type Row } from '../reports/types';
import { fieldName } from './engineering';
import { MOVE } from './stock';
import { geometry, logistic } from './tower';

type Uses = 'type' | 'lot' | 'period' | 'tower';
type Spec = { key: string; title: string; text: string; uses: Uses[]; cols: RCol[]; notes?: string[] };
const c = (key: string, label: string, width: number, kind?: RCol['kind'], total?: boolean): RCol => ({ key, label, width, kind, total });
const STUB = 'O peso segue as matrizes importadas. Itens que não constam nelas, como stubs e pinos, não entram.';
const SPECS: Spec[] = [
  { key: 'torre', title: 'Composição individual de torre', text: 'Volumes previstos, reservados e pendentes de uma torre', uses: ['tower'], notes: [STUB], cols: [c('group', 'Grupo', 14), c('volume', 'Volume', 34), c('pieces', 'Peças', 9, 'num'), c('weight', 'Peso unitário (kg)', 13, 'num'), c('needed', 'Necessário', 11, 'num', true), c('received', 'Reservado', 11, 'num', true), c('shipped', 'Expedido', 11, 'num', true), c('missing', 'Falta', 9, 'num', true), c('total', 'Peso previsto (kg)', 14, 'num', true)] },
  { key: 'consolidada', title: 'Composição consolidada do projeto', text: 'Uma linha por torre, com material, peso e montagem', uses: ['lot', 'type'], notes: [STUB], cols: [c('number', 'Torre', 10), c('lot', 'Lote', 9), c('type', 'Tipo', 8), c('height', 'Altura útil (m)', 10, 'num'), c('geometry', 'Extensão e apoio', 32), c('state', 'Material', 13), c('needed', 'Volumes previstos', 12, 'num', true), c('received', 'Volumes reservados', 13, 'num', true), c('weight', 'Peso previsto (kg)', 14, 'num', true), c('wr', 'Peso reservado (kg)', 15, 'num', true), c('assembly', 'Montagem', 18), c('progress', 'Avanço (%)', 9, 'num'), c('reason', 'Pendência', 28)] },
  { key: 'recebidos', title: 'Volumes recebidos', text: 'Cada volume que entrou, com NF, fornecedor e situação', uses: ['period', 'type'], cols: [c('received_on', 'Recebido em', 12, 'date'), c('invoice', 'NF', 11), c('order', 'Pedido', 12), c('supplier', 'Fornecedor', 20), c('code', 'Etiqueta', 16), c('volume', 'Volume ou material', 34), c('group', 'Grupo', 14), c('quantity', 'Quantidade', 13, 'num'), c('unit', 'Un.', 6), c('weight', 'Peso (kg)', 12, 'num', true), c('state', 'Situação', 13), c('divergence', 'Divergência', 24)] },
  { key: 'pendentes', title: 'Volumes pendentes', text: 'O que ainda falta receber para atender o projeto', uses: ['type'], notes: [STUB], cols: [c('type', 'Tipo', 8), c('group', 'Grupo', 14), c('volume', 'Volume', 36), c('needed', 'Necessário', 11, 'num', true), c('received', 'Recebido', 11, 'num', true), c('missing', 'Pendente', 11, 'num', true), c('weight', 'Peso unitário (kg)', 13, 'num'), c('total', 'Peso pendente (kg)', 15, 'num', true)] },
  { key: 'estoque', title: 'Estoque por localização', text: 'Volumes no pátio, agrupados pelo local', uses: ['type'], cols: [c('location', 'Local', 18), c('code', 'Etiqueta', 16), c('volume', 'Volume ou material', 34), c('type', 'Tipo', 8), c('group', 'Grupo', 14), c('quantity', 'Quantidade', 13, 'num'), c('unit', 'Un.', 6), c('weight', 'Peso (kg)', 12, 'num', true), c('tower', 'Reservado para', 12), c('received_on', 'Recebido em', 12, 'date'), c('divergence', 'Divergência', 22)] },
  { key: 'movimentacoes', title: 'Movimentações', text: 'Entradas, transferências, reservas, saídas e ajustes', uses: ['period'], cols: [c('at', 'Data', 16, 'datetime'), c('kind', 'Movimento', 15), c('code', 'Etiqueta', 16), c('volume', 'Volume ou material', 32), c('quantity', 'Quantidade', 13, 'num'), c('from', 'Origem', 10), c('to', 'Destino', 10), c('tower', 'Torre', 9), c('shipment', 'Ordem', 10), c('reason', 'Motivo', 24), c('by', 'Responsável', 18)] },
  { key: 'expedicao', title: 'Expedição por torre', text: 'Volumes em ordens de expedição, por torre', uses: ['period', 'type'], notes: ['O período considera a data de saída. Ordens que ainda não saíram aparecem quando não há período informado.'], cols: [c('tower', 'Torre', 10), c('type', 'Tipo', 8), c('order', 'Ordem', 10), c('status', 'Situação', 15), c('shipped_at', 'Saída', 16, 'datetime'), c('delivered_at', 'Entrega', 16, 'datetime'), c('destination', 'Destino', 20), c('carrier', 'Transportadora', 18), c('plate', 'Placa', 10), c('code', 'Etiqueta', 15), c('volume', 'Volume', 32), c('weight', 'Peso (kg)', 12, 'num', true), c('check', 'Conferência', 12)] },
  { key: 'faltantes', title: 'Materiais faltantes', text: 'Peças que faltam, somando todos os volumes', uses: ['type'], notes: ['Pendente: peças de volumes ainda não recebidos. Diferença: falta apurada na conferência interna de volumes recebidos.', STUB], cols: [c('type', 'Tipo', 8), c('code', 'Peça', 18), c('description', 'Descrição', 30), c('length', 'Comprimento (mm)', 13, 'num'), c('pending', 'Pendente', 12, 'num', true), c('short', 'Diferença', 11, 'num', true), c('weight', 'Peso faltante (kg)', 15, 'num', true)] },
  { key: 'montagem', title: 'Evolução da montagem', text: 'Todos os apontamentos, na ordem das datas', uses: ['period', 'type'], cols: [c('date', 'Data', 12, 'date'), c('tower', 'Torre', 10), c('type', 'Tipo', 8), c('status', 'Situação', 20), c('progress', 'Avanço (%)', 10, 'num'), c('team', 'Equipe', 18), c('notes', 'Observações', 34), c('by', 'Registrado por', 18), c('at', 'Registrado em', 16, 'datetime')] },
  { key: 'revisoes', title: 'Histórico de revisões', text: 'O que mudou em cada revisão da lista de construção', uses: ['lot'], cols: [c('lot', 'Lote', 9), c('revision', 'Revisão', 10), c('at', 'Confirmada em', 16, 'datetime'), c('by', 'Confirmada por', 18), c('tower', 'Torre', 10), c('kind', 'Mudança', 14), c('field', 'Campo', 16), c('from', 'De', 14), c('to', 'Para', 14)] },
];
type Filters = { type: string; lot: string; from: string; to: string; tower: string };
type Change = { tower: string; kind: string; fields: { field: string; from: unknown; to: unknown }[] | null };

function useRows(spec: Spec, p: Project, f: Filters): { rows: Row[]; loading: boolean; error: unknown; retry: () => void } {
  const k = spec.key, on = (...x: string[]) => x.includes(k); const id = p.id; const { data: options = [] } = useOptions();
  const T = useTowers(id), V = useVolumes(on('pendentes') ? id : undefined), S = useShipments(on('expedicao') ? id : undefined), E = useEngineering(on('revisoes') ? id : undefined);
  const L = useReport<YardVolume[]>('labels_report', id, { p_yard: k === 'estoque' }, on('recebidos', 'estoque')); const M = useReport<Record<string, string>[]>('movements_report', id, { p_from: f.from || null, p_to: f.to || null }, on('movimentacoes')); const X = useReport<Record<string, string | number>[]>('missing_items', id, {}, on('faltantes')); const A = useReport<Record<string, string>[]>('assembly_report', id, {}, on('montagem'));
  const tower = T.data?.find((t) => t.number === f.tower.trim()); const D = useQuery({ queryKey: ['ops', 'tower_sheet', { p_tower: tower?.id }], enabled: on('torre') && Boolean(tower), queryFn: () => rpc<TowerSheet>('tower_sheet', { p_tower: tower!.id }) });
  const revs = E.data?.revisions ?? []; const R = useQuery({ queryKey: ['ops', 'all_changes', revs.map((r) => r.id)], enabled: on('revisoes') && revs.length > 0, queryFn: () => Promise.all(revs.map(async (r) => ({ r, list: r.sequence > 1 ? await rpc<Change[]>('revision_changes', { p_revision: r.id }) : [] }))) });
  const q = [T, V, S, E, L, M, X, A, D, R].filter((x) => x.fetchStatus !== 'idle' || x.error); const opt = (x: string | null) => options.find((o: Option) => o.id === x)?.label;
  const rows = useMemo<Row[]>(() => {
    const typeOf = new Map(T.data?.map((t) => [t.number, t.type])); const okType = (t?: string | null) => !f.type || t === f.type, okDay = (d?: string | null) => (!f.from && !f.to) || Boolean(d && (!f.from || d.slice(0, 10) >= f.from) && (!f.to || d.slice(0, 10) <= f.to)); const local = (d: string | null) => (d ? new Date(d).toLocaleDateString('sv-SE') : null); const none = opt(options.find((o) => o.domain === 'assembly_status' && o.stage === 'not_started')?.id ?? null);
    const val = (v: unknown) => (v == null ? '' : typeof v === 'number' ? v.toLocaleString('pt-BR') : typeof v === 'object' ? 'alterado' : String(v));
    switch (k) {
      case 'torre': return (D.data?.volumes ?? []).map((v) => ({ group: v.group, volume: shortVolume(v.label), pieces: v.pieces, weight: v.weight, needed: v.needed, received: v.received, shipped: v.shipped, missing: v.needed - v.received, total: v.weight * v.needed }));
      case 'consolidada': return (T.data ?? []).filter((t) => okType(t.type) && (!f.lot || t.lot === f.lot)).map((t) => ({ number: t.number, lot: t.lot, type: t.type, height: t.height, geometry: geometry(t), state: logistic(t)[0], needed: t.needed, received: t.received, weight: t.weight, wr: t.wr, assembly: opt(t.assembly) ?? none, progress: t.progress, reason: t.status === 'calculated' ? '' : (t.reasons ?? []).join(' ') }));
      case 'recebidos': case 'estoque': { const r = (L.data ?? []).filter((v) => okType(v.type) && (k === 'estoque' || okDay(v.received_on))).map((v) => ({ ...v, volume: v.volume ? shortVolume(v.volume) : v.description || v.group || 'Não identificado', state: STATE[v.state][0], location: v.location ?? 'Sem local' })); return k === 'estoque' ? r.sort((a, b) => a.location.localeCompare(b.location, 'pt-BR', { numeric: true })) : r; }
      case 'pendentes': return (V.data ?? []).filter((v) => okType(v.type) && v.needed > v.received).map((v) => ({ type: v.type, group: v.group, volume: shortVolume(v.label), needed: v.needed, received: v.received, missing: v.needed - v.received, weight: v.weight, total: (v.needed - v.received) * v.weight }));
      case 'movimentacoes': return (M.data ?? []).map((v) => ({ ...v, kind: MOVE[v.kind], volume: v.volume ? shortVolume(v.volume) : '' }));
      case 'expedicao': return (S.data ?? []).filter((s) => okDay(local(s.shipped_at))).flatMap((s) => s.items.map((i) => ({ tower: i.tower, type: typeOf.get(i.tower), order: s.number, status: opt(s.status_id), shipped_at: s.shipped_at, delivered_at: s.delivered_at, destination: s.destination, carrier: s.carrier, plate: s.plate, code: i.code, volume: shortVolume(i.volume), weight: i.weight, check: i.state === 'returned' ? 'Devolvido' : i.check === 'ok' ? 'Conforme' : i.check === 'divergent' ? 'Divergente' : '' }))).filter((r) => okType(r.type)).sort((a, b) => a.tower.localeCompare(b.tower, 'pt-BR', { numeric: true }));
      case 'faltantes': return (X.data ?? []).filter((v) => okType(String(v.type)));
      case 'montagem': return (A.data ?? []).filter((v) => okDay(v.date) && okType(typeOf.get(v.tower))).map((v) => ({ ...v, type: typeOf.get(v.tower), status: opt(v.status_id) }));
      default: return (R.data ?? []).filter(({ r }) => !f.lot || p.lots.find((l) => l.id === r.lot_id)?.code === f.lot).flatMap(({ r, list }) => { const b = { lot: p.lots.find((l) => l.id === r.lot_id)?.code, revision: r.revision, at: r.at, by: r.by }; return r.sequence === 1 ? [{ ...b, tower: '', kind: 'Primeira lista', field: '', from: '', to: '' }] : !list.length ? [{ ...b, tower: '', kind: 'Sem mudança', field: '', from: '', to: '' }] : list.flatMap((x) => x.kind === 'changed' && x.fields ? x.fields.map((y) => ({ ...b, tower: x.tower, kind: 'Alterada', field: fieldName(y.field), from: val(y.from), to: val(y.to) })) : [{ ...b, tower: x.tower, kind: x.kind === 'added' ? 'Incluída' : 'Retirada', field: '', from: '', to: '' }]); });
    }
  }, [k, f, options, T.data, V.data, S.data, L.data, M.data, X.data, A.data, D.data, R.data, p]); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, loading: T.isLoading || q.some((x) => x.isLoading), error: q.find((x) => x.error)?.error, retry: () => q.forEach((x) => x.refetch()) };
}

export const Reports = () => <><PageTitle title="Relatórios" /><WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject></>;
function Page({ p }: { p: Project }) {
  const [key, setKey] = useState(SPECS[1].key); const spec = SPECS.find((s) => s.key === key)!;
  return <div className="grid lg:grid-cols-[270px_1fr] gap-4 items-start"><nav className="panel p-2" aria-label="Relatórios">{SPECS.map((s) => <button key={s.key} type="button" aria-current={s.key === key ? 'page' : undefined} onClick={() => setKey(s.key)} className={`block w-full text-left px-3 py-2 rounded ${s.key === key ? 'bg-teal-50 text-brand-dark font-semibold' : 'hover:bg-canvas'}`}>{s.title}</button>)}</nav><One key={key} p={p} spec={spec} /></div>;
}
function One({ p, spec }: { p: Project; spec: Spec }) {
  const [f, setF] = useState<Filters>({ type: '', lot: '', from: '', to: '', tower: '' }); const [busy, setBusy] = useState(''); const { data: me } = useMe(); const can = useCan()('report.export', p.id); const { notify } = useFeedback();
  const { data: towers = [] } = useTowers(p.id); const { rows, loading, error, retry } = useRows(spec, p, f); const has = (u: Uses) => spec.uses.includes(u); const set = (k: keyof Filters) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value }); const tower = towers.find((t) => t.number === f.tower.trim());
  const table = useMemo(() => rows.map((r, i) => ({ ...r, id: String(i) })) as (Row & { id: string })[], [rows]); const cols = useMemo<Col<Row & { id: string }>[]>(() => spec.cols.map((x) => ({ key: x.key, label: x.label, num: x.kind === 'num', value: (r) => r[x.key], render: (r) => cellText(x, r[x.key]) })), [spec]);
  async function save(kind: 'xlsx' | 'pdf') {
    setBusy(kind); await new Promise((r) => setTimeout(r, 30));
    try {
      const at = new Date(); const filters = [has('tower') && tower && `Torre ${tower.number}, tipo ${tower.type}, ${geometry(tower)}`, f.lot && `Lote ${f.lot}`, f.type && `Tipo ${f.type}`, has('period') && (f.from || f.to) && `Período de ${f.from ? date(f.from) : 'início'} a ${f.to ? date(f.to) : 'hoje'}`].filter(Boolean).join(' · ');
      const r: Report = { title: spec.title, project: `${p.code} · ${p.name}`, filters, at: cellText({ key: '', label: '', width: 0, kind: 'datetime' }, at.toISOString()), by: me?.full_name ?? '', cols: spec.cols, rows, notes: spec.notes ?? [] };
      const data = kind === 'xlsx' ? (await import('../reports/excel')).toExcel(r) : (await import('../reports/pdf')).toPdf(r);
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: kind === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })); a.download = `${plain(`${p.code} ${spec.title}${tower && has('tower') ? ` ${tower.number.replace('/', '-')}` : ''}`).replace(/[^a-z0-9.-]+/g, ' ').trim()} ${at.toLocaleDateString('sv-SE')}.${kind}`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    } catch (e) { notify(message(e), true); } finally { setBusy(''); }
  }
  const off = !rows.length || loading || Boolean(error);
  return <section className="panel min-w-0"><div className="p-4 border-b border-line flex flex-wrap items-end gap-3"><div className="grow basis-full"><h2 className="text-base font-semibold">{spec.title}</h2><p className="text-muted">{spec.text}</p></div>
      {has('tower') && <Field label="Torre" className="w-44">{(i) => <><input id={i} list="report-towers" className="input" placeholder={towers[0] && `Ex.: ${towers[0].number}`} value={f.tower} onChange={set('tower')} /><datalist id="report-towers">{towers.map((t) => <option key={t.id} value={t.number}>{t.type}</option>)}</datalist></>}</Field>}
      {has('lot') && p.lots.length > 1 && <Field label="Lote" className="w-36">{(i) => <select id={i} className="input" value={f.lot} onChange={set('lot')}><option value="">Todos</option>{p.lots.map((l) => <option key={l.id}>{l.code}</option>)}</select>}</Field>}
      {has('type') && <Field label="Tipo de torre" className="w-36">{(i) => <select id={i} className="input" value={f.type} onChange={set('type')}><option value="">Todos</option>{[...new Set(towers.map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select>}</Field>}
      {has('period') && <><Field label="De" className="w-40">{(i) => <input id={i} type="date" className="input" value={f.from} max={f.to || undefined} onChange={set('from')} />}</Field><Field label="Até" className="w-40">{(i) => <input id={i} type="date" className="input" value={f.to} min={f.from || undefined} onChange={set('to')} />}</Field></>}
      {can && <div className="ml-auto flex gap-2"><Button disabled={off || Boolean(busy)} busy={busy === 'pdf'} onClick={() => save('pdf')}><FileText size={16} />PDF</Button><Button variant="primary" disabled={off || Boolean(busy)} busy={busy === 'xlsx'} onClick={() => save('xlsx')}><FileSpreadsheet size={16} />Excel</Button></div>}</div>
    <State loading={loading} error={error} retry={retry} empty={has('tower') && !tower ? (f.tower ? 'Torre não encontrada.' : 'Informe o número da torre.') : has('tower') && tower?.status !== 'calculated' ? tower?.reasons.join(' ') : undefined}><DataTable rows={table} cols={cols} empty="Nenhum registro para este relatório." /></State>
    {spec.notes && <p className="px-4 pb-3 text-muted">{spec.notes.join(' ')}</p>}</section>;
}
