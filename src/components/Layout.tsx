import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Bell, Boxes, ChevronDown, Cuboid, DraftingCompass, FileBarChart, HardHat, LayoutDashboard, LogOut, Menu, PackageCheck, PackageOpen, PanelLeftClose, PanelLeftOpen, Search, Settings, TowerControl, Truck, UserRound, type LucideIcon,
} from 'lucide-react';
import { num, plain } from '../lib/format';
import { useNotices } from '../lib/notices';
import { useTowers } from '../lib/ops';
import { useCurrentProject, useMe } from '../lib/session';
import { supabase } from '../lib/supabase';
import { Boundary } from './Boundary';
import { Modal } from './ui';

export type Module = { path: string; label: string; icon: LucideIcon; admin?: boolean };
/** Módulos na ordem da operação, agrupados por área. */
const GROUPS: [string, Module[]][] = [
  ['Gestão', [{ path: '/dashboard', label: 'Dashboard', icon: LayoutDashboard }]],
  ['Engenharia', [{ path: '/projetos', label: 'Projetos e Engenharia', icon: DraftingCompass }, { path: '/composicao', label: 'Composição de Torres', icon: TowerControl }]],
  ['Logística', [{ path: '/recebimento', label: 'Recebimento', icon: PackageCheck }, { path: '/estoque', label: 'Estoque e Pátio', icon: Boxes }, { path: '/saida', label: 'Saída de Materiais', icon: PackageOpen }, { path: '/expedicao', label: 'Expedição e Transporte', icon: Truck }]],
  ['Obra', [{ path: '/montagem', label: 'Montagem', icon: HardHat }, { path: '/ambiente', label: 'Ambiente Integrado 3D/4D', icon: Cuboid }]],
  ['Sistema', [{ path: '/relatorios', label: 'Relatórios', icon: FileBarChart }, { path: '/administracao', label: 'Administração', icon: Settings, admin: true }]],
];
export const MODULES: Module[] = GROUPS.flatMap(([, m]) => m);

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
        run: () => { select(p.id); go(`/projetos?id=${p.id}`); } })),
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

/** Menu suspenso da barra superior: fecha ao clicar fora, ao escolher ou com Esc. */
function Drop({ label, button, children, className = '' }: { label: string; button: ReactNode; children: (close: () => void) => ReactNode; className?: string }) {
  const [open, setOpen] = useState(false); const el = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!open) return; const out = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === 'Escape' : !el.current?.contains(e.target as Node)) setOpen(false); }; document.addEventListener('pointerdown', out); document.addEventListener('keydown', out); return () => { document.removeEventListener('pointerdown', out); document.removeEventListener('keydown', out); }; }, [open]);
  return <div ref={el} className="relative"><button type="button" aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(!open)} className="relative h-9 px-2 rounded-sm flex items-center gap-2 hover:bg-canvas">{button}</button>{open && <div className={`absolute right-0 top-11 z-30 bg-white border border-[#c3ccd6] rounded-sm shadow-lg ${className}`}>{children(() => setOpen(false))}</div>}</div>;
}
const KEY = 'lt-control:menu';
export function Layout() {
  const { pathname } = useLocation(); const { data: me } = useMe(); const { project, projects, select } = useCurrentProject(); const notices = useNotices(project);
  const [menu, setMenu] = useState(false); const [search, setSearch] = useState(false); const [slim, setSlim] = useState(() => { try { return localStorage.getItem(KEY) === 'recolhido'; } catch { return false; } });
  const fold = () => { setSlim(!slim); try { localStorage.setItem(KEY, slim ? 'aberto' : 'recolhido'); } catch { /* preferência opcional */ } };
  useEffect(() => { const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearch(true); } }; window.addEventListener('keydown', key); return () => window.removeEventListener('keydown', key); }, []);
  const admin = Boolean(me?.is_admin), role = admin ? 'Administrador' : (project && me?.permissions[project.id]?.role) || 'Sem projeto vinculado', name = me?.full_name || me?.email || ''; const full = pathname.startsWith('/ambiente'); const lots = project?.lots.map((l) => l.code).join(', ');
  return (
    <div className={`min-h-dvh ${slim ? 'lg:pl-15' : 'lg:pl-66'}`}>
      {menu && <div className="fixed inset-0 z-20 bg-navy/45 lg:hidden" onClick={() => setMenu(false)} />}
      <aside className={`fixed inset-y-0 left-0 z-30 w-66 bg-navy text-slate-300 flex flex-col transition-transform lg:translate-x-0 ${slim ? 'lg:w-15' : ''} ${menu ? '' : '-translate-x-full max-lg:invisible'}`}>
        <Link to="/" title="LT Control" className="h-14 px-3.5 flex items-center gap-2.5 text-white text-base font-semibold whitespace-nowrap overflow-hidden border-b border-white/10"><img src="./icone.svg" alt="" className="size-8 shrink-0" /><span className={slim ? 'lg:hidden' : ''}>LT Control</span></Link>
        <nav aria-label="Módulos" className="grow overflow-y-auto overflow-x-hidden py-1.5">
          {GROUPS.map(([group, list]) => { const items = list.filter((m) => !m.admin || admin); return items.length > 0 && <div key={group} className="py-1"><p className={`px-4 pt-1 pb-0.5 text-[12px] text-slate-400 ${slim ? 'lg:hidden' : ''}`}>{group}</p>
            {items.map(({ path, label, icon: Icon }) => (
              <NavLink key={path} to={path} title={slim ? label : undefined} aria-label={label} onClick={() => setMenu(false)}
                className={({ isActive }) => `flex items-center gap-3 h-9 px-4 border-l-[3px] whitespace-nowrap ${slim ? 'lg:px-[18px]' : ''} ${isActive ? 'border-brand bg-petrol text-white font-semibold' : 'border-transparent hover:bg-white/8 hover:text-white'}`}>
                <Icon size={17} strokeWidth={1.75} className="shrink-0" /><span className={slim ? 'lg:hidden' : ''}>{label}</span>
              </NavLink>))}</div>; })}
        </nav>
        <button type="button" aria-label={slim ? 'Expandir menu' : 'Recolher menu'} title={slim ? 'Expandir menu' : undefined} onClick={fold} className="max-lg:hidden h-11 px-[19px] flex items-center gap-3 border-t border-white/10 hover:text-white">{slim ? <PanelLeftOpen size={17} /> : <><PanelLeftClose size={17} />Recolher menu</>}</button>
      </aside>
      <header className="sticky top-0 z-10 h-14 bg-white border-b border-[#c3ccd6] flex items-center gap-3 px-3 lg:px-6">
        <button type="button" aria-label="Abrir menu" onClick={() => setMenu(true)} className="lg:hidden p-1.5"><Menu size={20} /></button>
        {projects.length > 0 && <div className="min-w-0 flex items-center gap-3 basis-[460px]"><select aria-label="Projeto aberto" title={project?.name} value={project?.id} onChange={(e) => select(e.target.value)} className="input font-semibold min-w-0">
            {projects.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}
          </select>{lots && <p className="max-xl:hidden whitespace-nowrap leading-4 text-[13px]"><span className="block text-muted">Contrato/Lote</span><strong>{lots}</strong></p>}</div>}
        <button type="button" onClick={() => setSearch(true)} className="ml-auto h-8.5 px-2.5 rounded-sm border border-[#b9c4cf] text-muted flex items-center gap-2 hover:border-[#8c9aa8] md:w-72"><Search size={15} /><span className="max-md:sr-only truncate">Pesquisar no sistema</span><kbd className="max-md:hidden ml-auto font-sans text-[12px] whitespace-nowrap">Ctrl K</kbd></button>
        <Drop label={notices.length ? `Notificações: ${notices.length} avisos` : 'Notificações'} className="w-96 max-w-[calc(100vw-24px)] max-sm:fixed max-sm:right-3" button={<><Bell size={18} />{notices.length > 0 && <span className="absolute right-0 top-0 min-w-4.5 h-4.5 px-1 rounded-full bg-red-700 text-white text-[11px] leading-4.5 font-semibold text-center">{notices.length}</span>}</>}>{(close) => <><p className="px-4 py-2 font-semibold border-b border-line bg-head">Notificações</p>{notices.length ? <ul className="max-h-96 overflow-y-auto divide-y divide-line">{notices.map((n) => <li key={n.text}><Link to={n.to} onClick={close} className="block px-4 py-2 hover:bg-canvas"><strong>{num(n.count)}</strong> {n.text}</Link></li>)}</ul> : <p className="p-4 text-muted">Nada pendente neste projeto.</p>}</>}</Drop>
        {admin && <Link to="/administracao" aria-label="Configurações" title="Configurações" className="h-9 px-2 rounded-sm flex items-center hover:bg-canvas max-sm:hidden"><Settings size={18} /></Link>}
        <Drop label="Usuário conectado" className="w-64" button={<><span className="size-7 rounded-full bg-petrol text-white grid place-items-center text-[12px] font-semibold">{name.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase() || <UserRound size={15} />}</span><span className="max-xl:hidden text-left leading-4 text-[13px] max-w-40"><strong className="block truncate">{name.split(' ').slice(0, 2).join(' ')}</strong><span className="text-muted">{role}</span></span><ChevronDown size={14} className="max-sm:hidden" /></>}>{() => <><div className="px-4 py-3 border-b border-line"><p className="font-semibold">{name}</p><p className="text-muted break-all">{me?.email}</p><p className="text-muted">{role}</p></div><button type="button" onClick={() => supabase.auth.signOut()} className="w-full px-4 py-2.5 flex items-center gap-2 hover:bg-canvas"><LogOut size={15} />Sair</button></>}</Drop>
      </header>
      <main className={full ? '' : 'p-4 lg:px-6 lg:py-5'}><Boundary key={pathname.split('/')[1]}><Outlet /></Boundary></main>
      {search && <QuickSearch onClose={() => setSearch(false)} />}
    </div>
  );
}
