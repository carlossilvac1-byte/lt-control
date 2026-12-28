import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { WithProject, ton } from '../components/common';
import { Badge, PageTitle, State } from '../components/ui';
import { useOptions } from '../lib/api';
import { num } from '../lib/format';
import { useLine } from '../lib/logistics';
import { useNotices } from '../lib/notices';
import { Gaps } from './prepare';
import { useAlerts, useTowers, useVolumes } from '../lib/ops';
import type { Project } from '../lib/types';

/** Barras de uma única série: uma cor, valor escrito ao lado e detalhe ao passar o cursor. */
function Bars({ rows, format = num, empty }: { rows: { label: string; value: number; of?: number; hint?: string }[]; format?: (v: number) => string; empty: string }) {
  const max = Math.max(...rows.map((r) => r.of ?? r.value), 0);
  if (!max) return <p className="p-6 text-center text-muted">{empty}</p>;
  return <ul className="p-4 space-y-2">{rows.map((r) => <li key={r.label} title={r.hint ?? `${r.label}: ${format(r.value)}`} className="grid grid-cols-[minmax(70px,130px)_1fr_auto] gap-3 items-center"><span className="truncate">{r.label}</span>
    <span className="relative h-3.5"><span className="absolute inset-y-0 left-0 rounded-r bg-slate-200" style={{ width: `${((r.of ?? 0) / max) * 100}%` }} /><span className="absolute inset-y-0 left-0 rounded-r bg-brand-dark" style={{ width: `${(r.value / max) * 100}%` }} /></span><span className="tabular-nums text-right">{format(r.value)}{r.of !== undefined && <span className="text-muted"> de {format(r.of)}</span>}</span></li>)}</ul>;
}
const Panel = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <section className="panel"><h2 className="font-semibold px-4 py-2 border-b border-line bg-head">{title}{note && <span className="font-normal text-muted"> · {note}</span>}</h2>{children}</section>;

export const Dashboard = () => <WithProject>{(p) => <Page key={p.id} p={p} />}</WithProject>;
function Page({ p }: { p: Project }) {
  const { data: options = [] } = useOptions(); 
  const T = useTowers(p.id), V = useVolumes(p.id), A = useAlerts(p.id), M = useLine(p.id); const sit = (s: string) => M.data?.towers.filter((t) => t.s === s).length ?? 0;
  const status = options.find((o) => o.id === p.status_id);
  const towers = T.data ?? [], volumes = V.data ?? [], a = A.data;
  const n = (f: (t: (typeof towers)[number]) => boolean) => towers.filter(f).length;
  const calc = towers.filter((t) => t.status === 'calculated');
  const need = volumes.reduce((s, v) => s + v.needed, 0), got = volumes.reduce((s, v) => s + Math.min(v.needed, v.received), 0);
  const wNeed = calc.reduce((s, t) => s + (t.weight ?? 0), 0), wGot = volumes.reduce((s, v) => s + v.received * v.weight, 0), wOut = volumes.reduce((s, v) => s + v.shipped * v.weight, 0), wYard = volumes.reduce((s, v) => s + v.free * v.weight, 0);
  const facts: [string, string, string?][] = [['Torres do projeto', num(towers.length)], ['Aptas para montagem', num(sit('apt')), `${num(sit('pending') + sit('none'))} não aptas`], ['Em montagem', num(sit('assembly')), `${num(n((t) => t.released))} já liberadas`], ['Montagem concluída', num(sit('done'))],
    ['Volumes recebidos', num(got), `de ${num(need)} previstos`], ['Volumes pendentes', num(need - got)], ['Peso recebido', ton(wGot), `de ${ton(wNeed)} previstas`], ['Peso expedido', ton(wOut), `${ton(wYard)} livres no estoque`]];
  const by = <K extends string>(list: K[]) => [...new Set(list)];
  const live = useNotices(p);
  const month = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;
  return (
    <>
      <PageTitle title="Dashboard" text={<span className="inline-flex flex-wrap items-center gap-2">Situação geral do projeto: engenharia, material e montagem.{status && <Badge color={status.color}>{status.label}</Badge>}</span>} />
      <State loading={T.isLoading || V.isLoading} error={T.error ?? V.error} retry={() => { T.refetch(); V.refetch(); }}>
        {!towers.length ? <div className="panel p-6 max-w-2xl"><p className="mb-3">Os indicadores aparecem depois de três passos em <strong>Composição de Torres</strong>:</p><ol className="list-decimal pl-5 space-y-1.5"><li><Link className="font-semibold text-brand-dark" to="/projetos/lista">Importar a lista de construção</Link></li><li><Link className="font-semibold text-brand-dark" to="/projetos/matrizes">Importar e confirmar as matrizes de embalagem</Link></li><li><Link className="font-semibold text-brand-dark" to="/recebimento">Lançar o material recebido</Link></li></ol></div> : <>
          <dl className="panel grid grid-cols-2 lg:grid-cols-4 mb-4">{facts.map(([k, v, s]) => <div key={k} className="px-4 py-3 border-b border-line lg:nth-last-[-n+4]:border-b-0"><dt className="text-muted">{k}</dt><dd><span className="text-2xl font-semibold">{v}</span>{s && <span className="block text-muted">{s}</span>}</dd></div>)}</dl>
          <div className="grid xl:grid-cols-2 gap-4 items-start">
            <Panel title="Alertas">{live.length ? <ul className="p-2">{live.map((x) => <li key={x.text}><Link to={x.to} className="flex gap-2.5 px-2 py-1.5 rounded-sm hover:bg-canvas"><AlertTriangle size={17} className="text-amber-600 shrink-0 mt-0.5" /><span><strong>{num(x.count)}</strong> {x.text}</span></Link></li>)}</ul> : <p className="p-4 flex gap-2.5"><CheckCircle2 size={18} className="text-brand-dark" />Nenhum alerta.</p>}</Panel>
            <Panel title="Torres aptas, em montagem ou montadas" note="por tipo"><Bars empty="Nenhuma torre calculada." rows={by(towers.map((t) => t.type)).map((t) => { const l = towers.filter((x) => x.type === t); return { label: t, value: l.filter((x) => ['apt', 'assembly', 'done'].includes(M.data?.by.get(x.id)?.s ?? '')).length, of: l.length }; }).sort((x, y) => y.of - x.of)} /></Panel>
            <Panel title="Materiais que mais impedem a montagem"><div className="p-2 max-h-80 overflow-y-auto"><Gaps gaps={(M.data?.gaps ?? []).slice(0, 12)} /></div></Panel>
            <Panel title="Volumes pendentes" note="por grupo"><Bars empty="Nada pendente." rows={by(volumes.map((v) => v.group)).map((g) => ({ label: g, value: volumes.filter((v) => v.group === g).reduce((s, v) => s + Math.max(0, v.needed - v.received), 0) }))} /></Panel>
            <Panel title="Peso no estoque" note="livre e reservado, por tipo"><Bars format={ton} empty="Estoque vazio." rows={by(volumes.map((v) => v.type)).map((t) => ({ label: t, value: volumes.filter((v) => v.type === t).reduce((s, v) => s + (v.free + v.reserved) * v.weight, 0) })).filter((r) => r.value > 0)} /></Panel>
            <Panel title="Recebimento" note="peso por mês"><Bars format={ton} empty="Nenhum recebimento registrado." rows={(a?.receipts ?? []).slice(-12).map((r) => ({ label: month(r.month), value: r.weight ?? 0, hint: `${month(r.month)}: ${num(r.volumes)} volumes, ${ton(r.weight ?? 0)}` }))} /></Panel>
            <Panel title="Torres montadas" note="por mês de conclusão"><Bars empty="Nenhuma torre concluída." rows={(a?.assembly ?? []).slice(-12).map((r) => ({ label: month(r.month), value: r.towers }))} /></Panel>
          </div></>}
      </State>
    </>
  );
}
