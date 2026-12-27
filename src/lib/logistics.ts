import { useQuery } from '@tanstack/react-query';
import type { EntryRow, Kind, MatrixRef } from '../importers/entries';
import { run } from './api';
import { supabase } from './supabase';
import { rpc, type Shipment, type Volume } from './ops';

export type Entry = { id: string; kind: Kind | 'other'; received_on: string; invoice: string; romaneio: string; supplier: string | null; volume: string | null; description: string; type: string | null; group: string | null; info: Record<string, string>; code: string; quantity: number; unit: string; unit_weight: number | null; weight: number | null; shipped: number; balance: number; divergent: boolean };
export type StockItem = { key: string; kind: Kind; description: string; type: string | null; category: string | null; code: string | null; unit: string; reel: string | null; free: number; unit_weight: number | null; since: string; sap: string | null };
export type StubPosition = { id: string; type: string; position: string; main: boolean; per_stub: number; stubs_per_tower: number; site: string; towers: number; needed: number; received: number; shipped: number; mountable: number };
export type Stubs = { positions: StubPosition[]; types: { type: string; towers: number; needed: number | null; stubs: number | null; ready: number | null }[]; loose: { type: string; position: string; received: number }[] };
export type Template = { title?: string; subtitle?: string; logo?: string; approvals?: string[]; price?: number | null };
export type Request = Partial<Record<'number' | 'requested_on' | 'section' | 'front' | 'requester' | 'role' | 'priority' | 'tower_id' | 'vehicle' | 'reason' | 'details', string>>;
export const REQUEST_TITLE = 'SOLICITAÇÃO DE MATERIAL'; export const APPROVALS = ['Solicitante', 'Gestor do lote solicitante', 'Gestor do lote', 'Hub logístico'];

const use = <T,>(fn: string, p: string) => useQuery({ queryKey: ['ops', fn, p], queryFn: () => rpc<T>(fn, { p_project: p }), staleTime: 15_000 });
export const useEntries = (p: string) => use<Entry[]>('entries_overview', p);
export const useStockItems = (p: string) => use<{ items: StockItem[]; codes: Record<string, string> }>('stock_items', p);
export const useStubs = (p: string) => use<Stubs>('stubs_overview', p);
export type Potential = { volumes: [string, number][]; towers: [string, [number, number][]][]; types: { type: string; guyed: boolean; mast: boolean; matrix: 'effective' | 'review' | null; rules: number; waiting: number; pending: number; received: number }[] };
export const usePotential = (p?: string) => useQuery({ queryKey: ['ops', 'assembly_potential', p], enabled: Boolean(p), queryFn: () => rpc<Potential>('assembly_potential', { p_project: p }), staleTime: 15_000 });
export const usePending = (p: string) => useQuery({ queryKey: ['ops', 'pending', p], queryFn: async () => (await run<{ data: EntryRow }[]>(supabase.from('pending_entries').select('data').eq('project_id', p).range(0, 4999))).map((x) => x.data) });
/**
 * Quantas torres fecham com o saldo livre, sem usar o mesmo volume duas vezes. Testa a ordem da linha e a que começa pelas
 * torres que menos disputam volumes escassos, e fica com a melhor. "ready" sai na ordem em que a reserva deve ser feita.
 */
export function mountable(d: Potential, typeOf: Map<string, string>) {
  const byType = new Map<string, Potential['towers']>(); for (const t of d.towers) { const k = typeOf.get(t[0]) ?? ''; byType.set(k, [...(byType.get(k) ?? []), t]); }
  const ready: string[] = [], done = new Set<string>(), gaps = new Map<string, { volume: string; missing: number; towers: number }[]>();
  for (const [type, list] of byType) {
    const open = list.filter(([, m]) => m.length); list.forEach(([id, m]) => !m.length && done.add(id));
    const pack = (order: Potential['towers']) => { const free = d.volumes.map((v) => v[1]); const ok: string[] = []; for (const [id, m] of order) if (m.every(([i, q]) => free[i] >= q)) { m.forEach(([i, q]) => { free[i] -= q; }); ok.push(id); } return { ok, free }; };
    const total = new Map<number, number>(); open.forEach(([, m]) => m.forEach(([i, q]) => total.set(i, (total.get(i) ?? 0) + q))); const cost = (m: [number, number][]) => m.reduce((a, [i, q]) => a + q * Math.max(0, (total.get(i) ?? 0) / Math.max(d.volumes[i][1], 0.5) - 1), 0);
    const a = pack(open), b = pack([...open].sort((x, y) => cost(x[1]) - cost(y[1]))); const best = b.ok.length > a.ok.length ? b : a; ready.push(...best.ok); const set = new Set(best.ok); const need = new Map<number, [number, number]>();
    open.filter(([id]) => !set.has(id)).forEach(([, m]) => m.forEach(([i, q]) => { const n = need.get(i) ?? [0, 0]; need.set(i, [n[0] + q, n[1] + 1]); }));
    gaps.set(type, [...need].map(([i, [q, n]]) => ({ volume: d.volumes[i][0], missing: q - best.free[i], towers: n })).filter((x) => x.missing > 0).sort((x, y) => y.missing - x.missing));
  }
  return { ready, done, gaps };
}
export const matrixRefs = (v: Volume[]): MatrixRef[] => v.map((x) => ({ id: x.id, type: x.type, configuration: x.configuration, index: x.index, total: x.total, weight: x.weight }));

/** Uma linha do romaneio por material: junta os volumes e lotes iguais escolhidos pelo sistema. */
export type RomaneioLine = { key: string; description: string; category: string; type: string; unit: string; sap: string; quantity: number; unit_weight: number; weight: number; romaneio: string; notes: string; ids: string[]; tower: string };
export function romaneioLines(s: Shipment): RomaneioLine[] {
  const out = new Map<string, RomaneioLine & { set: Set<string> }>();
  for (const i of s.items) {
    if (i.state === 'returned') continue; const v = i.volume.match(/\(VOL\.(\d+\/\d+)\)$/); const cfg = i.configuration ? i.configuration.split(` - ${i.type}`)[0] : '';
    const description = cfg ? `${cfg} (VOL. ${v?.[1] ?? ''})` : `${i.volume}${i.kind === 'cable' ? ` · carretel ${i.code}` : ''}`; const key = [i.volume_id ?? description, i.type, i.unit, i.tower, i.sap, i.notes, i.kind === 'cable' ? i.code : ''].join('|');
    let l = out.get(key); if (!l) out.set(key, l = { key, description, category: cfg || i.category || i.group || '', type: i.type ?? '', unit: i.unit, sap: i.sap ?? '', quantity: 0, unit_weight: 0, weight: 0, romaneio: '', notes: i.notes ?? '', ids: [], tower: i.tower ?? '', set: new Set() });
    l.quantity += i.quantity; l.weight += i.weight ?? 0; l.ids.push(i.id); if (i.romaneio) l.set.add(i.romaneio);
  }
  return [...out.values()].map(({ set, ...l }) => ({ ...l, unit_weight: l.quantity ? l.weight / l.quantity : 0, romaneio: set.size > 2 ? `${[...set].slice(0, 2).join(', ')} e outros` : [...set].join(', ') }));
}
