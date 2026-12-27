import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Badge, PageTitle, State } from '../components/ui';
import { useCompanies, useOptions } from '../lib/api';
import { crsLabel, date, num } from '../lib/format';
import { useCan, useCurrentProject, useMe } from '../lib/session';

export function Dashboard() {
  const { project: p, loading, error } = useCurrentProject();
  const { data: options } = useOptions();
  const { data: companies } = useCompanies();
  const { data: me } = useMe();
  const can = useCan();
  if (loading || error) return <State loading={loading} error={error} />;
  if (!p) return (
    <div className="panel"><State empty={me?.is_admin
      ? <><p className="mb-3">Nenhum projeto cadastrado.</p><Link to="/projetos?novo=1" className="font-semibold text-brand-dark">Cadastrar o primeiro projeto</Link></>
      : 'Você ainda não está vinculado a nenhum projeto. Peça ao administrador para definir o seu perfil.'} /></div>
  );

  const status = options?.find((o) => o.id === p.status_id);
  const company = (id: string | null) => companies?.find((c) => c.id === id)?.name;
  const facts: [string, string | undefined][] = [
    ['Linha', p.line_name], ['Trecho', [p.origin, p.destination].filter(Boolean).join(' a ')],
    ['Tensão', p.voltage_kv ? `${num(p.voltage_kv)} kV` : ''], ['Extensão', p.length_km ? `${num(p.length_km)} km` : ''],
    ['Concessionária', company(p.concessionaire_id)], ['Construtora', company(p.contractor_id)],
    ['Início previsto', date(p.planned_start)], ['Término previsto', date(p.planned_end)],
  ];
  // Verificações calculadas a partir do cadastro real. Nenhum indicador é exibido sem dado de origem.
  const checks: [boolean, string, string][] = [
    [Boolean(p.concessionaire_id && p.contractor_id), 'Concessionária e construtora definidas', 'Falta definir concessionária ou construtora'],
    [Boolean(p.planned_start && p.planned_end), 'Prazos previstos informados', 'Faltam as datas previstas de início e término'],
    [p.project_contacts.length > 0, 'Responsáveis cadastrados', 'Nenhum responsável cadastrado'],
    [Boolean(p.crs_epsg), `Sistema de referência confirmado: ${crsLabel(p.crs_epsg)}`, 'Sistema de referência e datum não confirmados. O mapa da linha depende disso'],
  ];
  const pending = checks.filter(([ok]) => !ok).length;
  return (
    <>
      <PageTitle title="Dashboard" />
      <section className="panel p-5 mb-4">
        <div className="flex flex-wrap items-center gap-3 mb-4"><h2 className="text-lg font-semibold">{p.name}</h2>{status && <Badge color={status.color}>{status.label}</Badge>}</div>
        <dl className="grid grid-cols-2 xl:grid-cols-4 gap-x-6 gap-y-4">
          {facts.map(([k, v]) => <div key={k}><dt className="text-muted">{k}</dt><dd className="font-semibold">{v || <span className="font-normal text-muted">Não informado</span>}</dd></div>)}
        </dl>
      </section>
      <div className="grid xl:grid-cols-2 gap-4 items-start">
        <section className="panel">
          <h2 className="font-semibold px-4 py-3 border-b border-line">Lotes ({p.lots.length})</h2>
          <table className="w-full"><tbody>{p.lots.map((l) => (
            <tr key={l.id}><td className="td font-semibold w-32">{l.code}</td><td className="td">{l.name}</td><td className="td text-muted">{company(l.contractor_id ?? p.contractor_id)}</td></tr>
          ))}</tbody></table>
        </section>
        <section className="panel">
          <h2 className="font-semibold px-4 py-3 border-b border-line">{pending ? `Pendências do cadastro (${pending})` : 'Cadastro completo'}</h2>
          <ul className="p-4 space-y-2.5">{checks.map(([ok, yes, no]) => (
            <li key={yes} className="flex gap-2.5">{ok ? <CheckCircle2 size={18} className="text-brand-dark shrink-0" /> : <AlertTriangle size={18} className="text-amber-600 shrink-0" />}{ok ? yes : no}</li>
          ))}</ul>
          {pending > 0 && can('project.manage', p.id) && <Link to={`/projetos?editar=${p.id}`} className="block px-4 pb-4 font-semibold text-brand-dark">Completar cadastro</Link>}
        </section>
      </div>
      <p className="mt-4 text-muted">Os indicadores de torres, volumes e peso aparecem aqui depois da importação da lista de construção e das matrizes (Fase 2).</p>
    </>
  );
}
