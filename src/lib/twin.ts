import { useQuery } from '@tanstack/react-query';
import { civilOf, situationOf, type Line, type Situation } from './logistics';
import { rpc } from './ops';
import type { Color } from './types';

export type Point = { id: string; x: number | null; y: number | null; z: number | null; total: number | null };
export type Timeline = { material: [string, string, number, number, number][]; assembly: [string, string, string, number][]; receipts: [string, number, number][] };
export type YardVolume = { id: string; code: string; state: string; volume: string | null; description: string; type: string | null; group: string | null; quantity: number; unit: string; weight: number | null; divergence: string | null; inner_check: string;
  location_id: string | null; location: string | null; tower: string | null; received_on: string; invoice: string; order: string; supplier: string | null; length: number | null };
const useRead = <T,>(fn: string, p: string, args: object = {}, on = true) => useQuery({ queryKey: ['ops', fn, p, args], queryFn: () => rpc<T>(fn, { p_project: p, ...args }), staleTime: 15_000, enabled: on });
export const usePoints = (p: string) => useRead<Point[]>('line_geometry', p);
export const useTimeline = (p: string) => useRead<Timeline>('timeline', p);
export const useReport = useRead;

export const HEX: Record<Color, string> = { slate: '#94a3b8', amber: '#d97706', blue: '#2563eb', violet: '#7c3aed', green: '#15803d', red: '#dc2626', teal: '#0d9488' };
export type Status = { key: string; label: string; color: Color };
/**
 * Registros datados que alimentam a conta: volumes [etapa, medida], torres [id, tipo, [[volume, necessário]]] na ordem da linha e eventos [dia, volume, torre ou nulo, quantidade].
 * Fundação: itens [nome, pino ou stub], torres [id, com pendência cadastral, [[item, necessário]]] e eventos [dia, item, torre ou nulo, quantidade, parte que saiu do Hub].
 */
export type History = { volumes: [string, number | null][]; towers: [string, string, [number, number][]][]; events: [string, number, number | null, number][]; civil: { items: [string, 'pin' | 'stub'][]; towers: [string, boolean, [number, number][]][]; events: [string, number, string | null, number, number][] } };
export const useHistory = (p: string) => useRead<History>('aptitude_history', p);
type Reached = { s: Situation; need: number; have: number; out: number; lack: string[] };
export type Snapshot = Reached & { civil: Reached };
/**
 * Refaz a conta no fim do dia escolhido, com a mesma regra do banco: só entra o que já tinha sido recebido, reservado ou expedido até ali.
 * Montagem primeiro, com os pinos dela; depois a fundação das demais, na ordem da linha. Quem fecha leva; o que sobra é dividido entre as pendentes.
 */
export function replay(h: History, line: Line, t: Timeline, day: string): Map<string, Snapshot> {
  const free = new Array<number>(h.volumes.length).fill(0), held = new Map<number, Map<number, number>>(); for (const [d, v, w, q] of h.events) { if (d > day) break; if (w == null) free[v] += q; else { const m = held.get(w) ?? new Map<number, number>(); m.set(v, (m.get(v) ?? 0) + q); held.set(w, m); } }
  const stock = h.civil.items.map(() => 0), gone = h.civil.items.map(() => 0), own = new Map<string, [number, number]>(); for (const [d, i, w, q, o] of h.civil.events) { if (d > day) break; if (w == null) { stock[i] += q; gone[i] += o; } else { const k = `${w}|${i}`, x = own.get(k) ?? [0, 0]; own.set(k, [x[0] + q, x[1] + o]); } }
  const civil = h.civil.towers.map(([id, blind, needs]) => ({ id, blind, first: false, items: needs.map(([i, need]) => { const x = own.get(`${id}|${i}`) ?? [0, 0]; return { i, need, held: Math.min(need, x[0]), out: Math.min(need, x[1]), give: 0 }; }) })), byId = new Map(civil.map((c) => [c.id, c])); type Need = (typeof civil)[number]['items'][number]; const miss = (x: Need) => x.need - x.held - x.give;
  /* O que saiu sem torre definida é atribuído na ordem em que o saldo foi distribuído. */
  const give = (x: Need, q: number) => { if (q <= 0) return; stock[x.i] -= q; x.give += q; const o = Math.min(q, gone[x.i]); gone[x.i] -= o; x.out += o; };
  const moved = new Map<string, number>(); for (const m of t.material) { if (m[0] > day) break; moved.set(m[1], (moved.get(m[1]) ?? 0) + m[3]); }
  const rows = h.towers.map(([id, , needs], i) => { const mine = held.get(i), got = needs.map(([v, n]) => Math.min(n, Math.max(0, mine?.get(v) ?? 0))), c = byId.get(id), pin = c?.items.find((x) => h.civil.items[x.i][1] === 'pin'); return { id, i, needs, got, miss: needs.map(([, n], k) => n - got[k]), c, pin, add: needs.map(() => 0), apt: false }; }).map((r) => ({ ...r, full: r.miss.some((m) => m > 0) ? 1 : 0 })).sort((a, b) => a.full - b.full || a.i - b.i);
  for (const r of rows) { if (r.c?.blind && !line.by.get(r.id)?.need) continue; if (!r.miss.every((m, k) => m <= 0 || free[r.needs[k][0]] >= m) || (r.pin && stock[r.pin.i] < miss(r.pin))) continue; r.apt = true; r.add = r.miss; r.miss.forEach((m, k) => { free[r.needs[k][0]] -= m; }); if (r.pin) give(r.pin, miss(r.pin)); if (r.c) r.c.first = true; }
  const left = (c: (typeof civil)[number]) => c.items.reduce((a, x) => a + miss(x), 0); const queue = civil.map((c, i) => ({ c, i, done: left(c) === 0 ? 0 : 1 })).sort((a, b) => Number(b.c.first) - Number(a.c.first) || a.done - b.done || a.i - b.i);
  for (const { c } of queue) if (c.items.every((x) => stock[x.i] >= miss(x))) c.items.forEach((x) => give(x, miss(x))); for (const c of civil) for (const x of c.items) give(x, Math.min(Math.max(0, stock[x.i]), miss(x)));
  for (const r of rows) if (!r.apt) r.add = r.miss.map((m, k) => { const q = Math.min(m, Math.max(0, free[r.needs[k][0]])); free[r.needs[k][0]] -= q; return q; });
  const out = new Map<string, Snapshot>(), mount = new Map(rows.map((r) => [r.id, r])); const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);
  for (const x of line.towers) {
    const r = mount.get(x.id), c = byId.get(x.id), sent = moved.get(x.id) ?? 0; const cn = sum(c?.items.map((y) => y.need) ?? []), ch = sum(c?.items.map((y) => y.held + y.give) ?? []), co = sum(c?.items.map((y) => y.out) ?? []); const cv = { need: cn, have: ch, out: co }; const civ: Reached = { ...cv, s: civilOf({ ...cv, apt: cn > 0 && ch === cn, issue: c?.blind ? 'x' : null }), lack: (c?.items ?? []).filter((y) => miss(y) > 0).map((y) => h.civil.items[y.i][0]) };
    const blind = x.need === 0; const need = r && !blind ? sum(r.needs.map(([, n]) => n)) + (r.pin?.need ?? 0) : 0, have = r && !blind ? sum(r.got.map((n, k) => n + r.add[k])) + (r.pin ? r.pin.held + r.pin.give : 0) : 0; const lack = new Set(r?.miss.flatMap((m, k) => (m > r.add[k] ? [h.volumes[r.needs[k][0]][0]] : [])) ?? []); if (r?.pin && miss(r.pin) > 0) lack.add('pin');
    out.set(x.id, { s: situationOf({ need, have, apt: Boolean(r?.apt), out: sent }), need, have, out: sent, lack: [...lack], civil: civ });
  }
  return out;
}
/** O que aconteceu em um período, contado pelos registros. */
export function eventsIn(t: Timeline, from: string, to: string) {
  const on = (d: string) => d >= from && d <= to; const rc = t.receipts.filter((r) => on(r[0])); const sum = (i: 3 | 4) => t.material.filter((m) => on(m[0])).reduce((a, m) => a + Math.max(0, m[i]), 0);
  return { received: rc.reduce((a, r) => a + r[1], 0), weight: rc.reduce((a, r) => a + r[2], 0), shipped: sum(3), delivered: sum(4) };
}
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
