import { useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge, Button, Field, FormError, Modal, State, useFeedback } from '../components/ui';
import { run, useCompanies, useSave } from '../lib/api';
import { cnpj, plain } from '../lib/format';
import { supabase } from '../lib/supabase';
import type { Company } from '../lib/types';

export const KINDS: Record<string, string> = { concessionaire: 'Concessionária', contractor: 'Construtora', manufacturer: 'Fabricante', supplier: 'Fornecedor', carrier: 'Transportadora' };

export function CompanyForm({ company: c, kind, onClose, onSaved }: { company?: Company; kind?: string; onClose: () => void; onSaved?: (id: string) => void }) {
  const [f, setF] = useState({ name: c?.name ?? '', tax_id: cnpj(c?.tax_id ?? null), kinds: c?.kinds ?? (kind ? [kind] : []), is_active: c?.is_active ?? true });
  const { notify } = useFeedback();
  const save = useSave(() => {
    const row = { ...f, name: f.name.trim(), tax_id: f.tax_id.replace(/\D/g, '') || null };
    return run<{ id: string }>(c ? supabase.from('companies').update(row).eq('id', c.id).select('id').single() : supabase.from('companies').insert(row).select('id').single());
  }, ['companies']);
  return (
    <Modal title={c ? 'Editar empresa' : 'Nova empresa'} width="480px" onClose={onClose}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" type="submit" form="company-form" busy={save.isPending}>Salvar empresa</Button></>}>
      <form id="company-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(undefined, { onSuccess: (r) => { onSaved?.(r.id); notify('Empresa salva.'); onClose(); } }); }}>
        <FormError error={save.error} />
        <Field label="Nome">{(id) => <input id={id} required maxLength={160} className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
        <Field label="CNPJ" hint="Opcional">{(id) => <input id={id} inputMode="numeric" className="input" value={f.tax_id} onChange={(e) => setF({ ...f, tax_id: e.target.value })} />}</Field>
        <fieldset><legend className="font-semibold mb-1">Atua como</legend><div className="grid grid-cols-2 gap-1.5">
          {Object.entries(KINDS).map(([k, label]) => <label key={k} className="flex gap-2"><input type="checkbox" checked={f.kinds.includes(k)}
            onChange={(e) => setF({ ...f, kinds: e.target.checked ? [...f.kinds, k] : f.kinds.filter((x) => x !== k) })} />{label}</label>)}</div></fieldset>
        {c && <label className="flex gap-2"><input type="checkbox" checked={f.is_active} onChange={(e) => setF({ ...f, is_active: e.target.checked })} />Empresa ativa</label>}
      </form>
    </Modal>
  );
}

export function Companies() {
  const { data, isLoading, error, refetch } = useCompanies();
  const [open, setOpen] = useState<Company | 'new' | null>(null);
  const [q, setQ] = useState('');
  const rows = (data ?? []).filter((c) => plain(`${c.name} ${c.tax_id ?? ''} ${cnpj(c.tax_id)}`).includes(plain(q.trim())));
  return (
    <div className="panel">
      <div className="flex justify-between gap-3 p-3 border-b border-line"><input className="input max-w-sm" aria-label="Filtrar empresas" placeholder="Filtrar por nome ou CNPJ" value={q} onChange={(e) => setQ(e.target.value)} />
        <Button variant="primary" onClick={() => setOpen('new')}><Plus size={16} />Nova empresa</Button></div>
      <State loading={isLoading} error={error} retry={refetch} empty={!rows.length && (data?.length ? 'Nenhuma empresa corresponde ao filtro.' : 'Nenhuma empresa cadastrada.')}>
        <div className="overflow-x-auto"><table className="w-full"><thead><tr>{['Empresa', 'CNPJ', 'Atua como', 'Situação'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead>
          <tbody>{rows.map((c) => <tr key={c.id} className="hover:bg-canvas cursor-pointer" onClick={() => setOpen(c)}><td className="td"><button type="button" className="font-semibold text-brand-dark text-left">{c.name}</button></td>
            <td className="td whitespace-nowrap">{cnpj(c.tax_id)}</td><td className="td">{c.kinds.map((k) => KINDS[k]).join(', ')}</td><td className="td"><Badge color={c.is_active ? 'green' : 'slate'}>{c.is_active ? 'Ativa' : 'Inativa'}</Badge></td></tr>)}</tbody></table></div>
      </State>
      {open && <CompanyForm company={open === 'new' ? undefined : open} onClose={() => setOpen(null)} />}
    </div>
  );
}
