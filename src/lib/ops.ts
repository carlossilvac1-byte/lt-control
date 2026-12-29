import { useQuery } from '@tanstack/react-query';
import { run } from './api';
import { supabase } from './supabase';

export type Rule = { id: string; field: string; value: number | null; configuration: string; multiplier: number; origin: 'suggested' | 'manual'; approved: boolean };
export type MatrixRev = { id: string; revision: string; status: 'review' | 'effective' | 'superseded' | 'cancelled'; summary: { volumes: number; pieces: number; weight: number }; issues: { level: string; where: string; text: string }[]; issued_at: string; at: string | null; file: string; path: string };
export type TowerType = { id: string; code: string; family: 'self_supporting' | 'guyed' | 'other'; mast_base: number | null; towers: number; calculated: number; weight: number | null; configurations: { configuration: string; group: string; stage: string; volumes: number; weight: number }[] | null; matrices: MatrixRev[] | null; rules: Rule[] | null };
export type Revision = { id: string; lot_id: string; document: string; revision: string; sequence: number; status: string; summary: Record<string, number>; at: string; by: string; file: string; path: string };
export type Tower = { id: string; /** Com o trecho, quando o número se repete em outro. */ number: string; short: string; lot: string; type: string; family: string; height: number | null; ext: number | null; legs: (number | null)[] | null; masts: (number | null)[] | null; status: 'calculated' | 'blocked' | null; reasons: string[]; weight: number | null;
  needed: number; received: number; shipped: number; delivered: number; wr: number; ws: number; issues: number; assembly: string | null; progress: number; released: boolean };
export type Volume = { id: string; type: string; group: string; configuration: string; index: number; total: number; label: string; weight: number; pieces: number; needed: number; towers: number; received: number; free: number; reserved: number; shipped: number; delivered: number; consumed: number; yard: number };
export type Label = { id: string; code: string; generated: boolean; state: string; inner_check: string; divergence: string | null; description: string; quantity: number; unit: string; weight: number | null; volume_id: string | null; volume: string | null; type: string | null; group: string | null; group_id: string | null;
  location_id: string | null; location: string | null; tower_id: string | null; tower: string | null; destination: string | null; invoice: string; romaneio: string; supplier: string | null; item_code: string | null; kind: string | null; received_on: string; shipment: string | null };
export type Location = { id: string; parent_id: string | null; kind_id: string; code: string; name: string; pos_x_m: number | null; pos_y_m: number | null; length_m: number | null; width_m: number | null; is_active: boolean };
export type FileRef = { name: string; path: string };
export type Receipt = { id: string; number: number | null; delivered_on: string | null; carrier_id: string | null; received_on: string; invoice: string; order: string; plate: string; status: string; notes: string; supplier: string | null; carrier: string | null; by: string; volumes: number; weight: number | null; divergent: number; files: FileRef[] | null };
export type ShipItem = { id: string; code: string; volume: string; volume_id: string | null; kind: string; group: string | null; configuration: string | null; type: string | null; category: string | null; quantity: number; unit: string; unit_weight: number | null; romaneio: string; invoice: string; sap: string | null; notes: string | null; tower: string | null; tower_id: string | null; weight: number | null; state: string; check: string | null; location: string | null };
export type Shipment = { id: string; number: string; status_id: string; destination: string; scheduled_on: string | null; shipped_at: string | null; delivered_at: string | null; carrier_id: string | null; carrier: string | null; plate: string; driver: string; notes: string; request: import('./logistics').Request; by: string; items: ShipItem[]; files: FileRef[] | null; docs: { number: number; revision: number; at: string; by: string; path: string; current: boolean }[] | null };
export type Alerts = { unidentified: number; divergent: number; no_location: number; pending_matrices: number; pending_rules: number; receipts: { month: string; volumes: number; weight: number }[]; assembly: { month: string; towers: number }[] };
export type TowerSheet = {
  revision: Record<string, unknown> & { revision: string; issues: { text: string }[]; technical: Record<string, string>; foundation: Record<string, string> };
  history: { revision: string; kind: string; fields: string[]; at: string }[];
  volumes: { id: string; label: string; configuration: string; index: number; total: number; group: string; pieces: number; weight: number; needed: number; received: number; shipped: number; free: number }[];
  assembly: { status_id: string; progress_pct: number; started_on: string | null; finished_on: string | null; team: string; notes: string; version: number; released_at: string | null; released_by_name: string; release_note: string } | null;
  records: { status_id: string; progress: number; date: string; team: string; notes: string; by: string; at: string }[]; files: FileRef[];
};

const rpc = <T,>(fn: string, args: object) => run<T>(supabase.rpc(fn, args) as never);
/** Tudo que muda com uma operação usa a mesma raiz "ops": uma gravação atualiza todas as telas abertas. */
const useOps = <T,>(fn: string, projectId: string | undefined, args: object = {}, on = true) =>
  useQuery({ queryKey: ['ops', fn, projectId, args], enabled: Boolean(projectId) && on, queryFn: () => rpc<T>(fn, { p_project: projectId, ...args }), staleTime: 15_000 });

export const useEngineering = (p?: string) => useOps<{ revisions: Revision[]; types: TowerType[] }>('engineering_overview', p);
export const useTowers = (p?: string) => useOps<Tower[]>('towers_overview', p);
export const useVolumes = (p?: string) => useOps<Volume[]>('volumes_overview', p);
export const useLabels = (p: string | undefined, f: Record<string, string>, on = true) => useOps<{ total: number; rows: Label[] }>('search_labels', p, { f }, on);
export const useReceipts = (p?: string) => useOps<Receipt[]>('receipts_overview', p);
export const useShipments = (p?: string) => useOps<Shipment[]>('shipments_overview', p);
export const useAlerts = (p?: string) => useOps<Alerts>('project_alerts', p);
export const useLocations = (p?: string) => useQuery({ queryKey: ['ops', 'locations', p], enabled: Boolean(p), queryFn: () => run<Location[]>(supabase.from('inventory_locations').select('*').eq('project_id', p!).order('code')) });
export const useDetail = <T,>(fn: string, args: Record<string, string>) => useQuery({ queryKey: ['ops', fn, args], queryFn: () => rpc<T>(fn, args) });
export { rpc };

export async function sha256(data: ArrayBuffer) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', data))].map((b) => b.toString(16).padStart(2, '0')).join(''); }
/** Envia o arquivo ao depósito privado do projeto e devolve o registro que a função do banco confere. */
export async function upload(project: string, folder: 'listas' | 'matrizes' | 'evidencias', file: File) {
  const path = `${project}/${folder}/${crypto.randomUUID()}.${file.name.split('.').pop()!.toLowerCase().replace(/[^a-z0-9]/g, '')}`;
  const { error } = await supabase.storage.from('project-files').upload(path, file, { contentType: file.type || 'application/octet-stream' });
  if (error) throw error;
  return { name: file.name, path, size: file.size, type: file.type, sha256: await sha256(await file.arrayBuffer()) };
}
export async function openFile(path: string) {
  const w = window.open('', '_blank');
  const { data, error } = await supabase.storage.from('project-files').createSignedUrl(path, 300);
  if (error || !data) { w?.close(); throw error; }
  if (w) w.location.href = data.signedUrl; else window.location.href = data.signedUrl;
}
