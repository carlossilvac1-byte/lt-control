import { Fragment, useState } from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronUp, Plus, Trash2 } from 'lucide-react';
import { DataTable } from '../components/DataTable';
import { Badge, Button, Field, FormError, Modal, PageTitle, State, useFeedback, type TabItem } from '../components/ui';
import { PAGE, run, useAudit, useCompanies, useOptions, useProjects, useRoles, useSave, useUsers } from '../lib/api';
import { dateTime, plain } from '../lib/format';
import { message } from '../lib/errors';
import { useMe } from '../lib/session';
import { supabase } from '../lib/supabase';
import type { Audit, Color, Member, Option, Profile } from '../lib/types';
import { WithProject } from '../components/common';
import { Backup } from './backup';
import { Catalog } from './catalog';
import { Companies, KINDS } from './companies';
import { Rules } from './composition';
import { ConstructionLists, Matrices } from './engineering';
import { Projects } from './projects';

/** Cadastros do projeto ficam abertos a quem participa dele, com as permissões de cada perfil. Acessos e listas do sistema são só do administrador. */
const OPEN: TabItem[] = [['', 'Projetos'], ['lista', 'Lista de construção'], ['matrizes', 'Matrizes de embalagem'], ['regras', 'Regras por tipo'], ['materiais', 'Materiais']];
const RESTRICTED: TabItem[] = [['empresas', 'Empresas'], ['usuarios', 'Usuários'], ['perfis', 'Perfis e permissões'], ['listas', 'Situações e listas'], ['copia', 'Cópia de segurança'], ['auditoria', 'Auditoria']];

export function Admin() {
  const { tab = '' } = useParams(); const [params] = useSearchParams(); const { data: me } = useMe(); const tabs = me?.is_admin ? [...OPEN, ...RESTRICTED] : OPEN;
  if (tab === 'projetos' || (me && !tabs.some(([t]) => t === tab))) return <Navigate to={`/administracao${params.size ? `?${params}` : ''}`} replace />;
  return <><PageTitle title="Administração" text="Projeto, engenharia, cadastros e acessos." base="/administracao" label="Seções da administração" tabs={tabs} />
    {tab === '' ? <Projects /> : ['lista', 'matrizes', 'regras', 'materiais', 'copia'].includes(tab) ? <WithProject>{(p) => (tab === 'lista' ? <ConstructionLists /> : tab === 'matrizes' ? <Matrices /> : tab === 'regras' ? <Rules key={p.id} p={p} /> : tab === 'materiais' ? <Catalog key={p.id} p={p} /> : <Backup key={p.id} p={p} />)}</WithProject>
      : tab === 'perfis' ? <Roles /> : tab === 'empresas' ? <Companies /> : tab === 'listas' ? <Lists /> : tab === 'auditoria' ? <AuditLog /> : <Users />}</>;
}

// ------------------------------------------------------------ usuários
const STATUS: Record<Profile['status'], [string, Color]> = { pending: ['Aguardando liberação', 'amber'], active: ['Ativo', 'green'], blocked: ['Bloqueado', 'red'] };

function Users() {
  const { data, isLoading, error, refetch } = useUsers();
  const { data: projects = [] } = useProjects();
  const { data: roles } = useRoles();
  const [open, setOpen] = useState<Profile | null>(null);
  const [q, setQ] = useState('');
  const order = { pending: 0, active: 1, blocked: 2 };
  const rows = (data?.users ?? []).filter((u) => plain(`${u.full_name} ${u.email}`).includes(plain(q.trim()))).sort((a, b) => order[a.status] - order[b.status]);
  const access = (u: Profile) => (u.is_admin ? 'Administrador: todos os projetos' : (data?.members ?? []).filter((m) => m.user_id === u.id)
    .map((m) => `${projects.find((p) => p.id === m.project_id)?.code}: ${roles?.roles.find((r) => r.id === m.role_id)?.name}`).join(' · ') || 'Nenhum projeto');
  return (
    <div className="panel">
      <div className="bar"><input className="input max-w-sm" aria-label="Filtrar usuários" placeholder="Filtrar por nome ou e-mail" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      <State loading={isLoading} error={error} retry={refetch} empty={!rows.length && 'Nenhum usuário corresponde ao filtro.'}>
        <DataTable rows={rows} exportName="Usuários" cols={[{ key: 'n', label: 'Usuário', value: (u) => u.full_name || 'Sem nome', render: (u) => <strong>{u.full_name || 'Sem nome'}</strong> }, { key: 'e', label: 'E-mail', value: (u) => u.email }, { key: 'a', label: 'Acesso', value: access }, { key: 's', label: 'Situação', value: (u) => STATUS[u.status][0], render: (u) => <Badge color={STATUS[u.status][1]}>{STATUS[u.status][0]}</Badge> }, { key: 'd', label: 'Cadastro', value: (u) => u.created_at }]}
          actions={(u) => <Button variant={u.status === 'pending' ? 'primary' : 'secondary'} onClick={() => setOpen(u)}>{u.status === 'pending' ? 'Liberar acesso' : 'Editar acesso'}</Button>} />
      </State>
      {open && data && <UserForm user={open} members={data.members.filter((m) => m.user_id === open.id)} onClose={() => setOpen(null)} />}
    </div>
  );
}

function UserForm({ user: u, members, onClose }: { user: Profile; members: Member[]; onClose: () => void }) {
  const { data: projects = [] } = useProjects();
  const { data: roles } = useRoles();
  const { data: me } = useMe();
  const { notify } = useFeedback();
  const [status, setStatus] = useState<Profile['status']>(u.status === 'pending' ? 'active' : u.status);
  const [admin, setAdmin] = useState(u.is_admin);
  const [access, setAccess] = useState<Record<string, string>>(() => Object.fromEntries(members.map((m) => [m.project_id, m.role_id])));
  const [invalid, setInvalid] = useState('');
  const save = useSave(() => run(supabase.rpc('admin_set_user', {
    p_user: u.id, p_status: status, p_is_admin: admin, p_access: Object.fromEntries(Object.entries(access).filter(([, role]) => role)),
  })), ['users', 'me']);
  function submit() {
    if (status === 'active' && !admin && !Object.values(access).some(Boolean)) return setInvalid('Escolha o perfil em pelo menos um projeto.');
    setInvalid('');
    save.mutate(undefined, { onSuccess: () => { notify('Acesso atualizado.'); onClose(); } });
  }
  return (
    <Modal title={u.full_name || u.email} onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} onClick={submit}>Salvar acesso</Button></>}>
      <FormError error={invalid || save.error} />
      <p className="text-muted mb-4">{u.email} · cadastro em {dateTime(u.created_at)}</p>
      <Field label="Situação">{(id) => <select id={id} className="input max-w-60" value={status} onChange={(e) => setStatus(e.target.value as Profile['status'])}>
        <option value="active">Ativo</option><option value="blocked">Bloqueado</option>{u.status === 'pending' && <option value="pending">Aguardando liberação</option>}</select>}</Field>
      <label className="flex gap-2 my-4"><input type="checkbox" checked={admin} onChange={(e) => setAdmin(e.target.checked)} /><span><strong>Administrador</strong><br /><span className="text-muted">Acesso completo a todos os projetos e configurações{u.id === me?.id && ' (este é o seu usuário)'}</span></span></label>
      {!admin && <><h3 className="font-semibold mb-2">Perfil por projeto</h3>
        {projects.length ? <div className="space-y-2">{projects.map((p) => <Field key={p.id} label={`${p.code} · ${p.name}`}>{(id) => <select id={id} className="input" value={access[p.id] ?? ''} onChange={(e) => setAccess({ ...access, [p.id]: e.target.value })}>
          <option value="">Sem acesso</option>{roles?.roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select>}</Field>)}</div> : <p className="text-muted">Cadastre um projeto antes de liberar usuários que não são administradores.</p>}</>}
    </Modal>
  );
}

// ------------------------------------------------------------ perfis
function Roles() {
  const { data, isLoading, error, refetch } = useRoles();
  const { notify } = useFeedback();
  const save = useSave(({ role_id, permission_code, on }: { role_id: string; permission_code: string; on: boolean }) =>
    run(on ? supabase.from('role_permissions').insert({ role_id, permission_code }) : supabase.from('role_permissions').delete().match({ role_id, permission_code })), ['roles', 'me']);
  if (!data) return <State loading={isLoading} error={error} retry={refetch} />;
  const modules = [...new Set(data.permissions.map((p) => p.module))];
  return (
    <>
      <p className="text-muted mb-3">Todo perfil consulta os dados dos projetos em que está vinculado. A marcação abaixo define o que ele pode alterar. O administrador pode tudo.</p>
      <div className="panel overflow-x-auto"><table className="w-full">
        <thead><tr><th className="th">Permissão</th>{data.roles.map((r) => <th key={r.id} title={r.description} className="th text-center!">{r.name}</th>)}</tr></thead>
        <tbody>{modules.map((m) => <Fragment key={m}><tr><th colSpan={data.roles.length + 1} className="px-3 pt-4 pb-1 text-left font-semibold">{m}</th></tr>
          {data.permissions.filter((p) => p.module === m).map((p) => <tr key={p.code} className="hover:bg-canvas"><td className="td">{p.description}</td>
            {data.roles.map((r) => { const on = data.grants.has(`${r.id}:${p.code}`); return <td key={r.id} className="td text-center"><input type="checkbox" aria-label={`${r.name}: ${p.description}`} checked={on} disabled={save.isPending}
              onChange={() => save.mutate({ role_id: r.id, permission_code: p.code, on: !on }, { onSuccess: () => notify('Permissão atualizada.'), onError: (e) => notify(message(e), true) })} /></td>; })}</tr>)}</Fragment>)}</tbody>
      </table></div>
    </>
  );
}

// ------------------------------------------------------------ listas configuráveis
const DOMAINS: Record<string, { label: string; stages: Record<string, string> }> = {
  project_status: { label: 'Situação do projeto', stages: { planned: 'Planejado', active: 'Em andamento', suspended: 'Suspenso', closed: 'Concluído' } },
  shipment_status: { label: 'Situação da expedição', stages: { preparing: 'Em preparação', picking: 'Em separação', waiting_load: 'Aguardando carregamento', loaded: 'Carregado', in_transit: 'Em trânsito', delivered: 'Entregue', divergent: 'Com divergência' } },
  assembly_status: { label: 'Situação da montagem', stages: { not_started: 'Não iniciada', waiting_material: 'Aguardando materiais', material_available: 'Materiais disponíveis', released: 'Liberada', in_progress: 'Em montagem', done: 'Concluída', pending_issue: 'Com pendência' } },
  material_category: { label: 'Grupos de materiais', stages: { base: 'Torre básica', extension: 'Extensão', leg: 'Perna', mast: 'Mastro', stub: 'Stub', pin: 'Pinos', hardware: 'Ferragens', other: 'Outros' } },
  location_kind: { label: 'Tipos de local no pátio', stages: { street: 'Rua', block: 'Quadra', position: 'Posição', open_area: 'Área aberta', special_area: 'Área especial' } },
};
const COLORS: Record<Color, string> = { slate: 'Cinza', teal: 'Verde-água', blue: 'Azul', amber: 'Âmbar', red: 'Vermelho', green: 'Verde', violet: 'Violeta' };

function Lists() {
  const { data, isLoading, error, refetch } = useOptions();
  const [domain, setDomain] = useState('project_status');
  const [open, setOpen] = useState<Option | 'new' | null>(null);
  const { notify, confirm } = useFeedback();
  const onError = (e: unknown) => notify(message(e), true);
  const move = useSave(({ from, to }: { from: number; to: number }) => {
    const ids = rows.map((o) => o.id);
    [ids[from], ids[to]] = [ids[to], ids[from]];
    return run(supabase.rpc('reorder_options', { p_ids: ids }));
  }, ['options']);
  const remove = useSave((o: Option) => run(supabase.from('config_options').delete().eq('id', o.id)), ['options']);
  const rows = (data ?? []).filter((o) => o.domain === domain);
  const d = DOMAINS[domain];
  return (
    <div className="panel">
      <div className="bar justify-between">
        <select aria-label="Lista" className="input max-w-72" value={domain} onChange={(e) => setDomain(e.target.value)}>{Object.entries(DOMAINS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select>
        <Button variant="primary" onClick={() => setOpen('new')}><Plus size={16} />Novo item</Button></div>
      <State loading={isLoading} error={error} retry={refetch}>
        <div className="overflow-x-auto"><table className="w-full"><thead><tr>{['Nome', 'O sistema trata como', 'Uso', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{rows.map((o, i) => <tr key={o.id}><td className="td"><Badge color={o.color}>{o.label}</Badge></td><td className="td text-muted">{d.stages[o.stage]}</td><td className="td">{o.is_active ? 'Em uso' : 'Desativado'}</td>
            <td className="td"><div className="flex justify-end gap-1">
              <Button variant="ghost" aria-label={`Subir ${o.label}`} disabled={!i || move.isPending} onClick={() => move.mutate({ from: i, to: i - 1 }, { onError })}><ChevronUp size={16} /></Button>
              <Button variant="ghost" aria-label={`Descer ${o.label}`} disabled={i === rows.length - 1 || move.isPending} onClick={() => move.mutate({ from: i, to: i + 1 }, { onError })}><ChevronDown size={16} /></Button>
              <Button onClick={() => setOpen(o)}>Editar</Button>
              {!o.is_system && <Button variant="ghost" aria-label={`Excluir ${o.label}`} onClick={async () => { if (await confirm(`Excluir “${o.label}”?`, 'O item sai da lista. Se já estiver em uso, a exclusão é recusada.', 'Excluir')) remove.mutate(o, { onSuccess: () => notify('Item excluído.'), onError }); }}><Trash2 size={16} /></Button>}
            </div></td></tr>)}</tbody></table></div>
      </State>
      {open && <OptionForm option={open === 'new' ? undefined : open} domain={domain} next={Math.max(0, ...rows.map((r) => r.sort_order)) + 1} onClose={() => setOpen(null)} />}
    </div>
  );
}

function OptionForm({ option: o, domain, next, onClose }: { option?: Option; domain: string; next: number; onClose: () => void }) {
  const stages = DOMAINS[domain].stages;
  const [f, setF] = useState({ label: o?.label ?? '', color: o?.color ?? ('slate' as Color), is_active: o?.is_active ?? true, stage: o?.stage ?? '' });
  const { notify } = useFeedback();
  const save = useSave(() => {
    const row = { label: f.label.trim(), color: f.color, is_active: f.is_active };
    return run(o ? supabase.from('config_options').update(row).eq('id', o.id)
      : supabase.from('config_options').insert({ ...row, stage: f.stage, domain, sort_order: next, code: plain(f.label).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'item' }));
  }, ['options']);
  return (
    <Modal title={o ? 'Editar item' : `Novo item em ${DOMAINS[domain].label.toLowerCase()}`} width="460px" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="option-form" busy={save.isPending}>Salvar item</Button></>}>
      <form id="option-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: () => { notify('Item salvo.'); onClose(); } }); }}>
        <FormError error={save.error} />
        <Field label="Nome">{(id) => <input id={id} required maxLength={60} className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} />}</Field>
        <Field label="O sistema trata como" hint={o ? 'Definido na criação, para não mudar cálculos já feitos' : 'Define como o item entra nas regras e nos indicadores'}>
          {(id) => <select id={id} required disabled={Boolean(o)} className="input" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })}><option value="">Selecione</option>{Object.entries(stages).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <Field label="Cor">{(id) => <select id={id} className="input" value={f.color} onChange={(e) => setF({ ...f, color: e.target.value as Color })}>{Object.entries(COLORS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>}</Field>
        <label className="flex gap-2"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Disponível para uso</label>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------ auditoria
const TABLES: Record<string, string> = { engineering_revisions: 'Revisão da lista', packaging_matrix_revisions: 'Matriz de embalagem', composition_rules: 'Regra de composição', tower_types: 'Tipo de torre', inventory_receipts: 'Recebimento', volume_labels: 'Volume', inventory_reservations: 'Reserva', inventory_locations: 'Local do pátio', shipments: 'Expedição', shipment_items: 'Volume da expedição', assembly_records: 'Montagem', documents: 'Arquivo', projects: 'Projeto', lots: 'Lote', project_contacts: 'Responsável', project_members: 'Acesso ao projeto', users_profiles: 'Usuário', role_permissions: 'Permissão', companies: 'Empresa', config_options: 'Situação ou lista' };
const ACTIONS: Record<Audit['action'], [string, Color]> = { INSERT: ['Inclusão', 'green'], UPDATE: ['Alteração', 'blue'], DELETE: ['Exclusão', 'red'] };
const FIELDS: Record<string, string> = { code: 'código', name: 'nome', line_name: 'identificação da LT', status_id: 'situação', status: 'situação', is_admin: 'administrador', voltage_kv: 'tensão', length_km: 'extensão', origin: 'origem', destination: 'destino', planned_start: 'início previsto', planned_end: 'término previsto', concessionaire_id: 'concessionária', contractor_id: 'construtora', crs_epsg: 'sistema de referência', crs_confirmed_at: 'confirmação do sistema de referência', crs_confirmed_by: 'quem confirmou o sistema de referência', notes: 'observações', label: 'nome', color: 'cor', sort_order: 'ordem', is_active: 'em uso', kinds: 'atuação', tax_id: 'CNPJ', role_id: 'perfil', full_name: 'nome completo' };

function AuditLog() {
  const [page, setPage] = useState(0);
  const [table, setTable] = useState('');
  const { data, isLoading, error, refetch } = useAudit(page, table);
  const [open, setOpen] = useState<number | null>(null);
  const rows = data?.slice(0, PAGE) ?? [];
  const who = (a: Audit) => { const r = a.new_data ?? a.old_data ?? {}; return String(r.label ?? r.full_name ?? r.name ?? r.permission_code ?? r.code ?? ''); };
  const { data: options } = useOptions();
  const { data: companies } = useCompanies();
  const words: Record<string, string> = {
    pending: 'aguardando liberação', active: 'ativo', blocked: 'bloqueado', ...KINDS,
    ...Object.fromEntries([...(options ?? []).map((o) => [o.id, o.label]), ...(companies ?? []).map((c) => [c.id, c.name])]),
  };
  const text = (v: unknown) => words[String(v)] ?? String(v);
  const show = (v: unknown) => (v == null || v === '' ? 'vazio' : v === true ? 'sim' : v === false ? 'não' : Array.isArray(v) ? v.map(text).join(', ') || 'vazio' : text(v));
  return (
    <div className="panel">
      <div className="bar"><select aria-label="Filtrar por cadastro" className="input max-w-60" value={table} onChange={(e) => { setTable(e.target.value); setPage(0); }}><option value="">Todos os cadastros</option>{Object.entries(TABLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
      <State loading={isLoading} error={error} retry={refetch} empty={!rows.length && 'Nenhum registro.'}>
        <div className="overflow-x-auto"><table className="w-full"><thead><tr>{['Data e hora', 'Usuário', 'Ação', 'Cadastro', 'Registro', 'Campos alterados'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{rows.map((a) => <Fragment key={a.id}><tr><td className="td whitespace-nowrap">{dateTime(a.occurred_at)}</td><td className="td">{a.user_email ?? 'Configuração do banco'}</td><td className="td"><Badge color={ACTIONS[a.action][1]}>{ACTIONS[a.action][0]}</Badge></td>
            <td className="td whitespace-nowrap">{TABLES[a.table_name] ?? a.table_name}</td><td className="td">{who(a)}</td>
            <td className="td">{a.changed_fields && <button type="button" aria-expanded={open === a.id} className="text-brand-dark text-left font-semibold" onClick={() => setOpen(open === a.id ? null : a.id)}>{a.changed_fields.map((f) => FIELDS[f] ?? f).join(', ')}</button>}</td></tr>
            {open === a.id && <tr><td colSpan={6} className="td bg-canvas"><ul className="space-y-1">{a.changed_fields!.map((f) => <li key={f}><strong>{FIELDS[f] ?? f}:</strong> de {show(a.old_data?.[f])} para {show(a.new_data?.[f])}</li>)}</ul></td></tr>}</Fragment>)}</tbody></table></div>
      </State>
      <div className="flex justify-end gap-2 p-3"><Button disabled={!page} onClick={() => setPage(page - 1)}>Mais recentes</Button><Button disabled={(data?.length ?? 0) <= PAGE} onClick={() => setPage(page + 1)}>Mais antigos</Button></div>
    </div>
  );
}
