import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { DatabaseBackup } from 'lucide-react';
import { strToU8, zip } from 'fflate';
import { DataTable } from '../components/DataTable';
import { Button, Section, State, useFeedback } from '../components/ui';
import { run, useSave } from '../lib/api';
import { message } from '../lib/errors';
import { dateTime, num } from '../lib/format';
import { rpc } from '../lib/ops';
import { supabase } from '../lib/supabase';
import type { Project } from '../lib/types';

/** Tabelas do projeto e a chave de ordenação, para a leitura em páginas não pular nem repetir linha. */
const TABLES: [string, string][] = [['lots', 'id'], ['engineering_revisions', 'id'], ['tower_types', 'id'], ['towers', 'id'], ['tower_revisions', 'id'], ['packaging_matrices', 'id'], ['packaging_matrix_revisions', 'id'], ['packaging_volumes', 'id'], ['materials', 'id'], ['packaging_volume_items', 'id'], ['composition_rules', 'id'], ['tower_compositions', 'id'], ['tower_composition_volumes', 'id'], ['inventory_locations', 'id'], ['inventory_receipts', 'id'], ['volume_labels', 'id'], ['inventory_movements', 'id'], ['inventory_reservations', 'id'], ['shipments', 'id'], ['shipment_items', 'id'], ['shipment_documents', 'id'], ['assembly_records', 'id'], ['assembly_history', 'id'], ['tower_plans', 'tower_id'], ['stub_items', 'id'], ['item_catalog', 'id'], ['item_codes', 'item'], ['pending_entries', 'line_key'], ['documents', 'id'], ['document_links', 'id'], ['project_templates', 'project_id']];
const PAGE = 1000;
type Log = { id: string; rows: number; created_at: string; users_profiles: { full_name: string } | null };
export function Backup({ p }: { p: Project }) {
  const { notify } = useFeedback(); const [step, setStep] = useState('');
  const L = useQuery({ queryKey: ['ops', 'backups', p.id], queryFn: () => run<Log[]>(supabase.from('backup_logs').select('id, rows, created_at, users_profiles(full_name)').eq('project_id', p.id).order('created_at', { ascending: false }).limit(50) as never) });
  const make = useSave(async () => {
    const files: Record<string, Uint8Array> = {}; let total = 0; const count: Record<string, number> = {};
    const all = async (table: string, key: string, filter = 'project_id', value = p.id) => { const out: unknown[] = []; for (let from = 0; ; from += PAGE) { const rows = await run<unknown[]>(supabase.from(table).select('*').eq(filter, value).order(key).range(from, from + PAGE - 1) as never); out.push(...rows); if (rows.length < PAGE) return out; } };
    const put = (name: string, rows: unknown[]) => { files[`${name}.json`] = strToU8(JSON.stringify(rows)); count[name] = rows.length; total += rows.length; };
    put('projects', await all('projects', 'id', 'id')); for (const [t, k] of TABLES) { setStep(`Copiando ${num(total)} registros`); put(t, await all(t, k)); } put('companies', await run<unknown[]>(supabase.from('companies').select('*').order('id') as never)); put('config_options', await run<unknown[]>(supabase.from('config_options').select('*').order('id') as never));
    files['LEIA-ME.json'] = strToU8(JSON.stringify({ sistema: 'LT Control', projeto: p.code, gerado_em: new Date().toISOString(), registros: count }, null, 2)); setStep('Compactando');
    const data = await new Promise<Uint8Array>((ok, fail) => zip(files, { level: 6 }, (e, d) => (e ? fail(e) : ok(d)))); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data as BlobPart], { type: 'application/zip' })); a.download = `LT-Control ${p.code} ${new Date().toLocaleDateString('sv-SE')}.zip`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    await rpc('log_backup', { p_project: p.id, p_rows: total }); return total;
  }, ['ops']); const last = L.data?.[0]; const days = last ? Math.floor((Date.now() - Date.parse(last.created_at)) / 864e5) : null;
  return <><Section title="Cópia de segurança"><p className="max-w-3xl">Baixa um arquivo com todos os registros deste projeto: engenharia, recebimentos, volumes, movimentações, saídas e montagem. Guarde em uma pasta da empresa. Os anexos enviados (fotos e PDFs) não entram no arquivo.</p>
      <p className={`my-3 font-semibold ${days == null || days > 7 ? 'text-amber-800' : ''}`}>{L.data && (days == null ? 'Nenhuma cópia feita até agora.' : days === 0 ? 'Última cópia: hoje.' : `Última cópia: há ${days} ${days === 1 ? 'dia' : 'dias'}.`)}{(days == null || days > 7) && L.data ? ' Recomendado: uma por semana.' : ''}</p>
      <Button variant="primary" busy={make.isPending} onClick={() => make.mutate(undefined, { onSuccess: (n) => notify(`Cópia baixada, com ${num(n)} registros.`), onError: (e) => notify(message(e), true), onSettled: () => setStep('') })}><DatabaseBackup size={16} />{make.isPending ? step || 'Copiando' : 'Baixar cópia agora'}</Button></Section>
    <div className="panel"><State loading={L.isLoading} error={L.error} retry={L.refetch}><DataTable rows={L.data ?? []} exportName={`${p.code} cópias`} empty="As cópias feitas aparecem aqui." cols={[{ key: 'd', label: 'Data', value: (x) => x.created_at, render: (x) => dateTime(x.created_at) }, { key: 'u', label: 'Responsável', value: (x) => x.users_profiles?.full_name }, { key: 'n', label: 'Registros', num: true, value: (x) => x.rows }]} /></State></div></>;
}
