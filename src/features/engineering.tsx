import { useState } from 'react';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { Drop, Files, Issues, WithProject, kg } from '../components/common';
import { DataTable } from '../components/DataTable';
import { Badge, Button, Drawer, Field, FormError, Modal, State, useFeedback } from '../components/ui';
import type { ConstructionList, PackagingMatrix } from '../importers/types';
import { useCompanies, useSave } from '../lib/api';
import { message } from '../lib/errors';
import { num, parseDecimal, qty } from '../lib/format';
import { openFile, rpc, upload, useDetail, useEngineering, useTowers, type Revision, type TowerType } from '../lib/ops';
import { useCan } from '../lib/session';
import type { Project } from '../lib/types';
import { MastField, PrepareButton, mastHint, usePrepare } from './prepare';

const REV: Record<string, [string, 'green' | 'slate' | 'amber' | 'red']> = { effective: ['Vigente', 'green'], superseded: ['Substituída', 'slate'], review: ['Em conferência', 'amber'], cancelled: ['Cancelada', 'red'] };
const FIELD: Record<string, string> = { tower_type_id: 'tipo', height_m: 'altura total', useful_height_m: 'altura útil', extension_m: 'extensão', leg_a_m: 'perna A', leg_b_m: 'perna B', leg_c_m: 'perna C', leg_d_m: 'perna D', mast_e_m: 'mastro E', mast_f_m: 'mastro F', ground_elevation_m: 'cota', utm_x: 'UTM X', utm_y: 'UTM Y', foundation: 'fundação', technical: 'dados técnicos' };
export const fieldName = (f: string) => FIELD[f] ?? f;
export const calcText = (r: { calculated?: number; blocked?: number }) => `${qty(r.calculated ?? 0, 'torre calculada', 'torres calculadas')}${r.blocked ? `, ${num(r.blocked)} com pendência` : ''}.`;

export const ConstructionLists = () => <WithProject>{(p) => <Lists key={p.id} p={p} />}</WithProject>;
function Lists({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useEngineering(p.id);
  const can = useCan();
  const { notify } = useFeedback();
  const [file, setFile] = useState<{ file: File; bytes: Uint8Array; list: ConstructionList } | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<Revision | null>(null); const change = (r: Revision) => (r.sequence === 1 ? 'Primeira importação' : [qty(r.summary.added ?? 0, 'nova', 'novas'), qty(r.summary.changed ?? 0, 'alterada', 'alteradas'), qty(r.summary.removed ?? 0, 'retirada', 'retiradas')].join(', '));
  async function read(f: File) {
    setBusy(true);
    try {
      if (!/\.xls[xm]$/i.test(f.name)) throw { code: 'P0001', message: 'Envie a lista em Excel (.xlsx ou .xlsm).' };
      const bytes = new Uint8Array(await f.arrayBuffer());
      const { readConstructionList } = await import('../importers/constructionList');
      setFile({ file: f, bytes, list: readConstructionList(bytes) });
    } catch (e) { notify(message(e instanceof Error ? { code: 'P0001', message: e.message } : e), true); } finally { setBusy(false); }
  }
  return (
    <>
      {can('engineering.import', p.id) && <div className="mb-4"><Drop accept=".xlsx,.xlsm" busy={busy} onFile={read}><FileSpreadsheet className="mx-auto mb-2 text-brand-dark" /><strong>{busy ? 'Lendo a planilha' : 'Arraste a lista de construção ou clique para escolher'}</strong><br /><span className="text-muted">Excel .xlsx ou .xlsm. Nada é gravado antes da sua confirmação.</span></Drop></div>}
      <div className="panel"><State loading={isLoading} error={error} retry={refetch} empty={data && !data.revisions.length && 'Nenhuma lista importada.'}>
        <DataTable rows={data?.revisions ?? []} exportName={`${p.code} revisões da lista`} cols={[{ key: 'l', label: 'Lote ou trecho', value: (r) => p.lots.find((l) => l.id === r.lot_id)?.code }, { key: 'r', label: 'Revisão', value: (r) => r.revision, render: (r) => <strong>{r.revision}</strong> }, { key: 'd', label: 'Documento', value: (r) => r.document }, { key: 's', label: 'Situação', value: (r) => REV[r.status][0], render: (r) => <Badge color={REV[r.status][1]}>{REV[r.status][0]}</Badge> }, { key: 'n', label: 'Torres', num: true, value: (r) => (r.summary.added ?? 0) + (r.summary.changed ?? 0) + (r.summary.unchanged ?? 0) },
          { key: 'm', label: 'Mudanças', value: change, render: (r) => (r.sequence === 1 ? change(r) : <button type="button" className="font-semibold text-brand-dark text-left" onClick={() => setOpen(r)}>{change(r)}</button>) }, { key: 'at', label: 'Confirmada em', value: (r) => r.at }, { key: 'by', label: 'Por', value: (r) => r.by }, { key: 'f', label: 'Arquivo', value: (r) => r.file, render: (r) => <Files files={[{ name: r.file, path: r.path }]} /> }]} /></State></div>
      {file && <ListReview p={p} source={file} current={data?.revisions ?? []} onClose={() => setFile(null)} />}
      {open && <Changes r={open} onClose={() => setOpen(null)} />}
    </>
  );
}
function Changes({ r, onClose }: { r: Revision; onClose: () => void }) {
  const { data, isLoading, error } = useDetail<{ tower: string; kind: string; fields: { field: string; from: unknown; to: unknown }[] | null }[]>('revision_changes', { p_revision: r.id });
  const v = (x: unknown) => (x == null ? 'vazio' : typeof x === 'number' ? num(x) : typeof x === 'object' ? 'alterado' : String(x));
  return <Drawer title={`Mudanças da revisão ${r.revision}`} onClose={onClose}><State loading={isLoading} error={error} empty={data && !data.length && 'Nenhuma torre mudou.'}><ul className="divide-y divide-line">{data?.map((t) => <li key={t.tower} className="py-2"><strong>{t.tower}</strong> {t.kind === 'added' ? 'incluída' : t.kind === 'removed' ? 'retirada da lista' : t.fields?.map((f) => <div key={f.field} className="text-muted">{fieldName(f.field)}{typeof f.to !== 'object' && <>: de {v(f.from)} para <span className="text-ink">{v(f.to)}</span></>}</div>)}</li>)}</ul></State></Drawer>;
}

function ListReview({ p, source, current, onClose }: { p: Project; source: { file: File; bytes: Uint8Array; list: ConstructionList }; current: Revision[]; onClose: () => void }) {
  const [list, setList] = useState(source.list);
  const [lot, setLot] = useState(p.lots.length === 1 ? p.lots[0].id : '');
  const [revision, setRevision] = useState(source.list.revision);
  const [doc, setDoc] = useState(source.list.documentCode);
  const [columns, setColumns] = useState(false);
  const [fields, setFields] = useState<{ key: string; label: string; required?: boolean }[]>([]);
  const { data: towers } = useTowers(p.id);
  const { notify } = useFeedback();
  const effective = current.find((r) => r.lot_id === lot && r.status === 'effective');
  const reread = async (sheet: string, map?: Record<string, number>) => {
    const { readConstructionList } = await import('../importers/constructionList');
    const l = readConstructionList(source.bytes, sheet, map); setList(l);
    if (!map) { setRevision(l.revision); setDoc(l.documentCode || doc); }
  };
  const again = Boolean(effective && effective.revision === revision.trim() && effective.document === doc.trim());
  const issues = [...list.issues, ...list.structures.flatMap((s) => s.issues)];
  const errors = issues.filter((i) => i.level === 'error').length;
  const types = Object.entries(list.structures.reduce<Record<string, number>>((a, s) => ({ ...a, [s.type || 'Sem tipo']: (a[s.type || 'Sem tipo'] ?? 0) + 1 }), {})).sort((a, b) => b[1] - a[1]);
  const lotCode = p.lots.find((l) => l.id === lot)?.code;
  const old = new Map((effective ? towers ?? [] : []).filter((t) => t.lot === lotCode).map((t) => [t.number, t]));
  const same = (s: ConstructionList['structures'][number]) => { const o = old.get(s.number)!; return o.type === s.type.toUpperCase() && o.ext === s.extension && o.height === s.usefulHeight && [s.legA, s.legB, s.legC, s.legD].every((v, i) => (o.legs?.[i] ?? null) === v) && [s.mastE, s.mastF].every((v, i) => (o.masts?.[i] ?? null) === v); };
  const added = list.structures.filter((s) => !old.has(s.number)), changed = list.structures.filter((s) => old.has(s.number) && !same(s));
  const now = new Set(list.structures.map((s) => s.number)), removed = [...old.keys()].filter((n) => !now.has(n));
  const same0 = again && !added.length && !changed.length && !removed.length;
  const save = useSave(async () => rpc<Record<string, number>>('confirm_construction_list', { p_project: p.id, p_lot: lot, p_file: await upload(p.id, 'listas', source.file), p_expected: effective?.id ?? null,
    p_meta: { revision: revision.trim(), document: doc.trim(), sheet: list.sheet, columns: list.map, again }, p_rows: list.structures }), ['ops']);
  return (
    <Modal title="Conferir lista de construção" width="960px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar importação</Button><Button variant="primary" busy={save.isPending} disabled={errors > 0 || !lot || !revision.trim() || !list.structures.length || same0}
      onClick={() => save.mutate(undefined, { onSuccess: (r) => { notify(`Revisão ${revision} confirmada. ${calcText(r)}`); onClose(); } })}>Confirmar revisão</Button></>}>
      <FormError error={save.error} />
      <div className="grid sm:grid-cols-4 gap-4 mb-5">
        <Field label="Aba da planilha">{(id) => <select id={id} className="input" value={list.sheet} onChange={(e) => reread(e.target.value)}>{list.sheets.map((s) => <option key={s}>{s}</option>)}</select>}</Field>
        <Field label="Lote ou trecho">{(id) => <select id={id} className="input" value={lot} onChange={(e) => setLot(e.target.value)}><option value="">Selecione</option>{p.lots.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select>}</Field>
        <Field label="Revisão">{(id) => <input id={id} className="input" maxLength={20} value={revision} onChange={(e) => setRevision(e.target.value)} />}</Field>
        <Field label="Código do documento">{(id) => <input id={id} className="input" maxLength={80} value={doc} onChange={(e) => setDoc(e.target.value)} />}</Field>
      </div>
      <p className="text-base mb-1"><strong>{num(list.structures.length)} torres</strong> lidas em {source.file.name}</p>
      <p className="text-muted mb-3">{types.map(([t, n]) => `${t}: ${n}`).join(' · ')}</p>
      {effective ? <div className="rounded bg-canvas p-3 mb-4"><strong>Em relação à revisão {effective.revision}:</strong> {qty(added.length, 'nova', 'novas')}, {changed.length} com mudança de tipo, altura, extensão, pernas ou mastros, {qty(removed.length, 'retirada', 'retiradas')}.
        {(changed.length > 0 || removed.length > 0) && <span className="block text-muted mt-1">{changed.length > 0 && `Alteradas: ${changed.slice(0, 12).map((s) => s.number).join(', ')}${changed.length > 12 ? ' e outras' : ''}. `}{removed.length > 0 && `Retiradas: ${removed.slice(0, 12).join(', ')}${removed.length > 12 ? ' e outras' : ''}.`}</span>}</div> : lot && <p className="mb-4 text-muted">Primeira lista deste lote.</p>}
      {again && (same0 ? <p role="alert" className="mb-4 p-3 rounded bg-blue-50 text-blue-900">A revisão {revision} já foi importada neste trecho, e esta leitura é igual à vigente.</p> : <p className="mb-4 p-3 rounded bg-blue-50 text-blue-900">A revisão {revision} já está vigente neste trecho, com leitura diferente. Confirmar grava esta leitura e guarda a anterior como substituída.</p>)}
      <Issues items={issues} />
      {list.skipped.length > 0 && <p className="mt-3 text-muted">Linhas que não são torres e ficam de fora: {list.skipped.slice(0, 6).map((s) => `${s.text} (linha ${s.row})`).join(', ')}{list.skipped.length > 6 && ` e outras ${list.skipped.length - 6}`}.</p>}
      <button type="button" className="mt-4 font-semibold text-brand-dark" aria-expanded={columns} onClick={async () => { if (!fields.length) setFields((await import('../importers/constructionList')).FIELDS); setColumns(!columns); }}>{columns ? 'Ocultar colunas' : 'Conferir ou trocar as colunas reconhecidas'}</button>
      {columns && <div className="grid sm:grid-cols-2 gap-x-5 gap-y-3 mt-3">{fields.map((f) => <Field key={f.key} label={f.label + (f.required ? ' (obrigatório)' : '')}>{(id) => <select id={id} className="input" value={list.map[f.key] ?? ''} onChange={(e) => { const map = { ...list.map }; if (e.target.value) map[f.key] = Number(e.target.value); else delete map[f.key]; reread(list.sheet, map); }}>
        <option value="">Não existe no arquivo</option>{list.columns.map((c) => <option key={c.index} value={c.index}>{c.path.slice(0, 70)}{c.samples[0] ? ` (ex.: ${c.samples[0]})` : ''}</option>)}</select>}</Field>)}</div>}
    </Modal>
  );
}

// ------------------------------------------------------------ matrizes
export const Matrices = () => <WithProject>{(p) => <MatrixList key={p.id} p={p} />}</WithProject>;
function MatrixList({ p }: { p: Project }) {
  const { data, isLoading, error, refetch } = useEngineering(p.id);
  const can = useCan();
  const { notify, confirm } = useFeedback();
  const [file, setFile] = useState<{ file: File; matrix: PackagingMatrix } | null>(null);
  const [busy, setBusy] = useState('');
  const [old, setOld] = useState(false);
  const decide = useSave(({ id, ok }: { id: string; ok: boolean }) => rpc<Record<string, number>>('decide_matrix', { p_revision: id, p_approve: ok }), ['ops']);
  async function read(f: File) {
    setBusy('Lendo o arquivo');
    try {
      if (/\.pdf$/i.test(f.name)) {
        const [pdf, worker, { readMatrixPdf }] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.mjs?url'), import('../importers/matrixPdf')]);
        pdf.GlobalWorkerOptions.workerSrc = worker.default;
        const task = pdf.getDocument({ data: await f.arrayBuffer() });
        const doc = await task.promise;
        const matrix = await readMatrixPdf(doc, (a, b) => setBusy(`Lendo página ${a} de ${b}`));
        await task.destroy(); setFile({ file: f, matrix });
      } else if (/\.xls[xm]$/i.test(f.name)) setFile({ file: f, matrix: (await import('../importers/matrixExcel')).readMatrixExcel(new Uint8Array(await f.arrayBuffer())) });
      else throw new Error('Envie a matriz em PDF ou Excel.');
    } catch (e) { notify(message({ code: 'P0001', message: (e as Error).message || 'Não foi possível ler o arquivo.' }), true); } finally { setBusy(''); }
  }
  const rows = (data?.types ?? []).flatMap((t) => (t.matrices ?? []).filter((x) => old || ['effective', 'review'].includes(x.status)).map((x) => ({ ...x, type: t.code })));
  const missing = (data?.types ?? []).filter((t) => t.towers > 0 && !t.matrices?.some((x) => ['effective', 'review'].includes(x.status)));
  return (
    <>
      {can('engineering.import', p.id) && <div className="mb-4"><Drop accept=".pdf,.xlsx,.xlsm" busy={Boolean(busy)} onFile={read}><FileText className="mx-auto mb-2 text-brand-dark" /><strong role="status">{busy || 'Arraste a matriz de embalagem ou clique para escolher'}</strong><br /><span className="text-muted">PDF da fábrica ou Excel. Um arquivo por tipo de torre.</span></Drop>
        <a href="./modelo-matriz.xlsx" download className="inline-block mt-2 font-semibold text-brand-dark">Baixar modelo em Excel</a></div>}
      {missing.length > 0 && <p className="mb-4 p-3 rounded bg-amber-50 text-amber-900"><strong>Falta matriz para:</strong> {missing.map((t) => `${t.code} (${num(t.towers)} ${t.towers === 1 ? 'torre' : 'torres'})`).join(', ')}.</p>}
      <div className="panel"><State loading={isLoading} error={error} retry={refetch} empty={data && !rows.length && 'Nenhuma matriz importada.'}>
        <div className="overflow-x-auto"><table className="w-full"><thead><tr>{['Tipo', 'Versão', 'Situação', 'Volumes', 'Peças', 'Peso', 'Conferência', 'Arquivo', ''].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td className="td font-semibold">{r.type}</td><td className="td">{r.revision}</td><td className="td"><Badge color={REV[r.status][1]}>{REV[r.status][0]}</Badge></td>
          <td className="td">{num(r.summary.volumes)}</td><td className="td">{num(r.summary.pieces)}</td><td className="td whitespace-nowrap">{kg(r.summary.weight)}</td><td className="td">{r.issues.length ? qty(r.issues.length, 'aviso', 'avisos') : 'Sem divergências'}</td><td className="td"><button type="button" className="font-semibold text-brand-dark text-left" onClick={() => openFile(r.path).catch((e) => notify(message(e), true))}>{r.file}</button>{r.issued_at && <span className="block text-muted">Emitida em {r.issued_at.slice(0, 10)}</span>}</td>
          <td className="td">{r.status === 'review' && can('engineering.approve', p.id) && <div className="flex gap-2 justify-end"><Button disabled={decide.isPending} onClick={async () => { if (await confirm('Descartar esta matriz?', 'Ela sai da conferência e não entra no cálculo.', 'Descartar')) decide.mutate({ id: r.id, ok: false }, { onSuccess: () => notify('Matriz descartada.') }); }}>Descartar</Button><PrepareButton p={p} type={r.type} mast={needsMast(data?.types, r.type)} /></div>}</td></tr>)}</tbody></table></div></State>
        <label className="flex gap-2 p-3 text-muted"><input type="checkbox" checked={old} onChange={(e) => setOld(e.target.checked)} />Mostrar versões substituídas e canceladas</label></div>
      {file && <MatrixReview p={p} source={file} onClose={() => setFile(null)} />}
    </>
  );
}
/** Só pede a altura do mastro de tipo estaiado que ainda não a tem. */
const needsMast = (types: TowerType[] | undefined, code: string) => { const t = types?.find((x) => x.code === code); return t?.family === 'guyed' && t.mast_base == null; };
function MatrixReview({ p, source, onClose }: { p: Project; source: { file: File; matrix: PackagingMatrix }; onClose: () => void }) {
  const x = source.matrix;
  const { data: companies = [] } = useCompanies();
  const [maker, setMaker] = useState('');
  const { notify } = useFeedback();
  const errors = x.issues.filter((i) => i.level === 'error').length;
  const groups = [...new Map(x.volumes.map((v) => [v.configuration, x.volumes.filter((w) => w.configuration === v.configuration)]))];
  const total = x.volumes.reduce((a, v) => a + (v.weight ?? 0), 0);
  const can = useCan()('engineering.approve', p.id); const E = useEngineering(p.id), T = useTowers(p.id); const known = E.data?.types.find((t) => t.code === x.towerType); const ask = can && (known ? known.family === 'guyed' && known.mast_base == null : x.family === 'guyed'); const [typed, setMast] = useState<string | null>(null); const mast = typed ?? mastHint(T.data); const prepare = usePrepare(p);
  const save = useSave(async () => rpc<string>('import_matrix', { p_project: p.id, p_file: await upload(p.id, 'matrizes', source.file), p_meta: { type: x.towerType, family: x.family, issuedAt: x.issuedAt, totalWeight: x.totalWeight, issues: x.issues, manufacturer: maker }, p_volumes: x.volumes }), ['ops']);
  return (
    <Modal title={`Conferir matriz ${x.towerType}`} width="820px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar importação</Button><Button variant="primary" busy={save.isPending || prepare.busy} disabled={errors > 0 || !x.volumes.length || E.isLoading || (ask && !parseDecimal(mast))} onClick={() => save.mutate(undefined, { onSuccess: () => { if (can) return prepare.run(x.towerType, ask ? mast : '', onClose, onClose); notify(`Matriz ${x.towerType} enviada para aprovação.`); onClose(); } })}>{can ? 'Confirmar matriz' : 'Enviar para aprovação'}</Button></>}>
      <FormError error={save.error} />
      {x.volumes.length > 0 && <><p className="text-base mb-3"><strong>{num(x.volumes.length)} volumes, {num(x.volumes.reduce((a, v) => a + (v.pieces ?? 0), 0))} peças, {kg(total)}</strong><br /><span className={errors ? 'text-red-700' : 'text-brand-dark'}>{errors ? `${errors} erros de conferência impedem a importação.` : 'A soma das peças confere com o peso e a quantidade de cada volume.'}</span></p>
        <Field label="Fabricante" className="max-w-xs mb-4">{(id) => <select id={id} className="input" value={maker} onChange={(e) => setMaker(e.target.value)}><option value="">Não informado</option>{companies.filter((c) => c.kinds.includes('manufacturer') || c.kinds.includes('supplier')).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</Field>{ask && <div className="mb-4"><MastField value={mast} set={setMast} /></div>}</>}
      <Issues items={x.issues} />
      {groups.length > 0 && <div className="overflow-x-auto mt-4"><table className="w-full"><thead><tr>{['Configuração', 'Medida', 'Volumes', 'Peças', 'Peso'].map((h) => <th key={h} className="th">{h}</th>)}</tr></thead><tbody>{groups.map(([c, v]) => <tr key={c}><td className="td">{c}</td><td className="td">{v[0].measure ? `${num(v[0].measure)} m` : ''}</td><td className="td">{v.length}</td><td className="td">{num(v.reduce((a, w) => a + (w.pieces ?? 0), 0))}</td><td className="td">{kg(v.reduce((a, w) => a + (w.weight ?? 0), 0))}</td></tr>)}</tbody></table></div>}
    </Modal>
  );
}
