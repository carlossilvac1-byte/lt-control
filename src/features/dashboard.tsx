import { type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { KIND, WithProject, ton } from '../components/common';
import { Badge, PageTitle, State } from '../components/ui';
import { useOptions } from '../lib/api';
import { date, num, qty } from '../lib/format';
import { useLine, useStockSummary, type Situation } from '../lib/logistics';
import { useNotices } from '../lib/notices';
import { Gaps } from './prepare';
import { useAlerts, useReceipts, useShipments, useTowers, useVolumes } from '../lib/ops';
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
/** Responde às cinco perguntas do dia: o que recebemos, o que saiu, quanto temos, quais torres estão aptas e o que falta para as demais. */
function Page({ p }: { p: Project }) {
  const { data: options = [] } = useOptions(); const T = useTowers(p.id), V = useVolumes(p.id), A = useAlerts(p.id), M = useLine(p.id), S = useShipments(p.id), R = useReceipts(p.id), K = useStockSummary(p.id); const live = useNotices(p);
  const sit = (...s: Situation[]) => M.data?.towers.filter((t) => s.includes(t.s)).length ?? 0; const status = options.find((o) => o.id === p.status_id); const towers = T.data ?? [], volumes = V.data ?? [], stock = K.data ?? []; const need = volumes.reduce((s, v) => s + v.needed, 0), got = volumes.reduce((s, v) => s + Math.min(v.needed, v.received), 0);
  const stage = (id: string) => options.find((o) => o.id === id)?.stage ?? ''; const out = (S.data ?? []).filter((s) => ['in_transit', 'delivered', 'divergent'].includes(stage(s.status_id))); const shippedWeight = out.reduce((a, s) => a + s.items.reduce((b, i) => b + (i.state === 'returned' ? 0 : i.weight ?? 0), 0), 0);
  const received = (A.data?.receipts ?? []).reduce((a, r) => a + (r.weight ?? 0), 0); const lacking = sit('partial', 'pending'), ready = sit('apt', 'shipped'); const month = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`; const kinds = [...new Set(stock.map((r) => r.kind))]; const more = (to: string, text: string) => <Link to={to} className="block px-4 py-2 border-t border-line font-semibold text-brand-dark hover:bg-canvas">{text}</Link>;
  const facts: [string, string, string, string][] = [['Já recebemos', ton(received), `${num(got)} de ${num(need)} volumes previstos`, '/recebimento'], ['Já saiu', ton(shippedWeight), qty(out.length, 'saída realizada', 'saídas realizadas'), '/saida'], ['Disponível no pátio', ton(stock.reduce((a, r) => a + r.weight, 0)), `${num(stock.filter((r) => r.volume_id).reduce((a, r) => a + r.free, 0))} volumes de torre livres`, '/estoque'], ['Torres aptas', num(ready), `de ${num(towers.length)}, ${num(sit('assembly'))} em montagem e ${num(sit('done'))} concluídas`, '/ambiente'], ['Torres com pendência', num(lacking), `${num(sit('partial'))} com parte do material, ${num(sit('none'))} sem informações`, '/estoque/torres?filtro=faltam']];
  return <><PageTitle title="Dashboard" text={<span className="inline-flex flex-wrap items-center gap-2">Situação do material e das torres.{status && <Badge color={status.color}>{status.label}</Badge>}</span>} />
    <State loading={T.isLoading || V.isLoading} error={T.error ?? V.error} retry={() => { T.refetch(); V.refetch(); }}>
      {!towers.length ? <div className="panel p-6 max-w-2xl"><p className="mb-3">Os indicadores aparecem depois de três passos:</p><ol className="list-decimal pl-5 space-y-1.5"><li><Link className="font-semibold text-brand-dark" to="/administracao/lista">Importar a lista de construção</Link></li><li><Link className="font-semibold text-brand-dark" to="/administracao/matrizes">Importar e confirmar as matrizes de embalagem</Link></li><li><Link className="font-semibold text-brand-dark" to="/recebimento">Lançar o material recebido</Link></li></ol></div> : <>
        <dl aria-label="Resumo" className="panel grid grid-cols-2 lg:grid-cols-5 mb-4 divide-x divide-line">{facts.map(([k, v, s, to]) => <Link key={k} to={to} className="px-4 py-3 hover:bg-canvas"><dt className="text-muted">{k}</dt><dd><span className="text-2xl font-semibold">{v}</span><span className="block text-[13px] text-muted">{s}</span></dd></Link>)}</dl>
        <div className="grid xl:grid-cols-2 gap-4 items-start">
          <Panel title="Materiais que faltam para montar" note="do que mais impede para o que menos impede"><div className="max-h-80 overflow-y-auto"><Gaps gaps={(M.data?.gaps ?? []).slice(0, 30)} /></div></Panel>
          <Panel title="Torres com material completo" note="por tipo"><Bars empty="Nenhuma torre calculada." rows={[...new Set(towers.map((t) => t.type))].map((t) => { const l = towers.filter((x) => x.type === t); return { label: t, value: l.filter((x) => ['apt', 'shipped', 'assembly', 'done'].includes(M.data?.by.get(x.id)?.s ?? '')).length, of: l.length }; }).sort((x, y) => y.of - x.of)} />{more('/estoque/torres', 'Ver torre a torre')}</Panel>
          <Panel title="Últimos recebimentos"><List rows={(R.data ?? []).slice(0, 6).map((r) => [r.id, date(r.received_on), [`NF ${r.invoice || 'sem número'}`, r.supplier].filter(Boolean).join(' · '), ton(r.weight ?? 0)])} empty="Nenhum recebimento registrado." />{more('/recebimento', 'Ver todos')}</Panel>
          <Panel title="Últimas saídas"><List rows={out.slice(0, 6).map((s) => [s.id, s.shipped_at ? date(new Date(s.shipped_at).toLocaleDateString('sv-SE')) : '', [s.destination, s.docs?.[0] && `Romaneio ${String(s.docs[0].number).padStart(4, '0')}`].filter(Boolean).join(' · '), ton(s.items.reduce((b, i) => b + (i.state === 'returned' ? 0 : i.weight ?? 0), 0))])} empty="Nenhuma saída registrada." />{more('/saida', 'Ver todas')}</Panel>
          <Panel title="Peso no pátio" note="por categoria"><Bars format={ton} empty="Estoque vazio." rows={kinds.map((k) => ({ label: KIND[k] ?? 'Outros', value: stock.filter((r) => r.kind === k).reduce((s, r) => s + r.weight, 0) })).filter((r) => r.value > 0).sort((a, b) => b.value - a.value)} /></Panel>
          <Panel title="Peso recebido" note="por mês"><Bars format={ton} empty="Nenhum recebimento registrado." rows={(A.data?.receipts ?? []).slice(-12).map((r) => ({ label: month(r.month), value: r.weight ?? 0, hint: `${month(r.month)}: ${num(r.volumes)} volumes, ${ton(r.weight ?? 0)}` }))} /></Panel>
          <Panel title="Alertas">{live.length ? <ul className="p-2">{live.map((x) => <li key={x.text}><Link to={x.to} className="flex gap-2.5 px-2 py-1.5 rounded-sm hover:bg-canvas"><AlertTriangle size={17} className="text-amber-600 shrink-0 mt-0.5" /><span><strong>{num(x.count)}</strong> {x.text}</span></Link></li>)}</ul> : <p className="p-4 flex gap-2.5"><CheckCircle2 size={18} className="text-brand-dark" />Nenhum alerta.</p>}</Panel>
        </div></>}</State></>;
}
const List = ({ rows, empty }: { rows: string[][]; empty: string }) => (rows.length ? <ul className="divide-y divide-line">{rows.map(([id, on, text, w]) => <li key={id} className="px-4 py-2 grid grid-cols-[84px_1fr_auto] gap-3"><span className="text-muted tabular-nums">{on}</span><span className="truncate" title={text}>{text}</span><span className="tabular-nums">{w}</span></li>)}</ul> : <p className="p-4 text-muted">{empty}</p>);
