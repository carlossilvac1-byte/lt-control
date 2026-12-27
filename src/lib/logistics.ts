import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EntryRow, Kind, MatrixRef } from '../importers/entries';
import { run } from './api';
import { num } from './format';
import { supabase } from './supabase';
import { rpc, useTowers, type Shipment, type Volume } from './ops';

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
export type Stage = 'base' | 'extension' | 'leg' | 'mast' | 'pin' | 'other';
/** Medida do kit: etapa, medida em metros e quantidade por torre. */
export type Kit = [Stage, number | null, number];
export type Potential = { volumes: [string, number, Stage, number | null][]; towers: [string, [number, number][], Kit[]][]; /** Pinos recebidos e necessários por torre, nos tipos estaiados com posição cadastrada. */ pins: Record<string, [number, number]>; types: { type: string; guyed: boolean; mast: boolean; matrix: 'effective' | 'review' | null; rules: number; waiting: number; pending: number; received: number }[] };
export const usePotential = (p?: string) => useQuery({ queryKey: ['ops', 'assembly_potential', p], enabled: Boolean(p), queryFn: () => rpc<Potential>('assembly_potential', { p_project: p }), staleTime: 15_000 });
export const loadPending = async (p: string) => (await run<{ data: EntryRow }[]>(supabase.from('pending_entries').select('data').eq('project_id', p).range(0, 4999))).map((x) => x.data);
export const usePending = (p: string) => useQuery({ queryKey: ['ops', 'pending', p], queryFn: () => loadPending(p) });
export const kitKey = (stage: string, measure: number | null) => `${stage}|${measure ?? ''}`;
export const kitLabel = (stage: string, measure: number | null) => stage === 'base' ? 'TB' : stage === 'pin' ? 'PINO' : `${stage === 'extension' ? 'EXT' : stage === 'leg' ? 'P' : stage === 'mast' ? 'MASTRO' : 'OUTROS'}${measure == null ? '' : ` ${measure.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}`}`;
export type Lack = { key: string; label: string; volumes: { id: string; missing: number }[] };
export type Fit = { kits: Kit[]; lack: Lack[] };
/**
 * Cruza o necessário de cada torre com o recebido, na ordem da linha. A torre que fecha consome o saldo; a que não fecha
 * não consome nada e fica com a lista do que falta. O que já saiu para uma torre pertence a ela.
 */
export function crossCheck(d: Potential, typeOf: Map<string, string>) {
  const free = d.volumes.map((v) => v[1]), pins = new Map(Object.entries(d.pins).map(([k, v]) => [k, { free: v[0], per: v[1] }])), open = new Map<string, number>(), fits = new Map<string, Fit>(), short = new Map<string, Map<number, [number, number]>>(), order = ['base', 'pin', 'extension', 'mast', 'leg', 'other'];
  for (const [id, miss, base] of [...d.towers.filter((t) => !t[1].length), ...d.towers.filter((t) => t[1].length)]) {
    const type = typeOf.get(id) ?? '', pin = pins.get(type), lack = new Map<string, Lack & { rank: number }>(); const kits: Kit[] = pin === undefined ? base : [...base, ['pin', null, pin.per]];
    if (pin && pin.free < pin.per) lack.set('pin|', { key: 'pin|', label: 'PINO', volumes: [], rank: 1000 });
    for (const [i, q] of miss) if (free[i] < q) { const [vid, , stage, measure] = d.volumes[i], key = kitKey(stage, measure); const l = lack.get(key) ?? { key, label: kitLabel(stage, measure), volumes: [], rank: order.indexOf(stage) * 1000 + (measure ?? 0) }; l.volumes.push({ id: vid, missing: q - Math.max(0, free[i]) }); lack.set(key, l); }
    if (!lack.size) { miss.forEach(([i, q]) => { free[i] -= q; }); if (pin) pin.free -= pin.per; }
    else { open.set(type, (open.get(type) ?? 0) + 1); const s = short.get(type) ?? new Map<number, [number, number]>(); miss.forEach(([i, q]) => { const n = s.get(i) ?? [0, 0]; s.set(i, [n[0] + q, n[1] + 1]); }); short.set(type, s); }
    fits.set(id, { kits, lack: [...lack.values()].sort((a, b) => a.rank - b.rank).map(({ rank: _, ...l }) => l) });
  }
  const gaps = new Map([...short].map(([type, s]) => [type, [...s].map(([i, [q, n]]) => ({ volume: d.volumes[i][0], missing: q - free[i], towers: n })).filter((x) => x.missing > 0).sort((x, y) => y.missing - x.missing)]));
  for (const [type, n] of open) { const pin = pins.get(type), missing = pin ? n * pin.per - pin.free : 0; if (missing > 0) gaps.set(type, [...(gaps.get(type) ?? []), { volume: 'PINO', missing, towers: n }].sort((x, y) => y.missing - x.missing)); }
  return { fits, gaps, ready: new Set([...fits].filter(([, f]) => !f.lack.length).map(([id]) => id)) };
}
export type Cross = ReturnType<typeof crossCheck>;
export const lackText = (f: Fit | undefined) => (f?.lack.length ? `Falta ${f.lack.map((l) => l.label).join(', ')}` : '');
export const kitsText = (f: Fit | undefined, stage: Stage) => (f?.kits ?? []).filter((k) => k[0] === stage).map(([, m, q]) => `${q}x ${num(m)} m`).join(', ');
/** Resultado do cruzamento, sempre atual: qualquer lançamento ou saída refaz a conta. */
export function useCross(p?: string) {
  const T = useTowers(p), P = usePotential(p);
  const data = useMemo(() => (P.data && T.data ? crossCheck(P.data, new Map(T.data.map((t) => [t.id, t.type]))) : undefined), [P.data, T.data]);
  return { data, types: P.data?.types ?? [], isLoading: T.isLoading || P.isLoading, error: T.error ?? P.error, refetch: () => { T.refetch(); P.refetch(); } };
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
