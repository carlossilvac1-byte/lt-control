import { useQuery } from '@tanstack/react-query';
import { situationOf, type Line, type Situation } from './logistics';
import { rpc } from './ops';
import type { Color, Option } from './types';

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
/** Registros datados que alimentam a conta: volumes [etapa, medida], torres [id, tipo, [[volume, necessário]]] na ordem da linha, eventos [dia, volume, torre ou nulo, quantidade] e pinos [tipo, por torre, por stub, [[dia, quantidade]]]. */
export type History = { volumes: [string, number | null][]; towers: [string, string, [number, number][]][]; events: [string, number, number | null, number][]; pins: [string, number, number, [string, number][]][] };
export const useHistory = (p: string) => useRead<History>('aptitude_history', p);
export type Snapshot = { s: Situation; need: number; have: number; out: number; lack: string[] };
/**
 * Refaz a conta de aptidão no fim do dia escolhido, com a mesma regra do banco: só entra o que já tinha sido recebido, reservado ou expedido até ali.
 * Primeiro as torres em montagem, depois as que já têm tudo destinado, depois a ordem da linha. Quem fecha leva; o que sobra é dividido entre as demais.
 */
export function replay(h: History, line: Line, t: Timeline, options: Option[], day: string): Map<string, Snapshot> {
  const free = new Array<number>(h.volumes.length).fill(0), held = new Map<number, Map<number, number>>(); for (const [d, v, w, q] of h.events) { if (d > day) break; if (w == null) free[v] += q; else { const m = held.get(w) ?? new Map<number, number>(); m.set(v, (m.get(v) ?? 0) + q); held.set(w, m); } }
  const pins = new Map<string, { per: number; free: number }>(); for (const [type, per, each, got] of h.pins) { const n = Math.floor(got.reduce((a, [d, q]) => a + (d <= day ? q : 0), 0) / each), o = pins.get(type); pins.set(type, { per: Math.max(per, o?.per ?? 0), free: Math.min(n, o?.free ?? Infinity) }); }
  const name = new Map(options.map((o) => [o.id, o.stage])), stage = new Map<string, string | undefined>(); for (const [d, id, status] of t.assembly) { if (d > day) break; stage.set(id, name.get(status)); } const gone = new Map<string, number>(); for (const m of t.material) { if (m[0] > day) break; gone.set(m[1], (gone.get(m[1]) ?? 0) + m[3]); }
  const rows = h.towers.map(([id, type, needs], i) => { const mine = held.get(i); const got = needs.map(([v, n]) => Math.min(n, Math.max(0, mine?.get(v) ?? 0))); const st = stage.get(id); return { id, i, type, needs, got, miss: needs.map(([, n], k) => n - got[k]), pin: pins.get(type), st, first: st === 'in_progress' || st === 'done' ? 0 : 1 }; }).map((r) => ({ ...r, full: r.miss.some((m) => m > 0) ? 1 : 0 })).sort((a, b) => a.first - b.first || a.full - b.full || a.i - b.i);
  const out = new Map<string, Snapshot>(); const rest: typeof rows = []; const put = (r: (typeof rows)[number], add: number[], pin: number, apt: boolean) => { const need = r.needs.reduce((a, [, n]) => a + n, 0) + (r.pin?.per ?? 0), have = r.got.reduce((a, n, k) => a + n + add[k], 0) + pin, moved = gone.get(r.id) ?? 0; const lack = new Set(r.miss.flatMap((m, k) => (m > add[k] ? [h.volumes[r.needs[k][0]][0]] : []))); if (r.pin && pin < r.pin.per) lack.add('pin'); out.set(r.id, { s: situationOf({ need, have, apt, out: moved }, r.st), need, have, out: moved, lack: [...lack] }); };
  for (const r of rows) { if (r.miss.every((m, k) => m <= 0 || free[r.needs[k][0]] >= m) && (!r.pin || r.pin.free >= r.pin.per)) { r.miss.forEach((m, k) => { free[r.needs[k][0]] -= m; }); if (r.pin) r.pin.free -= r.pin.per; put(r, r.miss, r.pin?.per ?? 0, true); } else rest.push(r); }
  for (const r of rest) { const add = r.miss.map((m, k) => { const q = Math.min(m, Math.max(0, free[r.needs[k][0]])); free[r.needs[k][0]] -= q; return q; }); const pin = r.pin ? Math.min(r.pin.per, Math.max(0, r.pin.free)) : 0; if (r.pin) r.pin.free -= pin; put(r, add, pin, false); }
  for (const x of line.towers) if (!out.has(x.id)) out.set(x.id, { s: situationOf({ need: 0, have: 0, apt: false, out: 0 }, stage.get(x.id)), need: 0, have: 0, out: 0, lack: [] });
  return out;
}
/** O que aconteceu em um período, contado pelos registros. */
export function eventsIn(t: Timeline, options: Option[], from: string, to: string) {
  const stage = new Map(options.map((o) => [o.id, o.stage])), on = (d: string) => d >= from && d <= to; const rc = t.receipts.filter((r) => on(r[0])); const count = (s: string) => new Set(t.assembly.filter((a) => on(a[0]) && stage.get(a[2]) === s).map((a) => a[1])).size; const sum = (i: 3 | 4) => t.material.filter((m) => on(m[0])).reduce((a, m) => a + Math.max(0, m[i]), 0);
  return { received: rc.reduce((a, r) => a + r[1], 0), weight: rc.reduce((a, r) => a + r[2], 0), shipped: sum(3), delivered: sum(4), released: count('released'), started: count('in_progress'), done: count('done') };
}
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
