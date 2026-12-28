import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, LoaderCircle, X } from 'lucide-react';
import { NavLink } from 'react-router-dom';
import { message } from '../lib/errors';
import type { Color } from '../lib/types';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-dark text-white hover:bg-petrol',
  secondary: 'bg-white border border-[#b9c4cf] text-ink hover:border-[#8c9aa8] hover:bg-canvas',
  ghost: 'text-brand-dark hover:bg-canvas',
  danger: 'bg-red-700 text-white hover:bg-red-800',
};
export function Button({ variant = 'secondary', busy, children, className = '', ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy}
      className={`h-8.5 px-3 rounded-sm font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60 ${variants[variant]} ${className}`}>
      {busy && <LoaderCircle size={15} className="animate-spin" />}{children}
    </button>
  );
}

export function Field({ label, hint, error, children, className = '' }:
  { label: string; hint?: string; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block mb-1 text-[13px] font-semibold text-muted">{label}</label>
      {children(id)}
      {error ? <p className="mt-1 text-red-700">{error}</p> : hint && <p className="mt-1 text-muted">{hint}</p>}
    </div>
  );
}

const colors: Record<Color, string> = {
  slate: 'bg-slate-100 text-slate-700', teal: 'bg-teal-50 text-teal-800', blue: 'bg-blue-50 text-blue-800', amber: 'bg-amber-50 text-amber-800',
  red: 'bg-red-50 text-red-800', green: 'bg-green-50 text-green-800', violet: 'bg-violet-50 text-violet-800',
};
export const Badge = ({ color = 'slate', children }: { color?: Color; children: ReactNode }) =>
  <span className={`inline-block rounded-sm px-1.5 py-0.5 text-[13px] leading-4 font-semibold whitespace-nowrap ${colors[color]}`}>{children}</span>;

export type TabItem = [path: string, label: string];
/** Cabeçalho de toda tela: título, o que se faz nela, ações principais e seções. */
export function PageTitle({ title, text, tabs, base = '', label = 'Seções', children }: { title: string; text?: ReactNode; tabs?: TabItem[]; base?: string; label?: string; children?: ReactNode }) {
  return <div className="-mx-4 lg:-mx-6 -mt-4 lg:-mt-5 mb-4 px-4 lg:px-6 pt-3 bg-white border-b border-line"><div className={`flex flex-wrap items-start justify-between gap-x-4 gap-y-2 ${tabs ? 'pb-1' : 'pb-3'}`}><div className="min-w-0"><h1 className="text-lg font-semibold leading-6">{title}</h1>{text && <p className="text-muted">{text}</p>}</div>{children && <div className="flex flex-wrap gap-2">{children}</div>}</div>
    {tabs && <nav aria-label={label} className="flex gap-5 overflow-x-auto">{tabs.map(([path, l]) => <NavLink key={path} end to={`${base}${path && `/${path}`}`} className={({ isActive }) => `py-2 whitespace-nowrap border-b-[3px] ${isActive ? 'border-brand-dark text-brand-dark font-semibold' : 'border-transparent text-muted hover:text-ink'}`}>{l}</NavLink>)}</nav>}</div>;
}
export type Fact = [label: string, value: ReactNode, note?: ReactNode, tone?: 'good' | 'warn' | 'bad'];
/** Indicadores da operação em uma faixa só, sem cartões soltos. */
export const Facts = ({ items }: { items: Fact[] }) => <dl aria-label="Indicadores" className="panel flex flex-wrap mb-4">{items.map(([k, v, n, t]) => <div key={k} className="grow basis-36 px-4 py-2.5 border-l border-line first:border-l-0"><dt className="text-[13px] text-muted">{k}</dt><dd><span className={`text-xl leading-7 font-semibold tabular-nums ${t === 'good' ? 'text-green-800' : t === 'warn' ? 'text-amber-800' : t === 'bad' ? 'text-red-700' : ''}`}>{v}</span>{n && <span className="block text-[13px] text-muted">{n}</span>}</dd></div>)}</dl>;

/** Bloco funcional de formulário. */
export const Section = ({ title, text, actions, children, flush }: { title: string; text?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean }) => <section aria-label={title} className="panel mb-3"><header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2 border-b border-line bg-head"><h2 className="font-semibold">{title}</h2>{text && <p className="text-[13px] text-muted">{text}</p>}{actions && <div className="ml-auto flex flex-wrap gap-2">{actions}</div>}</header><div className={flush ? '' : 'p-4'}>{children}</div></section>;
/** Documento em página inteira: blocos no meio e rodapé fixo com totais e gravação. */
export function Document({ name, title, text, onSubmit, onClose, totals, actions, children }: { name: string; title: string; text?: ReactNode; onSubmit: () => void; onClose: () => void; totals: ReactNode; actions: ReactNode; children: ReactNode }) {
  useEffect(() => { document.querySelector('main')?.scrollTo?.(0, 0); scrollTo(0, 0); }, []);
  return <form aria-label={name} className="flex flex-col min-h-[calc(100dvh-3.5rem-2.5rem)]" onSubmit={(e) => { e.preventDefault(); onSubmit(); }}><PageTitle title={title} text={text}><Button onClick={onClose}><X size={15} />Fechar</Button></PageTitle>{children}
    <footer className="sticky bottom-0 z-[5] -mx-4 lg:-mx-6 -mb-4 lg:-mb-5 mt-auto px-4 lg:px-6 py-2.5 flex flex-wrap items-center gap-x-6 gap-y-2 bg-white border-t border-[#c3ccd6]">{totals}<div className="ml-auto flex flex-wrap gap-2">{actions}</div></footer></form>;
}
export const Total = ({ label, children }: { label: string; children: ReactNode }) => <p><span className="text-[13px] text-muted">{label}</span> <strong className="text-base tabular-nums">{children}</strong></p>;

export function State({ loading, error, empty, retry, children }:
  { loading?: boolean; error?: unknown; empty?: ReactNode; retry?: () => void; children?: ReactNode }) {
  if (loading) return <p role="status" className="p-8 text-center text-muted"><LoaderCircle className="inline animate-spin mr-2" size={16} />Carregando</p>;
  if (error) return <div role="alert" className="p-8 text-center"><p className="text-red-700 mb-3">{message(error)}</p>{retry && <Button onClick={retry}>Tentar de novo</Button>}</div>;
  if (empty) return <div className="p-10 text-center text-muted">{empty}</div>;
  return children;
}

function Overlay({ title, onClose, children, footer, side, width }:
  { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; side?: boolean; width: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => { const d = ref.current!; d.showModal(); return () => d.close(); }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(e) => { e.preventDefault(); onClose(); }}
      onMouseDown={(e) => { if (side && e.target === e.currentTarget) onClose(); }}
      className={`p-0 bg-white text-ink shadow-xl backdrop:bg-navy/45 flex-col open:flex max-w-full ${side
        ? 'slide-in ml-auto mr-0 my-0 h-dvh max-h-dvh' : 'm-auto rounded-sm max-h-[92dvh]'}`} style={{ width }}>
      <header className="flex items-center justify-between gap-3 px-5 py-2.5 border-b border-line bg-canvas shrink-0">
        <h2 id={titleId} className="text-lg font-semibold">{title}</h2>
        <button type="button" aria-label="Fechar" onClick={onClose} className="p-1.5 rounded hover:bg-canvas"><X size={18} /></button>
      </header>
      <div className="p-5 overflow-y-auto grow">{children}</div>
      {footer && <footer className="flex flex-wrap justify-end gap-2 px-5 py-3 border-t border-line shrink-0">{footer}</footer>}
    </dialog>
  );
}
type OverlayProps = { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: string };
export const Modal = ({ width = '560px', ...p }: OverlayProps) => <Overlay {...p} width={width} />;
export const Drawer = ({ width = '480px', ...p }: OverlayProps) => <Overlay {...p} width={width} side />;

export const FormError = ({ error }: { error: unknown }) => error
  ? <p role="alert" className="flex gap-2 mb-4 p-3 rounded bg-red-50 text-red-800"><AlertTriangle size={17} className="shrink-0 mt-0.5" />{typeof error === 'string' ? error : message(error)}</p> : null;

// ------------------------------------------------------------ avisos e confirmação
type Ask = { title: string; text: string; action: string; resolve: (ok: boolean) => void };
type Feedback = { notify: (text: string, error?: boolean) => void; confirm: (title: string, text: string, action: string) => Promise<boolean> };
const Ctx = createContext<Feedback>(null!);
export const useFeedback = () => useContext(Ctx);

export function FeedbackProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<{ text: string; error?: boolean; key: number } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const notify = useCallback((text: string, error?: boolean) => setToast({ text, error, key: Date.now() }), []);
  const confirm = useCallback((title: string, text: string, action: string) =>
    new Promise<boolean>((resolve) => setAsk({ title, text, action, resolve })), []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), toast.error ? 8000 : 3500); return () => clearTimeout(t); }, [toast]);
  const answer = (ok: boolean) => { ask?.resolve(ok); setAsk(null); };
  const popover = useRef<HTMLDivElement>(null);
  // Popover mantém o aviso acima de janelas abertas com <dialog>.
  useEffect(() => { if (toast) { popover.current?.hidePopover?.(); popover.current?.showPopover?.(); } }, [toast]);
  return (
    <Ctx.Provider value={{ notify, confirm }}>
      {children}
      {ask && (
        <Modal title={ask.title} width="420px" onClose={() => answer(false)}
          footer={<><Button onClick={() => answer(false)}>Voltar</Button><Button variant="danger" onClick={() => answer(true)}>{ask.action}</Button></>}>
          <p>{ask.text}</p>
        </Modal>
      )}
      {toast && (
        <div ref={popover} popover="manual" role={toast.error ? 'alert' : 'status'}
          className={`fixed inset-auto top-16 right-5 m-0 max-w-md rounded px-4 py-3 text-white shadow-lg ${toast.error ? 'bg-red-800' : 'bg-petrol'}`}>
          <span className="flex gap-2">{toast.error ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}{toast.text}</span>
        </div>
      )}
    </Ctx.Provider>
  );
}
