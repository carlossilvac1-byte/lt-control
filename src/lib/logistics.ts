import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { EntryRow, Kind, MatrixRef } from '../importers/entries';
import { run } from './api';
import { num } from './format';
import { supabase } from './supabase';
import { rpc, type Shipment, type Volume } from './ops';
import type { Color } from './types';

export type Entry = { id: string; kind: Kind | 'other'; received_on: string; invoice: string; number: number | null; romaneio: string; supplier: string | null; volume: string | null; description: string; type: string | null; group: string | null; info: Record<string, string>; code: string; quantity: number; unit: string; unit_weight: number | null; weight: number | null; shipped: number; balance: number; divergent: boolean };
export type StockItem = { key: string; kind: Kind; description: string; type: string | null; category: string | null; code: string | null; unit: string; reel: string | null; free: number; unit_weight: number | null; since: string; sap: string | null };
export type StubPosition = { id: string; type: string; position: string; main: boolean; per_stub: number; stubs_per_tower: number; site: string; towers: number; needed: number; received: number; shipped: number; mountable: number };
export type StubType = { type: string; towers: number; guyed: boolean; masts: number | null; per_mast: number | null; pin: string | null; listed: boolean; pins_needed: number; pins_received: number; stubs_needed: number | null; stubs_received: number | null; issue: string | null };
export type Stubs = { positions: StubPosition[]; types: StubType[]; pins: { pin: string; needed: number; received: number; shipped: number }[]; loose: { type: string | null; position: string; received: number }[] };
/** Item de fundação da torre: nome, pino ou stub, necessário, disponível, expedido e se impede. */
export type CivilItem = [string, 'pin' | 'stub', number, number, number, boolean];
export type Civil = { apt: boolean; need: number; have: number; out: number; masts: number | null; pins: number | null; items: CivilItem[]; issue: string | null };
export type Template = { title?: string; subtitle?: string; logo?: string; approvals?: string[]; price?: number | null };
export type Request = Partial<Record<'number' | 'requested_on' | 'section' | 'front' | 'requester' | 'role' | 'priority' | 'tower_id' | 'pickup' | 'site' | 'vehicle' | 'reason' | 'details', string>>;
export const REQUEST_TITLE = 'SOLICITAÇÃO DE MATERIAL'; export const APPROVALS = ['Solicitante', 'Responsável pela obra - lote solicitante', 'Responsável pela obra', 'Conferência do Hub Logístico'];

const use = <T,>(fn: string, p: string) => useQuery({ queryKey: ['ops', fn, p], queryFn: () => rpc<T>(fn, { p_project: p }), staleTime: 15_000 });
export const useEntries = (p: string) => use<Entry[]>('entries_overview', p);
export const useStockItems = (p: string) => use<{ items: StockItem[]; codes: Record<string, string> }>('stock_items', p);
export const useStubs = (p: string) => use<Stubs>('stubs_overview', p);
export type Stage = 'base' | 'extension' | 'leg' | 'mast' | 'pin' | 'other';
/** Medida do kit: etapa, medida em metros e quantidade por torre. */
export type Kit = [Stage, number | null, number];
/** O que falta por medida. "Impede" indica que nem o saldo do pátio atende; sem ele, há material, mas já destinado a outra torre. */
export type Lack = [Stage, number | null, number, boolean];
export type Situation = 'apt' | 'partial' | 'pending' | 'shipped' | 'none';
export type LineTower = { id: string; s: Situation; apt: boolean; need: number; have: number; out: number; kits: Kit[]; lack: Lack[]; first_on: string | null; ready_on: string | null; plan: string | null; civil: Civil | null; c: Situation };
export type Gap = { type: string; volume_id: string | null; label: string; missing: number; towers: number; blocks: number; weight: number | null };
export type TypeStep = { type: string; guyed: boolean; mast: boolean; shape: import('../three/tower').Shape | null; matrix: 'effective' | 'review' | null; rules: number; waiting: number; pending: number; received: number };
type LineStatus = { towers: LineTower[]; gaps: Gap[]; types: TypeStep[]; updated_at: string | null };
/** Cores fixas da situação operacional, iguais no mapa, no 3D, no quadro, no painel e nos relatórios. "glow" é a mesma cor sobre o fundo escuro do ambiente 3D. */
export const SITUATION: Record<Situation, { label: string; plural: string; hex: string; glow: string; color: Color; help: string }> = {
  apt: { label: 'Apta para montagem', plural: 'Aptas para montagem', hex: '#15803d', glow: '#34d399', color: 'green', help: 'Todo o material da torre está no pátio e destinado a ela.' },
  partial: { label: 'Material parcial', plural: 'Material parcial', hex: '#d97706', glow: '#fbbf24', color: 'amber', help: 'Parte do material da torre está disponível. Ainda falta algum volume.' },
  pending: { label: 'Pendente de material', plural: 'Pendentes de material', hex: '#dc2626', glow: '#f87171', color: 'red', help: 'Nenhum material disponível para a torre.' },
  shipped: { label: 'Material expedido', plural: 'Material expedido', hex: '#0284c7', glow: '#38bdf8', color: 'blue', help: 'Material completo, com saída do pátio para a torre.' },
  none: { label: 'Sem informações', plural: 'Sem informações', hex: '#94a3b8', glow: '#94a3b8', color: 'slate', help: 'Falta a matriz de embalagem ou a composição da torre.' } };
export const SITUATIONS = Object.keys(SITUATION) as Situation[];
/** Regra única da cor. Só conta material: execução de obra não entra. */
export const situationOf = (x: { need: number; have: number; apt: boolean; out: number }): Situation => !x.need ? 'none' : x.apt ? (x.out > 0 ? 'shipped' : 'apt') : x.have > 0 ? 'partial' : 'pending';
/** Fundação: a torre só passa a "expedida" quando tudo o que ela precisa já saiu do Hub. */
export const civilOf = (c: Pick<Civil, 'need' | 'have' | 'apt' | 'out' | 'issue'> | null): Situation => !c || c.issue || !c.need ? 'none' : c.apt ? (c.out >= c.need ? 'shipped' : 'apt') : c.have > 0 ? 'partial' : 'pending';
/** As duas leituras da linha. São contas separadas: uma torre pode estar apta para a fundação e não para a montagem. */
export type Reading = 'montagem' | 'fundacao';
export const stateLabel = (s: Situation, r: Reading) => (s === 'apt' && r === 'fundacao' ? 'Apta para fundação' : SITUATION[s].label);
export const civilLack = (c: Civil | null | undefined) => (c?.items ?? []).filter((i) => i[2] > i[3]);
export const civilText = (c: Civil | null | undefined) => c?.issue ?? (civilLack(c).length ? `Falta ${civilLack(c).map((i) => `${i[0]} (${num(i[2] - i[3])})`).join(', ')}` : '');
export const isReady = (s?: Situation) => s === 'apt' || s === 'shipped'; export const isLacking = (s?: Situation) => s === 'partial' || s === 'pending';
export const loadPending = async (p: string) => (await run<{ data: EntryRow }[]>(supabase.from('pending_entries').select('data').eq('project_id', p).range(0, 4999))).map((x) => x.data);
export const usePending = (p: string) => useQuery({ queryKey: ['ops', 'pending', p], queryFn: () => loadPending(p) });
export const kitKey = (stage: string, measure: number | null) => `${stage}|${measure ?? ''}`;
export const kitLabel = (stage: string, measure: number | null) => stage === 'base' ? 'TB' : stage === 'pin' ? 'PINO' : `${stage === 'extension' ? 'EXT' : stage === 'leg' ? 'P' : stage === 'mast' ? 'MASTRO' : 'OUTROS'}${measure == null ? '' : ` ${measure.toLocaleString('pt-BR', { minimumFractionDigits: 1 })}`}`;
export const lackText = (t: LineTower | undefined) => { const l = (t?.lack ?? []).filter((x) => x[3]); return l.length ? `Falta ${l.map((x) => kitLabel(x[0], x[1])).join(', ')}` : ''; };
/** Indicadores de uma leitura para um conjunto de torres. "Aptas" inclui as que já tiveram o material expedido. */
export const tally = (list: (LineTower | undefined)[], r: Reading) => { const n = (...s: Situation[]) => list.filter((x) => s.includes((r === 'fundacao' ? x?.c : x?.s) ?? 'none')).length; const ready = n('apt', 'shipped'); return { total: list.length, ready, shipped: n('shipped'), partial: n('partial'), pending: n('pending'), none: n('none'), pct: list.length ? Math.floor((ready / list.length) * 100) : 0 }; };
export const kitsText = (t: LineTower | undefined, stage: Stage) => (t?.kits ?? []).filter((k) => k[0] === stage).map(([, m, q]) => `${q}x ${num(m)} m`).join(', ');
export const percent = (t: { need: number; have: number } | undefined) => (t?.need ? Math.floor((t.have / t.need) * 100) : 0);
/** Situação da linha calculada pelo banco. Toda gravação refaz a conta lá; a tela só lê o resultado. */
export function useLine(p?: string) {
  const q = useQuery({ queryKey: ['ops', 'line_status', p], enabled: Boolean(p), queryFn: () => rpc<LineStatus>('line_status', { p_project: p }), staleTime: 15_000 });
  const data = useMemo(() => { if (!q.data) return undefined; const towers = q.data.towers.map((t) => ({ ...t, s: situationOf(t), c: civilOf(t.civil) })); return { ...q.data, towers, by: new Map(towers.map((t) => [t.id, t])) }; }, [q.data]);
  return { data, types: q.data?.types ?? [], isLoading: q.isLoading, error: q.error, refetch: q.refetch };
}
export type Line = NonNullable<ReturnType<typeof useLine>['data']>;
export type StockRow = { key: string; volume_id: string | null; kind: Kind; label: string; type: string | null; group: string | null; code: string | null; sap: string | null; unit: string; labels: number; received: number; free: number; reserved: number; divergent: number; transit: number; site: number; consumed: number; shipped: number; balance: number; weight: number; places: number; loose: number; suppliers: string[]; spots: string[] };
export const useStockSummary = (p: string, f: { supplier?: string; location?: string; tower?: string } = {}) => useQuery({ queryKey: ['ops', 'stock_summary', p, f], queryFn: () => rpc<StockRow[]>('stock_summary', { p_project: p, f }), staleTime: 15_000, placeholderData: (o) => o });
/** Materiais fora da matriz de embalagem: os cadastrados e os que já foram recebidos. */
export type CatalogItem = { id: string | null; kind: Kind; code: string; description: string; type: string; category: string; unit: string; unit_weight: number | null; active: boolean; received: boolean };
export const useCatalog = (p: string) => use<CatalogItem[]>('catalog', p);
export type TowerMaterials = { volumes: { id: string; label: string; group: string; pieces: number; weight: number; needed: number; held: number; alloc: number; missing: number; block: boolean; places: [string, number][] }[]; moves: { on: string; kind: string; n: number; shipment: string | null; destination: string | null; by: string; at: string; reason: string }[] };
const AWAY = ['Em trânsito', 'No canteiro', 'Consumido na torre'];
/** Onde está o material de uma torre: recebido para ela, já expedido e ainda no pátio. */
export const holdings = (v: TowerMaterials['volumes'][number]) => { const received = v.held + v.alloc, shipped = Math.min(received, v.places.filter(([w]) => AWAY.includes(w)).reduce((a, [, n]) => a + n, 0)); return { received, shipped, yard: received - shipped }; };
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
