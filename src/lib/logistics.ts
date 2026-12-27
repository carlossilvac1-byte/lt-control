import { useQuery } from '@tanstack/react-query';
import type { Kind, MatrixRef } from '../importers/entries';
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
