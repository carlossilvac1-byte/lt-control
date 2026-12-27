import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  Boxes, Cuboid, FileBarChart, FolderCog, HardHat, LayoutDashboard, LogOut, Menu, PackageCheck, Search, Settings, TowerControl, Truck, type LucideIcon,
} from 'lucide-react';
import { plain } from '../lib/format';
import { useCurrentProject, useMe } from '../lib/session';
import { supabase } from '../lib/supabase';
import { Modal } from './ui';

export type Module = { path: string; label: string; icon: LucideIcon; phase: number; planned?: string[]; admin?: boolean };
export const MODULES: Module[] = [
  { path: '/', label: 'Dashboard', icon: LayoutDashboard, phase: 1 },
  { path: '/projetos', label: 'Projetos e Engenharia', icon: FolderCog, phase: 1 },
  { path: '/composicao', label: 'Composição de Torres', icon: TowerControl, phase: 2,
    planned: ['Importação da lista de construção e das matrizes de embalagem', 'Cálculo da composição por torre e do projeto', 'Ficha individual da torre'] },
  { path: '/operacao', label: 'Operação Logística', icon: PackageCheck, phase: 3,
    planned: ['Recebimento por etiqueta, com leitura pela câmera', 'Conferência da composição interna dos volumes', 'Fotos e registro de divergências'] },
  { path: '/estoque', label: 'Estoque e Pátio', icon: Boxes, phase: 3,
    planned: ['Endereçamento por rua, quadra, posição e área', 'Movimentações e histórico de cada volume', 'Saldo disponível, já descontadas reservas e expedições'] },
  { path: '/expedicao', label: 'Expedição e Transporte', icon: Truck, phase: 3,
    planned: ['Ordem de expedição por torre ou grupo de torres', 'Baixa automática do estoque na saída', 'Registro de entrega com evidências'] },
  { path: '/montagem', label: 'Montagem', icon: HardHat, phase: 4,
    planned: ['Liberação de torres para montagem', 'Apontamento de avanço, equipe e datas', 'Histórico por torre'] },
  { path: '/ambiente-3d', label: 'Ambiente 3D/4D', icon: Cuboid, phase: 5,
    planned: ['Mapa geográfico da linha', 'Pátio e torres em 3D', 'Linha do tempo com os registros reais'] },
  { path: '/relatorios', label: 'Relatórios', icon: FileBarChart, phase: 6,
    planned: ['Relatórios em Excel e PDF', 'Composição, recebimento, estoque, expedição e montagem', 'Histórico de revisões'] },
  { path: '/administracao', label: 'Administração', icon: Settings, phase: 1, admin: true },
];

function QuickSearch({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const { projects, select } = useCurrentProject();
  const { data: me } = useMe();
  const go = useNavigate();
  const items = useMemo(() => {
    const all = [
      ...projects.map((p) => ({ key: p.id, label: `${p.code} · ${p.name}`, kind: 'Projeto', text: [p.code, p.name, p.line_name, ...p.lots.map((l) => l.code)].join(' '),
        run: () => { select(p.id); go(`/projetos?id=${p.id}`); } })),
      ...MODULES.filter((m) => !m.admin || me?.is_admin).map((m) => ({ key: m.path, label: m.label, kind: 'Módulo', text: m.label, run: () => go(m.path) })),
    ];
    return all.filter((i) => plain(i.text).includes(plain(q.trim()))).slice(0, 8);
  }, [q, projects, me, go, select]);
  const [at, setAt] = useState(0);
  const pick = (i: number) => { items[i]?.run(); onClose(); };
  return (
    <Modal title="Pesquisa rápida" onClose={onClose}>
      <input autoFocus className="input" aria-label="Pesquisar projeto, lote ou módulo" placeholder="Projeto, lote ou módulo" value={q}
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
          {MODULES.filter((m) => !m.admin || me?.is_admin).map(({ path, label, icon: Icon, planned }) => (
            <NavLink key={path} to={path} end={path === '/'} onClick={() => setMenu(false)}
              className={({ isActive }) => `flex items-center gap-3 mx-2 px-3 h-10 rounded whitespace-nowrap ${isActive ? 'bg-petrol text-white font-semibold' : 'hover:bg-white/5 hover:text-white'} ${planned && !isActive ? 'text-slate-400' : ''}`}>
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
      <main className="p-4 lg:p-6 max-w-[1600px]"><Outlet /></main>
      {search && <QuickSearch onClose={() => setSearch(false)} />}
    </div>
  );
}
