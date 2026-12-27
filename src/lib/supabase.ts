import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isConfigured = Boolean(url && key);
// PKCE devolve o código na query (?code=), sem conflitar com as rotas em # usadas na hospedagem estática.
export const supabase = createClient(url || 'http://localhost', key || 'sem-chave', { auth: { flowType: 'pkce' } });
export const appUrl = () => window.location.origin + window.location.pathname;
