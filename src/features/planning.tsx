import { useState } from 'react';
import { toDate } from '../importers/entries';
import { Button, Field, FormError, Modal, useFeedback } from '../components/ui';
import { useSave } from '../lib/api';
import { qty } from '../lib/format';
import { rpc, type Tower } from '../lib/ops';
import type { Project } from '../lib/types';

/** Datas previstas em lote: duas colunas coladas do Excel, torre e data. */
export function Planning({ p, towers, onClose }: { p: Project; towers: Tower[]; onClose: () => void }) {
  const [text, setText] = useState(''); const { notify } = useFeedback(); const known = new Set(towers.map((t) => t.number.toUpperCase()));
  const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((l) => { const m = l.match(/^(.+?)[\s;]+(\S+)$/); const number = (m?.[1] ?? l).toUpperCase(), day = m ? toDate(m[2].trim()) : null; return { l, number, day, bad: !known.has(number) ? 'torre não encontrada' : !day ? 'data inválida' : '' }; }).filter((r, i) => !(i === 0 && /TORRE/i.test(r.l))); const bad = rows.filter((r) => r.bad);
  const save = useSave(() => rpc<{ saved: number; unknown: string[] }>('set_tower_plans', { p_project: p.id, p_items: rows.map((r) => ({ number: r.number, date: r.day })) }), ['ops']);
  return <Modal title="Programar montagem" width="560px" onClose={onClose} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" busy={save.isPending} disabled={!rows.length || bad.length > 0} onClick={() => save.mutate(undefined, { onSuccess: (r) => { notify(`${qty(r.saved, 'torre programada', 'torres programadas')}.`); onClose(); } })}>{rows.length ? `Salvar ${qty(rows.length, 'data', 'datas')}` : 'Salvar'}</Button></>}><FormError error={save.error} />
    <Field label="Torre e data prevista" hint="Cole do Excel duas colunas: número da torre e data. Uma torre por linha.">{(i) => <textarea id={i} rows={10} className="input font-mono" placeholder={'1/1\t15/01/2027\n1/2\t16/01/2027'} value={text} onChange={(e) => setText(e.target.value)} />}</Field>
    {bad.length > 0 && <p className="mt-2 text-red-700">{qty(bad.length, 'linha para corrigir', 'linhas para corrigir')}: {bad.slice(0, 5).map((r) => `${r.l} (${r.bad})`).join('; ')}{bad.length > 5 && ' e outras'}.</p>}</Modal>;
}
