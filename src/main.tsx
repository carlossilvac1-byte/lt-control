import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import './index.css';
import { Layout } from './components/Layout';
import { FeedbackProvider, State } from './components/ui';
import { AccessPending, AuthPage, NewPassword, NotConfigured } from './features/auth';
import { Admin } from './features/admin';
import { Assembly } from './features/assembly';
import { Composition } from './features/composition';
import { Dashboard } from './features/dashboard';
import { ProjectsModule } from './features/projects';
import { Receiving } from './features/receiving';
import { Reports } from './features/reports';
import { Shipping } from './features/shipping';
import { Stock } from './features/stock';
import { Twin } from './features/twin';
import { AuthProvider, ProjectProvider, useAuth, useMe } from './lib/session';
import { isConfigured } from './lib/supabase';

const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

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
          <Route index element={<Dashboard />} />
          <Route path="projetos/:tab?" element={<ProjectsModule />} />
          <Route path="composicao/:tab?" element={<Composition />} />
          <Route path="operacao/:tab?" element={<Receiving />} />
          <Route path="estoque/:tab?" element={<Stock />} />
          <Route path="expedicao" element={<Shipping />} />
          <Route path="montagem" element={<Assembly />} />
          {me.data.is_admin && <Route path="administracao/:tab?" element={<Admin />} />}
          <Route path="ambiente-3d/:tab?" element={<Twin />} />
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
