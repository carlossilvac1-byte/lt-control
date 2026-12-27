import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Tabs } from '../components/common';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { Badge, Button, Drawer, Field, FormError, Modal, PageTitle, State, useFeedback } from '../components/ui';
import { run, useCompanies, useOptions, useProjects, useSave } from '../lib/api';
import { CRS, crsLabel, date, dateTime, num, parseDecimal, plain } from '../lib/format';
import { useCan, useCurrentProject, useMe } from '../lib/session';
import { supabase } from '../lib/supabase';
import type { Contact, Project } from '../lib/types';
import { CompanyForm } from './companies';
import { ConstructionLists, Matrices } from './engineering';

export function ProjectsModule() {
  const { tab = '' } = useParams();
  return <><PageTitle title="Projetos e Engenharia" /><Tabs base="/projetos" items={[['', 'Projetos'], ['lista', 'Lista de construção'], ['matrizes', 'Matrizes de embalagem']]} />{tab === 'lista' ? <ConstructionLists /> : tab === 'matrizes' ? <Matrices /> : <Projects />}</>;
}

function Projects() {
  const { data, isLoading, error, refetch } = useProjects();
  const { data: options = [] } = useOptions();
  const { data: companies = [] } = useCompanies();
  const { data: me } = useMe();
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const statuses = options.filter((o) => o.domain === 'project_status');
  const company = (id: string | null) => companies.find((c) => c.id === id)?.name ?? '';
  const rows = useMemo(() => (data ?? []).filter((p) => (!status || p.status_id === status)
    && plain([p.code, p.name, p.line_name, p.origin, p.destination, company(p.concessionaire_id), company(p.contractor_id), ...p.lots.flatMap((l) => [l.code, l.name])].join(' ')).includes(plain(q.trim()))),
  [data, q, status, companies]);
  const close = () => setParams({}, { replace: true });
  const editing = data?.find((p) => p.id === params.get('editar'));
  const viewing = data?.find((p) => p.id === params.get('id'));
  const badge = (p: Project) => { const s = statuses.find((o) => o.id === p.status_id); return s && <Badge color={s.color}>{s.label}</Badge>; };

  return (
    <>
      <div className="panel">
        <div className="flex flex-wrap gap-3 p-3 border-b border-line">
          <input className="input max-w-sm" aria-label="Filtrar projetos" placeholder="Filtrar por código, nome, lote ou empresa" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input max-w-52" aria-label="Filtrar por situação" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Todas as situações</option>{statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </select>
          {me?.is_admin && <Button variant="primary" className="ml-auto" onClick={() => setParams({ novo: '1' })}><Plus size={16} />Novo projeto</Button>}
        </div>
        <State loading={isLoading} error={error} retry={refetch}
          empty={!rows.length && (data?.length ? 'Nenhum projeto corresponde ao filtro.' : me?.is_admin ? 'Nenhum projeto cadastrado. Use “Novo projeto” para começar.' : 'Você ainda não está vinculado a nenhum projeto.')}>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead><tr>{['Código', 'Projeto', 'Lotes', 'Tensão', 'Extensão', 'Construtora', 'Término previsto', 'Situação'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
              <tbody>{rows.map((p) => (
                <tr key={p.id} className="hover:bg-canvas cursor-pointer" onClick={() => setParams({ id: p.id })}>
                  <td className="td whitespace-nowrap"><button type="button" className="font-semibold text-brand-dark">{p.code}</button></td>
                  <td className="td min-w-56">{p.name}</td><td className="td">{p.lots.map((l) => l.code).join(', ')}</td>
                  <td className="td whitespace-nowrap">{p.voltage_kv && `${num(p.voltage_kv)} kV`}</td><td className="td whitespace-nowrap">{p.length_km && `${num(p.length_km)} km`}</td>
                  <td className="td">{company(p.contractor_id)}</td><td className="td">{date(p.planned_end)}</td><td className="td">{badge(p)}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </State>
      </div>
      {viewing && !editing && <Details p={viewing} badge={badge(viewing)} company={company} onClose={close} onEdit={can('project.manage', viewing.id) ? () => setParams({ editar: viewing.id }) : undefined} />}
      {editing && can('project.manage', editing.id) && <ProjectForm key={editing.id} project={editing} onClose={close} />}
      {params.get('novo') && me?.is_admin && <ProjectForm onClose={close} />}
    </>
  );
}

function Details({ p, badge, company, onClose, onEdit }: { p: Project; badge: ReactNode; company: (id: string | null) => string; onClose: () => void; onEdit?: () => void }) {
  const { project, select } = useCurrentProject();
  const Row = ({ k, v }: { k: string; v?: ReactNode }) => <div className="grid grid-cols-[150px_1fr] gap-3 py-1.5"><dt className="text-muted">{k}</dt><dd>{v || <span className="text-muted">Não informado</span>}</dd></div>;
  const H = ({ children }: { children: ReactNode }) => <h3 className="font-semibold mt-5 mb-1 pb-1.5 border-b border-line">{children}</h3>;
  return (
    <Drawer title={p.code} onClose={onClose} footer={<>
      {project?.id !== p.id && <Button onClick={() => { select(p.id); onClose(); }}>Abrir este projeto</Button>}
      {onEdit && <Button variant="primary" onClick={onEdit}><Pencil size={15} />Editar</Button>}</>}>
      <p className="font-semibold text-base mb-2">{p.name}</p>{badge}
      <H>Linha de transmissão</H>
      <dl><Row k="Identificação" v={p.line_name} /><Row k="Tensão" v={p.voltage_kv && `${num(p.voltage_kv)} kV`} /><Row k="Origem" v={p.origin} /><Row k="Destino" v={p.destination} />
        <Row k="Extensão" v={p.length_km && `${num(p.length_km)} km`} /><Row k="Concessionária" v={company(p.concessionaire_id)} /><Row k="Construtora" v={company(p.contractor_id)} />
        <Row k="Início previsto" v={date(p.planned_start)} /><Row k="Término previsto" v={date(p.planned_end)} />
        <Row k="Sistema de referência" v={p.crs_epsg ? <>{crsLabel(p.crs_epsg)}<br /><span className="text-muted">Confirmado em {dateTime(p.crs_confirmed_at!)}</span></> : <span className="text-amber-800">Não confirmado</span>} /></dl>
      <H>Lotes</H>
      <ul>{p.lots.map((l) => <li key={l.id} className="py-1"><strong>{l.code}</strong> {l.name}{l.contractor_id && <span className="text-muted"> · {company(l.contractor_id)}</span>}</li>)}</ul>
      <H>Responsáveis</H>
      {p.project_contacts.length ? <ul>{p.project_contacts.map((c, i) => <li key={i} className="py-1"><strong>{c.name}</strong>{c.job_title && ` · ${c.job_title}`}<br /><span className="text-muted">{[c.email, c.phone].filter(Boolean).join(' · ')}</span></li>)}</ul> : <p className="text-muted">Nenhum responsável cadastrado.</p>}
      {p.notes && <><H>Observações</H><p className="whitespace-pre-wrap">{p.notes}</p></>}
      <p className="text-muted mt-6">Última alteração em {dateTime(p.updated_at)}</p>
    </Drawer>
  );
}

type LotDraft = { id: string; code: string; name: string; contractor_id: string };
const emptyLot: LotDraft = { id: '', code: '', name: '', contractor_id: '' };
const emptyContact: Contact = { name: '', job_title: '', email: '', phone: '' };

function ProjectForm({ project: p, onClose }: { project?: Project; onClose: () => void }) {
  const { data: options = [] } = useOptions();
  const { data: companies = [] } = useCompanies();
  const { data: me } = useMe();
  const { select } = useCurrentProject();
  const { notify, confirm } = useFeedback();
  const statuses = options.filter((o) => o.domain === 'project_status' && (o.is_active || o.id === p?.status_id));
  const text = (n: number | null | undefined) => (n == null ? '' : String(n).replace('.', ','));
  // A versão é fixada na abertura: se outra pessoa gravar antes, o banco recusa em vez de sobrescrever.
  const version = useRef(p?.version ?? null);
  const [f, setF] = useState({
    code: p?.code ?? '', name: p?.name ?? '', line_name: p?.line_name ?? '', concessionaire_id: p?.concessionaire_id ?? '', contractor_id: p?.contractor_id ?? '',
    voltage_kv: text(p?.voltage_kv), length_km: text(p?.length_km), origin: p?.origin ?? '', destination: p?.destination ?? '',
    planned_start: p?.planned_start ?? '', planned_end: p?.planned_end ?? '', status_id: p?.status_id ?? '', crs_epsg: p?.crs_epsg ? String(p.crs_epsg) : '', notes: p?.notes ?? '',
  });
  const [lots, setLots] = useState<LotDraft[]>(p?.lots.map((l) => ({ ...l, contractor_id: l.contractor_id ?? '' })) ?? [emptyLot]);
  const [contacts, setContacts] = useState<Contact[]>(p?.project_contacts ?? []);
  const [crsOk, setCrsOk] = useState(false);
  const [invalid, setInvalid] = useState('');
  const [newCompany, setNewCompany] = useState<'concessionaire' | 'contractor' | null>(null);
  const initial = useRef(JSON.stringify([f, lots, contacts]));
  const save = useSave((payload: object) => run<string>(supabase.rpc('save_project', { p: payload, p_expected_version: version.current })), ['projects']);
  useEffect(() => { if (save.error || invalid) document.getElementById('project-form')?.scrollIntoView({ block: 'start' }); }, [save.error, invalid]);

  const statusId = f.status_id || statuses[0]?.id || '';
  const crsChanged = f.crs_epsg !== '' && f.crs_epsg !== String(p?.crs_epsg ?? '');
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  async function close() {
    if (JSON.stringify([f, lots, contacts]) === initial.current || await confirm('Descartar alterações?', 'O que foi digitado neste cadastro será perdido.', 'Descartar')) onClose();
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    const voltage = parseDecimal(f.voltage_kv), length = parseDecimal(f.length_km);
    const usedLots = lots.filter((l) => l.id || l.code.trim() || l.name.trim());
    const problem = voltage === null ? 'Tensão inválida. Use apenas números, por exemplo 500.'
      : length === null ? 'Extensão inválida. Use apenas números, por exemplo 258,4.'
      : !usedLots.length ? 'Informe pelo menos um lote.'
      : usedLots.some((l) => !l.code.trim()) ? 'Informe o código de todos os lotes.'
      : crsChanged && !crsOk ? 'Marque a confirmação do sistema de referência ou deixe o campo como não confirmado.' : '';
    setInvalid(problem);
    if (problem) return;
    save.mutate({ ...f, id: p?.id ?? '', status_id: statusId, voltage_kv: voltage, length_km: length, lots: usedLots, contacts: contacts.filter((c) => c.name.trim()) }, {
      onSuccess: (id) => { select(id); notify(p ? 'Projeto atualizado.' : 'Projeto cadastrado.'); onClose(); },
    });
  }
  const companySelect = (k: 'concessionaire_id' | 'contractor_id', kind: 'concessionaire' | 'contractor', label: string) => (
    <Field label={label}>{(id) => (
      <div className="flex gap-2">
        <select id={id} className="input min-w-0" value={f[k]} onChange={set(k)}><option value="">Não informada</option>
          {companies.filter((c) => c.id === f[k] || (c.is_active && c.kinds.includes(kind))).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {me?.is_admin && <Button aria-label={`Nova ${label.toLowerCase()}`} title={`Nova ${label.toLowerCase()}`} onClick={() => setNewCompany(kind)}><Plus size={16} /></Button>}
      </div>)}
    </Field>
  );
  const section = 'border-t border-line pt-4 mt-5';
  return (
    <>
      <Modal title={p ? `Editar ${p.code}` : 'Novo projeto'} width="860px" onClose={close}
        footer={<><Button onClick={close}>Cancelar</Button><Button variant="primary" type="submit" form="project-form" busy={save.isPending}>Salvar projeto</Button></>}>
        <form id="project-form" onSubmit={submit} className="scroll-mt-5">
          <FormError error={invalid || save.error} />
          <div className="grid sm:grid-cols-6 gap-4">
            <Field label="Código" className="sm:col-span-2" hint="Identificação curta">{(id) => <input id={id} required maxLength={40} className="input" value={f.code} onChange={set('code')} />}</Field>
            <Field label="Nome do projeto" className="sm:col-span-4">{(id) => <input id={id} required maxLength={160} className="input" value={f.name} onChange={set('name')} />}</Field>
            <Field label="Identificação da LT" className="sm:col-span-4">{(id) => <input id={id} maxLength={160} className="input" value={f.line_name} onChange={set('line_name')} />}</Field>
            <Field label="Situação" className="sm:col-span-2">{(id) => <select id={id} className="input" value={statusId} onChange={set('status_id')}>{statuses.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}</select>}</Field>
            <div className="sm:col-span-3">{companySelect('concessionaire_id', 'concessionaire', 'Concessionária')}</div>
            <div className="sm:col-span-3">{companySelect('contractor_id', 'contractor', 'Construtora')}</div>
            <Field label="Origem" className="sm:col-span-2">{(id) => <input id={id} maxLength={120} className="input" value={f.origin} onChange={set('origin')} />}</Field>
            <Field label="Destino" className="sm:col-span-2">{(id) => <input id={id} maxLength={120} className="input" value={f.destination} onChange={set('destination')} />}</Field>
            <Field label="Tensão (kV)">{(id) => <input id={id} inputMode="decimal" className="input" value={f.voltage_kv} onChange={set('voltage_kv')} />}</Field>
            <Field label="Extensão (km)">{(id) => <input id={id} inputMode="decimal" className="input" value={f.length_km} onChange={set('length_km')} />}</Field>
            <Field label="Início previsto" className="sm:col-span-3">{(id) => <input id={id} type="date" className="input" value={f.planned_start} onChange={set('planned_start')} />}</Field>
            <Field label="Término previsto" className="sm:col-span-3">{(id) => <input id={id} type="date" min={f.planned_start} className="input" value={f.planned_end} onChange={set('planned_end')} />}</Field>
          </div>

          <fieldset className={section}><legend className="sr-only">Lotes</legend>
            <div className="flex items-center justify-between mb-2"><h3 className="font-semibold">Lotes</h3><Button variant="ghost" onClick={() => setLots([...lots, emptyLot])}><Plus size={15} />Adicionar lote</Button></div>
            <div className="space-y-2">{lots.map((l, i) => {
              const upd = (k: keyof LotDraft) => (e: { target: { value: string } }) => setLots(lots.map((x, n) => (n === i ? { ...x, [k]: e.target.value } : x)));
              return (
                <div key={i} className="grid grid-cols-[110px_1fr_36px] sm:grid-cols-[130px_1fr_1fr_36px] gap-2">
                  <input aria-label={`Código do lote ${i + 1}`} placeholder="Código" className="input" value={l.code} onChange={upd('code')} />
                  <input aria-label={`Descrição do lote ${i + 1}`} placeholder="Descrição" className="input" value={l.name} onChange={upd('name')} />
                  <select aria-label={`Construtora do lote ${i + 1}`} className="input max-sm:row-start-2 max-sm:col-span-2" value={l.contractor_id} onChange={upd('contractor_id')}>
                    <option value="">Mesma construtora do projeto</option>{companies.filter((c) => c.kinds.includes('contractor')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
                  <button type="button" aria-label={`Remover lote ${l.code || i + 1}`} className="rounded text-muted hover:bg-canvas hover:text-red-700 grid place-items-center" onClick={() => setLots(lots.filter((_, n) => n !== i))}><Trash2 size={16} /></button>
                </div>);
            })}</div>
          </fieldset>

          <fieldset className={section}><legend className="sr-only">Responsáveis</legend>
            <div className="flex items-center justify-between mb-2"><h3 className="font-semibold">Responsáveis</h3><Button variant="ghost" onClick={() => setContacts([...contacts, emptyContact])}><Plus size={15} />Adicionar responsável</Button></div>
            <div className="space-y-2">{contacts.map((c, i) => (
              <div key={i} className="grid grid-cols-2 sm:grid-cols-[1.3fr_1fr_1.3fr_1fr_36px] gap-2">
                {([['name', 'Nome'], ['job_title', 'Função'], ['email', 'E-mail'], ['phone', 'Telefone']] as const).map(([k, label]) => (
                  <input key={k} aria-label={`${label} do responsável ${i + 1}`} placeholder={label} type={k === 'email' ? 'email' : 'text'} className="input" value={c[k]}
                    onChange={(e) => setContacts(contacts.map((x, n) => (n === i ? { ...x, [k]: e.target.value } : x)))} />))}
                <button type="button" aria-label={`Remover responsável ${c.name || i + 1}`} className="rounded text-muted hover:bg-canvas hover:text-red-700 grid place-items-center max-sm:h-9" onClick={() => setContacts(contacts.filter((_, n) => n !== i))}><Trash2 size={16} /></button>
              </div>))}
              {!contacts.length && <p className="text-muted">Nenhum responsável informado.</p>}</div>
          </fieldset>

          <div className={section}>
            <Field label="Sistema de referência e datum das coordenadas" hint="Consulte o documento de engenharia. Enquanto não houver confirmação, nenhuma coordenada UTM é convertida.">
              {(id) => <select id={id} className="input max-w-md" value={f.crs_epsg} onChange={(e) => { set('crs_epsg')(e); setCrsOk(false); }}><option value="">Não confirmado</option>{CRS.map((c) => <option key={c.epsg} value={c.epsg}>{c.label}</option>)}</select>}
            </Field>
            {crsChanged && <label className="flex gap-2 mt-2"><input type="checkbox" checked={crsOk} onChange={(e) => setCrsOk(e.target.checked)} />Confirmo que este sistema consta na documentação da engenharia.</label>}
          </div>
          <Field label="Observações" className="mt-4">{(id) => <textarea id={id} rows={3} className="input" value={f.notes} onChange={set('notes')} />}</Field>
        </form>
      </Modal>
      {newCompany && <CompanyForm kind={newCompany} onClose={() => setNewCompany(null)}
        onSaved={(id) => setF((x) => ({ ...x, [newCompany === 'contractor' ? 'contractor_id' : 'concessionaire_id']: id }))} />}
    </>
  );
}
