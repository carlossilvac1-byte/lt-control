import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from './supabase';
import type { Audit, Company, Member, Option, Permission, Profile, Project, Role } from './types';

type Result<T> = PromiseLike<{ data: T | null; error: unknown }>;
export async function run<T>(q: Result<T>): Promise<T> {
  const { data, error } = await q;
  if (error) throw error;
  return data as T;
}

export const useProjects = () => useQuery({
  queryKey: ['projects'],
  queryFn: () => run<Project[]>(supabase.from('projects')
    .select('*, lots(id,code,name,contractor_id), project_contacts(name,job_title,email,phone)')
    .order('code').order('code', { referencedTable: 'lots' }).order('sort_order', { referencedTable: 'project_contacts' })),
});
export const useCompanies = () => useQuery({
  queryKey: ['companies'], queryFn: () => run<Company[]>(supabase.from('companies').select('*').order('name')),
});
export const useOptions = () => useQuery({
  queryKey: ['options'], queryFn: () => run<Option[]>(supabase.from('config_options').select('*').order('sort_order')),
});
export const useRoles = () => useQuery({
  queryKey: ['roles'],
  queryFn: async () => {
    const [roles, permissions, grants] = await Promise.all([
      run<Role[]>(supabase.from('roles').select('*').order('sort_order')),
      run<Permission[]>(supabase.from('permissions').select('*').order('sort_order')),
      run<{ role_id: string; permission_code: string }[]>(supabase.from('role_permissions').select('*')),
    ]);
    return { roles, permissions, grants: new Set(grants.map((g) => `${g.role_id}:${g.permission_code}`)) };
  },
});
export const useUsers = () => useQuery({
  queryKey: ['users'],
  queryFn: async () => {
    const [users, members] = await Promise.all([
      run<Profile[]>(supabase.from('users_profiles').select('*').order('created_at', { ascending: false })),
      run<Member[]>(supabase.from('project_members').select('*')),
    ]);
    return { users, members };
  },
});
export const PAGE = 50;
export const useAudit = (page: number, table: string) => useQuery({
  queryKey: ['audit', page, table],
  queryFn: () => {
    let q = supabase.from('audit_logs').select('*').order('id', { ascending: false }).range(page * PAGE, page * PAGE + PAGE);
    if (table) q = q.eq('table_name', table);
    return run<Audit[]>(q);
  },
});

/** Mutação padrão: executa, atualiza as listas afetadas e o contexto do usuário. */
export function useSave<V, R = unknown>(fn: (v: V) => Promise<R>, keys: string[]) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    // Sem aguardar: a atualização pode retirar da tela o item salvo, e a confirmação precisa aparecer antes.
    onSettled: () => { [...keys, 'audit'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); },
  });
}
