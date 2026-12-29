import { useLine } from './logistics';
import { useAlerts, useTowers } from './ops';
import { useCan } from './session';
import type { Project } from './types';

export type Notice = { count: number; text: string; to: string };
/** O que pede atenção no projeto aberto. A mesma lista alimenta o painel e o sino da barra superior. */
export function useNotices(p: Project | null): Notice[] {
  const T = useTowers(p?.id), A = useAlerts(p?.id), L = useLine(p?.id); const can = useCan(); const a = A.data, towers = T.data ?? []; if (!p || !a || !T.data) return []; const n = (c: number, one: string, many: string) => (c === 1 ? one : many);
  const today = new Date().toLocaleDateString('sv-SE'); const blocked = towers.filter((t) => t.status !== 'calculated').length, warned = towers.filter((t) => t.issues > 0).length, mast = L.types.filter((t) => t.guyed && !t.mast && t.matrix === 'effective').length, waiting = L.types.reduce((s, t) => s + t.pending, 0), late = (L.data?.towers ?? []).filter((t) => t.plan && t.plan < today && !t.apt).length;
  const unread = (L.data?.towers ?? []).filter((t) => t.civil?.issue).length;
  return ([[late, n(late, 'torre passou da data prevista sem o material completo', 'torres passaram da data prevista sem o material completo'), '/estoque/torres?filtro=faltam'], [unread, n(unread, 'torre sem dados para calcular a fundação', 'torres sem dados para calcular a fundação'), '/recebimento/stubs'], [a.divergent, n(a.divergent, 'volume com divergência', 'volumes com divergência'), '/estoque/volumes?filtro=divergent'], [a.unidentified, n(a.unidentified, 'volume não identificado', 'volumes não identificados'), '/estoque/volumes?filtro=unidentified'], [waiting, n(waiting, 'linha da planilha aguardando matriz', 'linhas da planilha aguardando matriz'), '/recebimento'],
    [blocked, n(blocked, 'torre sem cálculo de composição', 'torres sem cálculo de composição'), '/estoque/torres?filtro=pendencia'], [a.pending_matrices, n(a.pending_matrices, 'matriz aguardando aprovação', 'matrizes aguardando aprovação'), '/administracao/matrizes'], [a.pending_rules, n(a.pending_rules, 'tipo de torre com regras a aprovar', 'tipos de torre com regras a aprovar'), '/administracao/regras'], [mast, n(mast, 'tipo estaiado sem a altura do mastro', 'tipos estaiados sem a altura do mastro'), '/administracao/regras'], [warned, n(warned, 'torre com aviso da engenharia', 'torres com aviso da engenharia'), '/estoque/torres?filtro=atencao'],
    [a.no_location, n(a.no_location, 'volume no pátio sem localização', 'volumes no pátio sem localização'), '/estoque/volumes?filtro=no_location'], [p.crs_epsg ? 0 : 1, 'projeto sem sistema de referência confirmado', can('project.manage', p.id) ? `/administracao?editar=${p.id}` : '/administracao']] as [number, string, string][]).filter(([c]) => c > 0).map(([count, text, to]) => ({ count, text, to }));
}
