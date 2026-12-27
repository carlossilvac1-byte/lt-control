import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, LoaderCircle, X } from 'lucide-react';
import { message } from '../lib/errors';
import type { Color } from '../lib/types';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
const variants: Record<Variant, string> = {
  primary: 'bg-brand-dark text-white hover:bg-petrol',
  secondary: 'bg-white border border-[#c3ccd6] hover:bg-canvas',
  ghost: 'text-brand-dark hover:bg-canvas',
  danger: 'bg-red-700 text-white hover:bg-red-800',
};
export function Button({ variant = 'secondary', busy, children, className = '', ...p }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean }) {
  return (
    <button type="button" {...p} disabled={p.disabled || busy}
      className={`h-9 px-3 rounded font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap disabled:opacity-60 ${variants[variant]} ${className}`}>
      {busy && <LoaderCircle size={15} className="animate-spin" />}{children}
    </button>
  );
}

export function Field({ label, hint, error, children, className = '' }:
  { label: string; hint?: string; error?: string; children: (id: string) => ReactNode; className?: string }) {
  const id = useId();
  return (
    <div className={className}>
      <label htmlFor={id} className="block mb-1 font-semibold">{label}</label>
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
  <span className={`inline-block rounded px-2 py-0.5 font-semibold whitespace-nowrap ${colors[color]}`}>{children}</span>;

export function PageTitle({ title, children }: { title: string; children?: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-3 mb-4"><h1 className="text-xl font-semibold">{title}</h1><div className="flex gap-2">{children}</div></div>;
}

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
        ? 'slide-in ml-auto mr-0 my-0 h-dvh max-h-dvh' : 'm-auto rounded max-h-[92dvh]'}`} style={{ width }}>
      <header className="flex items-center justify-between gap-3 px-5 py-3 border-b border-line shrink-0">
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
          className={`fixed inset-auto bottom-5 right-5 m-0 max-w-md rounded px-4 py-3 text-white shadow-lg ${toast.error ? 'bg-red-800' : 'bg-petrol'}`}>
          <span className="flex gap-2">{toast.error ? <AlertTriangle size={18} /> : <CheckCircle2 size={18} />}{toast.text}</span>
        </div>
      )}
    </Ctx.Provider>
  );
}
