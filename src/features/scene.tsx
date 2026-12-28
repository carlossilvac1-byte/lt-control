import { useEffect, useRef, useState, type ReactNode } from 'react';
import { State } from '../components/ui';
import type * as Scenes from '../three/scenes';

/** Carrega o motor 3D só quando a tela é aberta. */
export function useScene<S extends { dispose: () => void }, L = typeof Scenes>(make: (lib: L, el: HTMLDivElement) => S, load: () => Promise<L> = () => import('../three/scenes') as Promise<L>) {
  const el = useRef<HTMLDivElement>(null); const [scene, setScene] = useState<S | null>(null); const [error, setError] = useState(''); const fn = useRef(make);
  useEffect(() => {
    let s: S | undefined, off = false;
    load().then((lib) => { if (!off && el.current) { s = fn.current(lib, el.current); setScene(s); } }).catch(() => setError('Este navegador ou computador não abriu a visualização 3D. Atualize o navegador ou ative a aceleração gráfica.'));
    return () => { off = true; s?.dispose(); setScene(null); };
  }, []);
  return { el, scene, error };
}
export const Canvas = ({ s, label, children, className = 'h-[calc(100vh-300px)]' }: { s: { el: React.RefObject<HTMLDivElement | null>; scene: unknown; error: string }; label: string; children?: ReactNode; className?: string }) => (
  <div className={`relative min-h-96 ${className}`}><div ref={s.el} role="img" aria-label={label} className="absolute inset-0 overflow-hidden" />{s.error ? <p className="absolute inset-0 grid place-content-center p-6 text-center text-red-700 bg-white">{s.error}</p> : !s.scene && <div className="absolute inset-0"><State loading /></div>}{children}</div>);
