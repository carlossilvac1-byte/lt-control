import { Link, useNavigate } from 'react-router-dom';
import { DataTable, Progress, type Col } from '../components/DataTable';
import { Button } from '../components/ui';
import { num } from '../lib/format';
import { tally, type Line } from '../lib/logistics';
import type { Tower } from '../lib/ops';
import { setTrecho, trechoName, useTrecho } from '../lib/trecho';
import type { Project } from '../lib/types';

/** Trecho cadastrado que ainda não recebeu a lista de construção. */
export const NoList = ({ p, lot }: { p: Project; lot: string }) => <div className="panel m-4 p-6 max-w-2xl"><h2 className="text-lg font-semibold mb-2">O trecho {trechoName(p, lot)} ainda não tem lista de construção</h2><p className="mb-4">Sem a lista não há torres para acompanhar neste trecho. Importe a lista e escolha {lot} em "Lote ou trecho".</p><div className="flex flex-wrap gap-2"><Link className="inline-flex items-center h-8.5 px-3.5 rounded-sm bg-brand-dark text-white font-semibold" to="/administracao/lista">Importar a lista</Link><Button onClick={() => setTrecho(p, '')}>Ver todos os trechos</Button></div></div>;

/** Avanço da disponibilidade de material de cada trecho. Fundação e montagem são contas separadas, e nenhuma indica obra executada. */
export function Trechos({ p, towers, line }: { p: Project; towers: Tower[]; line?: Line }) {
  const lot = useTrecho(p), go = useNavigate();
  const rows = [...p.lots.map((l) => ({ id: l.code, name: trechoName(p, l.code), list: towers.filter((t) => t.lot === l.code) })), { id: '', name: 'Todos os trechos', list: towers }].map((r) => { const x = r.list.map((t) => line?.by.get(t.id)), sum = (f: (y: NonNullable<(typeof x)[number]>) => number) => x.reduce((a, y) => a + (y ? f(y) : 0), 0); return { ...r, c: tally(x, 'fundacao'), m: tally(x, 'montagem'), need: sum((y) => y.need), have: sum((y) => y.have) }; }); type R = (typeof rows)[number];
  const bar = (r: R, n: number) => (r.list.length ? <span className="grid grid-cols-[3rem_minmax(8rem,1fr)] items-center"><strong className="tabular-nums">{num(n)}</strong><Progress value={n} total={r.list.length} /></span> : <span className="text-muted">Sem lista de construção</span>);
  const cols: Col<R>[] = [{ key: 'n', label: 'Trecho', value: (r) => r.name, render: (r) => <strong className={r.id === lot ? 'text-brand-dark' : ''}>{r.name}</strong> }, { key: 't', label: 'Torres', num: true, value: (r) => r.list.length },
    { key: 'c', label: 'Aptas para fundação', value: (r) => (r.list.length ? `${r.c.ready} (${r.c.pct}%)` : 'Sem lista'), render: (r) => bar(r, r.c.ready) }, { key: 'm', label: 'Aptas para montagem', value: (r) => (r.list.length ? `${r.m.ready} (${r.m.pct}%)` : 'Sem lista'), render: (r) => bar(r, r.m.ready) },
    { key: 'x', label: 'Parciais', num: true, value: (r) => r.m.partial }, { key: 'y', label: 'Pendentes', num: true, value: (r) => r.m.pending }, { key: 'z', label: 'Sem dados', num: true, value: (r) => r.m.none }, { key: 'w', label: 'Material', num: true, value: (r) => (r.need ? `${Math.floor((r.have / r.need) * 100)}%` : ''), render: (r) => (r.need ? `${Math.floor((r.have / r.need) * 100)}%` : <span className="text-muted">Sem cálculo</span>) }];
  return <section className="panel mb-4" aria-label="Avanço por trecho"><h2 className="font-semibold px-4 py-2 border-b border-line bg-head">Avanço por trecho <span className="font-normal text-muted">· material disponível; clique para acompanhar só um trecho</span></h2>
    <DataTable rows={rows} cols={cols} onRow={(r) => setTrecho(p, r.id)} exportName={`${p.code} avanço por trecho`} footer={`${num(p.lots.length)} trechos. Parciais, pendentes e sem dados são da montagem.`} actions={(r) => (r.list.length ? <Button aria-label={`Ver ${r.name} no 3D`} onClick={() => { setTrecho(p, r.id); go('/ambiente'); }}>Ver no 3D</Button> : <Button aria-label={`Importar a lista de ${r.name}`} onClick={() => go('/administracao/lista')}>Importar lista</Button>)} /></section>;
}
