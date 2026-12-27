import { useState, type FormEvent, type ReactNode } from 'react';
import { Button, Field, FormError } from '../components/ui';
import { message } from '../lib/errors';
import { useAuth } from '../lib/session';
import { appUrl, supabase } from '../lib/supabase';
import type { Context } from '../lib/types';

const Shell = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="min-h-dvh grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
    <div className="flex items-center justify-center p-6 bg-white">
      <div className="w-full max-w-sm">
        <p className="flex items-center gap-2.5 text-lg font-semibold mb-8"><img src="./icone.svg" alt="" className="size-9" />LT Control</p>
        <h1 className="text-xl font-semibold mb-5">{title}</h1>
        {children}
      </div>
    </div>
    <div className="max-lg:hidden bg-petrol text-white flex items-end p-12">
      <p className="text-3xl leading-snug max-w-lg font-semibold">Materiais, pátio e montagem da linha de transmissão, rastreados por etiqueta.</p>
    </div>
  </div>
);

type Mode = 'login' | 'signup' | 'forgot';
const titles: Record<Mode, string> = { login: 'Entrar', signup: 'Solicitar acesso', forgot: 'Recuperar senha' };
const strong = (p: string) => p.length >= 8 && /[a-z]/i.test(p) && /\d/.test(p);

export function AuthPage() {
  const [mode, setMode] = useState<Mode>('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sent, setSent] = useState('');
  const change = (m: Mode) => { setMode(m); setError(''); setSent(''); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (mode === 'signup' && !strong(f.password)) return setError('Use uma senha com pelo menos 8 caracteres, com letras e números.');
    setBusy(true);
    const email = f.email.trim();
    try {
      if (mode === 'login') {
        const { error } = await supabase.auth.signInWithPassword({ email, password: f.password });
        if (error) throw error;
      } else if (mode === 'signup') {
        const { error } = await supabase.auth.signUp({ email, password: f.password, options: { data: { full_name: f.name.trim() }, emailRedirectTo: appUrl() } });
        if (error) throw error;
        setSent('Cadastro enviado. Confirme o e-mail pelo link que você vai receber. Depois, o administrador libera o acesso.');
      } else {
        const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: appUrl() });
        if (error) throw error;
        setSent('Se este e-mail tiver cadastro, você vai receber um link para criar uma nova senha. Abra o link neste mesmo navegador.');
      }
    } catch (err) { setError(message(err)); } finally { setBusy(false); }
  }

  return (
    <Shell title={titles[mode]}>
      {sent ? <p role="status" className="p-3 rounded bg-teal-50 text-teal-900">{sent}</p> : (
        <form onSubmit={submit} className="space-y-4">
          <FormError error={error} />
          {mode === 'signup' && <Field label="Nome completo">{(id) => <input id={id} required maxLength={120} autoComplete="name" className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>}
          <Field label="E-mail">{(id) => <input id={id} type="email" required autoComplete="email" className="input" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />}</Field>
          {mode !== 'forgot' && (
            <Field label="Senha" hint={mode === 'signup' ? 'Pelo menos 8 caracteres, com letras e números' : undefined}>
              {(id) => <input id={id} type="password" required autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}
            </Field>
          )}
          <Button type="submit" variant="primary" busy={busy} className="w-full">{mode === 'login' ? 'Entrar' : mode === 'signup' ? 'Solicitar acesso' : 'Enviar link'}</Button>
        </form>
      )}
      <div className="mt-5 flex justify-between text-brand-dark font-semibold">
        {mode === 'login'
          ? <><button type="button" onClick={() => change('signup')}>Solicitar acesso</button><button type="button" onClick={() => change('forgot')}>Esqueci a senha</button></>
          : <button type="button" onClick={() => change('login')}>Voltar para a entrada</button>}
      </div>
    </Shell>
  );
}

export function NewPassword() {
  const { endRecovery } = useAuth();
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!strong(password)) return setError('Use uma senha com pelo menos 8 caracteres, com letras e números.');
    setBusy(true);
    const { error } = await supabase.auth.updateUser({ password });
    setBusy(false);
    if (error) setError(message(error)); else endRecovery();
  }
  return (
    <Shell title="Criar nova senha">
      <form onSubmit={submit} className="space-y-4">
        <FormError error={error} />
        <Field label="Nova senha" hint="Pelo menos 8 caracteres, com letras e números">{(id) => <input id={id} type="password" required autoComplete="new-password" className="input" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
        <Button type="submit" variant="primary" busy={busy} className="w-full">Salvar nova senha</Button>
      </form>
    </Shell>
  );
}

export const AccessPending = ({ me, recheck, busy }: { me: Context | null | undefined; recheck: () => void; busy: boolean }) => (
  <Shell title={me?.status === 'blocked' ? 'Acesso bloqueado' : 'Aguardando liberação'}>
    <p className="mb-5">{me?.status === 'blocked'
      ? 'O administrador bloqueou este acesso. Procure o responsável pelo sistema na obra.'
      : `O cadastro ${me?.email ?? ''} foi recebido. O administrador precisa liberar o acesso e definir o seu perfil.`}</p>
    <div className="flex gap-2"><Button variant="primary" busy={busy} onClick={recheck}>Verificar de novo</Button><Button onClick={() => supabase.auth.signOut()}>Sair</Button></div>
  </Shell>
);

export const NotConfigured = () => (
  <Shell title="Falta conectar o banco de dados">
    <p>Informe <code>VITE_SUPABASE_URL</code> e <code>VITE_SUPABASE_ANON_KEY</code>, conforme o passo a passo em <code>docs/ATIVACAO.md</code>, e publique de novo.</p>
  </Shell>
);
