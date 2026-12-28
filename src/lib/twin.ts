import { useQuery } from '@tanstack/react-query';
import type { Line, Situation } from './logistics';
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
const RANK: Situation[] = ['none', 'pending', 'apt', 'assembly', 'done'];
/**
 * Situação de cada torre no fim do dia, só com registros: datas dos recebimentos que atendem a torre e apontamentos de montagem.
 * O último dia repete a situação atual do banco.
 */
export function situationAt(line: Line, t: Timeline, options: Option[], day: string): Map<string, Situation> {
  const stage = new Map(options.map((o) => [o.id, o.stage])), out = new Map<string, Situation>(), at = new Map<string, string | undefined>();
  for (const [d, id, status] of t.assembly) { if (d > day) break; at.set(id, stage.get(status)); }
  for (const x of line.towers) { const s = at.get(x.id); out.set(x.id, s === 'done' ? 'done' : s === 'in_progress' ? 'assembly' : s === 'pending_issue' ? 'pending' : x.ready_on && x.ready_on <= day ? 'apt' : x.first_on && x.first_on <= day ? 'pending' : 'none'); }
  return out;
}
export const better = (a: Situation, b: Situation) => RANK.indexOf(b) - RANK.indexOf(a);
/** O que aconteceu em um período, contado pelos registros. */
export function eventsIn(line: Line, t: Timeline, options: Option[], from: string, to: string) {
  const stage = new Map(options.map((o) => [o.id, o.stage])), on = (d: string | null) => Boolean(d && d >= from && d <= to); const rc = t.receipts.filter((r) => on(r[0])); const count = (s: string) => new Set(t.assembly.filter((a) => on(a[0]) && stage.get(a[2]) === s).map((a) => a[1])).size; const sum = (i: 3 | 4) => t.material.filter((m) => on(m[0])).reduce((a, m) => a + Math.max(0, m[i]), 0);
  return { received: rc.reduce((a, r) => a + r[1], 0), weight: rc.reduce((a, r) => a + r[2], 0), apt: line.towers.filter((x) => on(x.ready_on)).length, shipped: sum(3), delivered: sum(4), released: count('released'), started: count('in_progress'), done: count('done') };
}
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
