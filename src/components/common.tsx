import { useState, type ReactNode } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { Paperclip } from 'lucide-react';
import { message } from '../lib/errors';
import { openFile, type FileRef } from '../lib/ops';
import { useCurrentProject, useMe } from '../lib/session';
import type { Project } from '../lib/types';
import { State, useFeedback } from './ui';

export const Tabs = ({ base, items }: { base: string; items: [string, string][] }) => (
  <nav aria-label="Seções" className="flex gap-1 mb-4 border-b border-line overflow-x-auto">{items.map(([path, label]) => <NavLink key={path} end to={`${base}${path && `/${path}`}`}
    className={({ isActive }) => `px-3 py-2 whitespace-nowrap border-b-2 ${isActive ? 'border-brand-dark text-brand-dark font-semibold' : 'border-transparent text-muted hover:text-ink'}`}>{label}</NavLink>)}</nav>
);
/** Telas de operação dependem de um projeto aberto. */
export function WithProject({ children }: { children: (p: Project) => ReactNode }) {
  const { project, loading, error } = useCurrentProject();
  const { data: me } = useMe();
  if (!project) return <div className="panel m-4 lg:m-6"><State loading={loading} error={error} empty={me?.is_admin ? <><p className="mb-3">Nenhum projeto cadastrado.</p><Link to="/administracao/projetos?novo=1" className="font-semibold text-brand-dark">Cadastrar o primeiro projeto</Link></> : 'Você ainda não está vinculado a nenhum projeto. Peça ao administrador para definir o seu perfil.'} /></div>;
  return children(project);
}
export function Files({ files }: { files: FileRef[] | null }) {
  const { notify } = useFeedback();
  if (!files?.length) return null;
  return <ul className="flex flex-wrap gap-2 mt-2">{files.map((f) => <li key={f.path}><button type="button" className="inline-flex gap-1.5 items-center text-brand-dark font-semibold" onClick={() => openFile(f.path).catch((e) => notify(message(e), true))}><Paperclip size={14} />{f.name}</button></li>)}</ul>;
}
export function Drop({ accept, onFile, children, busy }: { accept: string; onFile: (f: File) => void; children: ReactNode; busy?: boolean }) {
  const [over, setOver] = useState(false);
  return (
    <label onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) onFile(f); }}
      className={`block rounded border-2 border-dashed p-8 text-center cursor-pointer focus-within:border-brand ${over ? 'border-brand bg-teal-50' : 'border-[#c3ccd6] bg-white'}`}>
      <input type="file" accept={accept} disabled={busy} className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />{children}
    </label>
  );
}
export const Issues = ({ items, max = 8 }: { items: { level: string; where: string; text: string }[]; max?: number }) => {
  const [all, setAll] = useState(false);
  const sorted = [...items].sort((a, b) => (a.level === 'error' ? 0 : 1) - (b.level === 'error' ? 0 : 1));
  if (!items.length) return null;
  return <div><ul className="divide-y divide-line border border-line rounded">{sorted.slice(0, all ? undefined : max).map((i, n) => <li key={n} className="px-3 py-2"><strong className={i.level === 'error' ? 'text-red-700' : 'text-amber-800'}>{i.level === 'error' ? 'Erro' : 'Atenção'}</strong> · <span className="text-muted">{i.where}:</span> {i.text}</li>)}</ul>
    {items.length > max && <button type="button" className="mt-2 text-brand-dark font-semibold" onClick={() => setAll(!all)}>{all ? 'Mostrar menos' : `Ver todos os ${items.length} avisos`}</button>}</div>;
};
export const m = (v: number | null | undefined) => (v == null ? '' : `${Number(v).toLocaleString('pt-BR')} m`);
export const kg = (v: number | null | undefined) => (v == null ? '' : `${Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} kg`);
export const ton = (v: number) => `${(v / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 })} t`;
export const shortVolume = (label: string) => label.replace(/^EMB \S+ \((.*)\) \(VOL\.(\d+\/\d+)\)$/, '$1 · vol. $2');
export const STATE: Record<string, [string, 'slate' | 'teal' | 'blue' | 'amber' | 'red' | 'green' | 'violet']> = { received: ['Recebido', 'amber'], stored: ['Armazenado', 'teal'], picked: ['Separado', 'blue'], shipped: ['Em trânsito', 'violet'], delivered: ['No canteiro', 'green'], consumed: ['Consumido', 'slate'], returned: ['Devolvido', 'amber'], written_off: ['Baixado', 'slate'] };
export const KIND: Record<string, string> = { cable: 'Cabos', insulator: 'Isoladores', fastener: 'Fixadores', steel: 'Ferragem', stub: 'Stubs' };
