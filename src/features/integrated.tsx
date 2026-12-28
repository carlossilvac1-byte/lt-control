import { useQuery } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Clock, Crosshair, Pause, Play, X } from 'lucide-react';
import { WithProject, ton } from '../components/common';
import { Button, Drawer, State, useFeedback } from '../components/ui';
import { useOptions, useSave } from '../lib/api';
import { message } from '../lib/errors';
import { CRS, crsLabel, date, num, qty } from '../lib/format';
import { converter } from '../lib/geo';
import { checkRelief, zoneOf } from '../lib/relief';
import { SITUATION, SITUATIONS, lackText, useLine, type Line, type Situation } from '../lib/logistics';
import { rpc, useTowers, type Tower } from '../lib/ops';
import { useCan } from '../lib/session';
import { addDays, daysBetween, eventsIn, situationAt, usePoints, useTimeline, type Point } from '../lib/twin';
import type { Project } from '../lib/types';
import { measured } from '../three/tower';
import { Gaps, stepOf } from './prepare';
import { Canvas, useScene } from './scene';
import { TowerSheet } from './tower';

const STRETCH = 50;

export const Integrated = () => <WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject>;
function Page({ p }: { p: Project }) {
  const { tab } = useParams(); const [params, setParams] = useSearchParams();
  const T = useTowers(p.id), G = usePoints(p.id), L = useLine(p.id); const can = useCan(); const manage = can('project.manage', p.id);
  const [type, setType] = useState(''); const [off, setOff] = useState(new Set<Situation>()); const [part, setPart] = useState(-1); const [q, setQ] = useState(''); const [clock, setClock] = useState(false); const [then, setThen] = useState<{ day: string; map: Map<string, Situation> } | null>(null); const [crs, setCrs] = useState<number | null | undefined>(undefined);
  const open = params.get('torre'); const setOpen = (id: string | null) => setParams((o) => { const n = new URLSearchParams(o); if (id) n.set('torre', id); else n.delete('torre'); return n; }, { replace: true });
  const towers = useMemo(() => T.data ?? [], [T.data]); const now = L.data?.by; const sit = (t: Tower): Situation => (then ? then.map.get(t.id) : now?.get(t.id)?.s) ?? 'none';
  const parts = useMemo(() => { const out: { name: string; ids: string[] }[] = []; for (const lot of new Set(towers.map((t) => t.lot))) { const l = towers.filter((t) => t.lot === lot); for (let i = 0; i < l.length; i += STRETCH) { const x = l.slice(i, i + STRETCH); out.push({ name: `${x[0].number} a ${x.at(-1)!.number}`, ids: x.map((t) => t.id) }); } } return out; }, [towers]);
  const chosen = useMemo(() => (part >= 0 ? new Set(parts[part]?.ids) : null), [part, parts]);
  const scope = towers.filter((t) => (!type || t.type === type) && (!chosen || chosen.has(t.id))); const count = (s: Situation) => scope.filter((t) => sit(t) === s).length; const inScope = new Set(scope.map((t) => t.id)); const hidden = (t: Tower) => !inScope.has(t.id) || off.has(sit(t));
  const cur = towers.find((t) => t.id === open); const found = q.trim() ? towers.find((t) => t.number.toLowerCase() === q.trim().toLowerCase()) : undefined; useEffect(() => { if (found) setOpen(found.id); }, [found?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = (d: number) => { const i = towers.findIndex((t) => t.id === open), n = towers[i + d]; if (n) setOpen(n.id); };
  const text = (t: Tower) => { const x = now?.get(t.id), s = sit(t); return `${SITUATION[s].label}${!then && s === 'pending' && lackText(x) ? `: ${lackText(x)}` : ''}`; };
  const epsg = crs === undefined ? p.crs_epsg : crs; const lost = (G.data ?? []).filter((g) => g.x == null || g.y == null).length;
  /* O fuso salvo é conferido com o relevo. Se as cotas não batem, a tela diz qual fuso confere, e quem administra decide. */
  const zones = useMemo(() => CRS.filter((c) => c.epsg >= 31978 && c.epsg <= 31985).map((c) => c.epsg), []); const R = useQuery({ queryKey: ['relief', p.id, p.crs_epsg, G.data?.length], enabled: Boolean(p.crs_epsg && G.data?.length), staleTime: Infinity, retry: false, queryFn: () => checkRelief(G.data!, [p.crs_epsg!, ...zones]) });
  const mine = R.data?.find((x) => x.epsg === p.crs_epsg), best = R.data?.[0]; const wrong = mine && best && mine.error > 30 && best.error < 15 && zoneOf(best.epsg) !== zoneOf(p.crs_epsg!) ? best : null; const reset = () => { setPart(-1); setOpen(null); setQ(''); };
  if (tab) return <Navigate to={{ pathname: tab === 'grade' ? '/composicao/quadro' : '/ambiente', search: tab === 'grade' ? '' : params.toString() }} replace />;
  if (T.isLoading || L.isLoading || T.error || L.error) return <State loading={!T.error && !L.error} error={T.error ?? L.error} retry={() => { T.refetch(); L.refetch(); }} />;
  if (!towers.length) return <div className="panel m-6 p-6 max-w-2xl"><h1 className="text-lg font-semibold mb-2">Ambiente Integrado</h1><p>A linha aparece aqui assim que a lista de construção for importada em <Link className="font-semibold text-brand-dark" to="/composicao/lista">Composição de Torres</Link>.</p></div>;
  const view = { towers, geo: G.data ?? [], line: L.data!, sit, hidden, text, open, range: chosen ? [...chosen] : null, onPick: setOpen, onReset: reset };
  return <div className="h-[calc(100dvh-56px)] min-h-[460px] flex flex-col"><h1 className="sr-only">Ambiente Integrado</h1>
    <div className="flex flex-wrap items-center gap-2 px-3 py-2 bg-white border-b border-line">
      <input className="input w-32" aria-label="Localizar torre" placeholder="Nº da torre" list="all-towers" value={q} onChange={(e) => setQ(e.target.value)} /><datalist id="all-towers">{towers.map((t) => <option key={t.id} value={t.number}>{t.type}</option>)}</datalist>
      <select className="input w-42" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set(towers.map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select>
      <select className="input w-44" aria-label="Trecho" value={part} onChange={(e) => setPart(Number(e.target.value))}><option value={-1}>Linha inteira</option>{parts.map((x, i) => <option key={x.name} value={i}>{x.name}</option>)}</select>
      {manage && crs === undefined && <Button onClick={() => setCrs(p.crs_epsg)}><Crosshair size={15} />Posição da linha</Button>}
      <Button variant={clock ? 'primary' : 'secondary'} aria-pressed={clock} className="ml-auto" onClick={() => { setClock(!clock); setThen(null); }}><Clock size={15} />Linha do tempo</Button></div>
    {wrong && crs === undefined && <Fix p={p} mine={mine!.error} best={wrong} can={manage} />}
    <div className="relative flex grow min-h-0"><div className="relative grow min-w-0 isolate">
      <State loading={G.isLoading} error={G.error} retry={G.refetch}>{epsg ? <Terrain key={epsg} epsg={epsg} {...view} /> : <Line3D {...view} />}</State>
      <Summary line={L.data!} scope={scope} count={count} off={off} toggle={(s) => setOff((o) => { const n = new Set(o); if (!n.delete(s)) n.add(s); return n; })} lost={lost} past={Boolean(then) || part >= 0} title={[then && `Em ${date(then.day)}`, type, part >= 0 && parts[part].name].filter(Boolean).join(' · ')} />
      {!epsg && crs === undefined && <p className="absolute right-3 top-14 max-sm:hidden z-[500] max-w-72 p-3 rounded bg-amber-50 border border-amber-200 text-amber-900"><strong>Linha sem o terreno.</strong> Informe o sistema de referência em Posição da linha para ver o satélite e o relevo.</p>}
      {crs !== undefined && <Position p={p} value={crs} set={setCrs} points={G.data ?? []} />}</div>
      {cur && <TowerSheet docked onStep={step} tower={cur} p={p} onClose={() => { setOpen(null); setQ(''); }} />}
    </div>
    {clock && <TimeBar p={p} line={L.data!} onTime={setThen} />}</div>;
}
/** O relevo prova qual é o fuso. O datum mantém a família escolhida no cadastro. */
function Fix({ p, mine, best, can }: { p: Project; mine: number; best: { epsg: number; error: number }; can: boolean }) {
  const { notify } = useFeedback(); const zone = zoneOf(best.epsg); const to = CRS.find((c) => zoneOf(c.epsg) === zone && crsLabel(c.epsg).split(' /')[0] === crsLabel(p.crs_epsg).split(' /')[0])?.epsg ?? best.epsg; const save = useSave(() => rpc('set_project_crs', { p_project: p.id, p_epsg: to }), ['projects', 'ops']);
  return <div role="alert" className="flex flex-wrap items-center gap-3 px-4 py-2 bg-amber-50 border-b border-amber-200 text-amber-900"><p className="grow basis-96"><strong>A linha está no fuso errado.</strong> No fuso {zoneOf(p.crs_epsg!)}S, salvo no projeto, as cotas da lista diferem {num(Math.round(mine))} m do relevo. No fuso {zone}S, diferem {num(Math.round(best.error))} m.</p>{can ? <Button variant="primary" busy={save.isPending} onClick={() => save.mutate(undefined, { onSuccess: () => notify(`Linha reposicionada em ${crsLabel(to)}.`), onError: (e) => notify(message(e), true) })}>Usar {crsLabel(to).replace(/ \(.*/, '')}</Button> : <span>Peça ao administrador do projeto para corrigir.</span>}</div>;
}

/** Visão consolidada sobre o mapa: contagem por situação, que também filtra, e o que mais impede a montagem. */
const BRIEF: Record<Situation, string> = { apt: 'Aptas', pending: 'Pendência', assembly: 'Em montagem', done: 'Concluídas', none: 'Não iniciadas' };
function Summary({ line, scope, count, off, toggle, lost, past, title }: { line: Line; scope: Tower[]; count: (s: Situation) => number; off: Set<Situation>; toggle: (s: Situation) => void; lost: number; past: boolean; title: string }) {
  const today = new Date().toLocaleDateString('sv-SE'); const late = scope.filter((t) => { const x = line.by.get(t.id); return x?.plan && x.plan < today && x.s !== 'assembly' && x.s !== 'done'; }).length; const [more, setMore] = useState(false); const types = new Set(scope.map((t) => t.type)); const gaps = line.gaps.filter((g) => g.blocks > 0 && types.has(g.type)); const steps = line.types.filter((t) => types.has(t.type) && stepOf(t)); const waiting = scope.filter((t) => steps.some((s) => s.type === t.type)).length;
  return <section aria-label="Situação da linha" className="absolute left-3 top-3 z-[500] w-64 max-sm:w-auto max-sm:left-2 max-sm:right-2 max-sm:top-2 rounded bg-white/95 border border-line shadow-sm max-h-[calc(100%-24px)] overflow-y-auto"><div className="px-3 pt-2.5 pb-1 max-sm:flex max-sm:flex-row-reverse max-sm:justify-between max-sm:items-baseline max-sm:pt-1"><p className="text-muted">{title || 'Linha inteira'}</p><p><span className="text-2xl font-semibold">{num(count('apt'))}</span> <span className="text-muted">aptas de {num(scope.length)} torres</span></p></div>
    <ul className="px-1.5 pb-1.5 max-sm:flex max-sm:flex-wrap max-sm:gap-x-1">{SITUATIONS.map((s) => <li key={s}><button type="button" aria-pressed={!off.has(s)} title={SITUATION[s].help} onClick={() => toggle(s)} className={`w-full flex items-center gap-2 max-sm:gap-1.5 px-1.5 py-1 rounded hover:bg-canvas text-left ${off.has(s) ? 'text-muted line-through' : ''}`}><span className="size-3 rounded-full shrink-0" style={{ background: off.has(s) ? '#fff' : SITUATION[s].hex, boxShadow: `inset 0 0 0 1.5px ${SITUATION[s].hex}` }} /><span className="grow max-sm:hidden">{SITUATION[s].plural}</span><span className="sm:hidden">{BRIEF[s]}</span><strong className="tabular-nums">{num(count(s))}</strong></button></li>)}</ul>
    {!past && gaps.length > 0 && <div className="border-t border-line px-3 py-2 max-sm:hidden"><p className="font-semibold mb-1">O que mais impede a montagem</p><ul className="space-y-1">{gaps.slice(0, 3).map((g) => <li key={`${g.type}${g.volume_id}`} className="flex justify-between gap-2"><span className="truncate" title={g.label}>{g.volume_id ? short(g.label) : `Pino - ${g.type}`}</span><span className="text-red-700 font-semibold whitespace-nowrap">{qty(g.blocks, 'torre', 'torres')}</span></li>)}</ul><button type="button" className="mt-1.5 font-semibold text-brand-dark" onClick={() => setMore(true)}>Ver todos os materiais</button></div>}
    {!past && waiting > 0 && <p className="border-t border-line px-3 py-2 max-sm:py-1 text-amber-900 bg-amber-50">{qty(waiting, 'torre ainda fora', 'torres ainda fora')} da conta. <Link className="font-semibold underline" to="/composicao">Resolver</Link></p>}
    {!past && late > 0 && <p className="border-t border-line px-3 py-2 max-sm:py-1 text-red-800">{qty(late, 'torre passou', 'torres passaram')} da data prevista sem iniciar.</p>}
    {lost > 0 && <p className="border-t border-line px-3 py-2 text-amber-800">{qty(lost, 'torre sem coordenada', 'torres sem coordenada')}.</p>}
    {more && <Drawer title={`O que impede a montagem${title && types.size === 1 ? ` · ${[...types][0]}` : ''}`} width="680px" onClose={() => setMore(false)}><Gaps gaps={line.gaps.filter((g) => types.has(g.type))} /></Drawer>}</section>;
}
export const short = (l: string) => l.replace(/^EMB \S+ \((.*)\) \(VOL\.(\d+)\/\d+\)$/, '$1 · vol. $2');

type ViewProps = { towers: Tower[]; geo: Point[]; line: Line; sit: (t: Tower) => Situation; hidden: (t: Tower) => boolean; text: (t: Tower) => string; open: string | null; range: string[] | null; onPick: (id: string) => void; onReset: () => void };
const Note = ({ line, children }: { line: Line; children: string }) => { const real = line.types.length > 0 && line.types.every((x) => measured(x.guyed ? 'guyed' : 'self_supporting', x.shape)); return <p className="absolute right-14 bottom-3 px-3 py-1.5 rounded bg-white/95 border border-line text-muted cursor-help" title={`${real ? 'Medidas da lista e do desenho de cada tipo.' : 'Alturas, extensões, pernas e mastros são de cada torre. Larguras e mísulas são ilustrativas até a engenharia informar as medidas do tipo.'} ${children}`}>{real ? 'Torres com medidas do desenho' : <><strong className="text-amber-900">Torre simplificada:</strong> larguras ilustrativas</>}</p>; };
const Tip = ({ tip, towers, text }: { tip: { id: string; x: number; y: number } | null; towers: Tower[]; text: (t: Tower) => string }) => { const t = tip && towers.find((x) => x.id === tip.id); return t ? <p className="pointer-events-none absolute z-10 px-2 py-1 rounded bg-navy text-white whitespace-nowrap" style={{ left: tip!.x + 14, top: tip!.y + 10 }}>Torre {t.number} · {t.type} · {text(t)}</p> : null; };

/** Ambiente único: a linha inteira sobre o relevo real, do conjunto até a torre. */
function Terrain({ towers, geo, line, sit, hidden, text, open, range, epsg, onPick, onReset }: ViewProps & { epsg: number }) {
  const pick = useRef(onPick); pick.current = onPick; const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null); const [imagery, setImagery] = useState(true); const look = (t: Tower) => ({ color: SITUATION[sit(t)].hex, hidden: hidden(t), rank: sit(t) === 'none' ? 0 : 1 });
  const items = useMemo(() => { const to = converter(epsg)!, pos = new Map(geo.map((g) => [g.id, g])), shapes = new Map(line.types.map((t) => [t.type, t.shape])); return towers.flatMap((t) => { const g = pos.get(t.id); if (g?.x == null || g.y == null) return []; const [lat, lng] = to(Number(g.x), Number(g.y)); return [{ t, lng, lat, total: g.total == null ? null : Number(g.total), shape: shapes.get(t.type), ...look(t) }]; }); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const s = useScene((lib: typeof import('../three/map'), el) => lib.mapScene(el, items, { pick: (id) => pick.current(id), hover: (id, x, y) => setTip((o) => (id ? { id, x, y } : o && null)), imagery: setImagery }), () => import('../three/map'));
  const byId = new Map(towers.map((t) => [t.id, t])); const paint = towers.map((t) => `${sit(t)}${hidden(t) ? 1 : 0}`).join();
  useEffect(() => { s.scene?.recolor((id) => { const t = byId.get(id); return t ? look(t) : { color: '#94a3b8', hidden: true, rank: 0 }; }); }, [s.scene, paint]); // eslint-disable-line react-hooks/exhaustive-deps
  const zone = range?.join(), moved = useRef(false); useEffect(() => { if (!s.scene) return; if (range) s.scene.range(range); else if (moved.current) s.scene.overview(); moved.current = true; }, [s.scene, zone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { s.scene?.select(open); if (open) s.scene?.go(open); }, [s.scene, open]);
  return <Canvas s={s} label="Linha de transmissão em 3D sobre o terreno" className="h-full min-h-0!"><Tip tip={tip} towers={towers} text={text} />
    <div className="absolute right-3 top-3 max-sm:top-auto max-sm:bottom-32 z-10 flex flex-col items-end gap-2"><Button onClick={() => { setTip(null); onReset(); s.scene?.overview(); }}>Ver linha inteira</Button>{!imagery && <p className="max-w-64 px-3 py-2 rounded bg-amber-50 border border-amber-200 text-amber-900">A imagem de satélite não abriu nesta rede. A posição da linha e das torres continua correta.</p>}</div>
    <Note line={line}>Na vista afastada as torres aparecem ampliadas.</Note></Canvas>;
}
/** Sem sistema de referência não há como situar a linha no terreno: ela aparece só em escala, pelas coordenadas UTM. */
function Line3D({ towers, geo, line, sit, hidden, text, open, range, onPick, onReset }: ViewProps) {
  const pick = useRef(onPick); pick.current = onPick; const [tip, setTip] = useState<{ id: string; x: number; y: number } | null>(null); const s = useScene((lib, el) => lib.lineScene(el, { pick: (id) => pick.current(id), hover: (id, x, y) => setTip((o) => (id ? { id, x, y } : o && null)) }));
  const shapes = useMemo(() => new Map(line.types.map((t) => [t.type, t.shape])), [line]); const byId = new Map(towers.map((t) => [t.id, t])); const pos = useMemo(() => new Map(geo.map((g) => [g.id, g])), [geo]); const color = (t: Tower) => ({ color: SITUATION[sit(t)].hex, hidden: hidden(t) });
  const key = `${towers.map((t) => t.id).join()}|${JSON.stringify([...shapes])}`; const paint = towers.map((t) => `${sit(t)}${hidden(t) ? 1 : 0}`).join();
  useEffect(() => { s.scene?.show(towers.flatMap((t) => { const g = pos.get(t.id); return g?.x != null && g.y != null ? [{ t, p: { ...g, x: Number(g.x), y: Number(g.y), z: g.z == null ? null : Number(g.z), total: g.total == null ? null : Number(g.total) }, shape: shapes.get(t.type), ...color(t) }] : []; })); }, [s.scene, key, pos]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { s.scene?.recolor((id) => color(byId.get(id)!)); }, [s.scene, paint]); // eslint-disable-line react-hooks/exhaustive-deps
  const zone = range?.join(); useEffect(() => { if (range) s.scene?.range(range); else s.scene?.overview(); }, [s.scene, zone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (open) s.scene?.go(open); }, [s.scene, open]);
  return <Canvas s={s} label="Linha de transmissão em 3D" className="h-full min-h-0!"><Tip tip={tip} towers={towers} text={text} />
    <div className="absolute right-3 top-3 max-sm:top-auto max-sm:bottom-14"><Button onClick={() => { setTip(null); onReset(); s.scene?.overview(); }}>Ver linha inteira</Button></div><Note line={line}>O terreno liga as cotas das torres.</Note></Canvas>;
}

/** Escolha do sistema de referência vendo o resultado no mapa antes de salvar. */
function Position({ p, value, set, points }: { p: Project; value: number | null; set: (v: number | null | undefined) => void; points: Point[] }) {
  const [busy, setBusy] = useState(false); const [found, setFound] = useState<{ epsg: number; error: number } | null | undefined>(undefined); const { notify } = useFeedback(); const save = useSave(() => rpc('set_project_crs', { p_project: p.id, p_epsg: value }), ['projects', 'ops']); const placed = points.filter((g) => g.x != null && g.y != null); const conv = converter(value); const at = (g?: Point) => { const l = g && conv?.(Number(g.x), Number(g.y)); return l ? `${Math.abs(l[0]).toFixed(3).replace('.', ',')}° ${l[0] < 0 ? 'S' : 'N'}, ${Math.abs(l[1]).toFixed(3).replace('.', ',')}° ${l[1] < 0 ? 'O' : 'L'}` : ''; };
  return <section aria-label="Posição da linha" className="absolute right-3 top-3 z-[600] w-80 max-w-[calc(100%-24px)] p-4 rounded bg-white border border-line shadow-lg"><div className="flex justify-between"><h2 className="font-semibold">Posição da linha</h2><button type="button" aria-label="Fechar posição" onClick={() => set(undefined)}><X size={17} /></button></div>
    <p className="text-muted my-2">Escolha o sistema de referência que consta na documentação da engenharia e confira se a linha caiu no lugar certo.</p><select className="input" aria-label="Sistema de referência" value={value ?? ''} onChange={(e) => set(e.target.value ? Number(e.target.value) : null)}><option value="">Não confirmado</option>{CRS.map((c) => <option key={c.epsg} value={c.epsg}>{c.label}</option>)}</select>
    <Button className="mt-2 w-full justify-center" busy={busy} disabled={placed.length < 4} onClick={async () => { setBusy(true); try { const r = await checkRelief(points, CRS.filter((c) => c.epsg >= 31978 && c.epsg <= 31985).map((c) => c.epsg)); setFound(r[0] && r[0].error < 20 ? r[0] : null); if (r[0] && r[0].error < 20 && (!value || zoneOf(value) !== zoneOf(r[0].epsg))) set(r[0].epsg); } catch { setFound(null); } finally { setBusy(false); } }}>Descobrir o fuso pelo relevo</Button>
    {found !== undefined && <p className="mt-2 text-muted">{found ? `As cotas da lista conferem com o relevo no fuso ${zoneOf(found.epsg)}S (diferença de ${num(Math.round(found.error))} m). O datum vem da documentação da engenharia.` : 'Não foi possível confirmar o fuso pelo relevo. Use a documentação da engenharia.'}</p>}
    {conv && placed.length > 0 && <dl className="mt-3 grid grid-cols-[70px_1fr] gap-y-1"><dt className="text-muted">Início</dt><dd>{at(placed[0])}</dd><dt className="text-muted">Fim</dt><dd>{at(placed.at(-1))}</dd></dl>}
    <div className="flex justify-end gap-2 mt-4"><Button onClick={() => set(undefined)}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={value === p.crs_epsg} onClick={() => save.mutate(undefined, { onSuccess: () => { notify('Posição da linha salva.'); setTimeout(() => set(undefined), 600); }, onError: (e) => notify(message(e), true) })}>Salvar posição</Button></div></section>;
}

// ------------------------------------------------------------ 4D
function TimeBar({ p, line, onTime }: { p: Project; line: Line; onTime: (m: { day: string; map: Map<string, Situation> } | null) => void }) {
  const H = useTimeline(p.id); const { data: options = [] } = useOptions(); const today = new Date().toLocaleDateString('sv-SE');
  const days = useMemo(() => [...new Set([...(H.data?.material ?? []), ...(H.data?.assembly ?? []), ...(H.data?.receipts ?? [])].map((x) => x[0]).concat(line.towers.flatMap((t) => t.ready_on ?? [])))].sort(), [H.data, line]);
  const [from, setFrom] = useState(''); const [to, setTo] = useState(''); const [day, setDay] = useState(''); const [playing, setPlaying] = useState(false); const [speed, setSpeed] = useState(3); const a = from || days[0] || today, last = days.at(-1) ?? today, b = to || (last > today ? last : today), now = !day || day > b ? b : day < a ? a : day; const total = Math.max(0, daysBetween(a, b));
  useEffect(() => { if (!playing) return; if (now >= b) { setPlaying(false); return; } const t = setTimeout(() => setDay(days.find((d) => d > now && d <= b) ?? b), 1500 / speed); return () => clearTimeout(t); }, [playing, now, b, speed, days]);
  const shown = useDeferredValue(now); const cb = useRef(onTime); cb.current = onTime; useEffect(() => { if (H.data) cb.current(shown >= today ? null : { day: shown, map: situationAt(line, H.data, options, shown) }); }, [H.data, line, options, shown, today]); useEffect(() => () => cb.current(null), []);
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

