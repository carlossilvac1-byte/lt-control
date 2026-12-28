import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Session } from '@supabase/supabase-js';
import { run, useProjects } from './api';
import { supabase } from './supabase';
import type { Context, Project } from './types';

type Auth = { loading: boolean; session: Session | null; recovering: boolean; endRecovery: () => void };
const AuthCtx = createContext<Auth>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [recovering, setRecovering] = useState(false);
  const qc = useQueryClient();
  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setLoading(false); });
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') setRecovering(true);
      // Nada do usuário anterior pode permanecer na tela em um computador compartilhado.
      if (event === 'SIGNED_OUT') { setRecovering(false); qc.clear(); try { Object.keys(sessionStorage).filter((k) => k.startsWith('lt-control:')).forEach((k) => sessionStorage.removeItem(k)); } catch { /* sem armazenamento */ } }
    });
    return () => data.subscription.unsubscribe();
  }, [qc]);
  return <AuthCtx.Provider value={{ loading, session, recovering, endRecovery: () => setRecovering(false) }}>{children}</AuthCtx.Provider>;
}

export const useMe = () => {
  const { session } = useAuth();
  return useQuery({
    queryKey: ['me', session?.user.id], enabled: Boolean(session), refetchInterval: 60_000,
    queryFn: () => run<Context | null>(supabase.rpc('my_context')),
  });
};

/** Botões seguem esta permissão. A segurança real está nas políticas do banco. */
export function useCan() {
  const { data: me } = useMe();
  return (permission: string, projectId?: string) =>
    Boolean(me?.is_admin || (projectId && me?.permissions[projectId]?.codes.includes(permission)));
}

type Current = { project: Project | null; projects: Project[]; select: (id: string) => void; loading: boolean; error: unknown };
const ProjectCtx = createContext<Current>(null!);
export const useCurrentProject = () => useContext(ProjectCtx);
const KEY = 'lt-control:projeto';

export function ProjectProvider({ children }: { children: ReactNode }) {
  const { data, isLoading, error } = useProjects();
  // Apenas a preferência de projeto aberto fica no navegador.
  const [id, setId] = useState(() => { try { return localStorage.getItem(KEY) ?? ''; } catch { return ''; } });
  const value = useMemo<Current>(() => {
    const projects = data ?? [];
    return {
      projects, loading: isLoading, error, project: projects.find((p) => p.id === id) ?? projects[0] ?? null,
      select: (v) => { setId(v); try { localStorage.setItem(KEY, v); } catch { /* preferência opcional */ } },
    };
  }, [data, isLoading, error, id]);
  return <ProjectCtx.Provider value={value}>{children}</ProjectCtx.Provider>;
}
