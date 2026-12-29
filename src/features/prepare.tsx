import { useState } from 'react';
import { kg, shortVolume, ton } from '../components/common';
import { Link } from 'react-router-dom';
import { Button, Field, FormError, Modal, useFeedback } from '../components/ui';
import { useSave } from '../lib/api';
import { message } from '../lib/errors';
import { num, parseDecimal, qty } from '../lib/format';
import { civilLack, useLine, type Gap, type LineTower, type TypeStep } from '../lib/logistics';
import { rpc, useTowers, type Tower } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { launchPending } from './entries';

/** Menor mastro entre as estaiadas da lista: sugestão que a pessoa confirma ou corrige. */
export const mastHint = (towers: Tower[] | undefined) => { const h = (towers ?? []).filter((t) => t.family === 'guyed').flatMap((t) => t.masts ?? []).filter((v): v is number => v != null && v > 0); return h.length ? num(Math.min(...h)) : ''; };
export const MastField = ({ value, set }: { value: string; set: (v: string) => void }) => <Field label="Altura do mastro sem extensão (m)" hint="Sugestão: o menor mastro da lista de construção. Confirme antes de seguir.">{(id) => <input id={id} required inputMode="decimal" className="input max-w-40" value={value} onChange={(e) => set(e.target.value)} />}</Field>;
/** Aprova matriz e regras do tipo, calcula as torres e lança o que a planilha deixou em espera, tudo em um passo. */
export function usePrepare(p: Project) {
  const can = useCan(); const { notify } = useFeedback();
  const save = useSave(async ({ type, mast }: { type: string; mast: string }) => { const r = await rpc<{ calculated: number; blocked: number }>('prepare_type', { p_project: p.id, p_code: type, p_mast: mast ? Number(parseDecimal(mast)) : null }); return { ...r, lines: can('receipt.create', p.id) ? await launchPending(p.id) : 0 }; }, ['ops', 'companies']);
  const run = (type: string, mast: string, done?: () => void, fail?: () => void) => save.mutate({ type, mast }, { onSuccess: (r) => { notify(`Matriz ${type} aprovada. ${qty(r.calculated, 'torre calculada', 'torres calculadas')}${r.blocked ? `, ${num(r.blocked)} com pendência` : ''}.${r.lines ? ` ${qty(r.lines, 'lançamento da planilha incluído', 'lançamentos da planilha incluídos')} no estoque.` : ''}`); done?.(); }, onError: (e) => { notify(message(e), true); fail?.(); } });
  return { run, save, busy: save.isPending };
}
export function PrepareButton({ p, type, mast, label = 'Aprovar' }: { p: Project; type: string; mast: boolean; label?: string }) {
  const { run, save, busy } = usePrepare(p); const { data: towers } = useTowers(p.id); const [ask, setAsk] = useState<string | null>(null);
  return <><Button variant="primary" busy={busy} onClick={() => (mast ? setAsk(mastHint(towers)) : run(type, ''))}>{label}</Button>
    {ask !== null && <Modal title={`Aprovar ${type}`} width="460px" onClose={() => setAsk(null)} footer={<><Button onClick={() => setAsk(null)}>Cancelar</Button><Button variant="primary" type="submit" form="mast" busy={busy} disabled={!parseDecimal(ask)}>Confirmar e calcular</Button></>}><form id="mast" onSubmit={(e) => { e.preventDefault(); run(type, ask, () => setAsk(null)); }}><FormError error={save.error} /><MastField value={ask} set={setAsk} /></form></Modal>}</>;
}
/** Volumes que faltam, do que mais impede para o que menos impede. */
export function Gaps({ gaps }: { gaps: Gap[] }) {
  return <><table className="w-full"><thead><tr>{['Volume', 'Falta', 'Impede', 'Torres que usam', 'Peso'].map((h, i) => <th key={h} className={`th ${i ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{gaps.map((g) => <tr key={`${g.type}${g.volume_id}`}><td className="td">{g.volume_id ? shortVolume(g.label) : `Pino - ${g.type}`}</td><td className="td text-right font-semibold text-red-700">{num(g.missing)}</td><td className="td text-right whitespace-nowrap">{g.blocks > 0 && qty(g.blocks, 'torre', 'torres')}</td><td className="td text-right">{num(g.towers)}</td><td className="td text-right whitespace-nowrap">{g.weight != null && kg(Math.round(g.missing * g.weight))}</td></tr>)}</tbody></table>{!gaps.length && <p className="p-4 text-muted">Nada falta para os tipos calculados.</p>}<p className="mt-3 text-muted">Falta: quantidade para completar todas as torres. Impede: torres que não fecham nem com o que está livre no pátio. {ton(gaps.reduce((a, g) => a + g.missing * (g.weight ?? 0), 0))} a receber em volumes.</p></>;
}
/** Posições de stub e pinos que faltam para as fundações, com quantas torres esperam por cada um. */
export function CivilGaps({ list, max = 200 }: { list: { type: string; x?: LineTower }[]; max?: number }) {
  const g = new Map<string, { type: string; label: string; missing: number; towers: number }>(); let blind = 0; for (const { type, x } of list) { if (x?.civil?.issue) blind++; for (const [label, kind, need, have] of civilLack(x?.civil)) { const t = kind === 'pin' ? '' : type, k = `${t}|${label}`, o = g.get(k) ?? { type: t, label, missing: 0, towers: 0 }; o.missing += need - have; o.towers++; g.set(k, o); } }
  const rows = [...g.values()].sort((a, b) => b.towers - a.towers || b.missing - a.missing).slice(0, max);
  return <>{blind > 0 && <p className="m-3 p-3 rounded bg-amber-50 text-amber-900">{qty(blind, 'torre sem dados', 'torres sem dados')} para calcular a fundação. <Link className="font-semibold underline" to="/recebimento/stubs">Completar o cadastro</Link></p>}{rows.length ? <table className="w-full"><thead><tr>{['Material', 'Falta', 'Torres que esperam'].map((h, i) => <th key={h} className={`th ${i ? 'text-right!' : ''}`}>{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.type + r.label}><td className="td">{r.type ? `Stub ${r.type}, posição ${r.label}` : r.label}</td><td className="td text-right font-semibold text-red-700">{num(r.missing)}</td><td className="td text-right">{num(r.towers)}</td></tr>)}</tbody></table> : <p className="p-4 text-muted">Nada falta para as torres calculadas.</p>}</>;
}
/** O que ainda impede o cálculo de um tipo, em uma linha, com o botão que resolve. */
export const stepOf = (t: TypeStep): [string, 'approve' | string] | null => !t.matrix ? ['falta importar a matriz de embalagem', '/administracao/matrizes'] : t.guyed && !t.mast ? ['falta confirmar a altura do mastro sem extensão', 'approve'] : t.matrix === 'review' ? ['matriz importada, falta aprovar', 'approve'] : !t.rules || t.waiting ? ['falta aprovar as regras de composição', 'approve'] : t.received ? null : [t.pending ? `${qty(t.pending, 'linha da planilha para lançar', 'linhas da planilha para lançar')}` : 'nenhum volume lançado', '/recebimento'];
export function Prepare({ p }: { p: Project }) {
  const { types } = useLine(p.id); const { data: towers = [] } = useTowers(p.id); const can = useCan()('engineering.approve', p.id);
  const rows = types.map((t) => ({ t, n: towers.filter((x) => x.type === t.type).length, s: stepOf(t) })).filter((x) => x.n && x.s).sort((a, b) => b.n - a.n); if (!rows.length) return null;
  return <section className="mb-4 rounded border border-amber-200 bg-amber-50 text-amber-900 px-4 py-2" aria-label="Pendências do cálculo"><h2 className="font-semibold py-1">Estes tipos ainda não entram na conta</h2><ul className="divide-y divide-amber-200">{rows.map(({ t, n, s }) => <li key={t.type} className="py-1.5 flex flex-wrap items-center gap-3"><span className="grow"><strong>{t.type}</strong> ({qty(n, 'torre', 'torres')}): {s![0]}.</span>{s![1] !== 'approve' ? <Link className="font-semibold underline" to={s![1]}>{s![1] === '/recebimento' ? 'Abrir lançamentos' : 'Importar matriz'}</Link> : can ? <PrepareButton p={p} type={t.type} mast={t.guyed && !t.mast} /> : <span>Peça ao responsável da engenharia.</span>}</li>)}</ul></section>;
}
