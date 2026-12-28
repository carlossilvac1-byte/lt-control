import { Suspense, lazy, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, Crosshair, Grid3x3, Map as MapIcon, Mountain, Pause, Play, X } from 'lucide-react';
import { WithProject, ton } from '../components/common';
import { Progress } from '../components/DataTable';
import { Button, Drawer, State, useFeedback } from '../components/ui';
import { useOptions, useSave } from '../lib/api';
import { message } from '../lib/errors';
import { CRS, date, num, qty } from '../lib/format';
import { converter } from '../lib/geo';
import { SITUATION, SITUATIONS, lackText, useLine, type Line, type Situation } from '../lib/logistics';
import { rpc, useTowers, type Tower } from '../lib/ops';
import { useCan } from '../lib/session';
import { addDays, daysBetween, eventsIn, situationAt, usePoints, useTimeline, type Point } from '../lib/twin';
import type { Project } from '../lib/types';
import { measured } from '../three/tower';
import { Gaps, stepOf } from './prepare';
import { Canvas, useScene } from './scene';
import { TowerSheet } from './tower';

const LineMap = lazy(() => import('./lineMap'));
type View = '' | '3d' | 'grade';
const VIEWS: [View, string, typeof MapIcon][] = [['', 'Mapa', MapIcon], ['3d', '3D', Mountain], ['grade', 'Grade', Grid3x3]];
const STRETCH = 50;

export const Integrated = () => <WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject>;
function Page({ p }: { p: Project }) {
  const { tab = '' } = useParams(); const view = (VIEWS.some(([v]) => v === tab) ? tab : '') as View; const go = useNavigate(); const [params, setParams] = useSearchParams();
  const T = useTowers(p.id), G = usePoints(p.id), L = useLine(p.id); const can = useCan();
  const [type, setType] = useState(''); const [off, setOff] = useState(new Set<Situation>()); const [part, setPart] = useState(-1); const [q, setQ] = useState(''); const [base, setBase] = useState<'map' | 'satellite'>('map'); const [clock, setClock] = useState(false); const [then, setThen] = useState<Map<string, Situation> | null>(null); const [crs, setCrs] = useState<number | null | undefined>(undefined);
  const open = params.get('torre'); const setOpen = (id: string | null) => setParams((o) => { const n = new URLSearchParams(o); if (id) n.set('torre', id); else n.delete('torre'); return n; }, { replace: true });
  const towers = useMemo(() => T.data ?? [], [T.data]); const now = L.data?.by; const sit = (t: Tower): Situation => (then ? then.get(t.id) : now?.get(t.id)?.s) ?? 'none';
  const parts = useMemo(() => { const out: { name: string; ids: string[] }[] = []; for (const lot of new Set(towers.map((t) => t.lot))) { const l = towers.filter((t) => t.lot === lot); for (let i = 0; i < l.length; i += STRETCH) { const x = l.slice(i, i + STRETCH); out.push({ name: `${x[0].number} a ${x.at(-1)!.number}`, ids: x.map((t) => t.id) }); } } return out; }, [towers]);
  const chosen = useMemo(() => (part >= 0 ? new Set(parts[part]?.ids) : null), [part, parts]);
  const scope = towers.filter((t) => (!type || t.type === type) && (!chosen || chosen.has(t.id))); const count = (s: Situation) => scope.filter((t) => sit(t) === s).length; const inScope = new Set(scope.map((t) => t.id)); const hidden = (t: Tower) => !inScope.has(t.id) || off.has(sit(t));
  const cur = towers.find((t) => t.id === open); const found = q.trim() ? towers.find((t) => t.number.toLowerCase() === q.trim().toLowerCase()) : undefined; useEffect(() => { if (found) setOpen(found.id); }, [found?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => { const i = towers.findIndex((t) => t.id === open), n = towers[i + d]; if (n) setOpen(n.id); };
  const text = (t: Tower) => { const x = now?.get(t.id), s = sit(t); return `${SITUATION[s].label}${!then && s === 'pending' && lackText(x) ? `: ${lackText(x)}` : ''}`; };
  const epsg = crs === undefined ? p.crs_epsg : crs; const lost = (G.data ?? []).filter((g) => g.x == null || g.y == null).length;
  if (T.isLoading || L.isLoading || T.error || L.error) return <State loading={!T.error && !L.error} error={T.error ?? L.error} retry={() => { T.refetch(); L.refetch(); }} />;
  if (!towers.length) return <div className="panel m-6 p-6 max-w-2xl"><h1 className="text-lg font-semibold mb-2">Ambiente Integrado</h1><p>A linha aparece aqui assim que a lista de construção for importada em <Link className="font-semibold text-brand-dark" to="/composicao/lista">Composição de Torres</Link>.</p></div>;
  return <div className="h-[calc(100dvh-56px)] min-h-[460px] flex flex-col"><h1 className="sr-only">Ambiente Integrado</h1>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-white border-b border-line">
      <div className="flex rounded border border-[#c3ccd6] overflow-hidden" role="group" aria-label="Visualização">{VIEWS.map(([v, l, Icon]) => <button key={v} type="button" aria-pressed={view === v} onClick={() => go({ pathname: `/ambiente${v && `/${v}`}`, search: params.toString() })} className={`h-9 px-3 inline-flex items-center gap-1.5 ${view === v ? 'bg-petrol text-white font-semibold' : 'bg-white hover:bg-canvas'}`}><Icon size={15} />{l}</button>)}</div>
      <input className="input w-32" aria-label="Localizar torre" placeholder="Nº da torre" list="all-towers" value={q} onChange={(e) => setQ(e.target.value)} /><datalist id="all-towers">{towers.map((t) => <option key={t.id} value={t.number}>{t.type}</option>)}</datalist>
      <select className="input w-42" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set(towers.map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select>
      <select className="input w-44" aria-label="Trecho" value={part} onChange={(e) => setPart(Number(e.target.value))}><option value={-1}>Linha inteira</option>{parts.map((x, i) => <option key={x.name} value={i}>{x.name}</option>)}</select>
      {view === '' && epsg && <select className="input w-28" aria-label="Fundo do mapa" value={base} onChange={(e) => setBase(e.target.value as 'map')}><option value="map">Mapa</option><option value="satellite">Satélite</option></select>}
      {view === '' && can('project.manage', p.id) && crs === undefined && <Button onClick={() => setCrs(p.crs_epsg)}><Crosshair size={15} />Posição no mapa</Button>}
      <Button variant={clock ? 'primary' : 'secondary'} aria-pressed={clock} className="ml-auto" onClick={() => { setClock(!clock); setThen(null); }}><Clock size={15} />Linha do tempo</Button></div>
    <div className="relative flex grow min-h-0"><div className="relative grow min-w-0 isolate">
      {view === 'grade' ? <GridView towers={towers} hidden={hidden} sit={sit} text={text} open={open} onPick={setOpen} /> : <State loading={G.isLoading} error={G.error} retry={G.refetch}>{view === '3d' ? <Line3D towers={towers} geo={G.data ?? []} line={L.data!} sit={sit} hidden={hidden} text={text} open={open} range={chosen ? [...chosen] : null} onPick={setOpen} onReset={() => { setPart(-1); setOpen(null); setQ(''); }} />
        : <Suspense fallback={<State loading />}><LineMap towers={towers.flatMap((t) => { const g = G.data?.find((x) => x.id === t.id), s = sit(t); return g ? [{ ...g, number: t.number, lot: t.lot, type: t.type, status: text(t), color: SITUATION[s].hex, hidden: hidden(t), front: s !== 'none' }] : []; })} crs={epsg} base={base} onPick={setOpen} focus={open} range={chosen ? [...chosen] : undefined} /></Suspense>}</State>}
      <Summary line={L.data!} scope={scope} count={count} off={off} toggle={(s) => setOff((o) => { const n = new Set(o); if (!n.delete(s)) n.add(s); return n; })} lost={view === 'grade' ? 0 : lost} past={Boolean(then) || part >= 0} title={type || (part >= 0 ? parts[part].name : '')} />
      {view === '' && !epsg && crs === undefined && <p className="absolute right-3 top-3 z-[500] max-w-72 p-3 rounded bg-amber-50 border border-amber-200 text-amber-900"><strong>Planta em UTM, sem conversão.</strong> Informe o sistema de referência em Posição no mapa para ver a linha sobre o mapa.</p>}
      {crs !== undefined && <Position p={p} value={crs} set={setCrs} points={G.data ?? []} />}</div>
      {cur && <TowerSheet docked onStep={step} tower={cur} p={p} onClose={() => { setOpen(null); setQ(''); }} />}
    </div>
    {clock && <TimeBar p={p} line={L.data!} onTime={setThen} />}</div>;
}

/** Visão consolidada sobre o mapa: contagem por situação, que também filtra, e o que mais impede a montagem. */
const BRIEF: Record<Situation, string> = { apt: 'Aptas', pending: 'Pendência', assembly: 'Em montagem', done: 'Concluídas', none: 'Não iniciadas' };
function Summary({ line, scope, count, off, toggle, lost, past, title }: { line: Line; scope: Tower[]; count: (s: Situation) => number; off: Set<Situation>; toggle: (s: Situation) => void; lost: number; past: boolean; title: string }) {
  const [more, setMore] = useState(false); const types = new Set(scope.map((t) => t.type)); const gaps = line.gaps.filter((g) => g.blocks > 0 && types.has(g.type)); const steps = line.types.filter((t) => types.has(t.type) && stepOf(t)); const waiting = scope.filter((t) => steps.some((s) => s.type === t.type)).length;
  return <section aria-label="Situação da linha" className="absolute left-3 top-3 z-[500] w-64 max-sm:w-auto max-sm:left-2 max-sm:right-2 max-sm:top-2 rounded bg-white/95 border border-line shadow-sm max-h-[calc(100%-24px)] overflow-y-auto"><div className="px-3 pt-2.5 pb-1 max-sm:flex max-sm:flex-row-reverse max-sm:justify-between max-sm:items-baseline max-sm:pt-1"><p className="text-muted">{title || 'Linha inteira'}</p><p><span className="text-2xl font-semibold">{num(count('apt'))}</span> <span className="text-muted">aptas de {num(scope.length)} torres</span></p></div>
    <ul className="px-1.5 pb-1.5 max-sm:flex max-sm:flex-wrap max-sm:gap-x-1">{SITUATIONS.map((s) => <li key={s}><button type="button" aria-pressed={!off.has(s)} title={SITUATION[s].help} onClick={() => toggle(s)} className={`w-full flex items-center gap-2 max-sm:gap-1.5 px-1.5 py-1 rounded hover:bg-canvas text-left ${off.has(s) ? 'text-muted line-through' : ''}`}><span className="size-3 rounded-full shrink-0" style={{ background: off.has(s) ? '#fff' : SITUATION[s].hex, boxShadow: `inset 0 0 0 1.5px ${SITUATION[s].hex}` }} /><span className="grow max-sm:hidden">{SITUATION[s].plural}</span><span className="sm:hidden">{BRIEF[s]}</span><strong className="tabular-nums">{num(count(s))}</strong></button></li>)}</ul>
    {!past && gaps.length > 0 && <div className="border-t border-line px-3 py-2 max-sm:hidden"><p className="font-semibold mb-1">O que mais impede a montagem</p><ul className="space-y-1">{gaps.slice(0, 3).map((g) => <li key={`${g.type}${g.volume_id}`} className="flex justify-between gap-2"><span className="truncate" title={g.label}>{g.volume_id ? short(g.label) : `Pino - ${g.type}`}</span><span className="text-red-700 font-semibold whitespace-nowrap">{qty(g.blocks, 'torre', 'torres')}</span></li>)}</ul><button type="button" className="mt-1.5 font-semibold text-brand-dark" onClick={() => setMore(true)}>Ver todos os materiais</button></div>}
    {!past && waiting > 0 && <p className="border-t border-line px-3 py-2 max-sm:py-1 text-amber-900 bg-amber-50">{qty(waiting, 'torre ainda fora', 'torres ainda fora')} da conta. <Link className="font-semibold underline" to="/composicao">Resolver</Link></p>}
    {lost > 0 && <p className="border-t border-line px-3 py-2 text-amber-800">{qty(lost, 'torre sem coordenada', 'torres sem coordenada')}.</p>}
    {more && <Drawer title={`O que impede a montagem${title && types.size === 1 ? ` · ${[...types][0]}` : ''}`} width="680px" onClose={() => setMore(false)}><Gaps gaps={line.gaps.filter((g) => types.has(g.type))} /></Drawer>}</section>;
}
export const short = (l: string) => l.replace(/^EMB \S+ \((.*)\) \(VOL\.(\d+)\/\d+\)$/, '$1 · vol. $2');

/** Todas as torres na ordem da linha, como o mapa visual da planilha, com o resumo por tipo. */
function GridView({ towers, hidden, sit, text, open, onPick }: { towers: Tower[]; hidden: (t: Tower) => boolean; sit: (t: Tower) => Situation; text: (t: Tower) => string; open: string | null; onPick: (id: string) => void }) {
  const types = [...new Set(towers.map((t) => t.type))].map((type) => { const l = towers.filter((t) => t.type === type); const n = (s: Situation) => l.filter((t) => sit(t) === s).length; return { type, all: l.length, ok: n('apt') + n('assembly') + n('done') }; }).sort((a, b) => b.all - a.all); const sum = types.reduce((a, t) => a + t.ok, 0);
  const cls: Record<Situation, string> = { apt: 'bg-green-700 border-green-700 text-white', pending: 'bg-red-100 border-red-300 text-red-900', assembly: 'bg-blue-600 border-blue-600 text-white', done: 'bg-violet-600 border-violet-600 text-white', none: 'bg-slate-100 border-slate-300 text-slate-700' };
  return <div className="absolute inset-0 overflow-y-auto bg-canvas p-3 pl-[262px] max-sm:pl-3 max-sm:pt-48"><div className="grid gap-1 grid-cols-[repeat(auto-fill,minmax(50px,1fr))]">{towers.filter((t) => !hidden(t)).map((t) => { const s = sit(t); return <button key={t.id} type="button" onClick={() => onPick(t.id)} title={`${t.number} · ${t.type} · ${text(t)}`} aria-label={`Torre ${t.number}, ${t.type}, ${text(t)}`} aria-pressed={open === t.id} className={`h-7 rounded-sm border text-[13px] tabular-nums hover:ring-2 hover:ring-brand ${cls[s]} ${open === t.id ? 'ring-2 ring-navy' : ''}`}>{t.number}</button>; })}</div>
    <div className="panel mt-4 max-w-2xl"><table className="w-full" aria-label="Resumo por tipo"><thead><tr>{['Tipo', 'Necessário', 'Aptas ou montadas', 'Falta', 'Avanço'].map((h, i) => <th key={h} className={`th ${i && i < 4 ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{[...types, { type: 'Total', all: towers.length, ok: sum }].map((x) => <tr key={x.type} className={x.type === 'Total' ? 'font-semibold' : ''}><td className="td">{x.type}</td><td className="td text-right">{num(x.all)}</td><td className="td text-right">{num(x.ok)}</td><td className="td text-right">{num(x.all - x.ok)}</td><td className="td"><Progress value={x.ok} total={x.all} /></td></tr>)}</tbody></table></div></div>;
}

function Line3D({ towers, geo, line, sit, hidden, text, open, range, onPick, onReset }: { towers: Tower[]; geo: Point[]; line: Line; sit: (t: Tower) => Situation; hidden: (t: Tower) => boolean; text: (t: Tower) => string; open: string | null; range: string[] | null; onPick: (id: string) => void; onReset: () => void }) {
  const pick = useRef(onPick); pick.current = onPick; const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null); const s = useScene((lib, el) => lib.lineScene(el, { pick: (id) => pick.current(id), hover: (id, x, y) => setTip((o) => (id ? { id, x, y } : o && null)) }));
  const shapes = useMemo(() => new Map(line.types.map((t) => [t.type, t.shape])), [line]); const byId = new Map(towers.map((t) => [t.id, t])); const pos = useMemo(() => new Map(geo.map((g) => [g.id, g])), [geo]); const color = (t: Tower) => ({ color: SITUATION[sit(t)].hex, hidden: hidden(t) });
  const key = `${towers.map((t) => t.id).join()}|${JSON.stringify([...shapes])}`; const paint = towers.map((t) => `${sit(t)}${hidden(t) ? 1 : 0}`).join();
  useEffect(() => { s.scene?.show(towers.flatMap((t) => { const g = pos.get(t.id); return g?.x != null && g.y != null ? [{ t, p: { ...g, x: Number(g.x), y: Number(g.y), z: g.z == null ? null : Number(g.z), total: g.total == null ? null : Number(g.total) }, shape: shapes.get(t.type), ...color(t) }] : []; })); }, [s.scene, key, pos]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { s.scene?.recolor((id) => color(byId.get(id)!)); }, [s.scene, paint]); // eslint-disable-line react-hooks/exhaustive-deps
  const zone = range?.join(); useEffect(() => { if (range) s.scene?.range(range); else s.scene?.overview(); }, [s.scene, zone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) s.scene?.go(open); }, [s.scene, open]); const t = tip && byId.get(tip.id); const real = line.types.length > 0 && line.types.every((x) => measured(x.guyed ? 'guyed' : 'self_supporting', x.shape));
  return <Canvas s={s} label="Linha de transmissão em 3D" className="h-full min-h-0!">{t && <p className="pointer-events-none absolute z-10 px-2 py-1 rounded bg-navy text-white whitespace-nowrap" style={{ left: tip!.x + 14, top: tip!.y + 10 }}>Torre {t.number} · {t.type} · {text(t)}</p>}
    <div className="absolute right-3 top-3 max-sm:top-auto max-sm:bottom-14"><Button onClick={() => { setTip(null); onReset(); s.scene?.overview(); }}>Ver linha inteira</Button></div>
    <p className="absolute right-3 bottom-3 max-w-80 px-3 py-2 rounded bg-white/95 border border-line text-muted">{real ? 'Torres com as medidas da lista e do desenho de cada tipo.' : <><strong className="text-amber-900">Representação simplificada.</strong> <span className="max-sm:hidden">Alturas, extensões, pernas e mastros são de cada torre. Larguras e mísulas são ilustrativas.</span></>} <span className="max-sm:hidden">O terreno liga as cotas das torres.</span></p></Canvas>;
}

/** Escolha do sistema de referência vendo o resultado no mapa antes de salvar. */
function Position({ p, value, set, points }: { p: Project; value: number | null; set: (v: number | null | undefined) => void; points: Point[] }) {
  const { notify } = useFeedback(); const save = useSave(() => rpc('set_project_crs', { p_project: p.id, p_epsg: value }), ['projects', 'ops']); const placed = points.filter((g) => g.x != null && g.y != null); const conv = converter(value); const at = (g?: Point) => { const l = g && conv?.(Number(g.x), Number(g.y)); return l ? `${Math.abs(l[0]).toFixed(3).replace('.', ',')}° ${l[0] < 0 ? 'S' : 'N'}, ${Math.abs(l[1]).toFixed(3).replace('.', ',')}° ${l[1] < 0 ? 'O' : 'L'}` : ''; };
  return <section aria-label="Posição no mapa" className="absolute right-3 top-3 z-[500] w-80 max-w-[calc(100%-24px)] p-4 rounded bg-white border border-line shadow-lg"><div className="flex justify-between"><h2 className="font-semibold">Posição no mapa</h2><button type="button" aria-label="Fechar posição" onClick={() => set(undefined)}><X size={17} /></button></div>
    <p className="text-muted my-2">Escolha o sistema de referência que consta na documentação da engenharia e confira no mapa se a linha caiu no lugar certo.</p><select className="input" aria-label="Sistema de referência" value={value ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)}><option value="">Não confirmado</option>{CRS.map((c) => <option key={c.epsg} value={c.epsg}>{c.label}</option>)}</select>
    {conv && placed.length > 0 && <dl className="mt-3 grid grid-cols-[70px_1fr] gap-y-1"><dt className="text-muted">Início</dt><dd>{at(placed[0])}</dd><dt className="text-muted">Fim</dt><dd>{at(placed.at(-1))}</dd></dl>}
    <div className="flex justify-end gap-2 mt-4"><Button onClick={() => set(undefined)}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={value === p.crs_epsg} onClick={() => save.mutate(undefined, { onSuccess: () => { notify('Posição da linha salva.'); setTimeout(() => set(undefined), 600); }, onError: (e) => notify(message(e), true) })}>Salvar posição</Button></div></section>;
}

// ------------------------------------------------------------ 4D
function TimeBar({ p, line, onTime }: { p: Project; line: Line; onTime: (m: Map<string, Situation> | null) => void }) {
  const H = useTimeline(p.id); const { data: options = [] } = useOptions(); const today = new Date().toLocaleDateString('sv-SE');
  const days = useMemo(() => [...new Set([...(H.data?.material ?? []), ...(H.data?.assembly ?? []), ...(H.data?.receipts ?? [])].map((x) => x[0]).concat(line.towers.flatMap((t) => t.ready_on ?? [])))].sort(), [H.data, line]);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [day, setDay] = useState(''); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(3); const a = from || days[0] || today, last = days.at(-1) ?? today, b = to || (last > today ? last : today), now = !day || day > b ? b : day < a ? a : day; const total = Math.max(0, daysBetween(a, b));
  useEffect(() => { if (!playing) return; if (now >= b) { setPlaying(false); return; } const t = setTimeout(() => setDay(addDays(now, Math.max(1, Math.round(total / 400)))), 260 / speed); return () => clearTimeout(t); }, [playing, now, b, speed, total]);
  const shown = useDeferredValue(now); const cb = useRef(onTime); cb.current = onTime; useEffect(() => { if (H.data) cb.current(shown >= today ? null : situationAt(line, H.data, options, shown)); }, [H.data, line, options, shown, today]); useEffect(() => () => cb.current(null), []);
  const E = useMemo(() => (H.data ? { day: eventsIn(line, H.data, options, shown, shown), all: eventsIn(line, H.data, options, a, shown) } : null), [H.data, line, options, shown, a]);
  if (H.isLoading || H.error) return <div className="bg-white border-t border-line"><State loading={H.isLoading} error={H.error} retry={H.refetch} /></div>;
  if (!days.length) return <p className="bg-white border-t border-line p-3 text-muted">A linha do tempo começa no primeiro recebimento, saída ou apontamento. O sistema só usa registros reais.</p>;
  const facts = (e: NonNullable<typeof E>['day']) => ([[e.received, 'volume recebido', 'volumes recebidos', ` (${ton(e.weight)})`], [e.apt, 'torre com material completo', 'torres com material completo'], [e.shipped, 'volume expedido', 'volumes expedidos'], [e.delivered, 'volume no canteiro', 'volumes no canteiro'], [e.released, 'torre liberada', 'torres liberadas'], [e.started, 'montagem iniciada', 'montagens iniciadas'], [e.done, 'montagem concluída', 'montagens concluídas']] as [number, string, string, string?][]).filter(([n]) => n > 0).map(([n, a, b, x]) => `${qty(n, a, b)}${x ?? ''}`).join(' · ');
  const move = (d: string) => { setPlaying(false); setDay(d); };
  return <section aria-label="Linha do tempo 4D" className="bg-white border-t border-line px-3 py-2"><div className="flex flex-wrap items-center gap-2"><Button aria-label="Registro anterior" className="px-2!" onClick={() => move([...days].reverse().find((d) => d < now) ?? a)}><ChevronLeft size={16} /></Button><Button variant="primary" aria-label={playing ? 'Pausar' : 'Reproduzir'} className="px-3!" onClick={() => { if (!playing && now >= b) setDay(a); setPlaying(!playing); }}>{playing ? <Pause size={16} /> : <Play size={16} />}</Button><Button aria-label="Próximo registro" className="px-2!" onClick={() => move(days.find((d) => d > now) ?? b)}><ChevronRight size={16} /></Button>
      <strong className="text-base tabular-nums w-24 text-center">{date(now)}</strong><input type="range" aria-label="Data na linha do tempo" className="grow min-w-40 accent-[#12756b]" min={0} max={total} value={daysBetween(a, now)} onChange={(e) => move(addDays(a, Number(e.target.value)))} />
      <label className="flex items-center gap-1.5">De<input type="date" className="input w-36" max={b} value={a} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label><label className="flex items-center gap-1.5">até<input type="date" className="input w-36" min={a} value={b} onChange={(e) => e.target.value && setTo(e.target.value)} /></label><select className="input w-28" aria-label="Velocidade" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}><option value={1}>Lenta</option><option value={3}>Normal</option><option value={10}>Rápida</option></select></div>
    <p className="mt-1.5"><strong>Neste dia:</strong> {E && (facts(E.day) || 'nenhum registro')}</p><p className="text-muted">No período até aqui: {E && (facts(E.all) || 'nenhum registro')}</p></section>;
}

