import { useState } from 'react';
import { DataTable, Progress, type Col } from '../components/DataTable';
import { WithProject } from '../components/common';
import { Badge, PageTitle, State } from '../components/ui';
import { useOptions } from '../lib/api';
import { num, qty } from '../lib/format';
import { useCross } from '../lib/logistics';
import { useTowers, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';
import { TowerSheet, geometry, logistic } from './tower';

export const Assembly = () => <><PageTitle title="Montagem" /><WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject></>;
function Page({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useTowers(p.id); const { data: options = [] } = useOptions(); const ready = useCross(p.id).data?.ready;
  const list = options.filter((o) => o.domain === 'assembly_status'); const none = list.find((o) => o.stage === 'not_started');
  const status = (t: Tower) => list.find((o) => o.id === t.assembly) ?? none;
  const [q, setQ] = useState(''); const [type, setType] = useState(''); const [st, setSt] = useState(''); const [open, setOpen] = useState<string | null>(null);
  const rows = (data ?? []).filter((t) => t.number.includes(q.trim()) && (!type || t.type === type) && (!st || status(t)?.id === st));
  const cols: Col<Tower>[] = [{ key: 'n', label: 'Torre', value: (t) => t.number }, { key: 't', label: 'Tipo', value: (t) => t.type }, { key: 'g', label: 'Extensão e apoio', value: geometry }, { key: 'l', label: 'Material', value: (t) => logistic(t, ready)[0], render: (t) => { const [l, c] = logistic(t, ready); return <Badge color={c}>{l}</Badge>; } },
    { key: 's', label: 'Montagem', value: (t) => status(t)?.label, render: (t) => { const o = status(t); return o && <Badge color={o.color}>{o.label}</Badge>; } }, { key: 'r', label: 'Liberada', value: (t) => (t.released ? 'Sim' : 'Não') }, { key: 'p', label: 'Avanço físico', value: (t) => t.progress, render: (t) => <Progress value={t.progress} total={100} /> }];
  const cur = data?.find((t) => t.id === open);
  return <><p className="text-muted mb-3">Material e montagem são controles separados: expedir ou entregar volumes não altera o avanço físico.</p><div className="panel"><div className="flex flex-wrap gap-3 p-3 border-b border-line"><input className="input max-w-56" aria-label="Filtrar por torre" placeholder="Número da torre" value={q} onChange={(e) => setQ(e.target.value)} />
    <select className="input max-w-44" aria-label="Tipo de torre" value={type} onChange={(e) => setType(e.target.value)}><option value="">Todos os tipos</option>{[...new Set((data ?? []).map((t) => t.type))].sort().map((t) => <option key={t}>{t}</option>)}</select><select className="input max-w-60" aria-label="Situação da montagem" value={st} onChange={(e) => setSt(e.target.value)}><option value="">Todas as situações</option>{list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}</select></div>
    <State loading={isLoading} error={error} retry={refetch} empty={data && !data.length && 'Importe a lista de construção para acompanhar a montagem.'}><DataTable rows={rows} cols={cols} onRow={(t) => setOpen(t.id)} exportName={`${p.code} montagem`} footer={`${qty(rows.length, 'torre', 'torres')} · ${num(rows.filter((t) => status(t)?.stage === 'done').length)} concluídas`} /></State></div>{cur && <TowerSheet tower={cur} p={p} onClose={() => setOpen(null)} />}</>;
}
