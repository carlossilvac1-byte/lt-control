import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { STATE, kg, shortVolume, ton } from '../components/common';
import { Badge, State } from '../components/ui';
import { date, num, qty } from '../lib/format';
import { useLocations, type Location } from '../lib/ops';
import { useCan } from '../lib/session';
import { HEX, useReport, type Status, type YardVolume } from '../lib/twin';
import type { Project } from '../lib/types';
import { Canvas, useScene } from './scene';
import { locationName } from './stock';

/** Legenda que também filtra: clicar esconde ou mostra a situação. */
function Legend({ items, count, off, toggle }: { items: Status[]; count: Map<string, number>; off: Set<string>; toggle: (k: string) => void }) {
  return <div className="flex flex-wrap gap-x-1 gap-y-1" role="group" aria-label="Situações visíveis">{items.filter((s) => count.get(s.key) || off.has(s.key)).map((s) => <button key={s.key} type="button" aria-pressed={!off.has(s.key)} onClick={() => toggle(s.key)} className={`inline-flex items-center gap-1.5 px-2 py-1 rounded hover:bg-canvas ${off.has(s.key) ? 'text-muted line-through' : ''}`}>
    <span className="size-2.5 rounded-full" style={{ background: off.has(s.key) ? '#fff' : HEX[s.color], boxShadow: `inset 0 0 0 1.5px ${HEX[s.color]}` }} />{s.label} <strong>{num(count.get(s.key) ?? 0)}</strong></button>)}</div>;
}
const useOff = () => { const [off, set] = useState(new Set<string>()); return { off, reset: () => set(new Set()), toggle: (k: string) => set((o) => { const s = new Set(o); if (!s.delete(k)) s.add(k); return s; }) }; };
const tally = (keys: string[]) => keys.reduce((a, k) => a.set(k, (a.get(k) ?? 0) + 1), new Map<string, number>());

const YARD: Status[] = [{ key: 'free', label: 'Livre', color: 'teal' }, { key: 'reserved', label: 'Reservado', color: 'blue' }, { key: 'picked', label: 'Separado', color: 'violet' }, { key: 'unknown', label: 'Não identificado', color: 'amber' }, { key: 'divergent', label: 'Com divergência', color: 'red' }];
const yardKey = (v: YardVolume) => v.divergence || v.inner_check === 'divergent' ? 'divergent' : !v.volume && !v.group ? 'unknown' : v.state === 'picked' ? 'picked' : v.tower ? 'reserved' : 'free';
const drawable = (l?: Location) => l && l.pos_x_m != null && l.pos_y_m != null && Number(l.length_m) > 0 && Number(l.width_m) > 0;
export function Yard({ p }: { p: Project }) {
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
