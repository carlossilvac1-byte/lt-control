import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { ton } from '../components/common';
import { Badge, PageTitle, State } from '../components/ui';
import { useOptions } from '../lib/api';
import { num, qty } from '../lib/format';
import { mountable, usePotential } from '../lib/logistics';
import { useAlerts, useTowers, useVolumes } from '../lib/ops';
import { useCan, useCurrentProject, useMe } from '../lib/session';

/** Barras de uma única série: uma cor, valor escrito ao lado e detalhe ao passar o cursor. */
function Bars({ rows, format = num, empty }: { rows: { label: string; value: number; of?: number; hint?: string }[]; format?: (v: number) => string; empty: string }) {
  const max = Math.max(...rows.map((r) => r.of ?? r.value), 0);
  if (!max) return <p className="p-6 text-center text-muted">{empty}</p>;
  return <ul className="p-4 space-y-2">{rows.map((r) => <li key={r.label} title={r.hint ?? `${r.label}: ${format(r.value)}`} className="grid grid-cols-[minmax(70px,130px)_1fr_auto] gap-3 items-center"><span className="truncate">{r.label}</span>
    <span className="relative h-3.5"><span className="absolute inset-y-0 left-0 rounded-r bg-slate-200" style={{ width: `${((r.of ?? 0) / max) * 100}%` }} /><span className="absolute inset-y-0 left-0 rounded-r bg-brand-dark" style={{ width: `${(r.value / max) * 100}%` }} /></span><span className="tabular-nums text-right">{format(r.value)}{r.of !== undefined && <span className="text-muted"> de {format(r.of)}</span>}</span></li>)}</ul>;
}
const Panel = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <section className="panel"><h2 className="font-semibold px-4 py-3 border-b border-line">{title}{note && <span className="font-normal text-muted"> · {note}</span>}</h2>{children}</section>;

export function Dashboard() {
  const { project: p, loading, error } = useCurrentProject();
  const { data: options = [] } = useOptions(); const { data: me } = useMe(); const can = useCan();
  const T = useTowers(p?.id), V = useVolumes(p?.id), A = useAlerts(p?.id), M = usePotential(p?.id); const ready = useMemo(() => new Set(M.data && T.data ? mountable(M.data, new Map(T.data.map((t) => [t.id, t.type]))).ready : []), [M.data, T.data]); const fit = ready.size;
  if (loading || error) return <State loading={loading} error={error} />;
  if (!p) return <div className="panel"><State empty={me?.is_admin ? <><p className="mb-3">Nenhum projeto cadastrado.</p><Link to="/projetos?novo=1" className="font-semibold text-brand-dark">Cadastrar o primeiro projeto</Link></> : 'Você ainda não está vinculado a nenhum projeto. Peça ao administrador para definir o seu perfil.'} /></div>;
  const status = options.find((o) => o.id === p.status_id);
  const towers = T.data ?? [], volumes = V.data ?? [], a = A.data;
  const stage = (id: string | null) => options.find((o) => o.id === id)?.stage;
  const n = (f: (t: (typeof towers)[number]) => boolean) => towers.filter(f).length;
  const calc = towers.filter((t) => t.status === 'calculated');
  const full = n((t) => t.needed > 0 && t.received >= t.needed), blocked = towers.length - calc.length;
  const need = volumes.reduce((s, v) => s + v.needed, 0), got = volumes.reduce((s, v) => s + Math.min(v.needed, v.received), 0);
  const wNeed = calc.reduce((s, t) => s + (t.weight ?? 0), 0), wGot = volumes.reduce((s, v) => s + v.received * v.weight, 0), wOut = volumes.reduce((s, v) => s + v.shipped * v.weight, 0), wYard = volumes.reduce((s, v) => s + v.free * v.weight, 0);
  const facts: [string, string, string?][] = [['Torres do projeto', num(towers.length)], ['Torres montáveis', num(full + fit), `${qty(full, 'reservada', 'reservadas')}, ${num(fit)} com saldo livre`], ['Liberadas para montagem', num(n((t) => t.released)), `${num(n((t) => stage(t.assembly) === 'in_progress'))} em montagem`], ['Montadas', num(n((t) => stage(t.assembly) === 'done'))],
    ['Volumes recebidos', num(got), `de ${num(need)} previstos`], ['Volumes pendentes', num(need - got)], ['Peso recebido', ton(wGot), `de ${ton(wNeed)} previstas`], ['Peso expedido', ton(wOut), `${ton(wYard)} livres no estoque`]];
  const by = <K extends string>(list: K[]) => [...new Set(list)];
  const alerts: [number, string, string][] = !a ? [] : [[blocked, 'torres sem cálculo de composição', '/composicao?filtro=pendencia'], [a.pending_matrices, 'matrizes aguardando aprovação', '/projetos/matrizes'], [a.pending_rules, 'tipos de torre com regras a aprovar', '/composicao/regras'], [n((t) => t.issues > 0), 'torres com aviso da engenharia', '/composicao?filtro=atencao'],
    [(M.data?.types ?? []).filter((t) => t.guyed && !t.mast && t.matrix === 'effective').length, 'tipos estaiados sem a altura do mastro', '/composicao/regras'], [(M.data?.types ?? []).reduce((s, t) => s + t.pending, 0), 'linhas da planilha aguardando matriz', '/operacao'], [a.unidentified, 'volumes não identificados', '/estoque?filtro=unidentified'], [a.divergent, 'volumes com divergência', '/estoque?filtro=divergent'], [a.no_location, 'volumes no pátio sem localização', '/estoque?filtro=no_location'], [p.crs_epsg ? 0 : 1, 'projeto sem sistema de referência confirmado', can('project.manage', p.id) ? `/projetos?editar=${p.id}` : '/projetos']];
  const live = alerts.filter(([c]) => c > 0);
  const month = (m: string) => `${m.slice(5)}/${m.slice(0, 4)}`;
  return (
    <>
      <PageTitle title="Dashboard" /><div className="flex flex-wrap items-center gap-3 -mt-2 mb-4"><strong>{p.name}</strong>{status && <Badge color={status.color}>{status.label}</Badge>}</div>
      <State loading={T.isLoading || V.isLoading} error={T.error ?? V.error} retry={() => { T.refetch(); V.refetch(); }}>
        {!towers.length ? <div className="panel p-6 max-w-2xl"><p className="mb-3">Os indicadores aparecem depois de três passos em <strong>Projetos e Engenharia</strong>:</p><ol className="list-decimal pl-5 space-y-1.5"><li><Link className="font-semibold text-brand-dark" to="/projetos/lista">Importar a lista de construção</Link></li><li><Link className="font-semibold text-brand-dark" to="/projetos/matrizes">Importar e aprovar as matrizes de embalagem</Link></li><li><Link className="font-semibold text-brand-dark" to="/composicao/regras">Aprovar as regras de cada tipo de torre</Link></li></ol></div> : <>
          <dl className="panel grid grid-cols-2 lg:grid-cols-4 mb-4">{facts.map(([k, v, s]) => <div key={k} className="px-4 py-3 border-b border-line lg:nth-last-[-n+4]:border-b-0"><dt className="text-muted">{k}</dt><dd><span className="text-2xl font-semibold">{v}</span>{s && <span className="block text-muted">{s}</span>}</dd></div>)}</dl>
          <div className="grid xl:grid-cols-2 gap-4 items-start">
            <Panel title="Alertas">{live.length ? <ul className="p-2">{live.map(([c, t, to]) => <li key={t}><Link to={to} className="flex gap-2.5 px-2 py-2 rounded hover:bg-canvas"><AlertTriangle size={18} className="text-amber-600 shrink-0" /><span><strong>{num(c)}</strong> {t}</span></Link></li>)}</ul> : <p className="p-4 flex gap-2.5"><CheckCircle2 size={18} className="text-brand-dark" />Nenhum alerta.</p>}</Panel>
            <Panel title="Torres montáveis" note="por tipo"><Bars empty="Nenhuma torre calculada." rows={by(towers.map((t) => t.type)).map((t) => { const l = towers.filter((x) => x.type === t); return { label: t, value: l.filter((x) => ready.has(x.id) || (x.needed > 0 && x.received >= x.needed)).length, of: l.length }; }).sort((x, y) => y.of - x.of)} /></Panel>
            <Panel title="Volumes pendentes" note="por grupo"><Bars empty="Nada pendente." rows={by(volumes.map((v) => v.group)).map((g) => ({ label: g, value: volumes.filter((v) => v.group === g).reduce((s, v) => s + Math.max(0, v.needed - v.received), 0) }))} /></Panel>
            <Panel title="Peso no estoque" note="livre e reservado, por tipo"><Bars format={ton} empty="Estoque vazio." rows={by(volumes.map((v) => v.type)).map((t) => ({ label: t, value: volumes.filter((v) => v.type === t).reduce((s, v) => s + (v.free + v.reserved) * v.weight, 0) })).filter((r) => r.value > 0)} /></Panel>
            <Panel title="Recebimento" note="peso por mês"><Bars format={ton} empty="Nenhum recebimento registrado." rows={(a?.receipts ?? []).slice(-12).map((r) => ({ label: month(r.month), value: r.weight ?? 0, hint: `${month(r.month)}: ${num(r.volumes)} volumes, ${ton(r.weight ?? 0)}` }))} /></Panel>
            <Panel title="Torres montadas" note="por mês de conclusão"><Bars empty="Nenhuma torre concluída." rows={(a?.assembly ?? []).slice(-12).map((r) => ({ label: month(r.month), value: r.towers }))} /></Panel>
          </div></>}
      </State>
    </>
  );
}
