import { useQuery } from '@tanstack/react-query';
import { rpc, type Tower } from './ops';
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
export type Mode = 'assembly' | 'logistic';
export type Status = { key: string; label: string; color: Color };
export const LOGISTIC: Status[] = [
  { key: 'none', label: 'Sem cálculo', color: 'red' }, { key: 'empty', label: 'Sem material', color: 'slate' }, { key: 'partial', label: 'Incompleta', color: 'amber' },
  { key: 'full', label: 'Completa', color: 'blue' }, { key: 'shipped', label: 'Expedida', color: 'violet' }, { key: 'delivered', label: 'Entregue', color: 'green' }];
/** Situação atual no mapa: o cruzamento diz se o recebido fecha a torre, sem precisar reservar. */
export const MATERIAL: Status[] = [{ key: 'none', label: 'Sem cálculo', color: 'slate' }, { key: 'lack', label: 'Falta material', color: 'red' }, { key: 'ready', label: 'Dá montagem', color: 'teal' }, { key: 'shipped', label: 'Expedida', color: 'violet' }, { key: 'delivered', label: 'Entregue', color: 'blue' }];
export const logisticKey = (t: Pick<Tower, 'status' | 'needed' | 'received' | 'shipped' | 'delivered'>) => t.status !== 'calculated' ? 'none' : !t.needed || t.received <= 0 ? 'empty'
  : t.delivered >= t.needed ? 'delivered' : t.shipped >= t.needed ? 'shipped' : t.received >= t.needed ? 'full' : 'partial';
export const assemblyList = (options: Option[]): Status[] => options.filter((o) => o.domain === 'assembly_status').map((o) => ({ key: o.id, label: o.label, color: o.color }));

export type Snapshot = Map<string, { received: number; shipped: number; delivered: number; assembly: string | null; progress: number }>;
/** Situação de cada torre no fim do dia, somando só os registros até a data. */
export function snapshot(t: Timeline, day: string): Snapshot {
  const s: Snapshot = new Map();
  const at = (id: string) => { let v = s.get(id); if (!v) s.set(id, v = { received: 0, shipped: 0, delivered: 0, assembly: null, progress: 0 }); return v; };
  for (const [d, id, h, o, e] of t.material) { if (d > day) break; const v = at(id); v.received += h; v.shipped += o; v.delivered += e; }
  for (const [d, id, status, pct] of t.assembly) { if (d > day) break; const v = at(id); v.assembly = status; v.progress = pct; }
  return s;
}
export const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 864e5);
