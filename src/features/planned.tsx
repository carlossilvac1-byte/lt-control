import type { Module } from '../components/Layout';
import { PageTitle } from '../components/ui';

export const Planned = ({ module: m }: { module: Module }) => (
  <>
    <PageTitle title={m.label} />
    <div className="panel p-6 max-w-2xl">
      <p className="mb-3">Este módulo entra na <strong>Fase {m.phase}</strong> do plano. Ele vai reunir:</p>
      <ul className="list-disc pl-5 space-y-1.5">{m.planned!.map((t) => <li key={t}>{t}</li>)}</ul>
    </div>
  </>
);
