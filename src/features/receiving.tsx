import { useEffect, useRef, useState } from 'react';
import { Camera, Pencil, Plus, Trash2 } from 'lucide-react';
import { DataTable, type Col } from '../components/DataTable';
import { useParams } from 'react-router-dom';
import { Files, WithProject, kg, receiptNo, shortVolume } from '../components/common';
import { Badge, Button, Drawer, Field, FormError, Modal, PageTitle, State, useFeedback } from '../components/ui';
import { useCompanies, useOptions, useSave } from '../lib/api';
import { date, num, plain, qty } from '../lib/format';
import { rpc, upload, useLocations, useReceipts, useTowers, useVolumes, type Receipt, type Volume } from '../lib/ops';
import type { TowerMaterials } from '../lib/logistics';
import { useCan, useMe } from '../lib/session';
import type { Project } from '../lib/types';
import { CompanyForm } from './companies';
import { Entries } from './entries';
import { ReceiptDocument } from './receipt';
import { StubControl } from './stubs';
import { Labels, locationOptions } from './stock';
import { useQuery } from '@tanstack/react-query';

export function Receiving() {
  const { tab = '' } = useParams();
  if (tab === 'novo') return <WithProject>{(p) => <ReceiptDocument key={p.id} p={p} />}</WithProject>;
  return <><PageTitle title="Recebimento" text="Entrada de materiais no Hub: nota fiscal, itens, conferência e comprovantes." base="/recebimento" tabs={[['', 'Lançamentos'], ['notas', 'Notas recebidas'], ['stubs', 'Controle de stubs']]} /><WithProject>{(p) => tab === 'notas' ? <Page key={p.id} p={p} /> : tab === 'stubs' ? <StubControl key={p.id} p={p} /> : <Entries key={p.id} p={p} />}</WithProject></>;
}
function Page({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useReceipts(p.id);
  const can = useCan();
  const [form, setForm] = useState(false);
  const [opened, setOpen] = useState<string | null>(null); const open = data?.find((r) => r.id === opened); const [edit, setEdit] = useState(false);
  const [q, setQ] = useState('');
  const rows = (data ?? []).filter((r) => plain(`${receiptNo(r.number)} ${r.invoice} ${r.order} ${r.supplier ?? ''} ${r.carrier ?? ''} ${r.plate}`).includes(plain(q.trim())));
  const cols: Col<Receipt>[] = [{ key: 'no', label: 'Nº', value: (r) => receiptNo(r.number) }, { key: 'on', label: 'Data', value: (r) => r.received_on, render: (r) => date(r.received_on) }, { key: 'nf', label: 'NF', value: (r) => r.invoice }, { key: 'sup', label: 'Fornecedor', value: (r) => r.supplier }, { key: 'car', label: 'Transportadora', value: (r) => r.carrier }, { key: 'plate', label: 'Placa', value: (r) => r.plate },
    { key: 'v', label: 'Volumes', value: (r) => r.volumes, num: true }, { key: 'w', label: 'Peso', value: (r) => r.weight, num: true, render: (r) => kg(r.weight) }, { key: 's', label: 'Situação', value: (r) => (r.divergent ? 'Com divergência' : 'Confirmado'), render: (r) => (r.divergent ? <Badge color="red">{r.divergent} com divergência</Badge> : <Badge color="green">Confirmado</Badge>) }, { key: 'by', label: 'Recebido por', value: (r) => r.by }];
  return <>
    <div className="panel"><div className="bar justify-between"><input className="input max-w-sm" aria-label="Filtrar recebimentos" placeholder="Número, NF, pedido, fornecedor ou placa" value={q} onChange={(e) => setQ(e.target.value)} />{can('receipt.create', p.id) && <Button onClick={() => setForm(true)}><Plus size={16} />Receber por etiqueta</Button>}</div>
      <State loading={isLoading} error={error} retry={refetch} empty={data && !data.length && 'Nenhum recebimento registrado.'}><DataTable rows={rows} cols={cols} onRow={(r) => setOpen(r.id)} exportName={`${p.code} recebimentos`} footer={`${qty(rows.length, 'recebimento', 'recebimentos')} · ${qty(rows.reduce((a, r) => a + r.volumes, 0), 'volume', 'volumes')}`} /></State></div>
    {form && <ReceiptForm p={p} onClose={() => setForm(false)} />}
    {open && <Drawer title={`${receiptNo(open.number)} · ${open.invoice ? `NF ${open.invoice}` : date(open.received_on)}`} width="900px" onClose={() => setOpen(null)} footer={can('receipt.create', p.id) && <Button onClick={() => setEdit(true)}><Pencil size={15} />Editar dados complementares</Button>}><p className="text-muted">{[date(open.received_on), open.supplier, open.carrier, open.plate, open.order && `Pedido ${open.order}`, open.delivered_on && `Entregue em ${date(open.delivered_on)}`, `Recebido por ${open.by}`].filter(Boolean).join(' · ')}</p>{open.notes && <p className="mt-2 whitespace-pre-line">{open.notes}</p>}<Files files={open.files} /><div className="mt-4 -mx-5 border-t border-line"><Labels p={p} fixed={{ receipt: open.id }} /></div></Drawer>}{edit && open && <ReceiptEdit r={open} onClose={() => setEdit(false)} />}</>;
}

/** Edição controlada: NF, data e materiais mudam só por ajuste ou cancelamento, com justificativa. */
function ReceiptEdit({ r, onClose }: { r: Receipt; onClose: () => void }) {
  const { data: companies = [] } = useCompanies(); const { notify } = useFeedback(); const [f, setF] = useState({ carrier_id: r.carrier_id ?? '', plate: r.plate, delivered_on: r.delivered_on ?? '', order: r.order, notes: r.notes }); const save = useSave(() => rpc('update_receipt', { p_id: r.id, p: f }), ['ops']); const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return <Modal title={`Editar ${receiptNo(r.number)}`} width="620px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="receipt-edit" busy={save.isPending}>Salvar</Button></>}><form id="receipt-edit" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { notify('Recebimento atualizado.'); onClose(); } }); }}><FormError error={save.error} />
    <div className="grid sm:grid-cols-2 gap-4"><Field label="Transportadora">{(i) => <select id={i} className="input" value={f.carrier_id} onChange={set('carrier_id')}><option value="">Não informada</option>{companies.filter((c) => c.kinds.includes('carrier') || c.id === f.carrier_id).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field><Field label="Placa">{(i) => <input id={i} maxLength={10} className="input uppercase" value={f.plate} onChange={set('plate')} />}</Field><Field label="Data da entrega">{(i) => <input id={i} type="date" max={new Date().toLocaleDateString('sv-SE')} className="input" value={f.delivered_on} onChange={set('delivered_on')} />}</Field><Field label="Pedido de compra">{(i) => <input id={i} maxLength={40} className="input" value={f.order} onChange={set('order')} />}</Field><Field label="Observações" className="sm:col-span-2">{(i) => <textarea id={i} rows={3} className="input" value={f.notes} onChange={set('notes')} />}</Field></div></form></Modal>;
}

type Line = { key: number; mode: 'matrix' | 'other'; label: string; type: string; volume_id: string; copies: string; tower_id: string; category_id: string; description: string; quantity: string; unit: string; weight: string; location_id: string; divergence: string };
let next = 1;
const blank = (l?: Line): Line => ({ key: next++, mode: l?.mode ?? 'matrix', label: '', type: l?.type ?? '', volume_id: '', copies: '1', tower_id: '', category_id: l?.category_id ?? '', description: '', quantity: '1', unit: l?.unit ?? 'UN', weight: '', location_id: l?.location_id ?? '', divergence: '' });
/** Etiqueta com o nome do volume da fábrica identifica o volume, mesmo sem código individual. */
const match = (code: string, volumes: Volume[]) => { const n = plain(code).replace(/[^a-z0-9]/g, ''); return volumes.find((v) => { const a = plain(v.label).replace(/[^a-z0-9]/g, ''); return a === n || a.slice(3) === n; }); };

/** Com a torre informada, só entram na lista os volumes da composição dela. */
function VolumeOptions({ volumes, tower }: { volumes: Volume[]; tower: string }) {
  const { data } = useQuery({ queryKey: ['ops', 'tower_materials', { p_tower: tower }], enabled: Boolean(tower), queryFn: () => rpc<TowerMaterials>('tower_materials', { p_tower: tower }) }); const need = tower && data?.volumes.length ? new Set(data.volumes.map((v) => v.id)) : null;
  return <>{volumes.filter((v) => !need || need.has(v.id)).map((v) => <option key={v.id} value={v.id}>{shortVolume(v.label)}</option>)}</>;
}
function ReceiptForm({ p, onClose }: { p: Project; onClose: () => void }) {
  const { data: volumes = [] } = useVolumes(p.id); const { data: towers = [] } = useTowers(p.id); const { data: locations = [] } = useLocations(p.id); const { data: companies = [] } = useCompanies(); const { data: options = [] } = useOptions(); const { data: me } = useMe();
  const { notify, confirm } = useFeedback();
  const id = useRef(crypto.randomUUID());
  const today = new Date().toLocaleDateString('sv-SE');
  const [h, setH] = useState({ received_on: today, invoice: '', order: '', supplier_id: '', carrier_id: '', plate: '', notes: '' });
  const [lines, setLines] = useState<Line[]>(() => [blank()]);
  const [files, setFiles] = useState<File[]>([]);
  const [scan, setScan] = useState<number | null>(null);
  const [company, setCompany] = useState<'supplier' | 'carrier' | null>(null);
  const [done, setDone] = useState<{ volumes: number; divergent: number; codes: string[] } | null>(null);
  const types = [...new Set(volumes.map((v) => v.type))];
  const set = (k: keyof typeof h) => (e: { target: { value: string } }) => setH({ ...h, [k]: e.target.value });
  const upd = (key: number, c: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...c } : l)));
  function read(key: number, code: string) {
    const v = match(code, volumes);
    upd(key, v ? { mode: 'matrix', label: '', type: v.type, volume_id: v.id } : { label: code.trim() });
    if (v) notify(`Volume reconhecido: ${shortVolume(v.label)}.`);
  }
  const save = useSave(async () => {
    const r = await rpc<{ id: string; volumes: number; divergent: number; codes: string[] }>('register_receipt', { p: { ...h, id: id.current, project_id: p.id, lines: lines.map(({ key: _k, mode, type: _t, ...l }) => (mode === 'matrix' ? { ...l, category_id: '', description: '', quantity: '1', unit: 'VOL', weight: l.weight.replace(',', '.') } : { ...l, volume_id: '', tower_id: '', quantity: l.quantity.replace(',', '.'), weight: l.weight.replace(',', '.') })) } });
    for (const f of files) await rpc('attach_evidence', { p_project: p.id, p_target: 'receipt', p_id: id.current, p_file: await upload(p.id, 'evidencias', f) });
    return r;
  }, ['ops']);
  const total = lines.reduce((a, l) => a + (Number(l.copies) || 0), 0);
  const close = async () => { if (done || (!h.invoice && lines.length === 1 && !lines[0].volume_id && !lines[0].label) || await confirm('Descartar este recebimento?', 'Os volumes digitados serão perdidos.', 'Descartar')) onClose(); };
  if (done) return <Modal title="Recebimento registrado" onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Fechar</Button>}><p className="text-base mb-3"><strong>{qty(done.volumes, 'volume', 'volumes')}</strong> no estoque{done.divergent > 0 && <span className="text-red-700">, {done.divergent} com divergência</span>}.</p>
    {done.codes?.length > 0 && <><p className="mb-2">Volumes sem etiqueta própria receberam identificação do hub. Marque-os no pátio:</p><p className="p-3 rounded bg-canvas font-semibold">{done.codes.length > 8 ? `${done.codes[0]} a ${done.codes.at(-1)} (${done.codes.length} volumes)` : done.codes.join(', ')}</p></>}</Modal>;
  return <><Modal title="Registrar recebimento" width="1080px" onClose={close} footer={<><span className="mr-auto self-center text-muted">{qty(total, 'volume', 'volumes')}</span><Button onClick={close}>Cancelar</Button><Button variant="primary" type="submit" form="receipt-form" busy={save.isPending}>Confirmar recebimento</Button></>}>
    <form id="receipt-form" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: setDone }); }}><FormError error={save.error} />
      <div className="grid sm:grid-cols-6 gap-4">
        <Field label="Data">{(i) => <input id={i} type="date" required max={today} className="input" value={h.received_on} onChange={set('received_on')} />}</Field>
        <Field label="Número da NF">{(i) => <input id={i} maxLength={30} className="input" value={h.invoice} onChange={set('invoice')} />}</Field>
        <Field label="Pedido">{(i) => <input id={i} maxLength={30} className="input" value={h.order} onChange={set('order')} />}</Field>
        <Field label="Placa">{(i) => <input id={i} maxLength={10} className="input uppercase" value={h.plate} onChange={set('plate')} />}</Field>
        {([['supplier_id', 'Fornecedor', 'supplier'], ['carrier_id', 'Transportadora', 'carrier']] as const).map(([k, l, kind]) => <Field key={k} label={l}>{(i) => <div className="flex gap-1"><select id={i} className="input min-w-0" value={h[k]} onChange={set(k)}><option value="">Não informado</option>{companies.filter((c) => c.is_active && (c.kinds.includes(kind) || (kind === 'supplier' && c.kinds.includes('manufacturer')))).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>{me?.is_admin && <Button aria-label={`Cadastrar ${l.toLowerCase()}`} className="px-2!" onClick={() => setCompany(kind)}><Plus size={15} /></Button>}</div>}</Field>)}
      </div>
      <h3 className="font-semibold mt-6 mb-2">Volumes recebidos</h3>
      <div className="space-y-3">{lines.map((l, i) => { const v = volumes.find((x) => x.id === l.volume_id); return <fieldset key={l.key} className="border border-line rounded p-3"><legend className="sr-only">Volume {i + 1}</legend>
        <div className="grid sm:grid-cols-12 gap-3 items-end">
          <Field label="Material" className="sm:col-span-2">{(x) => <select id={x} className="input" value={l.mode} onChange={(e) => upd(l.key, { mode: e.target.value as Line['mode'] })}><option value="matrix">Volume de torre</option><option value="other">Outro material</option></select>}</Field>
          <Field label="Etiqueta (se houver)" className="sm:col-span-3">{(x) => <div className="flex gap-1"><input id={x} className="input min-w-0" value={l.label} onChange={(e) => upd(l.key, { label: e.target.value, copies: e.target.value ? '1' : l.copies })} onBlur={(e) => e.target.value && read(l.key, e.target.value)} /><Button aria-label="Ler etiqueta com a câmera" className="px-2!" onClick={() => setScan(l.key)}><Camera size={16} /></Button></div>}</Field>
          {l.mode === 'matrix' ? <><Field label="Tipo" className="sm:col-span-1">{(x) => <select id={x} className="input px-1!" value={l.type} onChange={(e) => upd(l.key, { type: e.target.value, volume_id: '', tower_id: '' })}><option value="">Tipo</option>{types.map((t) => <option key={t}>{t}</option>)}</select>}</Field>
            <Field label="Volume da matriz" className="sm:col-span-4">{(x) => <select id={x} className="input" required={!l.label} value={l.volume_id} onChange={(e) => upd(l.key, { volume_id: e.target.value })}><option value="">{l.type ? (l.label ? 'Não identificado' : 'Selecione') : 'Escolha o tipo'}</option><VolumeOptions volumes={volumes.filter((y) => y.type === l.type)} tower={l.tower_id} /></select>}</Field></>
            : <><Field label="Descrição" className="sm:col-span-3">{(x) => <input id={x} required className="input" value={l.description} onChange={(e) => upd(l.key, { description: e.target.value })} />}</Field><Field label="Grupo" className="sm:col-span-2">{(x) => <select id={x} required className="input" value={l.category_id} onChange={(e) => upd(l.key, { category_id: e.target.value })}><option value="">Selecione</option>{options.filter((o) => o.domain === 'material_category' && o.is_active).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</Field></>}
          <Field label="Volumes iguais" className="sm:col-span-1 whitespace-nowrap">{(x) => <input id={x} type="number" min={1} max={500} required disabled={Boolean(l.label)} className="input" value={l.copies} onChange={(e) => upd(l.key, { copies: e.target.value })} />}</Field>
          <div className="sm:col-span-1 text-right"><Button variant="ghost" aria-label={`Remover volume ${i + 1}`} disabled={lines.length === 1} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 size={16} /></Button></div>
          {l.mode === 'other' && <><Field label="Quantidade por volume" className="sm:col-span-2">{(x) => <input id={x} inputMode="decimal" required className="input" value={l.quantity} onChange={(e) => upd(l.key, { quantity: e.target.value })} />}</Field><Field label="Unidade" className="sm:col-span-1">{(x) => <input id={x} maxLength={6} required className="input" value={l.unit} onChange={(e) => upd(l.key, { unit: e.target.value.toUpperCase() })} />}</Field></>}
          <Field label="Peso por volume (kg)" className="sm:col-span-2">{(x) => <input id={x} inputMode="decimal" pattern="[0-9]+([.,][0-9]+)?" className="input" placeholder={v ? num(v.weight) : ''} value={l.weight} onChange={(e) => upd(l.key, { weight: e.target.value })} />}</Field>
          {l.mode === 'matrix' && <Field label="Torre na etiqueta" className="sm:col-span-2">{(x) => <select id={x} className="input" value={l.tower_id} onChange={(e) => upd(l.key, { tower_id: e.target.value, volume_id: '' })}><option value="">Sem destino</option>{towers.filter((t) => !l.type || t.type === l.type).map((t) => <option key={t.id} value={t.id}>{t.number}</option>)}</select>}</Field>}
          <Field label="Local no pátio" className="sm:col-span-3">{(x) => <select id={x} className="input" value={l.location_id} onChange={(e) => upd(l.key, { location_id: e.target.value })}><option value="">Definir depois</option>{locationOptions(locations)}</select>}</Field>
          <Field label="Divergência (se houver)" className={l.mode === 'matrix' ? 'sm:col-span-5' : 'sm:col-span-4'}>{(x) => <input id={x} maxLength={200} className="input" placeholder="Ex.: embalagem avariada" value={l.divergence} onChange={(e) => upd(l.key, { divergence: e.target.value })} />}</Field>
        </div></fieldset>; })}</div>
      <Button variant="ghost" className="mt-2" onClick={() => setLines([...lines, blank(lines.at(-1))])}><Plus size={15} />Adicionar volume</Button>
      <div className="grid sm:grid-cols-2 gap-4 mt-4"><Field label="Observações">{(i) => <textarea id={i} rows={2} className="input" value={h.notes} onChange={set('notes')} />}</Field><Field label="Fotos e comprovantes" hint={files.map((f) => f.name).join(', ')}>{(i) => <input id={i} type="file" multiple accept="image/*,.pdf" onChange={(e) => setFiles([...(e.target.files ?? [])])} />}</Field></div>
    </form></Modal>
    {company && <CompanyForm kind={company} onClose={() => setCompany(null)} onSaved={(x) => setH((y) => ({ ...y, [company === 'supplier' ? 'supplier_id' : 'carrier_id']: x }))} />}
    {scan !== null && <Scanner onClose={() => setScan(null)} onRead={(c) => { read(scan, c); setScan(null); }} />}</>;
}

export function Scanner({ onRead, onClose }: { onRead: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  const cb = useRef(onRead); cb.current = onRead;
  useEffect(() => {
    let stop: (() => void) | undefined; let off = false;
    (async () => {
      try { const { BrowserMultiFormatReader } = await import('@zxing/browser');
        const c = await new BrowserMultiFormatReader().decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (r) => { if (r && !off) { off = true; stop?.(); cb.current(r.getText()); } });
        stop = () => c.stop(); if (off) c.stop(); } catch { setError('Não foi possível usar a câmera. Autorize o acesso no navegador ou digite a etiqueta.'); }
    })();
    return () => { off = true; stop?.(); };
  }, []);
  return <Modal title="Ler etiqueta" width="520px" onClose={onClose} footer={<Button onClick={onClose}>Digitar etiqueta</Button>}>{error ? <FormError error={error} /> : <><video ref={video} muted playsInline className="w-full rounded bg-navy aspect-video object-cover" /><p className="mt-2 text-muted">Aponte para o QR Code ou código de barras.</p></>}</Modal>;
}
