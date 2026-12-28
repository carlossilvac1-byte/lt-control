import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes, useLocation, useParams } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { Layout } from './components/Layout';
import { FeedbackProvider, State } from './components/ui';
import { AccessPending, AuthPage, NewPassword, NotConfigured } from './features/auth';
import { Admin } from './features/admin';
import { Dashboard } from './features/dashboard';
import { Integrated } from './features/integrated';
import { Receiving } from './features/receiving';
import { Reports } from './features/reports';
import { Shipping } from './features/shipping';
import { Stock } from './features/stock';
import { AuthProvider, ProjectProvider, useAuth, useMe } from './lib/session';
import { isConfigured } from './lib/supabase';

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

/** Endereços da organização anterior continuam valendo, para favoritos e links já enviados. */
const MOVED: Record<string, (tab: string) => string> = {
  operacao: (t) => `/recebimento${t && `/${t}`}`, 'ambiente-3d': (t) => (t === 'patio' ? '/estoque/patio' : '/ambiente'), projetos: (t) => `/administracao${t && `/${t}`}`, montagem: () => '/estoque/torres?ver=montagem', expedicao: () => '/saida',
  composicao: (t) => (t === 'quadro' ? '/estoque/torres?ver=quadro' : t === 'volumes' ? '/estoque/estrutura' : t ? `/administracao/${t}` : '/estoque/torres') };
function Moved({ from }: { from: string }) { const { tab = '' } = useParams(); const { search } = useLocation(); const [to, own] = MOVED[from](tab).split('?'); return <Navigate to={{ pathname: to, search: [own, search.slice(1)].filter(Boolean).join('&') }} replace />; }

function App() {
  const { loading, session, recovering } = useAuth();
  const me = useMe();
  if (loading) return <State loading />;
  if (!session) return <AuthPage />;
  if (recovering) return <NewPassword />;
  if (me.isPending || me.error) return <State loading={me.isPending} error={me.error} retry={() => me.refetch()} />;
  if (me.data?.status !== 'active') return <AccessPending me={me.data} recheck={() => me.refetch()} busy={me.isFetching} />;
  return (
    <ProjectProvider>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Navigate to="/ambiente" replace />} />
          <Route path="ambiente/:tab?" element={<Integrated />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="recebimento/:tab?" element={<Receiving />} />
          <Route path="estoque/:tab?" element={<Stock />} />
          <Route path="saida/:tab?" element={<Shipping />} />
          <Route path="administracao/:tab?" element={<Admin />} />
          {Object.keys(MOVED).map((from) => <Route key={from} path={`${from}/:tab?`} element={<Moved from={from} />} />)}
          <Route path="relatorios" element={<Reports />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </ProjectProvider>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isConfigured
      ? <QueryClientProvider client={client}><AuthProvider><FeedbackProvider><HashRouter><App /></HashRouter></FeedbackProvider></AuthProvider></QueryClientProvider>
      : <NotConfigured />}
  </StrictMode>,
);
