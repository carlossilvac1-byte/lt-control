import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { Tabs, WithProject, kg, m, shortVolume, STATE, ton } from '../components/common';
import { Progress } from '../components/DataTable';
import { Badge, Button, PageTitle, State } from '../components/ui';
import { useOptions } from '../lib/api';
import { crsLabel, date, num, qty } from '../lib/format';
import { useCross } from '../lib/logistics';
import { useDetail, useLocations, useTowers, type Location, type Tower, type TowerSheet as Sheet } from '../lib/ops';
import { useCan } from '../lib/session';
import { HEX, LOGISTIC, MATERIAL, addDays, assemblyList, daysBetween, logisticKey, snapshot, usePoints, useReport, useTimeline, type Mode, type Status, type YardVolume } from '../lib/twin';
import type { Option, Project } from '../lib/types';
import type * as Scenes from '../three/scenes';
import type { Part } from '../three/tower';
import { locationName } from './stock';
import { TowerSheet, geometry, logistic } from './tower';

const LineMap = lazy(() => import('./lineMap'));
export function Twin() {
  const { tab = '' } = useParams();
  return <><PageTitle title="Ambiente 3D/4D" /><Tabs base="/ambiente-3d" items={[['', 'Mapa da linha'], ['evolucao', 'Evolução 4D'], ['torres', 'Torres 3D'], ['patio', 'Pátio 3D']]} />
    <WithProject>{(p) => tab === 'evolucao' ? <Evolution key={p.id} p={p} /> : tab === 'torres' ? <Towers3D key={p.id} p={p} /> : tab === 'patio' ? <Yard key={p.id} p={p} /> : <MapView key={p.id} p={p} />}</WithProject></>;
}

/** Carrega o motor 3D só quando a tela é aberta. */
function useScene<S extends { dispose: () => void }>(make: (lib: typeof Scenes, el: HTMLDivElement) => S) {
  const el = useRef<HTMLDivElement>(null); const [scene, setScene] = useState<S | null>(null); const [error, setError] = useState(''); const fn = useRef(make);
  useEffect(() => {
    let s: S | undefined, off = false;
    import('../three/scenes').then((lib) => { if (!off && el.current) { s = fn.current(lib, el.current); setScene(s); } }).catch(() => setError('Este navegador ou computador não abriu a visualização 3D. Atualize o navegador ou ative a aceleração gráfica.'));
    return () => { off = true; s?.dispose(); setScene(null); };
  }, []);
  return { el, scene, error };
}
const Canvas = ({ s, label, children, className = 'h-[calc(100vh-300px)]' }: { s: { el: React.RefObject<HTMLDivElement | null>; scene: unknown; error: string }; label: string; children?: ReactNode; className?: string }) => (
  <div className={`relative min-h-96 ${className}`}><div ref={s.el} role="img" aria-label={label} className="absolute inset-0 overflow-hidden" />{s.error ? <p className="absolute inset-0 grid place-content-center p-6 text-center text-red-700 bg-white">{s.error}</p> : !s.scene && <div className="absolute inset-0"><State loading /></div>}{children}</div>);
const Simplified = () => <p className="absolute left-3 top-3 max-w-64 px-3 py-2 rounded bg-white/95 border border-amber-300 text-amber-900"><strong>Representação simplificada.</strong> Alturas, extensão, pernas e mastros vêm da lista. O restante do desenho é ilustrativo.</p>;

/** Legenda que também filtra: clicar esconde ou mostra a situação. */
function Legend({ items, count, off, toggle }: { items: Status[]; count: Map<string, number>; off: Set<string>; toggle: (k: string) => void }) {
  return <div className="flex flex-wrap gap-x-1 gap-y-1" role="group" aria-label="Situações visíveis">{items.filter((s) => count.get(s.key) || off.has(s.key)).map((s) => <button key={s.key} type="button" aria-pressed={!off.has(s.key)} onClick={() => toggle(s.key)} className={`inline-flex items-center gap-1.5 px-2 py-1 rounded hover:bg-canvas ${off.has(s.key) ? 'text-muted line-through' : ''}`}>
    <span className="size-2.5 rounded-full" style={{ background: off.has(s.key) ? '#fff' : HEX[s.color], boxShadow: `inset 0 0 0 1.5px ${HEX[s.color]}` }} />{s.label} <strong>{num(count.get(s.key) ?? 0)}</strong></button>)}</div>;
}
const useOff = () => { const [off, set] = useState(new Set<string>()); return { off, reset: () => set(new Set()), toggle: (k: string) => set((o) => { const s = new Set(o); if (!s.delete(k)) s.add(k); return s; }) }; };
const ModeSelect = ({ mode, set }: { mode: Mode; set: (m: Mode) => void }) => <select className="input w-52 shrink-0" aria-label="Colorir por" value={mode} onChange={(e) => set(e.target.value as Mode)}><option value="assembly">Situação da montagem</option><option value="logistic">Situação do material</option></select>;
const statusOf = (t: Tower, mode: Mode, options: Option[], ready?: Set<string>) => { const list = mode === 'logistic' ? (ready ? MATERIAL : LOGISTIC) : assemblyList(options); const k = logisticKey(t); const key = mode === 'logistic' ? (ready && !['none', 'shipped', 'delivered'].includes(k) ? (ready.has(t.id) ? 'ready' : 'lack') : k) : t.assembly ?? options.find((o) => o.domain === 'assembly_status' && o.stage === 'not_started')?.id; return list.find((s) => s.key === key) ?? { key: '', label: 'Carregando', color: 'slate' as const }; };
const NONE = new Set<string>();
const tally = (keys: string[]) => keys.reduce((a, k) => a.set(k, (a.get(k) ?? 0) + 1), new Map<string, number>());

function Datum({ p }: { p: Project }) {
  const can = useCan();
  if (p.crs_epsg) return null;
  return <p className="mb-3 p-3 rounded bg-amber-50 text-amber-900"><strong>Planta em UTM, sem conversão.</strong> Para ver a linha sobre mapa e satélite, confirme o sistema de referência das coordenadas com a engenharia{can('project.manage', p.id) ? <> e informe em <Link className="font-semibold underline" to={`/projetos?editar=${p.id}`}>dados do projeto</Link></> : ''}.</p>;
}
function MapView({ p }: { p: Project }) {
  const T = useTowers(p.id), G = usePoints(p.id); const { data: options = [] } = useOptions();
  const ready = useCross(p.id).data?.ready ?? NONE; const [mode, setMode] = useState<Mode>('assembly'); const [base, setBase] = useState<'map' | 'satellite'>('map'); const [type, setType] = useState(''); const [q, setQ] = useState(''); const [open, setOpen] = useState<string | null>(null); const { off, toggle, reset } = useOff();
  const towers = (T.data ?? []).filter((t) => !type || t.type === type); const geo = useMemo(() => new Map(G.data?.map((g) => [g.id, g])), [G.data]);
  const list = towers.flatMap((t) => { const g = geo.get(t.id), s = statusOf(t, mode, options, ready); return g ? [{ ...g, number: t.number, lot: t.lot, type: t.type, status: s.label, color: HEX[s.color], key: s.key, hidden: off.has(s.key), front: s.color !== 'slate' }] : []; });
  const found = towers.find((t) => t.number === q.trim()); const lost = list.filter((t) => t.x == null || t.y == null).length; const cur = T.data?.find((t) => t.id === open);
  return <><Datum p={p} /><div className="panel"><div className="flex flex-wrap gap-3 p-3 items-center border-b border-line"><ModeSelect mode={mode} set={(x) => { setMode(x); reset(); }} />
      <select className="input w-40" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set((T.data ?? []).map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select>
      <input className="input w-40" aria-label="Localizar torre" placeholder="Localizar torre" value={q} onChange={(e) => setQ(e.target.value)} />{q && !found && <span className="text-muted">Torre não encontrada</span>}
      {p.crs_epsg && <><select className="input w-36" aria-label="Fundo do mapa" value={base} onChange={(e) => setBase(e.target.value as 'map')}><option value="map">Mapa</option><option value="satellite">Satélite</option></select><span className="text-muted ml-auto">{crsLabel(p.crs_epsg)}</span></>}</div>
    <State loading={T.isLoading || G.isLoading} error={T.error ?? G.error} retry={() => { T.refetch(); G.refetch(); }} empty={T.data && !T.data.length && 'Importe a lista de construção para ver a linha.'}><Suspense fallback={<State loading />}><LineMap towers={list} crs={p.crs_epsg} base={base} onPick={setOpen} focus={found?.id} /></Suspense></State>
    <div className="p-2 border-t border-line flex flex-wrap items-center"><Legend items={mode === 'logistic' ? MATERIAL : assemblyList(options)} count={tally(list.map((t) => t.key))} off={off} toggle={toggle} />{lost > 0 && <span className="ml-auto px-2 text-amber-800">{qty(lost, 'torre sem coordenada', 'torres sem coordenada')}</span>}</div></div>
    {cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</>;
}

// ------------------------------------------------------------ evolução 4D
function Evolution({ p }: { p: Project }) {
  const T = useTowers(p.id), G = usePoints(p.id), H = useTimeline(p.id); const { data: options = [] } = useOptions();
  const days = useMemo(() => { const d = [...(H.data?.material ?? []), ...(H.data?.assembly ?? []), ...(H.data?.receipts ?? [])].map((x) => x[0]); return [...new Set(d)].sort(); }, [H.data]);
  const [day, setDay] = useState<string | null>(null); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(1); const [mode, setMode] = useState<Mode>('assembly'); const [view, setView] = useState<'map' | 'stretch'>('map'); const [from, setFrom] = useState(0); const [open, setOpen] = useState<string | null>(null); const { off, toggle, reset } = useOff();
  const first = days[0], last = days.at(-1); const now = day ?? last ?? ''; const total = first && last ? daysBetween(first, last) : 0; const at = first ? daysBetween(first, now) : 0;
  useEffect(() => { if (!playing || !last) return; if (now >= last) { setPlaying(false); return; } const t = setTimeout(() => setDay(addDays(now, 1) > last ? last : addDays(now, 1)), 400 / speed); return () => clearTimeout(t); }, [playing, now, last, speed]);
  const state = useMemo(() => (H.data ? snapshot(H.data, now) : new Map()), [H.data, now]);
  const towers = (T.data ?? []).map((t) => { const s = state.get(t.id); return { ...t, received: s?.received ?? 0, shipped: s?.shipped ?? 0, delivered: s?.delivered ?? 0, assembly: s?.assembly ?? null, progress: s?.progress ?? 0 } as Tower; });
  const geo = useMemo(() => new Map(G.data?.map((g) => [g.id, g])), [G.data]);
  const list = towers.flatMap((t) => { const g = geo.get(t.id), s = statusOf(t, mode, options); return g ? [{ ...g, number: t.number, lot: t.lot, type: t.type, status: s.label, color: HEX[s.color], key: s.key, hidden: off.has(s.key), front: s.color !== 'slate' }] : []; });
  const done = towers.filter((t) => options.find((o) => o.id === t.assembly)?.stage === 'done').length; const rc = (H.data?.receipts ?? []).filter((r) => r[0] <= now);
  const names = new Map(towers.map((t) => [t.id, t.number])); const today = H.data ? [...H.data.receipts.filter((r) => r[0] === now).map((r) => `${qty(r[1], 'volume recebido', 'volumes recebidos')} no hub (${ton(r[2])})`),
    ...H.data.material.filter((r) => r[0] === now).map(([, id, h, s, d]) => `Torre ${names.get(id) ?? ''}: ${[h && `${h > 0 ? '+' : ''}${h} reservados`, s && `${s > 0 ? '+' : ''}${s} expedidos`, d && `${d > 0 ? '+' : ''}${d} entregues`].filter(Boolean).join(', ')}`),
    ...H.data.assembly.filter((r) => r[0] === now).map(([, id, s, pct]) => `Torre ${names.get(id) ?? ''}: ${options.find((o) => o.id === s)?.label.toLowerCase()}, ${num(pct)}%`)] : [];
  const go = (d: string) => { setPlaying(false); setDay(d); }; const cur = T.data?.find((t) => t.id === open);
  const start = () => { if (now >= last!) setDay(first); setPlaying(true); };
  return <State loading={T.isLoading || G.isLoading || H.isLoading} error={T.error ?? G.error ?? H.error} retry={() => { T.refetch(); G.refetch(); H.refetch(); }} empty={H.data && !days.length && 'A evolução aparece com o primeiro recebimento, reserva, expedição ou apontamento de montagem. O sistema só usa registros reais.'}>
    <Datum p={p} /><div className="panel"><div className="flex flex-wrap gap-3 p-3 items-center border-b border-line">
      <div className="flex gap-1"><Button aria-label="Ir ao início" className="px-2!" onClick={() => go(first)}><SkipBack size={16} /></Button><Button aria-label="Registro anterior" className="px-2!" onClick={() => go([...days].reverse().find((d) => d < now) ?? first)}><ChevronLeft size={16} /></Button>
        <Button variant="primary" aria-label={playing ? 'Pausar' : 'Reproduzir'} className="px-3!" onClick={() => (playing ? setPlaying(false) : start())}>{playing ? <Pause size={16} /> : <Play size={16} />}</Button><Button aria-label="Próximo registro" className="px-2!" onClick={() => go(days.find((d) => d > now) ?? last!)}><ChevronRight size={16} /></Button><Button aria-label="Ir ao fim" className="px-2!" onClick={() => go(last!)}><SkipForward size={16} /></Button></div>
      <input type="date" aria-label="Data" className="input w-40" min={first} max={last} value={now} onChange={(e) => e.target.value >= first! && e.target.value <= last! && go(e.target.value)} />
      <input type="range" aria-label="Linha do tempo" className="grow min-w-40 accent-[#12756b]" min={0} max={total} value={at} onChange={(e) => go(addDays(first!, Number(e.target.value)))} />
      <select className="input w-28" aria-label="Velocidade" value={speed} onChange={(e) => setSpeed(Number(e.target.value))}><option value={1}>Normal</option><option value={3}>Rápida</option><option value={10}>Muito rápida</option></select></div>
    <div className="flex flex-wrap gap-3 px-3 py-2 items-center border-b border-line"><ModeSelect mode={mode} set={(x) => { setMode(x); reset(); }} /><select className="input w-44" aria-label="Visualização" value={view} onChange={(e) => setView(e.target.value as 'map')}><option value="map">Linha inteira</option><option value="stretch">Trecho em 3D</option></select>
      {view === 'stretch' && <select className="input w-52" aria-label="Início do trecho" value={from} onChange={(e) => setFrom(Number(e.target.value))}>{towers.map((t, i) => i % 10 === 0 && <option key={t.id} value={i}>{t.number} a {towers[Math.min(i + 9, towers.length - 1)].number}</option>)}</select>}
      <span className="ml-auto"><strong>{date(now)}</strong> · {qty(done, 'torre montada', 'torres montadas')} · {num(rc.reduce((a, r) => a + r[1], 0))} volumes recebidos, {ton(rc.reduce((a, r) => a + r[2], 0))}</span></div>
    <div className="grid lg:grid-cols-[1fr_280px]">{view === 'map' ? <Suspense fallback={<State loading />}><LineMap towers={list} crs={p.crs_epsg} base="map" onPick={setOpen} /></Suspense> : <Stretch towers={towers.slice(from, from + 10)} geo={geo} color={(id) => { const x = list.find((t) => t.id === id); return x && !x.hidden ? x.color : '#dbe2e8'; }} onPick={setOpen} />}
      <aside className="border-l border-line p-3 max-h-[calc(100vh-300px)] overflow-y-auto"><h3 className="font-semibold mb-2">Registros do dia</h3>{today.length ? <ul className="space-y-1.5">{today.slice(0, 60).map((x, i) => <li key={i}>{x}</li>)}{today.length > 60 && <li className="text-muted">e outros {today.length - 60}</li>}</ul> : <p className="text-muted">Nenhum registro nesta data.</p>}</aside></div>
    <div className="p-2 border-t border-line"><Legend items={mode === 'logistic' ? LOGISTIC : assemblyList(options)} count={tally(list.map((t) => t.key))} off={off} toggle={toggle} /></div></div>
    <p className="mt-2 text-muted">Reservas, saídas e entregas valem pela data em que foram registradas; a montagem, pela data informada no apontamento. A necessidade de cada torre é a da revisão vigente.</p>
    {cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</State>;
}
function Stretch({ towers, geo, color, onPick }: { towers: Tower[]; geo: Map<string, { id: string; x: number | null; y: number | null; z: number | null; total: number | null }>; color: (id: string) => string; onPick: (id: string) => void }) {
  const pick = useRef(onPick); pick.current = onPick; const s = useScene((lib, el) => lib.stretchScene(el, (id) => pick.current(id))); const key = towers.map((t) => t.id).join();
  useEffect(() => { s.scene?.show(towers.flatMap((t) => { const p = geo.get(t.id); return p?.x != null && p.y != null ? [{ t, p, color: color(t.id) }] : []; })); }, [s.scene, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const colors = towers.map((t) => color(t.id)).join(); useEffect(() => { s.scene?.recolor(color); }, [s.scene, colors]); // eslint-disable-line react-hooks/exhaustive-deps
  return <Canvas s={s} label={`Trecho em 3D, torres ${towers[0]?.number} a ${towers.at(-1)?.number}`}><Simplified /></Canvas>;
}

// ------------------------------------------------------------ torres 3D
const PART: Status[] = [{ key: 'full', label: 'Completo', color: 'teal' }, { key: 'partial', label: 'Incompleto', color: 'amber' }, { key: 'empty', label: 'Sem material', color: 'slate' }];
function Towers3D({ p }: { p: Project }) {
  const T = useTowers(p.id), G = usePoints(p.id); const [n, setN] = useState(''); const [sheet, setSheet] = useState(false);
  const t = T.data?.find((x) => x.number === (n.trim() || T.data![0].number));
  return <State loading={T.isLoading || G.isLoading} error={T.error ?? G.error} retry={T.refetch} empty={T.data && !T.data.length && 'Importe a lista de construção para ver as torres.'}><div className="panel"><div className="flex flex-wrap gap-3 p-3 items-center border-b border-line"><input list="towers-3d" className="input w-48" aria-label="Torre" placeholder={`Torre (ex.: ${T.data?.[0]?.number})`} value={n} onChange={(e) => setN(e.target.value)} /><datalist id="towers-3d">{T.data?.map((x) => <option key={x.id} value={x.number}>{x.type}</option>)}</datalist>
      {T.data && t && <div className="flex gap-1">{([-1, 1] as const).map((d) => { const next = T.data![T.data!.indexOf(t) + d]; return <Button key={d} aria-label={d < 0 ? 'Torre anterior' : 'Próxima torre'} className="px-2!" disabled={!next} onClick={() => setN(next.number)}>{d < 0 ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}</Button>; })}</div>}{!t && <span className="text-muted">Torre não encontrada</span>}{t && <Button className="ml-auto" onClick={() => setSheet(true)}>Abrir ficha completa</Button>}</div>
    {t && <OneTower p={p.id} t={t} total={G.data?.find((g) => g.id === t.id)?.total} />}</div>{sheet && t && <TowerSheet tower={t} p={p} onClose={() => setSheet(false)} />}</State>;
}
function OneTower({ p, t, total }: { p: string; t: Tower; total?: number | null }) {
  const { data } = useDetail<Sheet>('tower_sheet', { p_tower: t.id }); const { data: options = [] } = useOptions(); const s = useScene((lib, el) => lib.towerScene(el)); const [drawn, setDrawn] = useState(true);
  const groups = [...(data?.volumes ?? []).reduce((a, v) => { const g = a.get(v.group) ?? { needed: 0, received: 0, free: 0 }; g.needed += v.needed; g.received += v.received; g.free += Math.min(v.free, v.needed - v.received); return a.set(v.group, g); }, new Map<string, { needed: number; received: number; free: number }>())];
  const state = (g?: { needed: number; received: number }) => PART[!g || !g.received ? 2 : g.received >= g.needed ? 0 : 1];
  const color = (part: Part) => { if (part === 'Cabo') return '#64748b'; const all = { needed: t.needed, received: t.received }; return HEX[state(part === 'Mastro' ? all : groups.find(([k]) => k.toLowerCase() === part.toLowerCase())?.[1]).color]; };
  const key = groups.map(([k, g]) => `${k}${g.received}/${g.needed}`).join() + t.received;
  useEffect(() => { if (s.scene) setDrawn(s.scene.show(t, total, color)); }, [s.scene, t.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { s.scene?.recolor(color); }, [s.scene, t.id, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [label, tone] = logistic(t, useCross(p).data?.ready); const as = options.find((o) => o.id === t.assembly) ?? options.find((o) => o.domain === 'assembly_status' && o.stage === 'not_started');
  return <div className="grid lg:grid-cols-[1fr_340px]"><Canvas s={s} label={`Torre ${t.number} em 3D, representação simplificada`}>{drawn ? <Simplified /> : <p className="absolute inset-0 grid place-content-center text-muted">A lista não traz medidas suficientes para desenhar esta torre.</p>}</Canvas>
    <aside className="border-l border-line p-4"><div className="flex flex-wrap gap-2 items-center"><strong className="text-base">Torre {t.number} · {t.type}</strong><Badge color={tone}>{label}</Badge>{as && <Badge color={as.color}>{as.label}</Badge>}</div>
      <dl className="mt-3 space-y-1">{([['Altura útil', m(t.height)], ['Altura total', m(total)], ['Apoio', geometry(t)], ['Peso previsto', kg(t.weight)]] as const).map(([k, v]) => v && <div key={k} className="grid grid-cols-[110px_1fr]"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl>
      <h3 className="font-semibold mt-5 mb-1">Montagem</h3><Progress value={t.progress} total={100} />
      <h3 className="font-semibold mt-5 mb-1">Composição</h3>{t.status === 'blocked' ? <p className="text-red-700">{t.reasons.join(' ')}</p> : <ul className="divide-y divide-line">{groups.map(([k, g]) => { const st = state(g); return <li key={k} className="py-2 flex gap-2"><span className="size-2.5 rounded-full mt-1.5 shrink-0" style={{ background: HEX[st.color] }} /><span className="grow">{k}<span className="block text-muted">{st.label}{g.free > 0 && `, ${qty(g.free, 'livre no estoque', 'livres no estoque')}`}</span></span><span className="tabular-nums">{g.received} de {g.needed}</span></li>; })}</ul>}</aside></div>;
}

// ------------------------------------------------------------ pátio 3D
const YARD: Status[] = [{ key: 'free', label: 'Livre', color: 'teal' }, { key: 'reserved', label: 'Reservado', color: 'blue' }, { key: 'picked', label: 'Separado', color: 'violet' }, { key: 'unknown', label: 'Não identificado', color: 'amber' }, { key: 'divergent', label: 'Com divergência', color: 'red' }];
const yardKey = (v: YardVolume) => v.divergence || v.inner_check === 'divergent' ? 'divergent' : !v.volume && !v.group ? 'unknown' : v.state === 'picked' ? 'picked' : v.tower ? 'reserved' : 'free';
const drawable = (l?: Location) => l && l.pos_x_m != null && l.pos_y_m != null && Number(l.length_m) > 0 && Number(l.width_m) > 0;
function Yard({ p }: { p: Project }) {
  const L = useLocations(p.id), V = useReport<YardVolume[]>('labels_report', p.id, { p_yard: true }); const can = useCan(); const [q, setQ] = useState(''); const [group, setGroup] = useState(''); const [type, setType] = useState(''); const [sel, setSel] = useState<string | null>(null); const { off, toggle } = useOff();
  const s = useScene((lib, el) => lib.yardScene(el, setSel)); const all = useMemo(() => (L.data ?? []).map((l) => ({ ...l, pos_x_m: l.pos_x_m == null ? null : Number(l.pos_x_m), pos_y_m: l.pos_y_m == null ? null : Number(l.pos_y_m), length_m: Number(l.length_m), width_m: Number(l.width_m) })), [L.data]); const byId = useMemo(() => new Map(all.map((l) => [l.id, l])), [all]);
  const places = useMemo(() => all.filter((l) => l.is_active && drawable(l)).map((l) => { let depth = 0; for (let x = l.parent_id && byId.get(l.parent_id); x; x = x.parent_id && byId.get(x.parent_id)) if (drawable(x) && ++depth > 8) break; return { l, depth, name: l.code }; }).sort((a, b) => a.depth - b.depth), [all, byId]);
  /* Volume em posição sem medidas aparece no local acima dela que tenha medidas. */
  const place = (id: string | null) => { let x = id ? byId.get(id) : undefined; for (let i = 0; x && !drawable(x) && i < 9; i++) x = x.parent_id ? byId.get(x.parent_id) : undefined; return x?.id ?? null; };
  const rows = (V.data ?? []).map((v) => ({ ...v, place: place(v.location_id), key: yardKey(v) })); const text = q.trim().toLowerCase();
  const shown = rows.filter((v) => (!group || v.group === group) && (!type || v.type === type)); const visible = shown.filter((v) => v.place && !off.has(v.key)) as (YardVolume & { place: string; key: string })[]; const lost = shown.filter((v) => !v.place).length;
  const key = `${places.map((x) => [x.l.id, x.l.pos_x_m, x.l.pos_y_m, x.l.length_m, x.l.width_m]).join()}|${visible.map((v) => v.id + v.key + v.place).join()}`;
  useEffect(() => { s.scene?.show(places, visible, (v) => HEX[YARD.find((y) => y.key === yardKey(v))!.color]); }, [s.scene, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const found = text.length > 2 ? visible.find((v) => v.code.toLowerCase() === text) ?? visible.find((v) => `${v.code} ${v.volume ?? ''} ${v.invoice}`.toLowerCase().includes(text)) : undefined;
  useEffect(() => { if (found) setSel(found.id); }, [found?.id]); useEffect(() => { s.scene?.select(sel, sel === found?.id); }, [s.scene, sel, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const cur = rows.find((v) => v.id === sel);
  if (L.isLoading || V.isLoading || L.error || V.error) return <State loading={!L.error && !V.error} error={L.error ?? V.error} retry={() => { L.refetch(); V.refetch(); }} />;
  return <div className="panel"><div className="flex flex-wrap gap-3 p-3 items-center border-b border-line"><input className="input w-64" aria-label="Localizar volume" placeholder="Etiqueta, volume ou NF" value={q} onChange={(e) => setQ(e.target.value)} />{text.length > 2 && !found && <span className="text-muted">Nada encontrado no pátio</span>}
      <select className="input w-48" aria-label="Grupo de material" value={group} onChange={(e) => setGroup(e.target.value)}><option value="">Todos os materiais</option>{[...new Set(rows.map((v) => v.group).filter(Boolean))].map((g) => <option key={g}>{g}</option>)}</select>
      <select className="input w-40" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set(rows.map((v) => v.type).filter(Boolean))].sort().map((g) => <option key={g}>{g}</option>)}</select>
      <span className="ml-auto text-muted">{qty(visible.length, 'volume', 'volumes')} · {ton(visible.reduce((a, v) => a + (v.weight ?? 0), 0))}</span></div>
    <div className="grid lg:grid-cols-[1fr_300px]"><Canvas s={s} label={`Pátio em 3D com ${places.length} locais e ${visible.length} volumes`}>{!places.length && <div className="absolute inset-0 grid place-content-center bg-white/90 p-6 text-center"><p className="mb-2">Nenhum local tem posição e dimensões.</p>{can('yard.manage', p.id) && <Link className="font-semibold text-brand-dark" to="/estoque/locais">Informar as medidas dos locais</Link>}</div>}
        {places.length > 0 && <p className="absolute left-3 top-3 max-w-64 px-3 py-2 rounded bg-white/95 border border-line text-muted">Cada volume está no local cadastrado. A ordem dentro do local e o tamanho das caixas são ilustrativos.</p>}</Canvas>
      <aside className="border-l border-line p-4">{cur ? <><strong className="text-base">{cur.code}</strong><p>{cur.volume ? shortVolume(cur.volume) : cur.description || cur.group || 'Volume não identificado'}</p><div className="flex flex-wrap gap-2 my-2"><Badge color={STATE[cur.state][1]}>{STATE[cur.state][0]}</Badge><Badge color={YARD.find((y) => y.key === cur.key)!.color}>{YARD.find((y) => y.key === cur.key)!.label}</Badge></div>
          <dl className="space-y-1">{([['Local', cur.location], ['Torre', cur.tower], ['Tipo', cur.type], ['Grupo', cur.group], ['Peso', kg(cur.weight)], ['NF', cur.invoice], ['Recebido em', date(cur.received_on)], ['Divergência', cur.divergence]] as const).map(([k, v]) => v && <div key={k} className="grid grid-cols-[100px_1fr]"><dt className="text-muted">{k}</dt><dd>{v}</dd></div>)}</dl></>
        : <><h3 className="font-semibold mb-2">Locais</h3>{all.filter((l) => l.is_active).length ? <ul className="divide-y divide-line max-h-[50vh] overflow-y-auto">{all.filter((l) => l.is_active).map((l) => { const n = shown.filter((v) => v.location_id === l.id); return <li key={l.id} className="py-1.5 flex justify-between gap-2"><span>{locationName(l, all)}{!drawable(l) && <span className="block text-amber-800">Sem medidas</span>}</span><span className="text-right tabular-nums">{num(n.length)}<span className="block text-muted">{ton(n.reduce((a, v) => a + (v.weight ?? 0), 0))}</span></span></li>; })}</ul> : <p className="text-muted">Nenhum local cadastrado.</p>}</>}</aside></div>
    <div className="p-2 border-t border-line flex flex-wrap items-center gap-2"><Legend items={YARD} count={tally(shown.filter((v) => v.place).map((v) => v.key))} off={off} toggle={toggle} />{lost > 0 && <span className="ml-auto px-2 text-amber-800">{qty(lost, 'volume fora do desenho', 'volumes fora do desenho')}: sem local ou em local sem medidas</span>}</div></div>;
}
