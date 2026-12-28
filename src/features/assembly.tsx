import { useState } from 'react';
import { DataTable, Progress, type Col } from '../components/DataTable';
import { WithProject } from '../components/common';
import { Link } from 'react-router-dom';
import { CalendarDays, Cuboid } from 'lucide-react';
import { Badge, Button, Facts, Field, FormError, Modal, PageTitle, State, useFeedback } from '../components/ui';
import { useOptions, useSave } from '../lib/api';
import { date, num, qty } from '../lib/format';
import { toDate } from '../importers/entries';
import { useCan } from '../lib/session';
import { SITUATION, useLine } from '../lib/logistics';
import { rpc, useTowers, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';
import { SituationBadge, TowerSheet, geometry } from './tower';

export const Assembly = () => <><PageTitle title="Montagem" text="Disponibilidade de material, programação e avanço físico de cada torre." /><WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject></>;
function Page({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useTowers(p.id); const { data: options = [] } = useOptions(); const line = useLine(p.id).data?.by;
  const list = options.filter((o) => o.domain === 'assembly_status'); const none = list.find((o) => o.stage === 'not_started');
  const status = (t: Tower) => list.find((o) => o.id === t.assembly) ?? none;
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [st, setSt] = useState(''); const [open, setOpen] = useState<string | null>(null); const [plan, setPlan] = useState(false); const can = useCan(); const today = new Date().toLocaleDateString('sv-SE');
  const rows = (data ?? []).filter((t) => t.number.includes(q.trim()) && (!type || t.type === type) && (!st || status(t)?.id === st));
  const cols: Col<Tower>[] = [{ key: 'n', label: 'Torre', value: (t) => t.number }, { key: 't', label: 'Tipo', value: (t) => t.type }, { key: 'g', label: 'Extensão e apoio', value: geometry, className: 'whitespace-nowrap' }, { key: 'l', label: 'Material', value: (t) => { const x = line?.get(t.id); return x?.apt ? 'Completo' : x?.need ? 'Falta material' : 'Sem cálculo'; }, render: (t) => { const x = line?.get(t.id); return x?.apt ? <Badge color="green">Completo</Badge> : x?.need ? <Badge color="red">Falta material</Badge> : <Badge>Sem cálculo</Badge>; } },
    { key: 'o', label: 'Situação', value: (t) => { const s = line?.get(t.id)?.s; return s && SITUATION[s].label; }, render: (t) => <SituationBadge s={line?.get(t.id)?.s} /> }, { key: 's', label: 'Apontamento', value: (t) => status(t)?.label, render: (t) => { const o = status(t); return o && <Badge color={o.color}>{o.label}</Badge>; } }, { key: 'r', label: 'Liberada', value: (t) => (t.released ? 'Sim' : line?.get(t.id)?.apt ? 'Automática' : 'Não') }, { key: 'pl', label: 'Previsão', value: (t) => line?.get(t.id)?.plan, render: (t) => { const x = line?.get(t.id), late = x?.plan && x.plan < today && x.s !== 'assembly' && x.s !== 'done'; return x?.plan && <span className={late ? 'text-red-700 font-semibold' : ''}>{date(x.plan)}</span>; } }, { key: 'p', label: 'Avanço físico', value: (t) => t.progress, render: (t) => <Progress value={t.progress} total={100} /> }];
  const cur = data?.find((t) => t.id === open); const states = [...(line?.values() ?? [])], sit = (s: string) => states.filter((x) => x.s === s).length, late = states.filter((x) => x.plan && x.plan < today && x.s !== 'assembly' && x.s !== 'done').length;
  return <><Facts items={[['Aptas para montagem', num(sit('apt')), 'liberadas automaticamente', 'good'], ['Com pendência', num(sit('pending')), 'falta material', sit('pending') ? 'bad' : undefined], ['Em montagem', num(sit('assembly'))], ['Concluídas', num(sit('done')), data && `de ${num(data.length)} torres`], ['Em atraso', num(late), 'passaram da data prevista', late ? 'warn' : undefined]]} /><div className="panel"><div className="bar"><input className="input max-w-56" aria-label="Filtrar por torre" placeholder="Número da torre" value={q} onChange={(e) => setQ(e.target.value)} />
    <select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set((data ?? []).map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select><select className="input max-w-60" aria-label="Situação da montagem" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todas as situações</option>{list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select>{can('assembly.release', p.id) && <Button className="ml-auto" onClick={() => setPlan(true)}><CalendarDays size={16} />Programar montagem</Button>}</div>
    <State loading={isLoading} error={error} retry={refetch} empty={data && !data.length && 'Importe a lista de construção para acompanhar a montagem.'}><DataTable rows={rows} cols={cols} onRow={(t) => setOpen(t.id)} exportName={`${p.code} montagem`} actions={(t) => <Link to={`/ambiente?torre=${t.id}`} aria-label={`Ver a torre ${t.number} no 3D`} title="Ver no 3D" className="inline-block p-1.5 rounded-sm text-muted hover:bg-head hover:text-ink"><Cuboid size={15} /></Link>} footer={`${qty(rows.length, 'torre', 'torres')} · ${num(rows.filter((t) => status(t)?.stage === 'done').length)} concluídas`} /></State></div>{plan && <Planning p={p} towers={data ?? []} onClose={() => setPlan(false)} />}{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</>;
}
/** Datas previstas em lote: duas colunas coladas do Excel, torre e data. */
function Planning({ p, towers, onClose }: { p: Project; towers: Tower[]; onClose: () => void }) {
  const [text, setText] = useState(''); const { notify } = useFeedback(); const known = new Set(towers.map((t) => t.number.toUpperCase()));
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(\S+)[\s;]+(.+)$/); const number = (m?.[1] ?? l).toUpperCase(), day = m ? toDate(m[2].trim()) : null; return { l, number, day, bad: !known.has(number) ? 'torre não encontrada' : !day ? 'data inválida' : '' }; }).filter((r, i) => !(i === 0 && /TORRE/i.test(r.l))); const bad = rows.filter((r) => r.bad);
  const save = useSave(() => rpc<{ saved: number; unknown: string[] }>('set_tower_plans', { p_project: p.id, p_items: rows.map((r) => ({ number: r.number, date: r.day })) }), ['ops']);
  return <Modal title="Programar montagem" width="560px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={!rows.length || bad.length > 0} onClick={() => save.mutate(undefined, { onSuccess: (r) => { notify(`${qty(r.saved, 'torre programada', 'torres programadas')}.`); onClose(); } })}>{rows.length ? `Salvar ${qty(rows.length, 'data', 'datas')}` : 'Salvar'}</Button></>}><FormError error={save.error} />
    <Field label="Torre e data prevista" hint="Cole do Excel duas colunas: número da torre e data. Uma torre por linha.">{(i) => <textarea id={i} rows={10} className="input font-mono" placeholder={'1/1\t15/01/2027\n1/2\t16/01/2027'} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
    {bad.length > 0 && <p className="mt-2 text-red-700">{qty(bad.length, 'linha para corrigir', 'linhas para corrigir')}: {bad.slice(0, 5).map((r) => `${r.l} (${r.bad})`).join('; ')}{bad.length > 5 && ' e outras'}.</p>}</Modal>;
}
