import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Boxes, Cuboid, FileBarChart, HardHat, LayoutDashboard, LogOut, Menu, PackageCheck, Search, Settings, TowerControl, Truck, type LucideIcon,
} from 'lucide-react';
import { plain } from '../lib/format';
import { useTowers } from '../lib/ops';
import { useCurrentProject, useMe } from '../lib/session';
import { supabase } from '../lib/supabase';
import { Boundary } from './Boundary';
import { Modal } from './ui';

export type Module = { path: string; label: string; icon: LucideIcon };
export const MODULES: Module[] = [
  { path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { path: '/ambiente', label: 'Ambiente Integrado', icon: Cuboid },
  { path: '/composicao', label: 'Composição de Torres', icon: TowerControl },
  { path: '/recebimento', label: 'Recebimento', icon: PackageCheck },
  { path: '/expedicao', label: 'Saída e Expedição', icon: Truck },
  { path: '/estoque', label: 'Estoque e Pátio', icon: Boxes },
  { path: '/montagem', label: 'Montagem', icon: HardHat },
  { path: '/relatorios', label: 'Relatórios', icon: FileBarChart },
  { path: '/administracao', label: 'Administração', icon: Settings },
];

function QuickSearch({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const { project, projects, select } = useCurrentProject();
  const { data: towers = [] } = useTowers(project?.id);
  const go = useNavigate();
  const items = useMemo(() => {
    const text = plain(q.trim()); const numbers = text ? towers.filter((t) => plain(t.number).startsWith(text)).slice(0, 5) : [];
    const all = [
      ...numbers.map((t) => ({ key: t.id, label: `Torre ${t.number}`, kind: t.type, text: t.number, run: () => go(`/ambiente?torre=${t.id}`) })),
      ...projects.map((p) => ({ key: p.id, label: `${p.code} · ${p.name}`, kind: 'Projeto', text: [p.code, p.name, p.line_name, ...p.lots.map((l) => l.code)].join(' '),
        run: () => { select(p.id); go(`/administracao/projetos?id=${p.id}`); } })),
      ...MODULES.map((m) => ({ key: m.path, label: m.label, kind: 'Módulo', text: m.label, run: () => go(m.path) })),
    ];
    return [...all.filter((i) => plain(i.text).includes(text)).slice(0, 8), ...(text.length > 1 && project ? [{ key: 'stock', label: `Localizar “${q.trim()}” no estoque`, kind: 'Material', text, run: () => go(`/estoque/volumes?q=${encodeURIComponent(q.trim())}`) }] : [])];
  }, [q, towers, project, projects, go, select]);
  const [at, setAt] = useState(0);
  const pick = (i: number) => { items[i]?.run(); onClose(); };
  return (
    <Modal title="Pesquisa rápida" onClose={onClose}>
      <input autoFocus className="input" aria-label="Pesquisar torre, material, NF, fornecedor ou romaneio" placeholder="Torre, material, NF, fornecedor ou romaneio" value={q}
        onChange={(e) => { setQ(e.target.value); setAt(0); }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') { e.preventDefault(); setAt((a) => Math.min(a + 1, items.length - 1)); }
          if (e.key === 'ArrowUp') { e.preventDefault(); setAt((a) => Math.max(a - 1, 0)); }
          if (e.key === 'Enter') { e.preventDefault(); pick(at); }
        }} />
      <ul className="mt-3 min-h-40">
        {items.map((i, n) => (
          <li key={i.key}><button type="button" onClick={() => pick(n)} onMouseEnter={() => setAt(n)}
            className={`w-full flex justify-between gap-4 px-3 py-2 rounded text-left ${n === at ? 'bg-canvas' : ''}`}>
            <span>{i.label}</span><span className="text-muted">{i.kind}</span></button></li>
        ))}
        {!items.length && <li className="p-3 text-muted">Nada encontrado para “{q}”.</li>}
      </ul>
    </Modal>
  );
}

export function Layout() {
  const { pathname } = useLocation();
  const { data: me } = useMe();
  const { project, projects, select } = useCurrentProject();
  const [menu, setMenu] = useState(false);
  const [search, setSearch] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return (
    <div className="min-h-dvh lg:pl-64">
      {menu && <div className="fixed inset-0 z-20 bg-navy/45 lg:hidden" onClick={() => setMenu(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-30 w-64 bg-navy text-slate-300 flex flex-col transition-transform lg:translate-x-0 ${menu ? '' : '-translate-x-full max-lg:invisible'}`}>
        <div className="h-14 px-4 flex items-center gap-2.5 text-white text-lg font-semibold"><img src="./icone.svg" alt="" className="size-8" />LT Control</div>
        <nav aria-label="Módulos" className="grow overflow-y-auto py-2">
          {MODULES.map(({ path, label, icon: Icon }) => (
            <NavLink key={path} to={path} onClick={() => setMenu(false)}
              className={({ isActive }) => `flex items-center gap-3 mx-2 px-3 h-10 rounded whitespace-nowrap ${isActive ? 'bg-petrol text-white font-semibold' : 'hover:bg-white/5 hover:text-white'}`}>
              <Icon size={17} strokeWidth={1.75} />{label}
            </NavLink>
          ))}
        </nav>
        <div className="p-4 border-t border-white/10">
          <p className="text-white truncate">{me?.full_name || me?.email}</p>
          <p className="truncate text-slate-400">{me?.is_admin ? 'Administrador' : (project && me?.permissions[project.id]?.role) || 'Sem projeto vinculado'}</p>
          <button type="button" onClick={() => supabase.auth.signOut()} className="mt-2 inline-flex items-center gap-2 hover:text-white"><LogOut size={15} />Sair</button>
        </div>
      </aside>
      <header className="sticky top-0 z-10 h-14 bg-white border-b border-line flex items-center gap-3 px-4 lg:px-6">
        <button type="button" aria-label="Abrir menu" onClick={() => setMenu(true)} className="lg:hidden p-1.5"><Menu size={20} /></button>
        {projects.length > 0 && (
          <select aria-label="Projeto aberto" value={project?.id} onChange={(e) => select(e.target.value)} className="input font-semibold max-w-md min-w-0">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>
        )}
        <button type="button" onClick={() => setSearch(true)} className="ml-auto h-9 px-3 rounded border border-[#c3ccd6] text-muted flex items-center gap-2 hover:bg-canvas">
          <Search size={15} /><span className="max-sm:sr-only">Pesquisar</span><kbd className="max-md:hidden font-sans text-muted">Ctrl K</kbd>
        </button>
      </header>
      <main className={pathname.startsWith('/ambiente') ? '' : 'p-4 lg:p-6 max-w-[1600px]'}><Boundary key={pathname.startsWith('/ambiente') ? 'ambiente' : pathname}><Outlet /></Boundary></main>
      {search && <QuickSearch onClose={() => setSearch(false)} />}
    </div>
  );
}
