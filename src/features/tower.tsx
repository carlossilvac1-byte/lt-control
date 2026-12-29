import { useEffect, useState, type ReactNode } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Badge, Button, Drawer, Field, FormError, Modal, State, useFeedback } from '../components/ui';
import { Files, kg, m, shortVolume } from '../components/common';
import { Progress } from '../components/DataTable';
import { useOptions, useSave } from '../lib/api';
import { message } from '../lib/errors';
import { date, dateTime, num } from '../lib/format';
import { converter } from '../lib/geo';
import { SITUATION, holdings, kitLabel, percent, useLine, type Situation, type TowerMaterials } from '../lib/logistics';
import { rpc, upload, useDetail, type Tower, type TowerSheet as Sheet } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { measured, type Part } from '../three/tower';
import { fieldName } from './engineering';
import { Canvas, useScene } from './scene';

export const SituationBadge = ({ s }: { s?: Situation }) => (s ? <Badge color={SITUATION[s].color}>{SITUATION[s].label}</Badge> : null);
const MOVES: Record<string, [string, string]> = { reservation: ['reservado', 'reservados'], reservation_release: ['com reserva liberada', 'com reserva liberada'], picking: ['separado', 'separados'], shipment: ['expedido', 'expedidos'], delivery: ['recebido no canteiro', 'recebidos no canteiro'], consumption: ['consumido na montagem', 'consumidos na montagem'], return: ['devolvido', 'devolvidos'], adjustment: ['ajustado', 'ajustados'] };
export const geometry = (t: Pick<Tower, 'family' | 'ext' | 'legs' | 'masts'>) => t.family === 'guyed' ? `Mastros ${m(t.masts?.[0])} / ${m(t.masts?.[1])}` : [t.ext != null && `Ext. ${m(t.ext)}`, t.legs?.some((v) => v != null) && `Pernas ${t.legs.map((v) => num(v) || '?').join(' / ')}`].filter(Boolean).join(' · ');

/** Disponibilidade da torre em um anel, com o número no centro. */
const Ring = ({ value, color }: { value: number; color: string }) => <span role="img" aria-label={`${value}% do material disponível`} className="relative size-20 shrink-0 grid place-items-center"><svg viewBox="0 0 80 80" className="absolute inset-0 -rotate-90"><circle cx="40" cy="40" r="34" fill="none" stroke="var(--color-line)" strokeWidth="7" /><circle cx="40" cy="40" r="34" fill="none" stroke={color} strokeWidth="7" strokeLinecap="round" strokeDasharray={`${(value / 100) * 213.6} 213.6`} /></svg><strong className="text-lg tabular-nums">{value}%</strong></span>;
type Tab = 'resumo' | 'materiais' | 'montagem' | 'historico' | '3d';
const TABS: [Tab, string][] = [['resumo', 'Resumo'], ['materiais', 'Materiais'], ['montagem', 'Montagem'], ['historico', 'Histórico'], ['3d', '3D']];
/** Painel fixo ao lado do mapa: não cobre a linha e aceita trocar de torre sem fechar. */
function Dock({ title, onClose, onStep, children, footer }: { title: ReactNode; onStep?: (d: number) => void; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string }) {
  return <aside aria-label={String(title)} className="dock w-[410px] max-w-full shrink-0 border-l border-line flex flex-col z-[700] max-lg:absolute max-lg:inset-0 max-lg:w-full"><header className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-line"><h2 className="text-lg font-semibold grow">{title}</h2>{onStep && <><Button variant="ghost" aria-label="Torre anterior" className="px-1.5!" onClick={() => onStep(-1)}><ChevronLeft size={18} /></Button><Button variant="ghost" aria-label="Próxima torre" className="px-1.5!" onClick={() => onStep(1)}><ChevronRight size={18} /></Button></>}<button type="button" aria-label="Fechar" onClick={onClose} className="p-1.5 rounded hover:bg-canvas"><X size={18} /></button></header><div className="p-4 overflow-y-auto grow">{children}</div>{footer && <footer className="flex flex-wrap justify-end gap-2 px-4 py-3 border-t border-line">{footer}</footer>}</aside>;
}
export function TowerSheet({ tower: t, p, onClose, docked, onStep, past }: { tower: Tower; p: Project; onClose: () => void; docked?: boolean; past?: string; onStep?: (d: number) => void }) {
  const { data, isLoading, error, refetch } = useDetail<Sheet>('tower_sheet', { p_tower: t.id }); const M = useDetail<TowerMaterials>('tower_materials', { p_tower: t.id }); const line = useLine(p.id).data?.by.get(t.id); const { data: options = [] } = useOptions(); const can = useCan();
  const [tab, setTab] = useState<Tab>('resumo'); const [form, setForm] = useState<'release' | 'record' | null>(null); const r = data?.revision; const Shell = docked ? Dock : (Drawer as typeof Dock); const ready = Boolean(line?.apt);
  const status = options.find((o) => o.id === (data?.assembly?.status_id ?? t.assembly)) ?? options.find((o) => o.domain === 'assembly_status' && o.stage === 'not_started');
  const Row = ({ k, v }: { k: string; v: unknown }) => (v == null || v === '' ? null : <div className="grid grid-cols-[130px_1fr] gap-3 py-1"><dt className="text-muted">{k}</dt><dd className="whitespace-pre-line">{String(v)}</dd></div>);
  const x = r?.utm_x as number | null, y = r?.utm_y as number | null; const ll = x && y ? converter(p.crs_epsg)?.(Number(x), Number(y)) : null; const missing = (line?.need ?? 0) - (line?.have ?? 0);
  const sum = (M.data?.volumes ?? []).reduce((a, v) => { const h = holdings(v); return { needed: a.needed + v.needed, received: a.received + h.received, shipped: a.shipped + h.shipped, yard: a.yard + h.yard, missing: a.missing + v.missing, tons: a.tons + v.needed * v.weight, got: a.got + h.received * v.weight }; }, { tons: 0, got: 0, needed: 0, received: 0, shipped: 0, yard: 0, missing: 0 });
  const PLACE: Record<string, string> = { 'Em trânsito': 'em trânsito', 'No canteiro': 'no canteiro', 'Consumido na torre': 'na torre' }; const where = [...(M.data?.volumes ?? []).flatMap((v) => v.places).reduce((a, [w, n]) => { const k = PLACE[w] ?? 'no pátio'; return a.set(k, (a.get(k) ?? 0) + n); }, new Map<string, number>())];
  return (
    <Shell title={`Torre ${t.number}`} width="720px" onClose={onClose} onStep={onStep} footer={data && (can('assembly.release', p.id) && !data.assembly?.released_at || can('assembly.record', p.id)) ? <>
      {!data.assembly?.released_at && can('assembly.release', p.id) && <Button onClick={() => setForm('release')}>{ready ? 'Reservar material' : 'Liberar com pendência'}</Button>}
      {can('assembly.record', p.id) && <Button variant={data.assembly?.released_at || ready ? 'primary' : 'secondary'} onClick={() => setForm('record')}>Apontar montagem</Button>}</> : undefined}>
      {past && <p className="mb-3 p-2 rounded bg-blue-50 text-blue-900">O mapa mostra {date(past)}. Este painel mostra a situação de hoje.</p>}
      <div className="flex gap-4 items-center"><Ring value={percent(line)} color={line ? SITUATION[line.s].glow : '#94a3b8'} /><div><p className="text-base"><strong>{t.type}</strong> <span className="text-muted">{t.lot}</span></p><p className="my-1"><SituationBadge s={line?.s} /></p>{line && line.need > 0 && <p className="text-muted">{num(line.have)} de {num(line.need)} itens disponíveis</p>}{sum.tons > 0 && <p className="text-muted">{num(Math.round(sum.got / 100) / 10)} de {num(Math.round(sum.tons / 100) / 10)} t</p>}</div></div>
      {M.data && M.data.volumes.length > 0 && <dl aria-label="Materiais da torre" className="mt-3 grid grid-cols-5 border border-line rounded divide-x divide-line text-center">{([['Necess.', sum.needed], ['Receb.', sum.received], ['Exped.', sum.shipped], ['No pátio', sum.yard], ['Falta', sum.missing]] as const).map(([k, v]) => <div key={k} className="py-1.5"><dt className="text-[12px] text-muted">{k}</dt><dd className={`text-base font-semibold tabular-nums ${k === 'Falta' && v ? 'text-red-700' : ''}`}>{num(v)}</dd></div>)}</dl>}
      {t.status === 'blocked' && <ul className="mt-3 p-3 rounded bg-red-50 text-red-800">{t.reasons.map((v) => <li key={v}>{v}</li>)}</ul>}
      <div role="tablist" className="flex gap-1 mt-4 mb-3 border-b border-line overflow-x-auto">{TABS.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`px-2.5 py-2 border-b-2 ${tab === k ? 'border-brand-dark text-brand-dark font-semibold' : 'border-transparent text-muted'}`}>{l}</button>)}</div>
      <State loading={isLoading} error={error} retry={refetch}>{data && (tab === 'resumo' ? <>
          {ready && <p className="mb-3 p-3 rounded bg-green-50 text-green-900">Todo o material está disponível{line?.ready_on && ` desde ${date(line.ready_on)}`}. {!data.assembly?.released_at && 'A torre está liberada automaticamente para montagem.'}</p>}
          {line && line.lack.length > 0 && <div className="mb-3 p-3 rounded bg-red-50 text-red-900"><p><strong>{missing === 1 ? 'Falta 1 item' : `Faltam ${num(missing)} itens`}</strong> para liberar esta torre:</p><ul className="mt-1.5 flex flex-wrap gap-1.5">{line.lack.map(([st, me, n, block]) => <li key={`${st}${me}`} className={`px-2 py-0.5 rounded font-semibold ${block ? 'bg-red-700 text-white' : 'bg-white border border-red-300'}`}>{kitLabel(st, me)} <span className="font-normal">({num(n)})</span></li>)}</ul>{line.lack.some((v) => !v[3]) && <p className="mt-2">Em branco: há no pátio, mas está destinado a outra torre.</p>}</div>}
          {r?.issues.map((v) => <p key={v.text} className="mb-3 p-3 rounded bg-amber-50 text-amber-900">{v.text}</p>)}
          <dl className="mb-2 pb-2 border-b border-line"><Row k="Montagem" v={status?.label} /><Row k="Logística" v={M.data ? where.map(([w, n]) => `${num(n)} ${w}`).join(', ') || 'Nenhum volume recebido para esta torre' : 'Carregando'} />{missing > 0 && <Row k="Volumes pendentes" v={num(missing)} />}<Plan t={t} p={p} value={line?.plan ?? null} started={line?.s === 'assembly' || line?.s === 'done'} /></dl>
          <dl><Row k="Altura útil" v={m(t.height)} /><Row k="Altura total" v={m(r?.height_m as number)} /><Row k="Configuração" v={geometry(t)} /><Row k="Necessário" v={line?.kits.map((k) => `${k[2]}x ${kitLabel(k[0], k[1])}`).join(', ')} /><Row k="Peso previsto" v={kg(t.weight)} /><Row k="UTM" v={x && y && `${num(Number(x))} E, ${num(Number(y))} N`} /><Row k="Lat./long." v={ll && `${ll[0].toFixed(5)}, ${ll[1].toFixed(5)}`} /><Row k="Cota do terreno" v={m(r?.ground_elevation_m as number)} /><Row k="Revisão da lista" v={r?.revision} /></dl>
          <details className="mt-4"><summary className="cursor-pointer font-semibold text-brand-dark">Dados de engenharia e revisões</summary><dl className="mt-2">{Object.entries({ ...r?.technical, ...r?.foundation }).map(([k, v]) => <Row key={k} k={k.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())} v={v} />)}</dl><ul className="divide-y divide-line mt-2">{data.history.map((h) => <li key={h.revision} className="py-2"><strong>{h.revision}</strong> em {dateTime(h.at)}: {h.kind === 'added' ? 'incluída' : h.kind === 'removed' ? 'retirada' : h.kind === 'changed' ? `alterada (${h.fields.map(fieldName).join(', ')})` : 'sem mudança'}</li>)}</ul></details></>
        : tab === 'materiais' ? <State loading={M.isLoading} error={M.error} retry={M.refetch}>{M.data?.volumes.length ? <table className="w-full"><thead><tr>{['Volume e localização', 'Nec.', 'Rec.', 'Exp.', 'Saldo', 'Falta'].map((h, i) => <th key={h} className={`th px-1.5! ${i ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{M.data.volumes.map((v) => <tr key={v.id}><td className="td px-1.5!">{shortVolume(v.label)}<span className="block text-muted">{v.places.map(([w, n]) => `${w} (${n})`).join(', ')}{v.missing > 0 && !v.block && `${v.places.length ? '. ' : ''}O saldo do pátio está destinado a outra torre`}</span></td><td className="td px-1.5! text-right">{v.needed}</td><td className="td px-1.5! text-right">{holdings(v).received}</td><td className="td px-1.5! text-right">{holdings(v).shipped}</td><td className="td px-1.5! text-right">{holdings(v).yard}</td><td className={`td px-1.5! text-right font-semibold ${v.missing ? 'text-red-700' : 'text-muted'}`}>{v.missing}</td></tr>)}</tbody></table> : <p className="text-muted">A composição aparece quando a pendência acima for resolvida.</p>}</State>
        : tab === 'historico' ? <State loading={M.isLoading} error={M.error} retry={M.refetch}>{M.data?.moves.length ? <ol className="divide-y divide-line">{M.data.moves.map((v, i) => <li key={i} className="py-2"><strong>{date(v.on)}</strong> · {num(v.n)} {v.n === 1 ? 'volume' : 'volumes'} {MOVES[v.kind]?.[v.n === 1 ? 0 : 1] ?? v.kind}{v.shipment && `, ${v.shipment}`}{v.destination && ` para ${v.destination}`}<span className="block text-muted">{v.reason && `${v.reason}. `}Por {v.by}</span></li>)}</ol> : <p className="text-muted">Nenhuma movimentação de material para esta torre.</p>}</State>
        : tab === '3d' ? <Model t={t} p={p} total={r?.height_m as number} M={M.data} />
        : <>{status && <p className="mb-3"><Badge color={status.color}>{status.label}</Badge></p>}{data.assembly ? <><Progress value={data.assembly.progress_pct} total={100} /><dl className="mt-3"><Row k="Liberação" v={data.assembly.released_at && `${dateTime(data.assembly.released_at)} por ${data.assembly.released_by_name}`} /><Row k="Justificativa" v={data.assembly.release_note} /><Row k="Início" v={date(data.assembly.started_on)} /><Row k="Conclusão" v={date(data.assembly.finished_on)} /><Row k="Equipe" v={data.assembly.team} /></dl></> : <p className="text-muted">Nenhum apontamento.</p>}
            {data.records.length > 0 && <h3 className="font-semibold mt-5 mb-1">Apontamentos</h3>}<ul className="divide-y divide-line">{data.records.map((h, i) => <li key={i} className="py-2"><strong>{date(h.date)}</strong> · {options.find((o) => o.id === h.status_id)?.label} · {num(h.progress)}%{h.team && ` · ${h.team}`}<br /><span className="text-muted">{h.notes && `${h.notes}. `}Registrado por {h.by} em {dateTime(h.at)}</span></li>)}</ul><Files files={data.files} /></>)}</State>
      {form === 'release' && <Release t={t} ready={ready} onClose={() => setForm(null)} />}
      {form === 'record' && data && <Record t={t} p={p} sheet={data} onClose={() => setForm(null)} />}
    </Shell>
  );
}
const PART = { full: ['Completo', '#15803d'], partial: ['Incompleto', '#dc2626'], empty: ['Sem material', '#94a3b8'] } as const;
/** Modelo da torre com as medidas dela, colorido pela disponibilidade de cada parte. */
function Model({ t, p, total, M }: { t: Tower; p: Project; total?: number | null; M?: TowerMaterials }) {
  const shape = useLine(p.id).types.find((x) => x.type === t.type)?.shape; const s = useScene((lib, el) => lib.towerScene(el)); const [drawn, setDrawn] = useState(true);
  const groups = [...(M?.volumes ?? []).reduce((a, v) => { const g = a.get(v.group) ?? [0, 0]; return a.set(v.group, [g[0] + v.needed, g[1] + v.held + v.alloc]); }, new Map<string, [number, number]>())]; const state = (g?: [number, number]) => PART[!g || !g[1] ? 'empty' : g[1] >= g[0] ? 'full' : 'partial'];
  const color = (part: Part) => part === 'Cabo' ? '#64748b' : state(part === 'Mastro' ? groups.reduce<[number, number]>((a, [, g]) => [a[0] + g[0], a[1] + g[1]], [0, 0]) : groups.find(([k]) => k.toLowerCase() === part.toLowerCase())?.[1])[1]; const key = JSON.stringify(groups);
  useEffect(() => { if (s.scene) setDrawn(s.scene.show(t, total, color, shape)); }, [s.scene, t.id, JSON.stringify(shape)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { s.scene?.recolor(color); }, [s.scene, t.id, key]); // eslint-disable-line react-hooks/exhaustive-deps
  return <><Canvas s={s} label={`Torre ${t.number} em 3D`} className="h-[420px] border border-line rounded overflow-hidden">{!drawn && <p className="absolute inset-0 grid place-content-center p-6 text-center text-muted">A lista não traz medidas suficientes para desenhar esta torre.</p>}</Canvas>
    <p className={`mt-2 p-2 rounded ${measured(t.family, shape) ? 'bg-canvas text-muted' : 'bg-amber-50 text-amber-900'}`}>{measured(t.family, shape) ? 'Alturas da lista e larguras do desenho do tipo. A treliça é ilustrativa.' : <><strong>Representação simplificada.</strong> Alturas, extensão, pernas e mastros são desta torre. Larguras e mísulas são ilustrativas até a engenharia informar as medidas do tipo {t.type}.</>}</p>
    <ul className="mt-3 divide-y divide-line">{groups.map(([k, g]) => <li key={k} className="py-1.5 flex gap-2 items-center"><span className="size-2.5 rounded-full" style={{ background: state(g)[1] }} /><span className="grow">{k}<span className="text-muted"> · {state(g)[0]}</span></span>{g[1]} de {g[0]}</li>)}</ul></>;
}
/** Data prevista: planejamento de quem libera a montagem. Nunca é calculada pelo sistema. */
function Plan({ t, p, value, started }: { t: Tower; p: Project; value: string | null; started: boolean }) {
  const can = useCan()('assembly.release', p.id); const [edit, setEdit] = useState(false); const [d, setD] = useState(value ?? ''); const { notify } = useFeedback(); const late = Boolean(value && !started && value < new Date().toLocaleDateString('sv-SE'));
  const save = useSave(() => rpc('set_tower_plans', { p_project: p.id, p_items: [{ number: t.number, date: d }] }), ['ops']);
  return <div className="grid grid-cols-[130px_1fr] gap-3 py-1 items-center"><dt className="text-muted">Montagem prevista</dt><dd>{edit ? <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { setEdit(false); notify(d ? 'Data prevista salva.' : 'Data prevista retirada.'); }, onError: (x) => notify(message(x), true) }); }}><input type="date" autoFocus aria-label="Data prevista de montagem" className="input" value={d} onChange={(e) => setD(e.target.value)} /><Button type="submit" variant="primary" busy={save.isPending}>Salvar</Button></form>
    : <>{value ? <span className={late ? 'text-red-700 font-semibold' : ''}>{date(value)}{late && ', em atraso'}</span> : 'Não programada'}{can && <button type="button" className="ml-2 font-semibold text-brand-dark" onClick={() => { setD(value ?? ''); setEdit(true); }}>{value ? 'Alterar' : 'Programar'}</button>}</>}</dd></div>;
}
/** Liberar garante o material: os volumes que fecham a torre ficam destinados a ela. */
function Release({ t, ready, onClose }: { t: Tower; ready: boolean; onClose: () => void }) {
  const full = ready || (t.status === 'calculated' && t.received >= t.needed && t.needed > 0);
  const [note, setNote] = useState('');
  const { notify } = useFeedback();
  const save = useSave(() => rpc('release_tower', { p_tower: t.id, p_note: note }), ['ops']);
  return <Modal title={`${full ? 'Reservar material da' : 'Liberar com pendência a'} torre ${t.number}`} width="480px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={!full && !note.trim()} onClick={() => save.mutate(undefined, { onSuccess: () => { notify(full ? `Material reservado para a torre ${t.number}.` : `Torre ${t.number} liberada com pendência.`); onClose(); } })}>{full ? 'Reservar' : 'Liberar com pendência'}</Button></>}>
    <FormError error={save.error} /><p className="mb-4">{full ? 'O material está completo. A reserva garante que ele não vá para outra torre. Ao iniciar a montagem, o sistema reserva sozinho.' : 'O material desta torre não está completo. A liberação exige justificativa e fica registrada.'}</p>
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
