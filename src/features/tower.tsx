import { useState } from 'react';
import { Badge, Button, Drawer, Field, FormError, Modal, State, useFeedback } from '../components/ui';
import { Files, kg, m, shortVolume } from '../components/common';
import { Progress } from '../components/DataTable';
import { useOptions, useSave } from '../lib/api';
import { date, dateTime, num, qty } from '../lib/format';
import { lackText, useCross } from '../lib/logistics';
import { rpc, upload, useDetail, type Tower, type TowerSheet as Sheet } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { fieldName } from './engineering';

/** Situação do material: o que já foi para a torre; antes disso, se o recebido já cobre tudo o que ela pede. */
export const logistic = (t: Tower, ready?: Set<string>): [string, 'red' | 'slate' | 'amber' | 'blue' | 'violet' | 'green'] => t.status !== 'calculated' ? ['Sem cálculo', 'slate'] : t.delivered >= t.needed && t.needed > 0 ? ['Entregue', 'blue'] : t.shipped >= t.needed && t.needed > 0 ? ['Expedida', 'violet']
  : ready?.has(t.id) ? ['Dá montagem', 'green'] : ready ? ['Falta material', 'red'] : ['Calculando', 'slate'];
export const geometry = (t: Pick<Tower, 'family' | 'ext' | 'legs' | 'masts'>) => t.family === 'guyed' ? `Mastros ${m(t.masts?.[0])} / ${m(t.masts?.[1])}` : [t.ext != null && `Ext. ${m(t.ext)}`, t.legs?.some((v) => v != null) && `Pernas ${t.legs.map((v) => num(v) || '?').join(' / ')}`].filter(Boolean).join(' · ');

export function TowerSheet({ tower: t, p, onClose }: { tower: Tower; p: Project; onClose: () => void }) {
  const { data, isLoading, error, refetch } = useDetail<Sheet>('tower_sheet', { p_tower: t.id });
  const { data: options = [] } = useOptions();
  const can = useCan();
  const [tab, setTab] = useState<'volumes' | 'dados' | 'montagem'>('volumes');
  const [form, setForm] = useState<'release' | 'record' | null>(null);
  const X = useCross(p.id), fit = X.data?.fits.get(t.id); const [label, color] = logistic(t, X.data?.ready); const lacking = new Map(fit?.lack.flatMap((l) => l.volumes.map((v) => [v.id, v.missing]))); const missing = [...lacking.values()].reduce((a, v) => a + v, 0);
  const status = options.find((o) => o.id === (data?.assembly?.status_id ?? t.assembly)) ?? options.find((o) => o.domain === 'assembly_status' && o.stage === 'not_started');
  const r = data?.revision;
  const Row = ({ k, v }: { k: string; v: unknown }) => (v == null || v === '' ? null : <div className="grid grid-cols-[170px_1fr] gap-3 py-1"><dt className="text-muted">{k}</dt><dd className="whitespace-pre-line">{String(v)}</dd></div>);
  return (
    <Drawer title={`Torre ${t.number}`} width="720px" onClose={onClose} footer={<>
      {data && !data.assembly?.released_at && can('assembly.release', p.id) && <Button variant={X.data?.ready.has(t.id) ? 'primary' : 'secondary'} onClick={() => setForm('release')}>Liberar para montagem</Button>}
      {data && can('assembly.record', p.id) && <Button variant={data.assembly?.released_at ? 'primary' : 'secondary'} onClick={() => setForm('record')}>Apontar montagem</Button>}</>}>
      <div className="flex flex-wrap gap-2 items-center"><strong className="text-base">{t.type}</strong><Badge color={color}>{label}</Badge>{status && <Badge color={status.color}>{status.label}</Badge>}</div>
      <p className="mt-1 text-muted">{[t.height && `Altura útil ${m(t.height)}`, geometry(t)].filter(Boolean).join(' · ')}</p>
      {t.status === 'blocked' && <ul className="mt-3 p-3 rounded bg-red-50 text-red-800">{t.reasons.map((x) => <li key={x}>{x}</li>)}</ul>}
      {fit && fit.lack.length > 0 && <p className="mt-3 p-3 rounded bg-red-50 text-red-800"><strong>Não dá montagem.</strong> {lackText(fit)}{missing > 0 && ` (${qty(missing, 'volume', 'volumes')})`}.</p>}
      {r?.issues.map((x) => <p key={x.text} className="mt-3 p-3 rounded bg-amber-50 text-amber-900">{x.text}</p>)}
      <dl className="grid grid-cols-3 gap-4 my-4 py-3 border-y border-line">{([['Volumes necessários', t.needed ? num(t.needed) : ''], ['Faltam', fit ? num(missing) : ''], ['Peso previsto', kg(t.weight)]] as const).map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-semibold text-base">{v || 'Sem cálculo'}</dd></div>)}</dl>
      <div role="tablist" className="flex gap-1 mb-3 border-b border-line">{([['volumes', 'Composição'], ['montagem', 'Montagem'], ['dados', 'Dados de engenharia']] as const).map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-3 py-2 border-b-2 ${tab === k ? 'border-brand-dark text-brand-dark font-semibold' : 'border-transparent text-muted'}`}>{l}</button>)}</div>
      <State loading={isLoading} error={error} retry={refetch}>{data && (tab === 'volumes' ? (data.volumes.length ? <table className="w-full"><thead><tr>{['Volume', 'Peso', 'Necessário', 'Expedido', 'No estoque', 'Falta'].map((h, i) => <th key={h} className={`th whitespace-normal! ${i ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{[...data.volumes].sort((a, b) => Number(lacking.has(b.id)) - Number(lacking.has(a.id))).map((v) => <tr key={v.id}>
          <td className="td">{shortVolume(v.label)}</td><td className="td text-right whitespace-nowrap">{kg(v.weight)}</td><td className="td text-right">{v.needed}</td><td className="td text-right">{v.shipped}</td><td className="td text-right">{v.received - v.shipped + v.free}</td><td className={`td text-right font-semibold ${lacking.has(v.id) ? 'text-red-700' : 'text-muted'}`}>{lacking.get(v.id) ?? 0}</td></tr>)}</tbody></table> : <p className="text-muted">A composição aparece quando a pendência acima for resolvida.</p>)
        : tab === 'dados' ? <><dl>{([['Revisão vigente', r?.revision], ['Altura total', m(r?.height_m as number)], ['Cota do terreno', m(r?.ground_elevation_m as number)], ['UTM X', num(r?.utm_x as number)], ['UTM Y', num(r?.utm_y as number)]] as const).map(([k, v]) => <Row key={k} k={k} v={v} />)}
            {Object.entries({ ...r?.technical, ...r?.foundation }).map(([k, v]) => <Row key={k} k={k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())} v={v} />)}</dl>
            <h3 className="font-semibold mt-5 mb-1">Histórico de revisões</h3><ul className="divide-y divide-line">{data.history.map((h) => <li key={h.revision} className="py-2"><strong>{h.revision}</strong> em {dateTime(h.at)}: {h.kind === 'added' ? 'incluída' : h.kind === 'removed' ? 'retirada' : h.kind === 'changed' ? `alterada (${h.fields.map(fieldName).join(', ')})` : 'sem mudança'}</li>)}</ul></>
        : <>{data.assembly ? <><Progress value={data.assembly.progress_pct} total={100} /><dl className="mt-3"><Row k="Liberação" v={data.assembly.released_at && `${dateTime(data.assembly.released_at)} por ${data.assembly.released_by_name}`} /><Row k="Justificativa" v={data.assembly.release_note} /><Row k="Início" v={date(data.assembly.started_on)} /><Row k="Conclusão" v={date(data.assembly.finished_on)} /><Row k="Equipe" v={data.assembly.team} /></dl></> : <p className="text-muted">Nenhum apontamento.</p>}
            {data.records.length > 0 && <h3 className="font-semibold mt-5 mb-1">Apontamentos</h3>}<ul className="divide-y divide-line">{data.records.map((h, i) => <li key={i} className="py-2"><strong>{date(h.date)}</strong> · {options.find((o) => o.id === h.status_id)?.label} · {num(h.progress)}%{h.team && ` · ${h.team}`}<br /><span className="text-muted">{h.notes && `${h.notes}. `}Registrado por {h.by} em {dateTime(h.at)}</span></li>)}</ul><Files files={data.files} /></>)}</State>
      {form === 'release' && <Release t={t} p={p} ready={Boolean(X.data?.ready.has(t.id))} onClose={() => setForm(null)} />}
      {form === 'record' && data && <Record t={t} p={p} sheet={data} onClose={() => setForm(null)} />}
    </Drawer>
  );
}
/** Liberar garante o material: os volumes que fecham a torre ficam destinados a ela. */
function Release({ t, p, ready, onClose }: { t: Tower; p: Project; ready: boolean; onClose: () => void }) {
  const own = t.status === 'calculated' && t.received >= t.needed && t.needed > 0; const reserve = useCan()('stock.reserve', p.id) && ready && !own; const full = own || reserve;
  const [note, setNote] = useState('');
  const { notify } = useFeedback();
  const save = useSave(async () => { if (reserve) await rpc('allocate_towers', { p_project: p.id, p_towers: [t.id], p_full: true }); await rpc('release_tower', { p_tower: t.id, p_note: note }); }, ['ops']);
  return <Modal title={`Liberar torre ${t.number}`} width="480px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={!full && !note.trim()} onClick={() => save.mutate(undefined, { onSuccess: () => { notify(`Torre ${t.number} liberada.`); onClose(); } })}>Liberar para montagem</Button></>}>
    <FormError error={save.error} /><p className="mb-4">{full ? 'O material desta torre está completo e fica destinado a ela.' : 'O material desta torre não está completo. A liberação exige justificativa e fica registrada.'}</p>
    <Field label={full ? 'Observação' : 'Justificativa'}>{(id) => <textarea id={id} rows={3} className="input" value={note} onChange={(e) => setNote(e.target.value)} />}</Field></Modal>;
}
function Record({ t, p, sheet, onClose }: { t: Tower; p: Project; sheet: Sheet; onClose: () => void }) {
  const { data: options = [] } = useOptions();
  const a = sheet.assembly;
  const list = options.filter((o) => o.domain === 'assembly_status' && o.is_active && o.stage !== 'released' || o.id === a?.status_id);
  const today = new Date().toLocaleDateString('sv-SE');
  const [f, setF] = useState({ status_id: a?.status_id ?? '', progress: String(a?.progress_pct ?? 0), started_on: a?.started_on ?? '', finished_on: a?.finished_on ?? '', reference_date: today, team: a?.team ?? '', notes: '' });
  const [file, setFile] = useState<File | null>(null);
  const { notify } = useFeedback();
  const stage = options.find((o) => o.id === f.status_id)?.stage;
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = useSave(async () => {
    const id = await rpc<string>('record_assembly', { p: { ...f, tower_id: t.id, version: a?.version ?? 1, progress: stage === 'done' ? 100 : f.progress, finished_on: stage === 'done' ? f.finished_on : '' } });
    if (file) await rpc('attach_evidence', { p_project: p.id, p_target: 'assembly', p_id: id, p_file: await upload(p.id, 'evidencias', file) });
  }, ['ops']);
  return <Modal title={`Apontar montagem da torre ${t.number}`} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="assembly-form" busy={save.isPending}>Salvar apontamento</Button></>}>
    <form id="assembly-form" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { notify('Apontamento salvo.'); onClose(); } }); }}><FormError error={save.error} />
      <div className="grid sm:grid-cols-2 gap-4">
        <Field label="Situação">{(id) => <select id={id} required className="input" value={f.status_id} onChange={set('status_id')}><option value="">Selecione</option>{list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>}</Field>
        <Field label="Data do apontamento">{(id) => <input id={id} type="date" required max={today} className="input" value={f.reference_date} onChange={set('reference_date')} />}</Field>
        <Field label="Início da montagem">{(id) => <input id={id} type="date" max={today} required={stage === 'in_progress' || stage === 'done'} className="input" value={f.started_on} onChange={set('started_on')} />}</Field>
        {stage === 'done' ? <Field label="Conclusão">{(id) => <input id={id} type="date" max={today} min={f.started_on} required className="input" value={f.finished_on} onChange={set('finished_on')} />}</Field>
          : <Field label="Avanço físico (%)">{(id) => <input id={id} type="number" min={0} max={99} required className="input" value={f.progress} onChange={set('progress')} />}</Field>}
        <Field label="Equipe responsável" className="sm:col-span-2">{(id) => <input id={id} maxLength={120} className="input" value={f.team} onChange={set('team')} />}</Field>
        <Field label="Observações" className="sm:col-span-2">{(id) => <textarea id={id} rows={2} className="input" value={f.notes} onChange={set('notes')} />}</Field>
        <Field label="Foto ou documento" className="sm:col-span-2">{(id) => <input id={id} type="file" accept="image/*,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />}</Field>
      </div></form></Modal>;
}
